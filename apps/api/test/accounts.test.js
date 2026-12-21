import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import express from "express";
import { mountAccounts, navalHistoryMemberToken } from "../src/routes.accounts.js";

const marketing = "https://stratops.space";
const portal = "https://app.stratops.space";
const originKey = "a".repeat(64);
const hash = (value) => createHash("sha256").update(value).digest("hex");

test("verification in a marketing tab restores app membership and updates guest UI without onboarding again", async () => {
    const script = readFileSync(new URL("../../../dev/assets/js/stratops-account.js", import.meta.url), "utf8")
        .replace(/^import .*;\r?\n/gm, "").replace("export function bindStratOpsAccount", "function bindStratOpsAccount");
    const css = readFileSync(new URL("../../../dev/assets/css/warzone-components.css", import.meta.url), "utf8");
    assert.match(css, /\.wz-layer-guest-notice\[hidden\]\s*\{\s*display:\s*none/);
    const expiresAt = new Date(Date.now() + 600_000).toISOString();
    const verified = { name: "Fixture", expiresAt };
    let session = null;
    const calls = [];
    const node = () => Object.assign(new EventTarget(), {
        dataset: {}, value: "", validity: { valid: true }, checked: false,
        attributes: new Set(),
        closest() { return this; },
        setAttribute(key) { this.attributes.add(key); },
        removeAttribute(key) { this.attributes.delete(key); },
        hasAttribute(key) { return this.attributes.has(key); },
        toggleAttribute() {}, focus() {},
        classList: { add() {}, contains: () => true, toggle() {} },
    });
    function page(origin, link = "") {
        const entry = origin === portal ? node() : null;
        const panel = Object.assign(node(), { showModal() { this.open = true; } });
        const form = node();
        const fields = Object.fromEntries(["email", "password", "name", "consent"].map(key => [key, node()]));
        form.elements = { namedItem: key => fields[key] };
        form.querySelector = () => null;
        const submit = Object.assign(node(), { querySelector: () => null });
        const notice = node(), header = node(), status = node(), label = node(), continuation = node(), close = node();
        const acknowledgement = node();
        panel.querySelector = key => ({
            "[data-account-form]": form, "[data-account-submit]": submit, "[data-account-status]": status,
            "[data-account-title]": node(), "[data-account-continue]": entry ? null : continuation, "[data-account-close]": close,
        })[key] || null;
        panel.querySelectorAll = () => [];
        if (entry) {
            entry.querySelector = key => ({
                "[data-stratops-entry-account]": panel, "#wz-intro-accept-label": label,
                "#wz-intro-tab-signin": { id: "signin" }, "#intro-disclaimer-check": acknowledgement,
            })[key] || null;
        }
        const window = new EventTarget(), document = new EventTarget();
        Object.assign(document, {
            body: node(), querySelector: () => panel,
            querySelectorAll: key => key === "[data-stratops-guest-notice]" ? [notice] : [],
            getElementById: () => ({ querySelector: () => header }),
        });
        const location = { origin, hostname: new URL(origin).hostname, hash: link, pathname: "/", search: "" };
        let expire;
        let managementClosed = 0;
        runInNewContext(script + "\nbindStratOpsAccount({ entry, enterAfterSignIn, closeManagement });", {
            domains: { publicOrigin: marketing, portalOrigin: portal }, process, entry, window, document,
            enterAfterSignIn: () => assert.fail("Session restoration must not skip onboarding"), location,
            closeManagement: () => { managementClosed++; },
            history: { replaceState() { location.hash = ""; } }, Event, AbortSignal, TextEncoder,
            FormData: function () { return [["password", fields.password.value]]; },
            setTimeout(callback) { expire = callback; return 1; }, clearTimeout() {},
            async fetch(url, options) {
                assert.equal(new URL(url).origin, portal);
                assert.equal(options.credentials, "include");
                const action = url.split("/").at(-1);
                calls.push(action);
                if (action === "register") return new Response(null, { status: 202 });
                if (action === "verify") {
                    assert.equal(JSON.parse(options.body).establishSession, true);
                    session = verified;
                }
                return Response.json(action === "verify" ? verified : { member: session });
            },
        });
        return { window, form, fields, notice, header, label, continuation, status, location, panel,
            expire: () => expire(), managementClosed: () => managementClosed };
    }
    const settle = () => new Promise(setImmediate);
    const existingApp = page(portal);
    await settle();
    assert.equal(existingApp.notice.hidden, false);
    const register = node();
    register.dataset.openStratopsAccount = "register";
    existingApp.window.__openStratOpsAccount(register);
    existingApp.form.dispatchEvent(new Event("submit", { cancelable: true }));
    await settle();
    assert.match(existingApp.status.textContent, /check your inbox/i);
    const emailTab = page(marketing, "#stratops-account-verify=" + "x".repeat(43));
    assert.equal(emailTab.location.hash, "");
    emailTab.fields.password.value = "fixture password only";
    emailTab.form.dispatchEvent(new Event("submit", { cancelable: true }));
    await settle();
    assert.match(emailTab.status.textContent, /Account verified/);
    assert.equal(emailTab.continuation.hidden, false);
    existingApp.window.dispatchEvent(new Event("focus"));
    await settle();
    assert.equal(existingApp.notice.hidden, true);
    assert.equal(existingApp.header.textContent, "My Account");
    assert.equal(existingApp.label.textContent, "Continue to StratOps");
    assert.equal(existingApp.managementClosed(), 1);
    const returning = page(portal);
    await settle();
    assert.equal(returning.form.hidden, true);
    assert.equal(returning.notice.hidden, true);
    session = null;
    returning.expire();
    await settle();
    assert.equal(returning.notice.hidden, false);
    assert.equal(returning.header.textContent, "Sign In");
    assert.equal(calls.filter(action => action === "verify").length, 1);
    assert.ok(calls.every(action => ["register", "verify", "session"].includes(action)));
});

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
    assert.deepEqual(await login.json(), {
        name: "Example member", expiresAt: new Date(1_000_000 + 7 * 86_400_000).toISOString(),
    });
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

test("single-use verification from marketing or app establishes a portal session without a login", async (t) => {
    const expiresAt = "2026-12-28T00:00:00.000Z";
    let challenge, session;
    const { request, delivered } = await fixture(t, (name, args) => {
        if (name === "stratops_member_request") {
            challenge = args.p_digest;
            return true;
        }
        if (name === "stratops_member_verify_session") {
            if (challenge !== args.p_digest) return null;
            challenge = null;
            session = args.p_session;
            return { name: "Verified member", expiresAt };
        }
        if (name === "stratops_member_session") {
            if (!session || session !== args.p_session) return null;
            if (args.p_logout) { session = null; return null; }
            return { name: "Verified member", expiresAt };
        }
        assert.fail("Verification should not call login or a second redeem");
    });
    for (const origin of [marketing, portal]) {
        assert.equal((await request("/register", { email: "new@example.test", name: "Verified member", consent: true }, { origin })).status, 202);
        const body = { token: delivered.at(-1).token, password: "sample fixture password", establishSession: true };
        const verification = await request("/verify", body, { origin: marketing });
        assert.equal(verification.status, 200);
        assert.deepEqual(await verification.json(), { name: "Verified member", expiresAt });
        const header = verification.headers.get("set-cookie");
        assert.match(header, /HttpOnly; Secure; SameSite=Strict/i);
        assert.doesNotMatch(header, /Domain=/i);
        const cookie = header.split(";")[0];
        assert.equal(hash(cookie.split("=")[1]), session);
        assert.deepEqual(await (await request("/session", {}, { origin: portal, cookie })).json(), {
            member: { name: "Verified member", expiresAt },
        });
        assert.equal((await request("/verify", body, { origin: marketing })).status, 400);
        assert.equal((await request("/logout", {}, { origin: portal, cookie })).status, 204);
        assert.deepEqual(await (await request("/session", {}, { origin: portal, cookie })).json(), { member: null });
    }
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
