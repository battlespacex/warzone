"use strict";

// Loopback-only HTTPS preview for manual browser testing of the release builds.
const { createHash, randomBytes, X509Certificate } = require("node:crypto");
const { readFileSync, existsSync } = require("node:fs");
const https = require("node:https");
const { resolve, join } = require("node:path");
const { runInNewContext } = require("node:vm");
const express = require("express");
const selfsigned = require("selfsigned");
const domains = require("../apps/shared/stratops-domains.json");

async function main() {
    const root = resolve(process.argv[2] || ".");
    const portalDirectory = join(root, "production");
    const marketingDirectory = join(root, "public-site");
    const portalDocument = join(portalDirectory, "pages", "index.html");
    if (!existsSync(portalDocument) || !existsSync(join(marketingDirectory, "pages", "index.html"))) {
        throw new Error("Build both sites first. Pass their common output parent directory as the argument.");
    }

    const { mountStratOpsEntry } = await import("../apps/api/src/routes.stratops-entry.js");
    const edgeCode = readFileSync(join(__dirname, "../docs/04-development/stratops-entry-cloudfront.js"), "utf8");
    const edge = runInNewContext(edgeCode + "\nhandler");
    const rootCode = readFileSync(join(__dirname, "../deploy/stratops-app-root.js"), "utf8");
    const rootEdge = runInNewContext(rootCode + "\nhandler");
    const marketingCode = readFileSync(join(__dirname, "../deploy/cloudfront-marketing-rewrites.example.js"), "utf8");
    const marketingEdge = runInNewContext(marketingCode + "\nhandler");
    const app = express();
    const marketingHost = new URL(domains.publicOrigin).hostname;
    const portalHost = new URL(domains.portalOrigin).hostname;
    const originKey = randomBytes(32).toString("hex");
    const consumed = new Map();
    const portalAssets = express.static(portalDirectory, { index: false });
    function replyAtEdge(res, response) {
        for (const [name, header] of Object.entries(response.headers || {})) res.set(name, header.value);
        return res.sendStatus(response.statusCode);
    }

    app.use((req, res, next) => {
        if (req.hostname === portalHost) {
            // Approximate CloudFront's viewer request function and origin header injection.
            const url = new URL(req.originalUrl, domains.portalOrigin);
            const cookies = Object.fromEntries((req.get("cookie") || "").split(";")
                .map(item => item.trim().split("=")).filter(item => item.length === 2)
                .map(([name, value]) => [name, { value }]));
            if (req.path === "/api/stratops-entry-root") return res.sendStatus(404);
            if (req.path.startsWith("/api/")) {
                req.headers["x-stratops-entry-origin"] = originKey;
                return next();
            }
            const querystring = Object.fromEntries([...new Set(url.searchParams.keys())].map(name => {
                const values = url.searchParams.getAll(name).map(value => ({ value: encodeURIComponent(value) }));
                return [encodeURIComponent(name), values.length > 1 ? { value: values[0].value, multiValue: values } : values[0]];
            }));
            const event = { request: { uri: req.path, method: req.method, headers: { host: { value: portalHost } }, cookies, querystring } };
            if (req.path === "/") {
                const response = rootEdge(event);
                if (response.statusCode) return replyAtEdge(res, response);
                req.url = response.uri + url.search;
                req.headers["x-stratops-entry-origin"] = originKey;
                // Model the scoped IIS response-header rules, with no upstream Location for ARR.
                const end = res.end;
                res.end = function (...args) {
                    const marker = res.getHeader("X-StratOps-Entry-Redirect");
                    if (marker === "app" || marker === "marketing") {
                        res.setHeader("Location", (marker === "app" ? domains.portalOrigin : domains.publicOrigin) + "/");
                        res.removeHeader("X-StratOps-Entry-Redirect");
                    }
                    return end.apply(this, args);
                };
                return next();
            }
            const response = edge(event);
            if (response.statusCode) return replyAtEdge(res, response);
            if (req.path === "/poster" || req.path === "/poster/") req.url = "/poster/index.html";
            return portalAssets(req, res, next);
        }
        if (req.hostname !== marketingHost) return res.sendStatus(404);
        const response = marketingEdge({ request: { uri: req.path, headers: { host: { value: marketingHost } } } });
        if (response.statusCode) return replyAtEdge(res, response);
        return marketing(req, res, next);
    });

    const marketing = express();
    marketing.use(express.static(marketingDirectory, { index: false, redirect: false }));
    marketing.get("/", (_req, res) => res.sendFile(join(marketingDirectory, "pages", "index.html")));
    for (const page of ["advantage", "capabilities", "intelligence", "about", "partners", "contact"]) {
        marketing.get(`/${page}`, (_req, res) => res.sendFile(join(marketingDirectory, "pages", `${page}.html`)));
    }
    mountStratOpsEntry(app, {
        settings: {
            enabled: true, originKey, signingKey: randomBytes(32).toString("hex"),
            documentPath: portalDocument, sessionSeconds: 300, mobileAllowed: false,
        },
        consume(nonce, expiration) {
            const now = Math.floor(Date.now() / 1000);
            for (const [used, expires] of consumed) if (expires <= now) consumed.delete(used);
            if (consumed.has(nonce) || consumed.size >= 240) return false;
            consumed.set(nonce, expiration);
            return true;
        },
    });

    const certificate = await selfsigned.generate([{ name: "commonName", value: marketingHost }], {
        keySize: 2048,
        extensions: [{ name: "subjectAltName", altNames: [marketingHost, portalHost].map(value => ({ type: 2, value })) }],
    });
    const publicKey = new X509Certificate(certificate.cert).publicKey.export({ type: "spki", format: "der" });
    const fingerprint = createHash("sha256").update(publicKey).digest("base64");
    https.createServer({ key: certificate.private, cert: certificate.cert }, app).listen(443, "127.0.0.1", () => {
        console.log(`Loopback HTTPS ready. Use a fresh Chrome or Edge profile with these browser arguments:
--no-proxy-server "--host-resolver-rules=MAP ${marketingHost} 127.0.0.1, MAP ${portalHost} 127.0.0.1" --ignore-certificate-errors-spki-list=${fingerprint}
Then navigate to ${domains.publicOrigin}/. Stop the preview with Ctrl+C.`);
    });
}

main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
});
