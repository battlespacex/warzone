import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { spawn } from "node:child_process";
import express from "express";
import cors from "cors";
import { createClient } from "@supabase/supabase-js";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { publicOrigin, portalOrigin } = require("../../shared/stratops-domains.json");
const sources = new Map([[publicOrigin, "marketing"], [portalOrigin, "app"]]);
const validEmail = (email) => typeof email === "string" && email.length <= 254 &&
    email.split("@")[0].length <= 64 && /^[a-z0-9_+%-]+(?:\.[a-z0-9_+%-]+)*@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(email);
const hash = (text) => createHash("sha256").update(text).digest("hex");
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const unsubscribePattern = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.([A-Za-z0-9_-]{43})$/;
const unavailable = { error: "StratOps newsletter is unavailable." };
const paths = new Set(["/availability", "/subscribe", "/confirm", "/unsubscribe"]);
const newsletterSender = "noreply@stratops.space";
const sesEndpoint = /^smtp:\/\/email-smtp\.[a-z0-9-]+\.amazonaws\.com:587$/i;

function validSenderDetail(value, maxLength) {
    return Boolean(value && value.length <= maxLength && !/[@\p{Cc}]/u.test(value));
}

export function newsletterSettings(env = process.env) {
    const secret = /^[0-9a-f]{64}$/i.test(env.STRATOPS_NEWSLETTER_TOKEN_KEY || "")
        ? Buffer.from(env.STRATOPS_NEWSLETTER_TOKEN_KEY, "hex") : null;
    const smtp = env.STRATOPS_NEWSLETTER_SMTP_URL || "";
    const from = env.STRATOPS_NEWSLETTER_FROM || "";
    const senderIdentity = env.STRATOPS_NEWSLETTER_SENDER_IDENTITY?.trim() || "";
    const mailingAddress = env.STRATOPS_NEWSLETTER_MAILING_ADDRESS?.trim() || "";
    const username = env.STRATOPS_NEWSLETTER_SMTP_USER;
    const password = env.STRATOPS_NEWSLETTER_SMTP_PASSWORD;
    const databaseConfigured = Boolean(env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY);
    return {
        secret: databaseConfigured ? secret : null,
        enabled: Boolean(databaseConfigured && secret && env.STRATOPS_NEWSLETTER_ENABLED === "true" &&
            env.STRATOPS_NEWSLETTER_SES_ENABLED === "true" &&
            env.STRATOPS_NEWSLETTER_SENDER_VERIFIED === "true" &&
            sesEndpoint.test(smtp) && smtp === smtp.trim() &&
            from === newsletterSender && validSenderDetail(senderIdentity, 160) &&
            validSenderDetail(mailingAddress, 400) &&
            username && !username.includes(":") && password),
        smtp, senderIdentity, mailingAddress, username, password,
    };
}

function unsubscribeSignature(id, secret) {
    return createHmac("sha256", secret).update(`stratops-newsletter:unsubscribe:${id}`).digest("base64url");
}

export function sendConfirmation(settings, { email, id, confirmation }, startMailer = spawn) {
    const confirmUrl = `${publicOrigin}/about/#newsletter-confirm=${confirmation}`;
    const unsubscribeUrl = `${publicOrigin}/about/#newsletter-unsubscribe=${id}.${unsubscribeSignature(id, settings.secret)}`;
    const body = [
        "You requested StratOps platform updates and selected public briefings.",
        "Confirm your subscription within 48 hours:", confirmUrl, "",
        "Cancel this request or unsubscribe:", unsubscribeUrl, "",
        "StratOps", settings.senderIdentity, settings.mailingAddress,
        `Contact StratOps: ${publicOrigin}/contact/`, "",
    ].join("\r\n");
    const encodedLines = Buffer.from(body, "utf8").toString("base64").match(/.{1,76}/g);
    const message = [
        `Date: ${new Date().toUTCString()}`,
        `From: StratOps <${newsletterSender}>`, `To: <${email}>`,
        "Subject: Confirm your StratOps newsletter subscription",
        "MIME-Version: 1.0", "Content-Type: text/plain; charset=UTF-8",
        "Content-Transfer-Encoding: base64", "", ...encodedLines, "",
    ].join("\r\n");
    return new Promise((resolve, reject) => {
        const mailer = startMailer(process.platform === "win32" ? "curl.exe" : "curl", [
            "--disable", "--silent", "--proto", "=smtp", "--ssl-reqd", "--tlsv1.2", "--noproxy", "*",
            "--connect-timeout", "5", "--max-time", "12",
            "--url", settings.smtp, "--variable", "%STRATOPS_MAIL_AUTH",
            "--expand-user", "{{STRATOPS_MAIL_AUTH}}", "--mail-from", newsletterSender,
            "--variable", "%STRATOPS_MAIL_TO", "--expand-mail-rcpt", "{{STRATOPS_MAIL_TO}}", "--upload-file", "-",
        ], {
            windowsHide: true,
            stdio: ["pipe", "ignore", "ignore"],
            env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot,
                STRATOPS_MAIL_AUTH: `${settings.username}:${settings.password}`, STRATOPS_MAIL_TO: email },
        });
        mailer.once("error", reject);
        mailer.once("close", (code) => code === 0 ? resolve() : reject(new Error("SMTP unavailable")));
        mailer.stdin.on("error", reject);
        mailer.stdin.end(message);
    });
}

export function newsletterRouter({
    settings = newsletterSettings(),
    getDb = () => createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY,
        { auth: { autoRefreshToken: false, persistSession: false } }),
    send = (message) => sendConfirmation(settings, message),
    clock = Date.now,
} = {}) {
    const router = express.Router();
    let minute = -1;
    let active = 0;
    let db;
    const requests = new Map();
    const peers = new Map();
    let utcDay = -1;
    const calls = new Map();
    const reserveCall = (action) => {
        const today = Math.floor(clock() / 86_400_000);
        if (utcDay !== today) {
            utcDay = today;
            calls.clear();
        }
        const used = calls.get(action) || 0;
        if (used >= 200) return false;
        calls.set(action, used + 1);
        return true;
    };
    const rpc = async (name, args) => {
        db ||= getDb();
        const { data, error } = await db.rpc(name, args).abortSignal(AbortSignal.timeout(4000));
        if (error) throw new Error("Newsletter storage unavailable");
        return data;
    };

    router.use((req, res, next) => {
        res.set("Cache-Control", "no-store");
        if (!sources.has(req.get("Origin"))) return res.sendStatus(403);
        next();
    });
    router.use(cors({ origin: [...sources.keys()], methods: ["GET", "POST"], allowedHeaders: ["Content-Type"] }));
    router.use((req, res, next) => {
        if (!paths.has(req.path)) return res.sendStatus(404);
        const window = Math.floor(clock() / 60_000);
        if (window !== minute) {
            minute = window;
            requests.clear();
            peers.clear();
        }
        const total = (requests.get(req.path) || 0) + 1;
        if (total > 30) return res.status(429).json(unavailable);
        requests.set(req.path, total);
        const peer = `${req.path}:${req.socket.remoteAddress}`;
        const count = (peers.get(peer) || 0) + 1;
        if (count > 8) return res.status(429).json(unavailable);
        peers.set(peer, count);
        next();
    });
    router.get("/availability", (_req, res) => res.json({ available: settings.enabled }));
    router.use(express.json({ limit: "2kb", inflate: false }));
    router.post("/subscribe", async (req, res) => {
        if (!settings.enabled || active >= 2) return res.status(503).json(unavailable);
        const { email: raw, consent, website } = req.body || {};
        const email = typeof raw === "string" ? raw.trim().toLowerCase() : "";
        if (!validEmail(email) || consent !== true || typeof website !== "string") return res.sendStatus(400);
        if (website) return res.sendStatus(202);
        if (!reserveCall("subscribe")) return res.status(429).json(unavailable);
        active++;
        let sending = false;
        try {
            const confirmation = randomBytes(32).toString("base64url");
            const id = await rpc("stratops_newsletter_claim", {
                p_email: email, p_source: sources.get(req.get("Origin")), p_digest: hash(confirmation),
            });
            res.sendStatus(202);
            if (id) {
                sending = true;
                void Promise.resolve().then(() => send({ email, id, confirmation }))
                    .catch(() => console.warn("[newsletter] confirmation delivery unavailable"))
                    .finally(() => { active--; });
            }
        } catch {
            return res.status(503).json(unavailable);
        } finally {
            if (!sending) active--;
        }
    });
    for (const action of ["confirm", "unsubscribe"]) {
        router.post(`/${action}`, async (req, res) => {
            if (!settings.secret) return res.status(503).json(unavailable);
            const token = req.body?.token;
            if (typeof token !== "string" || token.length > 80) return res.sendStatus(400);
            const match = action === "unsubscribe" && unsubscribePattern.exec(token);
            const valid = action === "confirm" ? tokenPattern.test(token)
                : match && timingSafeEqual(Buffer.from(match[2]), Buffer.from(unsubscribeSignature(match[1], settings.secret)));
            if (!valid) return res.sendStatus(400);
            if (!reserveCall(action)) return res.status(429).json(unavailable);
            try {
                const applied = await rpc("stratops_newsletter_apply", {
                    p_action: action, p_value: action === "confirm" ? hash(token) : match[1],
                });
                return res.sendStatus(applied ? 204 : 400);
            } catch {
                return res.status(503).json(unavailable);
            }
        });
    }
    router.use((error, _req, res, _next) => res.sendStatus(error.status === 413 ? 413 : 400));
    return router;
}
