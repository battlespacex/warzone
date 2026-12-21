import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import express from "express";
import { createClient } from "@supabase/supabase-js";
import { hasAccountsOriginKey, sessionToken } from "./routes.accounts.js";
import { newsletterSettings, newsletterUnsubscribeUrl } from "./routes.newsletter.js";
import { sendStratOpsMail } from "./stratops-mail.js";
import { createAudienceSourceSummary } from "./audience-source-summary.js";
import { audienceTemplates, isCampaignTemplate, readAudienceMessage, renderAudienceMail } from "./stratops-audience-mail.js";

const { portalOrigin } = createRequire(import.meta.url)("../../shared/stratops-domains.json");
const pages = new Map([["/", "index.html"], ["/admin.js", "admin.js"], ["/admin.css", "admin.css"]]);
const readable = new Set(["overview", "members", "subscribers", "campaign", "audit"]);
const directoryActions = new Set(["disable", "reactivate", "revoke_session", "suppress"]);
const mutations = new Set([...directoryActions, "approve", "reserve", "test_send"]);
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const emailPattern = /^[a-z0-9_+%-]+(?:\.[a-z0-9_+%-]+)*@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;
const validAddress = (value) => typeof value === "string" && value.length <= 254 && value.split("@")[0].length <= 64 && emailPattern.test(value);
const sha256 = (value) => createHash("sha256").update(value).digest("hex");

function adminSettings(env) {
    const mail = newsletterSettings(env);
    return {
        enabled: env.STRATOPS_AUDIENCE_ADMIN_ENABLED === "true" && env.STRATOPS_ACCOUNTS_ENABLED === "true",
        campaignsEnabled: env.STRATOPS_AUDIENCE_CAMPAIGNS_ENABLED === "true" &&
            env.STRATOPS_AUDIENCE_COMPLIANCE_VERIFIED === "true" && mail.mailReady && Boolean(mail.secret),
        testRecipient: env.STRATOPS_AUDIENCE_TEST_RECIPIENT?.trim(),
        originKey: env.STRATOPS_ACCOUNTS_ORIGIN_KEY,
        mail,
    };
}

export function mountAudienceAdmin(app, options) {
    app.use(["/api/stratops/audience-admin", "/stratops/audience-admin"], audienceAdminRouter(options));
}

export function audienceAdminRouter({
    settings = adminSettings(process.env),
    getDb = () => createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY,
        { auth: { autoRefreshToken: false, persistSession: false } }),
    send = (message) => sendStratOpsMail(settings.mail, message),
    clock = Date.now,
    sourceSummary = createAudienceSourceSummary({ clock }),
} = {}) {
    const router = express.Router({ caseSensitive: true, strict: true });
    const campaignsReady = settings.campaignsEnabled === true && Boolean(settings.mail?.mailReady &&
        settings.mail.secret && settings.mail.senderIdentity && settings.mail.mailingAddress);
    const testDeliveryReady = Boolean(settings.mail?.mailReady && validAddress(settings.testRecipient));
    let db;
    let window = -1;
    let requests = 0;
    let sending = 0;
    const rpc = async (session, action, data = {}) => {
        db ||= getDb();
        const result = await db.rpc("stratops_audience_admin", { p_session: session, p_action: action, p_data: data })
            .abortSignal(AbortSignal.timeout(5000));
        if (result.error) throw new Error("Audience storage unavailable");
        return result.data;
    };
    const authorized = async (session) => (await rpc(session, "authorize"))?.authorized === true;

    router.use((req, res, next) => {
        res.set({ "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer",
            "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex, nofollow",
            "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src https://stratops.space; frame-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" });
        if (!settings.enabled) return res.sendStatus(404);
        if (!hasAccountsOriginKey(req, settings.originKey)) return res.sendStatus(403);
        if (req.method === "POST" && (req.get("Origin") !== portalOrigin || !req.is("application/json"))) return res.sendStatus(403);
        const token = sessionToken(req);
        if (!token) return res.sendStatus(401);
        res.locals.sessionDigest = sha256(token);
        const minute = Math.floor(clock() / 60000);
        if (minute !== window) { window = minute; requests = 0; }
        if (++requests > 120) return res.sendStatus(429);
        return next();
    });

    router.get([...pages.keys()], async (req, res) => {
        try {
            if (!(await authorized(res.locals.sessionDigest))) return res.sendStatus(403);
            // Relative asset paths require a trailing slash for the document URL.
            if (req.path === "/" && !req.originalUrl.split("?")[0].endsWith("/")) {
                return res.redirect(302, "/api/stratops/audience-admin/");
            }
            res.sendFile(fileURLToPath(new URL(`./audience-admin/${pages.get(req.path)}`, import.meta.url)), { cacheControl: false });
        } catch { res.sendStatus(503); }
    });

    async function deliver(session, action, data) {
        const reservation = await rpc(session, action, data);
        if (!reservation?.deliveryId) return reservation;
        let outcome = "unconfirmed";
        const { deliveryId, content } = reservation;
        try {
            const recipient = action === "test_send" ? { email: settings.testRecipient } : await rpc(session, "recipient", { id: deliveryId });
            if (!validAddress(recipient?.email)) outcome = "skipped";
            else {
                const rendered = renderAudienceMail(content, { ...settings.mail, preview: action === "test_send",
                    unsubscribeUrl: recipient.id ? newsletterUnsubscribeUrl(recipient.id, settings.mail.secret) : "" });
                if (action === "test_send") rendered.subject = `[TEST] ${rendered.subject}`;
                await send({ ...rendered, email: recipient.email });
                outcome = "accepted";
            }
        } catch {
            // A timeout or lost response can occur after SMTP handoff. Never automatically retry this receipt.
        }
        const recorded = await rpc(session, "settle", { id: deliveryId, outcome });
        if (!recorded?.ok) throw new Error("Delivery receipt unavailable");
        return { outcome };
    }

    router.post("/action", express.json({ limit: "32kb", inflate: false }), async (req, res) => {
        const session = res.locals.sessionDigest;
        const { action, id, confirm } = req.body || {};
        try {
            if (action === "sources") {
                if (!(await authorized(session))) return res.sendStatus(403);
                return res.json(await sourceSummary(db));
            }
            if (action === "templates" || action === "preview") {
                if (!(await authorized(session))) return res.sendStatus(403);
                if (action === "templates") return res.json({ templates: audienceTemplates,
                    campaigns: campaignsReady, testDelivery: testDeliveryReady });
                const content = readAudienceMessage(req.body.content);
                if (!content) return res.sendStatus(400);
                return res.json({ html: renderAudienceMail(content, { preview: true }).html });
            }

            let data = {};
            if (readable.has(action)) {
                data = {
                    search: typeof req.body.search === "string" ? req.body.search.trim().slice(0, 100) : "",
                    filter: typeof req.body.filter === "string" ? req.body.filter.slice(0, 20) : "all",
                    offset: Number.isSafeInteger(req.body.offset) ? Math.min(5000, Math.max(0, req.body.offset)) : 0,
                };
            } else if (action === "review" || action === "test_send") {
                const content = readAudienceMessage(req.body.content);
                if (!content || (action === "review" && !isCampaignTemplate(content))) return res.sendStatus(400);
                const scope = action === "review" ? "campaign" : `test:${new Date(clock()).toISOString().slice(0, 10)}`;
                data = { content, digest: sha256(`${scope}:${JSON.stringify(content)}`) };
            } else if ((mutations.has(action) || action === "draft") && typeof id === "string" && uuid.test(id)) {
                data = { id };
                if (action === "approve") {
                    if (!Number.isSafeInteger(req.body.count) || req.body.count < 1 || req.body.count > 5000) return res.sendStatus(400);
                    if (typeof req.body.reviewVersion !== "string" || !/^[a-f0-9]{64}$/.test(req.body.reviewVersion)) return res.sendStatus(400);
                    data.count = req.body.count;
                    data.reviewVersion = req.body.reviewVersion;
                }
            } else return res.sendStatus(400);

            if (mutations.has(action) && confirm !== true) return res.sendStatus(400);
            if (["review", "approve", "reserve", "test_send"].includes(action)) {
                if (!(await authorized(session))) return res.sendStatus(403);
                if (action === "test_send" ? !testDeliveryReady
                    : action !== "review" && !campaignsReady) {
                    return res.status(503).json({ error: "delivery_disabled" });
                }
            }
            let result;
            if (action === "reserve" || action === "test_send") {
                if (sending >= 2) return res.status(429).json({ error: "busy" });
                sending++;
                try { result = await deliver(session, action, data); } finally { sending--; }
            } else result = await rpc(session, action, data);
            if (result == null) return res.sendStatus(403);
            if (directoryActions.has(action) && !result.error && result.ok !== true) return res.sendStatus(503);
            return res.status(result.error ? 409 : 200).json(result);
        } catch { return res.sendStatus(503); }
    });
    router.use((_req, res) => res.sendStatus(404));
    router.use((error, _req, res, _next) => res.sendStatus(error.status === 413 ? 413 : 400));
    return router;
}
