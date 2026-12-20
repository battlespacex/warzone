import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { createRequire } from "node:module";
import { isAbsolute } from "node:path";
import express from "express";
import { createClient } from "@supabase/supabase-js";
import { createS3EntryDocumentReader } from "./stratops-entry-document.js";

const { publicOrigin } = createRequire(import.meta.url)("../../shared/stratops-domains.json");
const originHeader = "x-stratops-entry-origin";
const launchCookie = "__Host-stratops-launch";
const entryCookie = "__Host-stratops-entry";
const cookieOptions = { secure: true, httpOnly: true, sameSite: "strict", path: "/" };
const launchSeconds = 60;
const keyPattern = /^[0-9a-f]{64}$/;
const tokenPattern = /^([0-9]{1,12})\.([A-Za-z0-9_-]{32})\.([A-Za-z0-9_-]{43})$/;
const mobileAgent = /android|iphone|ipod|ipad|mobile|tablet|blackberry|opera mini|windows phone|kindle|silk/i;
const exchangePath = "/api/stratops/entry/exchange";
const documentPath = "/api/stratops/entry/document";
const rootPath = "/stratops-entry-root";

function getSettings(env) {
    return {
        enabled: env.NODE_ENV === "production" && env.STRATOPS_ENTRY_ENABLED === "true",
        originKey: env.STRATOPS_ENTRY_ORIGIN_KEY || "",
        signingKey: env.STRATOPS_ENTRY_SIGNING_KEY || "",
        documentPath: env.STRATOPS_ENTRY_DOCUMENT || "",
        documentSource: env.STRATOPS_ENTRY_DOCUMENT_SOURCE ?? "file",
        documentBucketOwner: env.STRATOPS_ENTRY_S3_OWNER || "",
        sessionSeconds: Number(env.STRATOPS_ENTRY_SESSION_SECONDS ?? 28_800),
        mobileAllowed: env.STRATOPS_ENTRY_MOBILE_ALLOWED === "true",
    };
}

function cookieParts(req) {
    return (req.headers.cookie || "").split(";").map(part => part.trim());
}

function getCookie(req, name) {
    const prefix = name + "=";
    const matches = cookieParts(req).filter(part => part.startsWith(prefix));
    return matches.length === 1 ? matches[0].slice(prefix.length) : "";
}

function secureEqual(a, b) {
    return a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

export function mountStratOpsEntry(app, {
    settings = getSettings(process.env),
    clock = Date.now,
    consume,
    readS3Document,
} = {}) {
    const router = express.Router({ caseSensitive: true, strict: true });
    const documentSource = settings.documentSource ?? "file";
    const s3Configured = documentSource === "s3" && /^\d{12}$/.test(settings.documentBucketOwner || "");
    const localConfigured = documentSource === "file" && isAbsolute(settings.documentPath || "");
    const loadS3Document = s3Configured
        ? readS3Document ?? createS3EntryDocumentReader({ owner: settings.documentBucketOwner })
        : null;
    const ready = settings.enabled && keyPattern.test(settings.originKey) && keyPattern.test(settings.signingKey) &&
        settings.originKey !== settings.signingKey && (localConfigured || s3Configured) &&
        Number.isInteger(settings.sessionSeconds) && settings.sessionSeconds >= 300 && settings.sessionSeconds <= 86_400;
    let db;
    const consumeLaunch = consume ?? (async (nonce, expiration) => {
        db ||= createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY,
            { auth: { autoRefreshToken: false, persistSession: false } });
        const { data, error } = await db.rpc("stratops_consume_entry_launch", {
            p_nonce: nonce, p_expires: expiration,
        }).abortSignal(AbortSignal.timeout(3000));
        if (error) throw new Error("Entry nonce store unavailable");
        return data === true;
    });

    const now = () => Math.floor(clock() / 1000);
    const signature = (purpose, value) => createHmac("sha256", Buffer.from(settings.signingKey, "hex"))
        .update(`stratops-entry:v1:${purpose}:${value}`).digest("base64url");
    function issue(purpose, seconds) {
        const value = `${now() + seconds}.${randomBytes(24).toString("base64url")}`;
        return `${value}.${signature(purpose, value)}`;
    }
    function validate(purpose, value) {
        const match = tokenPattern.exec(value);
        if (!match) return null;
        const [, expiration, nonce, mac] = match;
        if (Number(expiration) <= now() || !secureEqual(mac, signature(purpose, `${expiration}.${nonce}`))) return null;
        return { nonce, expiration: Number(expiration) };
    }
    const isRestrictedMobile = req => !settings.mobileAllowed &&
        (req.get("sec-ch-ua-mobile") === "?1" || mobileAgent.test(req.get("user-agent") || ""));
    const backToMarketing = res => res.redirect(303, publicOrigin + "/");

    function requireEntryOrigin(req, res, next) {
        res.set({
            "Cache-Control": "private, no-store, max-age=0",
            "X-Content-Type-Options": "nosniff",
        });
        const key = req.get(originHeader) || "";
        if (!ready) return res.sendStatus(503);
        if (!keyPattern.test(key) || !secureEqual(key, settings.originKey)) return res.sendStatus(403);
        next();
    }

    function isMarketingLaunch(req) {
        const site = req.get("sec-fetch-site");
        const mode = req.get("sec-fetch-mode");
        return req.get("origin") === publicOrigin && (!site || site === "same-site") && (!mode || mode === "navigate");
    }
    function issueLaunch(res) {
        res.cookie(launchCookie, issue("launch", launchSeconds), { ...cookieOptions, maxAge: launchSeconds * 1000 });
    }
    async function exchangeLaunch(req, res, admitted, denied) {
        const token = validate("launch", getCookie(req, launchCookie));
        res.clearCookie(launchCookie, cookieOptions);
        if (!token || isRestrictedMobile(req)) return denied(res);
        try {
            if (!await consumeLaunch(token.nonce, token.expiration)) return denied(res);
        } catch {
            return res.sendStatus(503);
        }
        res.cookie(entryCookie, issue("session", settings.sessionSeconds),
            { ...cookieOptions, maxAge: settings.sessionSeconds * 1000 });
        return admitted(res);
    }

    async function sendDocument(res) {
        if (loadS3Document) {
            let bytes;
            try {
                bytes = await loadS3Document();
            } catch {
                return res.sendStatus(503);
            }
            // Write the buffer directly so Express cannot add its default ETag or turn a request into a 304.
            res.type("html").set("Content-Length", String(bytes.length));
            return res.end(res.req.method === "HEAD" ? undefined : bytes);
        }
        return res.sendFile(settings.documentPath, {
            acceptRanges: false, cacheControl: false, etag: false, lastModified: false,
        }, error => {
            if (error && !res.headersSent) res.sendStatus(503);
        });
    }
    // IIS writes the fixed Location after proxying. Giving ARR no upstream Location
    // keeps its host rewriting away from the public gateway redirect.
    const rootRedirect = (res, destination) => res.set("X-StratOps-Entry-Redirect", destination).status(303).end();
    const rootDenied = res => rootRedirect(res, "marketing");
    app.all(rootPath, requireEntryOrigin);
    app.post(rootPath, (req, res) => {
        if (!isMarketingLaunch(req)) return res.sendStatus(403);
        if (isRestrictedMobile(req)) return rootDenied(res);
        issueLaunch(res);
        return rootRedirect(res, "app");
    });
    app.get(rootPath, (req, res) => {
        if (isRestrictedMobile(req)) return rootDenied(res);
        if (req.method === "GET" && cookieParts(req).some(part => part.startsWith(launchCookie + "="))) {
            return exchangeLaunch(req, res, sendDocument, rootDenied);
        }
        return validate("session", getCookie(req, entryCookie)) ? sendDocument(res) : rootDenied(res);
    });
    app.all(rootPath, (_req, res) => res.set("Allow", "GET, HEAD, POST").sendStatus(405));

    // Retain the old endpoints for the staged marketing cutover and rollback.
    router.use(requireEntryOrigin);
    router.post("/launch", (req, res) => {
        if (!isMarketingLaunch(req)) return res.sendStatus(403);
        if (isRestrictedMobile(req)) return backToMarketing(res);
        issueLaunch(res);
        return res.redirect(303, exchangePath);
    });
    router.get("/exchange", (req, res) => {
        if (req.method !== "GET") return res.set("Allow", "GET").sendStatus(405);
        return exchangeLaunch(req, res, response => response.redirect(303, documentPath), backToMarketing);
    });
    router.get("/document", (req, res) => {
        if (isRestrictedMobile(req) || !validate("session", getCookie(req, entryCookie))) return backToMarketing(res);
        return sendDocument(res);
    });
    router.use((_req, res) => res.sendStatus(404));

    // IIS strips the public /api prefix; the prefixed alias supports direct proxying as well.
    app.use(["/stratops/entry", "/api/stratops/entry"], router);
    app.use((req, _res, next) => {
        const isEntryCookie = part => part.startsWith(entryCookie + "=") || part.startsWith(launchCookie + "=");
        const withoutEntryCookies = value => value.split(";").map(part => part.trim())
            .filter(part => !isEntryCookie(part)).join("; ");
        const hasEntryCookie = cookieParts(req).some(isEntryCookie);
        if (!(originHeader in req.headers) && !hasEntryCookie) return next();
        delete req.headers[originHeader];
        if (hasEntryCookie) {
            const cookie = withoutEntryCookies(req.headers.cookie);
            if (cookie) req.headers.cookie = cookie;
            else delete req.headers.cookie;
        }
        for (let i = req.rawHeaders.length - 2; i >= 0; i -= 2) {
            const name = req.rawHeaders[i].toLowerCase();
            if (name === originHeader) req.rawHeaders.splice(i, 2);
            else if (name === "cookie" && hasEntryCookie) {
                const cookie = withoutEntryCookies(req.rawHeaders[i + 1]);
                if (cookie) req.rawHeaders[i + 1] = cookie;
                else req.rawHeaders.splice(i, 2);
            }
        }
        next();
    });
}
