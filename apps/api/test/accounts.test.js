import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import express from "express";
import { mountAccounts, navalHistoryMemberToken } from "../src/routes.accounts.js";

const marketing = "https://stratops.space";
const portal = "https://app.stratops.space";
const originKey = "a".repeat(64);
const hash = (value) => createHash("sha256").update(value).digest("hex");

async function fixture(t, rpc, options = {}) {
    const app = express();
    const delivered = [];
    mountAccounts(app, {
        settings: { enabled: true, originKey, mail: { mailReady: true } },
        clock: () => 1_000_000,
        getDb: () => ({ rpc: (name, args) => ({ abortSignal: async () => ({ data: await rpc(name, args) }) }) }),
        send: async (message) => { delivered.push(message); },
        ...options,
    });
    app.get("/events/fixture", (req, res) => res.json({
        cookie: req.get("Cookie"),
        hasOriginKey: Boolean(req.get("X-StratOps-Account-Origin")),
        rawAccountHeaders: req.rawHeaders.some((header) => /x-stratops-account-origin|__Host-stratops-member/i.test(header)),
    }));
    const server = app.listen(0, "127.0.0.1");
    t.after(() => server.close());
    await new Promise((resolve, reject) => server.once("listening", resolve).once("error", reject));
    const base = `http://127.0.0.1:${server.address().port}`;
    return {
        delivered,
        request: (path, body, { origin = marketing, key = originKey, cookie = "",
            prefix = "/api/stratops/accounts", method = "POST", ...headers } = {}) =>
            fetch(base + prefix + path, {
                headers: {
                    "X-StratOps-Account-Origin": key, ...(origin && { Origin: origin }),
                    ...(cookie && { Cookie: cookie }), ...headers,
                    ...(method === "POST" && { "Content-Type": "application/json" }),
                },
                method,
                ...(method === "POST" && { body: JSON.stringify(body ?? {}) }),
            }),
    };
}

test("the account route rejects direct access and legacy origins before storage", async (t) => {
    const { request } = await fixture(t, () => assert.fail("unauthorized storage access"));
    assert.equal((await request("/session", null, { key: "" })).status, 403);
    const foreign = await request("/session", null, { origin: "https://battlespacex.com" });
    assert.equal(foreign.status, 403);
    assert.equal(foreign.headers.get("access-control-allow-origin"), null);
    assert.equal((await request("/logout", {}, { origin: "" })).status, 403);
    assert.equal((await request("/session", null, { method: "GET", origin: "", "Sec-Fetch-Site": "same-origin" })).status, 403);
    const legacy = await request("/session", null, { origin: portal, cookie: "legacy=session" });
    assert.deepEqual(await legacy.json(), { member: null });
    assert.equal(legacy.headers.get("cache-control"), "no-store");
});

test("the CloudFront path and IIS-stripped path share uncached POST and OPTIONS handling", async (t) => {
    const { request } = await fixture(t, () => assert.fail("cookie-free routing accessed storage"));
    for (const prefix of ["/api/stratops/accounts", "/stratops/accounts"]) {
        for (const origin of [marketing, portal]) {
            const response = await request("/session", {}, { prefix, origin });
            assert.equal(response.status, 200);
            assert.deepEqual(await response.json(), { member: null });
            assert.equal(response.headers.get("cache-control"), "no-store");
            const preflight = await request("/session", null, {
                prefix, origin, method: "OPTIONS",
                "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "Content-Type",
            });
            assert.equal(preflight.status, 204);
            assert.equal(preflight.headers.get("access-control-allow-origin"), origin);
            assert.equal(preflight.headers.get("access-control-allow-credentials"), "true");
            assert.equal(preflight.headers.get("access-control-allow-methods"), "POST");
            assert.equal(preflight.headers.get("access-control-max-age"), "0");
            assert.equal(preflight.headers.get("cache-control"), "no-store");
        }
        assert.equal((await request("/session", null, { prefix, method: "GET" })).status, 405);
        assert.equal((await request("/session", null, { prefix, key: "" })).status, 403);
        assert.equal((await request("/session", null, { prefix, key: "b".repeat(64) })).status, 403);
    }
});

test("shared origin credentials are removed from unrelated API requests without removing legacy cookies", async (t) => {
    const { request } = await fixture(t, () => assert.fail("unrelated route accessed account storage"));
    const response = await request("/events/fixture", null, {
        prefix: "", method: "GET", cookie: "legacy=first; __Host-stratops-member=fixture; other=second",
    });
    assert.deepEqual(await response.json(), {
        cookie: "legacy=first; other=second", hasOriginKey: false, rawAccountHeaders: false,
    });
});

test("only the private naval history paths receive the verified-origin membership token", async (t) => {
    for (const [name, value] of Object.entries({ STRATOPS_ACCOUNTS_ENABLED: "true", STRATOPS_ACCOUNTS_ORIGIN_KEY: originKey })) {
        const prior = process.env[name];
        process.env[name] = value;
        t.after(() => { if (prior === undefined) delete process.env[name]; else process.env[name] = prior; });
    }
    const app = express();
    mountAccounts(app);
    app.use((req, res) => res.json({
        hasToken: Boolean(navalHistoryMemberToken(req)),
        hasCookie: Boolean(req.get("Cookie")),
        hasKey: Boolean(req.get("X-StratOps-Account-Origin")),
    }));
    const server = app.listen(0, "127.0.0.1");
    t.after(() => server.close());
    await new Promise((resolve, reject) => server.once("listening", resolve).once("error", reject));
    const base = `http://127.0.0.1:${server.address().port}`;
    const read = (path, key = originKey) => fetch(base + path, { headers: {
        Cookie: "__Host-stratops-member=" + "x".repeat(43), "X-StratOps-Account-Origin": key,
    } }).then(response => response.json());
    for (const path of ["/events/naval/history", "/api/events/naval/history/example/positions"]) {
        assert.deepEqual(await read(path), { hasToken: true, hasCookie: false, hasKey: false });
        assert.deepEqual(await read(path, "wrong"), { hasToken: false, hasCookie: false, hasKey: false });
    }
    assert.deepEqual(await read("/events"), { hasToken: false, hasCookie: false, hasKey: false });
});

test("registration, verification, login, logout and recovery stay inside the StratOps identity", async (t) => {
    const calls = [];
    const tokens = new Map();
    let password;
    let session;
    const { request, delivered } = await fixture(t, (name, args) => {
        calls.push({ name, args });
        switch (name) {
            case "stratops_member_request":
                tokens.set(args.p_purpose, args.p_digest);
                return true;
            case "stratops_member_redeem":
                if (tokens.get(args.p_purpose) !== args.p_digest) return false;
                tokens.delete(args.p_purpose);
                password = args.p_password;
                session = null;
                return true;
            case "stratops_member_login":
                if (!password || password !== args.p_password) return null;
                session = args.p_session;
                return { name: "Example member", email: "private@example.test" };
            case "stratops_member_session":
                if (session !== args.p_session) return null;
                if (args.p_logout) { session = null; return null; }
                return { name: "Example member", email: "private@example.test" };
            default: assert.fail("unexpected RPC");
        }
    });
    const email = " MEMBER@example.test ";
    const initialPassword = "sample passphrase one";
    assert.equal((await request("/register", { email, name: "Example member" })).status, 400);
    assert.equal((await request("/register", { email, name: "Example member", consent: true })).status, 202);
    const registration = delivered[0];
    assert.equal(registration.email, "member@example.test");
    assert.equal(calls[0].args.p_digest, hash(registration.token));
    assert.equal(calls[0].args.p_password, undefined);
    assert.equal((await request("/login", { email, password: initialPassword })).status, 401);
    assert.equal((await request("/verify", { token: registration.token, password: initialPassword })).status, 204);
    assert.equal((await request("/verify", { token: registration.token, password: initialPassword })).status, 400);
    const login = await request("/login", { email, password: initialPassword });
    assert.deepEqual(await login.json(), { name: "Example member" });
    const cookie = login.headers.get("set-cookie");
    assert.match(cookie, /^__Host-stratops-member=[A-Za-z0-9_-]{43};/);
    assert.match(cookie, /Path=\/;.*HttpOnly; Secure; SameSite=Strict/);
    assert.doesNotMatch(cookie, /Domain=/i);
    const pair = cookie.split(";")[0];
    const fromApp = await request("/session", null, { origin: portal, cookie: pair });
    assert.equal(fromApp.headers.get("access-control-allow-origin"), portal);
    assert.equal(fromApp.headers.get("access-control-allow-credentials"), "true");
    assert.deepEqual(await fromApp.json(), { member: { name: "Example member" } });
    assert.equal((await request("/recover", { email }, { origin: portal })).status, 202);
    assert.equal((await request("/reset", { token: delivered[1].token, password: "sample passphrase two" })).status, 204);
    assert.deepEqual(await (await request("/session", null, { cookie: pair })).json(), { member: null });
    const secondLogin = await request("/login", { email, password: "sample passphrase two" }, { origin: portal });
    const secondPair = secondLogin.headers.get("set-cookie").split(";")[0];
    const logout = await request("/logout", {}, { cookie: secondPair });
    assert.equal(logout.status, 204);
    assert.match(logout.headers.get("set-cookie"), /^__Host-stratops-member=;/);
    assert.deepEqual(await (await request("/session", null, { cookie: secondPair })).json(), { member: null });
});

test("exhausted mail reservations and unknown addresses return a generic response", async (t) => {
    let attempts = 0;
    const { request, delivered } = await fixture(t, () => { attempts++; return false; });
    assert.equal((await request("/recover", { email: "nobody@example.test" })).status, 202);
    assert.equal(attempts, 1);
    assert.equal(delivered.length, 0);
});

test("repeated login attempts for one email are bounded before another password check", async (t) => {
    let attempts = 0;
    const { request } = await fixture(t, () => { attempts++; return null; });
    const login = { email: "test@example.test", password: "sample passphrase one" };
    assert.equal((await request("/login", { ...login, password: "🧪".repeat(19) })).status, 400);
    for (let count = 0; count < 5; count++) assert.equal((await request("/login", login)).status, 401);
    assert.equal((await request("/login", login)).status, 429);
    assert.equal(attempts, 5);
});
