import { createHash, randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import express from "express";
import { createClient } from "@supabase/supabase-js";
import { hasAccountsOriginKey, sessionToken } from "./routes.accounts.js";
import { newsletterSettings, newsletterUnsubscribeUrl, sendConfirmation } from "./routes.newsletter.js";
import { sendStratOpsMail } from "./stratops-mail.js";
import { createAudienceSourceSummary } from "./audience-source-summary.js";
import { createAudienceSourceAdmin } from "./audience-source-admin.js";
import { createAudienceSourceRegistry } from "./audience-source-registry.js";
import { createAudienceXNews } from "./audience-x-news.js";
import { isLocalAdminRequest, localAdminOrigin } from "./local-audience-admin.js";
import { sourceDuplicateIndex } from "../../shared/managed-source-registry.js";
import { audienceTemplates, hasMailingDetails, isCampaignTemplate, readAudienceMessage, renderAudienceMail, requiresMailingAddress } from "./stratops-audience-mail.js";

const { portalOrigin } = createRequire(import.meta.url)("../../shared/stratops-domains.json");
const pages = new Map([["/", "index.html"], ["/admin.js", "admin.js"], ["/admin.css", "admin.css"]]);
const readable = new Set(["overview", "members", "subscribers", "campaign", "audit"]);
const directoryActions = new Set(["disable", "reactivate", "revoke_session", "suppress", "promote", "demote", "subscribe", "unsubscribe", "send_confirmation"]);
const directoryReads = new Set(["overview", "members", "subscribers", "audit"]);
const bulkActions = new Set(["disable", "reactivate", "revoke_session", "subscribe", "unsubscribe"]);
const mutations = new Set(["approve", "reserve", "test_send"]);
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
        addressFreeConfirmationResends: env.STRATOPS_AUDIENCE_ADDRESS_FREE_CONFIRMATION_RESENDS === "true",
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
    sendSubscriptionConfirmation = (recipient, policy) => sendConfirmation(settings.mail, recipient, undefined, policy),
    clock = Date.now,
    sourceSummary = createAudienceSourceSummary({ clock }),
    sourceAdmin = createAudienceSourceAdmin(),
    sourceRegistry = createAudienceSourceRegistry({ sourceSummary, clock }),
    xNews = createAudienceXNews({ clock }),
} = {}) {
    const router = express.Router({ caseSensitive: true, strict: true });
    const local = settings.localDev === true;
    const campaignsReady = settings.campaignsEnabled === true && Boolean(settings.mail?.mailReady &&
        settings.mail.secret && hasMailingDetails(settings.mail));
    const testDeliveryReady = Boolean(settings.mail?.mailReady && validAddress(settings.testRecipient));
    let db;
    let window = -1;
    let requests = 0;
    let sending = 0;
    let confirmationSending = 0;
    const rpc = async (session, action, data = {}, directory = false) => {
        db ||= getDb();
        const result = await db.rpc(directory ? "stratops_audience_directory" : "stratops_audience_admin", { p_session: session, p_action: action, p_data: data })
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
        if (local ? !isLocalAdminRequest(req) : !hasAccountsOriginKey(req, settings.originKey)) return res.sendStatus(403);
        if (req.method === "POST" && (req.get("Origin") !== (local ? localAdminOrigin : portalOrigin) || !req.is("application/json"))) return res.sendStatus(403);
        const token = sessionToken(req, local);
        if (!token) return local && req.method === "GET" && req.path === "/" ?
            res.redirect(302, "/audience-admin-sign-in") : res.sendStatus(401);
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

    router.post("/x-news", express.json({ limit: "8kb", inflate: false }), async (req, res) => {
        const session = res.locals.sessionDigest;
        try {
            if (!(await authorized(session))) return res.sendStatus(403);
            const result = await xNews(db, session, req.body || {});
            return result.body ? res.status(result.status).json(result.body) : res.sendStatus(result.status);
        } catch { return res.sendStatus(503); }
    });

    router.post("/source-registry", express.json({ limit: "3mb", inflate: false }), async (req, res) => {
        const session = res.locals.sessionDigest;
        try {
            if (!(await authorized(session))) return res.sendStatus(403);
            const { operation } = req.body || {};
            if (!["export", "template", "snapshot", "preview", "apply", "test_preview", "history",
                "restore", "enable", "disable", "permission", "test", "match_existing", "correct_row", "refresh"].includes(operation)) return res.sendStatus(400);
            const result = await sourceRegistry(db, session, operation, req.body);
            if (result.workbook) {
                res.set("Content-Disposition", `attachment; filename="stratops-sources${operation === "template" ? "-template" : ""}.xlsx"`);
                return res.type("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet").send(result.workbook);
            }
            return result.body ? res.status(result.status).json(result.body) : res.sendStatus(result.status);
        } catch (error) {
            if (req.body?.operation === "preview" && error.message !== "Source registry unavailable") {
                return res.status(400).json({ error: "source_invalid_workbook" });
            }
            return res.status(503).json({ error: "source_registry_unavailable" });
        }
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

    async function updateDirectory(session, action, body, res) {
        const kind = body.kind ?? (action === "suppress" ? "subscribers" : "members");
        if (!["members", "subscribers"].includes(kind)) return res.sendStatus(400);
        const list = action === "bulk" || action === "review_notifications";
        const ids = list ? body.ids : [body.id];
        if (!Array.isArray(ids) || ids.length < 1 || ids.length > 25 ||
            !ids.every(id => typeof id === "string" && uuid.test(id))) return res.sendStatus(400);
        const operation = action === "bulk" ? body.operation : action;
        if ((action !== "review_notifications" && body.confirm !== true) ||
            (action === "bulk" && (!bulkActions.has(operation) || (kind === "subscribers" && !["subscribe", "unsubscribe"].includes(operation))))) {
            return res.sendStatus(400);
        }
        const tokens = new Map();
        const requireMailingAddress = operation !== "send_confirmation" || settings.addressFreeConfirmationResends !== true;
        if (["subscribe", "send_confirmation"].includes(operation)) {
            const block = !settings.mail?.mailReady ? settings.mail?.mailBlock || "newsletter_smtp_unavailable"
                : !settings.mail.secret ? "newsletter_signing_unavailable"
                    : requireMailingAddress && !hasMailingDetails(settings.mail) ? "newsletter_mailing_details_required" : null;
            if (block) {
                if (!(await authorized(session))) return res.sendStatus(403);
                return res.status(503).json({ error: block });
            }
            for (const id of new Set(ids.map(id => id.toLowerCase()))) tokens.set(id, randomBytes(32).toString("base64url"));
        }
        const data = { kind, confirm: body.confirm === true, ...(list ? { ids, operation } : { id: body.id }) };
        if (tokens.size && list) data.digests = Object.fromEntries([...tokens].map(([id, token]) => [id, sha256(token)]));
        if (tokens.size && !list) data.digest = sha256(tokens.get(body.id.toLowerCase()));
        if (!tokens.size) return applyDirectoryUpdate(session, action, data, tokens, res);
        if (confirmationSending >= 2) return res.status(429).json({ error: "confirmation_busy" });
        confirmationSending++;
        try { return await applyDirectoryUpdate(session, action, data, tokens, res, { requireMailingAddress }); }
        finally { confirmationSending--; }
    }

    async function applyDirectoryUpdate(session, action, data, tokens, res, policy) {
        const result = await rpc(session, action, data, true);
        if (result == null) return res.sendStatus(403);
        if (result.error) return res.status(409).json({ error: result.error });
        if (result.ok !== true) return res.sendStatus(503);
        if (action === "review_notifications") return res.json({ ok: true, notifications: result.notifications });
        if (!Array.isArray(result.results)) return res.sendStatus(503);
        for (const { target, recipient, auditId } of result.confirmations || []) {
            let outcome = "cancelled";
            let resultCode = "confirmation_check_unavailable";
            const confirmation = tokens.get(target);
            try {
                // The directory RPC rechecks the recorded signup consent, pending status, and current token before SMTP.
                const current = confirmation && await rpc(session, "confirmation_recipient", {
                    id: auditId, subscriber: recipient.id, digest: sha256(confirmation),
                }, true);
                resultCode = "confirmation_cancelled";
                if (validAddress(current?.email)) {
                    outcome = "unconfirmed";
                    resultCode = "delivery_unconfirmed";
                    await sendSubscriptionConfirmation({ ...current, confirmation }, policy);
                    outcome = "sent";
                    resultCode = "confirmation_sent";
                }
            } catch { /* A handoff without a receipt is never automatically retried. */ }
            const recorded = await rpc(session, "confirmation_result", { id: auditId, outcome }, true).catch(() => null);
            const item = result.results.find(row => row.id === target);
            if (item) {
                item.result = resultCode;
                if (!recorded?.ok) item.audit_unconfirmed = true;
            }
        }
        return res.json({ ok: true, results: result.results });
    }

    router.post("/action", express.json({ limit: "32kb", inflate: false }), async (req, res) => {
        const session = res.locals.sessionDigest;
        const { action, id, confirm } = req.body || {};
        try {
            if (directoryActions.has(action) || action === "bulk" || action === "review_notifications") {
                return await updateDirectory(session, action, req.body, res);
            }
            if (action === "sources") {
                if (!(await authorized(session))) return res.sendStatus(403);
                return res.json(await sourceSummary(db));
            }
            if (action === "source_control") {
                if (!(await authorized(session))) return res.sendStatus(403);
                if (["enable", "disable"].includes(req.body.operation)) {
                    const inventory = await sourceSummary(db);
                    const source = inventory.sources?.find(row => row.id === id && row.job === "conflict");
                    if (source && Number.isSafeInteger(inventory.revision)) {
                        const result = await sourceRegistry(db, session, req.body.operation, {
                            keys: [`conflict/${id}`], confirm,
                        });
                        return result.body ? res.status(result.status).json(result.body) : res.sendStatus(result.status);
                    }
                    if (req.body.operation === "enable" && source && !source.enabled) {
                        const { exact } = sourceDuplicateIndex(inventory.sources).matches(source, source, { enabling: true });
                        if (exact.length) return res.status(409).json({ error: "source_duplicate", exact,
                            submitted: { publisher: source.publisher, url: source.endpoint } });
                    }
                }
                const result = await sourceAdmin(db, session, req.body);
                if (result.status === 200) sourceSummary.invalidate?.();
                return result.body ? res.status(result.status).json(result.body) : res.sendStatus(result.status);
            }
            if (action === "templates" || action === "preview") {
                if (!(await authorized(session))) return res.sendStatus(403);
                if (action === "templates") return res.json({ templates: audienceTemplates,
                    campaigns: campaignsReady, testDelivery: testDeliveryReady });
                const content = readAudienceMessage(req.body.content);
                if (!content) return res.sendStatus(400);
                return res.json({ html: renderAudienceMail(content, { ...settings.mail, preview: true }).html });
            }

            let data = {};
            if (readable.has(action)) {
                data = {
                    search: typeof req.body.search === "string" ? req.body.search.trim().slice(0, 100) : "",
                    filter: typeof req.body.filter === "string" ? req.body.filter.slice(0, 20) : "all",
                    offset: Number.isSafeInteger(req.body.offset) ? Math.min(5000, Math.max(0, req.body.offset)) : 0,
                    ...(action === "members" && {
                        role: ["admin", "standard"].includes(req.body.role) ? req.body.role : "all",
                        verification: ["verified", "unverified"].includes(req.body.verification) ? req.body.verification : "all",
                        subscription: ["active", "pending", "unsubscribed", "suppressed", "none"].includes(req.body.subscription) ? req.body.subscription : "all",
                    }),
                    ...(["members", "subscribers"].includes(action) && { unread: req.body.unread === true }),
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
                if (action === "test_send" ? !testDeliveryReady || (requiresMailingAddress(data.content) && !hasMailingDetails(settings.mail))
                    : action !== "review" && !campaignsReady) {
                    return res.status(503).json({ error: "delivery_disabled" });
                }
            }
            let result;
            if (action === "reserve" || action === "test_send") {
                if (sending >= 2) return res.status(429).json({ error: "busy" });
                sending++;
                try { result = await deliver(session, action, data); } finally { sending--; }
            } else result = await rpc(session, action, data, directoryReads.has(action));
            if (result == null) return res.sendStatus(403);
            return res.status(result.error ? 409 : 200).json(result);
        } catch { return res.sendStatus(503); }
    });
    router.use((_req, res) => res.sendStatus(404));
    router.use((error, _req, res, _next) => res.sendStatus(error.status === 413 ? 413 : 400));
    return router;
}
