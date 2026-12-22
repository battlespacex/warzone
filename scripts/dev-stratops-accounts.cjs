"use strict";

const express = require("express");
const { portalOrigin } = require("../apps/shared/stratops-domains.json");

const loopbackHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);
const loopbackPeers = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const accountPaths = new Set(["/session", "/register", "/recover", "/verify", "/reset", "/login", "/logout"]);
const readinessPath = "/__stratops_dev_accounts";

function mountDevStratOpsAccounts(app, env = process.env, { allowAutoSession = false } = {}) {
    const target = URL.parse(env.STRATOPS_ACCOUNTS_DEV_API_URL || "");
    const key = env.STRATOPS_ACCOUNTS_DEV_ORIGIN_KEY || "";
    const configured = target && ["http:", "https:"].includes(target.protocol) &&
        loopbackHosts.has(target.hostname) && target.href === `${target.origin}/` && /^[a-f0-9]{64}$/.test(key);
    const fixture = env.STRATOPS_ACCOUNTS_DEV_FIXTURE === "true" && !env.STRATOPS_ACCOUNTS_DEV_API_URL
        && !env.STRATOPS_ACCOUNTS_DEV_ORIGIN_KEY ? require("./dev-stratops-membership-fixture.cjs") : null;
    const mode = fixture ? "fixture" : configured ? "loopback" : "unconfigured";
    app.get(readinessPath, (req, res) => {
        res.set("Cache-Control", "no-store");
        if (!loopbackPeers.has(req.socket.remoteAddress) || !loopbackHosts.has(req.hostname)) return res.sendStatus(403);
        res.set("X-StratOps-Dev-Accounts", mode).status(mode === "unconfigured" ? 503 : 204).end();
    });
    let fixtureRouter;
    const router = express.Router();
    router.use((req, res, next) => {
        res.set("Cache-Control", "no-store");
        const origin = URL.parse(req.get("Origin") || "");
        if (!loopbackPeers.has(req.socket.remoteAddress) || !origin || !loopbackHosts.has(origin.hostname) ||
            origin.origin !== `${req.protocol}://${req.get("Host")}`) return res.sendStatus(403);
        res.set("X-StratOps-Dev-Accounts", mode);
        if (req.method !== "POST") return res.set("Allow", "POST").sendStatus(405);
        if (!accountPaths.has(req.path)) return res.sendStatus(404);
        if (!configured && !fixture) return res.sendStatus(503);
        if (!req.is("application/json")) return res.sendStatus(415);
        next();
    });
    if (fixture) {
        router.use(async (req, res, next) => {
            try {
                const proxied = Object.keys(req.headers).some(name => name === "forwarded" || name === "via" || name.startsWith("x-forwarded-"));
                if (allowAutoSession && !proxied && env.STRATOPS_ACCOUNTS_DEV_AUTO_SESSION === "true" && req.path === "/session"
                    && fixture.respondWithDevelopmentSession(req, res)) return;
                fixtureRouter ??= fixture.createMembershipFixture();
                const handle = await fixtureRouter;
                req.headers.origin = portalOrigin;
                req.headers["x-stratops-account-origin"] = fixture.originKey;
                return handle(req, res, next);
            } catch {
                res.sendStatus(503);
            }
        });
    }
    router.use(express.json({ limit: "4kb" }));
    router.post("*", async (req, res) => {
        try {
            const upstream = await fetch(new URL(`/stratops/accounts${req.path}`, target), {
                method: "POST", redirect: "error", signal: AbortSignal.timeout(7000),
                headers: {
                    Origin: portalOrigin, "X-StratOps-Account-Origin": key,
                    Cookie: (req.get("Cookie") || "").split(/;\s*/)
                        .filter(cookie => cookie.startsWith("__Host-stratops-member=")).join("; "),
                    "Content-Type": "application/json",
                },
                body: JSON.stringify(req.body),
            });
            const cookies = upstream.headers.getSetCookie();
            if (cookies.length) res.set("Set-Cookie", cookies);
            const type = upstream.headers.get("Content-Type");
            if (type) res.set("Content-Type", type);
            res.status(upstream.status).send(await upstream.text());
        } catch {
            res.sendStatus(502);
        }
    });
    app.use("/api/stratops/accounts", router);
}

module.exports = { mountDevStratOpsAccounts, readinessPath };
