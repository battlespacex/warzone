import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createRequire } from "node:module";
import express from "express";
import cors from "cors";
import { createClient } from "@supabase/supabase-js";
import { newsletterSettings } from "./routes.newsletter.js";
import { sendStratOpsMail } from "./stratops-mail.js";
import { isLocalAdminRequest, localAdminOrigin } from "./local-audience-admin.js";

const require = createRequire(import.meta.url);
const { publicOrigin, portalOrigin } = require("../../shared/stratops-domains.json");
const origins = [publicOrigin, portalOrigin];
const cookieName = "__Host-stratops-member";
const localCookieName = "stratops-local-admin-member";
const navalHistorySessions = new WeakMap();
export const navalHistoryMemberToken = req => navalHistorySessions.get(req);
const originHeader = "x-stratops-account-origin";
const cookieOptions = { httpOnly: true, secure: true, sameSite: "strict", path: "/" };
const lifetime = 7 * 86_400_000;
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const keyPattern = /^[0-9a-f]{64}$/;
const hash = (value) => createHash("sha256").update(value).digest("hex");
const validToken = (value) => typeof value === "string" && value.length === 43 && tokenPattern.test(value);
const validPassword = (value) => typeof value === "string" && Array.from(value).length >= 12 &&
    Buffer.byteLength(value, "utf8") <= 72 && !value.includes("\u0000");
const normalizeEmail = (value) => typeof value === "string" ? value.trim().toLowerCase() : "";
const validEmail = (value) => value.length <= 254 && value.split("@")[0].length <= 64 &&
    /^[a-z0-9_+%-]+(?:\.[a-z0-9_+%-]+)*@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(value);
const paths = new Set(["/session", "/register", "/recover", "/verify", "/reset", "/login", "/logout"]);

function accountSettings(env) {
    return {
        enabled: env.STRATOPS_ACCOUNTS_ENABLED === "true" && /^https:\/\//i.test(env.SUPABASE_URL || "") &&
            Boolean(env.SUPABASE_SERVICE_ROLE_KEY),
        originKey: env.STRATOPS_ACCOUNTS_ORIGIN_KEY || "",
        mail: newsletterSettings(env),
    };
}

export function sessionToken(req, local = false) {
    const name = local ? localCookieName : cookieName;
    const cookies = (req.get("Cookie") || "").split(/;\s*/);
    const matching = cookies.filter((cookie) => cookie.startsWith(name + "="));
    const token = matching.length === 1 ? matching[0].slice(name.length + 1) : "";
    return validToken(token) ? token : null;
}

export function hasAccountsOriginKey(req, expected = "") {
    const key = req.get(originHeader) || "";
    return typeof expected === "string" && expected.length === 64 && key.length === 64 && keyPattern.test(expected) && keyPattern.test(key) &&
        timingSafeEqual(Buffer.from(key, "hex"), Buffer.from(expected, "hex"));
}

export function mountAccounts(app, options) {
    // CloudFront forwards the full path. IIS and the local proxies strip /api.
    app.use(["/api/stratops/accounts", "/stratops/accounts"], accountsRouter(options));
    app.use((req, _res, next) => {
        const hasMemberCookie = req.headers.cookie?.includes(cookieName + "=");
        if (hasMemberCookie && process.env.STRATOPS_ACCOUNTS_ENABLED === "true" &&
            ["GET", "HEAD"].includes(req.method) &&
            /^\/(?:api\/)?events\/naval\/history(?:\/[^/]+\/positions)?\/?$/.test(req.path) &&
            hasAccountsOriginKey(req, process.env.STRATOPS_ACCOUNTS_ORIGIN_KEY)) {
            const token = sessionToken(req);
            if (token) navalHistorySessions.set(req, token);
        }
        if (!(originHeader in req.headers) && !hasMemberCookie) return next();
        const withoutMemberCookie = (value) => value.split(";")
            .filter((part) => !part.trimStart().startsWith(cookieName + "=")).join(";").trim();
        delete req.headers[originHeader];
        if (hasMemberCookie) {
            const cookie = withoutMemberCookie(req.headers.cookie);
            if (cookie) req.headers.cookie = cookie;
            else delete req.headers.cookie;
        }
        // Keep Node's raw header view clear of the credentials as well.
        for (let i = req.rawHeaders.length - 2; i >= 0; i -= 2) {
            const name = req.rawHeaders[i].toLowerCase();
            if (name === originHeader) req.rawHeaders.splice(i, 2);
            else if (name === "cookie" && req.rawHeaders[i + 1].includes(cookieName + "=")) {
                const cookie = withoutMemberCookie(req.rawHeaders[i + 1]);
                if (cookie) req.rawHeaders[i + 1] = cookie;
                else req.rawHeaders.splice(i, 2);
            }
        }
        next();
    });
}

function sendAccountLink(settings, { email, purpose, token }) {
    const verify = purpose === "verify";
    return sendStratOpsMail(settings, {
        email,
        subject: verify ? "Verify your StratOps account" : "Reset your StratOps password",
        body: [
            verify ? "Set your password to finish creating your StratOps account." : "Use this link to reset your StratOps password.",
            `${publicOrigin}/#stratops-account-${verify ? "verify" : "reset"}=${token}`,
            "This link expires after 30 minutes and can be used once.",
            "If you did not request this, you can ignore this message.",
            "", "StratOps", `${publicOrigin}/contact/`,
        ].join("\r\n"),
    });
}

export function accountsRouter({
    settings = accountSettings(process.env),
    getDb = () => createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY,
        { auth: { autoRefreshToken: false, persistSession: false } }),
    send = (message) => sendAccountLink(settings.mail, message),
    clock = Date.now,
} = {}) {
    const router = express.Router();
    const local = settings.localDev === true;
    const allowedOrigins = local ? [localAdminOrigin] : origins;
    const sessionName = local ? localCookieName : cookieName;
    const sessionOptions = local ? { ...cookieOptions, secure: false } : cookieOptions;
    let db;
    let inFlight = 0;
    let mailInFlight = 0;
    let currentMinute = -1;
    const traffic = new Map();
    const identities = new Map();
    const rpc = async (name, args) => {
        db ||= getDb();
        const { data, error } = await db.rpc(name, args).abortSignal(AbortSignal.timeout(5500));
        if (error) throw new Error("Account request failed");
        return data;
    };

    router.use((req, res, next) => {
        res.set("Cache-Control", "no-store");
        if (!settings.enabled || (!local && (settings.originKey.length !== 64 || !keyPattern.test(settings.originKey))))
            return res.sendStatus(503);
        if (local ? !isLocalAdminRequest(req) : !hasAccountsOriginKey(req, settings.originKey)) return res.sendStatus(403);
        if (!allowedOrigins.includes(req.get("Origin"))) return res.sendStatus(403);
        if (req.method !== "POST" && req.method !== "OPTIONS")
            return res.set("Allow", "POST, OPTIONS").sendStatus(405);
        next();
    });
    router.use(cors({ origin: allowedOrigins, credentials: true, methods: ["POST"], allowedHeaders: ["Content-Type"], maxAge: 0 }));
    router.use((req, res, next) => {
        if (!paths.has(req.path)) return res.sendStatus(404);
        if (local && !["/login", "/session", "/logout"].includes(req.path)) return res.sendStatus(404);
        const minute = Math.floor(clock() / 60_000);
        if (minute !== currentMinute) {
            currentMinute = minute;
            traffic.clear();
            identities.clear();
        }
        const key = req.path;
        const count = traffic.get(key) || 0;
        if (count >= 30) return res.sendStatus(429);
        traffic.set(key, count + 1);
        next();
    });
    router.use(express.json({ limit: "2kb", inflate: false }));

    function action(method, path, handle) {
        router[method](path, async (req, res) => {
            if (inFlight >= 4) return res.sendStatus(503);
            inFlight++;
            try {
                return await handle(req, res);
            } catch {
                return res.sendStatus(503);
            } finally {
                inFlight--;
            }
        });
    }

    for (const [path, purpose] of [["/register", "verify"], ["/recover", "recover"]]) {
        action("post", path, async (req, res) => {
            if (!settings.mail?.mailReady || mailInFlight >= 2) return res.sendStatus(503);
            const email = normalizeEmail(req.body?.email);
            const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
            if (!validEmail(email) || (purpose === "verify" &&
                (!name || name.length > 80 || /\p{Cc}/u.test(name) || req.body?.consent !== true))) {
                return res.sendStatus(400);
            }
            mailInFlight++;
            let sending = false;
            try {
                const token = randomBytes(32).toString("base64url");
                const reserved = await rpc("stratops_member_request", {
                    p_purpose: purpose, p_email: email, p_name: name, p_digest: hash(token),
                });
                res.sendStatus(202);
                if (reserved === true) {
                    sending = true;
                    void Promise.resolve().then(() => send({ email, purpose, token }))
                        .catch(() => console.warn("[accounts] transactional delivery unavailable"))
                        .finally(() => { mailInFlight--; });
                }
            } finally {
                if (!sending) mailInFlight--;
            }
        });
    }
    for (const [path, purpose] of [["/verify", "verify"], ["/reset", "recover"]]) {
        action("post", path, async (req, res) => {
            const { token, password, establishSession } = req.body || {};
            if (!validToken(token) || !validPassword(password)) return res.sendStatus(400);
            if (purpose === "verify" && establishSession === true) {
                const session = randomBytes(32).toString("base64url");
                const member = await rpc("stratops_member_verify_session", {
                    p_digest: hash(token), p_password: password, p_session: hash(session),
                });
                if (!member || typeof member.name !== "string") return res.sendStatus(400);
                res.cookie(sessionName, session, { ...sessionOptions, maxAge: lifetime });
                return res.json({ name: member.name, expiresAt: member.expiresAt });
            }
            const redeemed = await rpc("stratops_member_redeem", {
                p_purpose: purpose, p_digest: hash(token), p_password: password,
            });
            return res.sendStatus(redeemed === true ? 204 : 400);
        });
    }
    action("post", "/login", async (req, res) => {
        const email = normalizeEmail(req.body?.email);
        const password = req.body?.password;
        if (!validEmail(email) || !validPassword(password)) return res.sendStatus(400);
        const identity = hash(email);
        const attempts = identities.get(identity) || 0;
        if (attempts >= 5) return res.sendStatus(429);
        identities.set(identity, attempts + 1);
        const token = randomBytes(32).toString("base64url");
        const member = await rpc("stratops_member_login", { p_email: email, p_password: password, p_session: hash(token) });
        if (!member || typeof member.name !== "string") return res.sendStatus(401);
        res.cookie(sessionName, token, { ...sessionOptions, maxAge: lifetime });
        return res.json({ name: member.name, expiresAt: new Date(clock() + lifetime).toISOString() });
    });
    action("post", "/session", async (req, res) => {
        const token = sessionToken(req, local);
        const member = token && await rpc("stratops_member_session", { p_session: hash(token), p_logout: false });
        return res.json({ member: member && typeof member.name === "string" ? {
            name: member.name, expiresAt: member.expiresAt,
        } : null });
    });
    action("post", "/logout", async (req, res) => {
        const token = sessionToken(req, local);
        if (token) await rpc("stratops_member_session", { p_session: hash(token), p_logout: true });
        res.clearCookie(sessionName, sessionOptions);
        return res.sendStatus(204);
    });
    router.use((error, _req, res, _next) => res.sendStatus(error.status === 413 ? 413 : 400));
    return router;
}
