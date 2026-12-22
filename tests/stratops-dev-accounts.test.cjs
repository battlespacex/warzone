"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const { once } = require("node:events");
const { mountDevStratOpsAccounts } = require("../scripts/dev-stratops-accounts.cjs");

async function listen(t, app) {
    const server = app.listen(0, "127.0.0.1");
    t.after(() => server.close());
    await once(server, "listening");
    return `http://127.0.0.1:${server.address().port}`;
}

function post(base, action, headers = {}) {
    return fetch(`${base}/api/stratops/accounts/${action}`, {
        method: "POST", headers: { Origin: base, "Content-Type": "application/json", ...headers },
        body: JSON.stringify({ fixture: true }),
    });
}

test("only the local app development fixture creates an automatic non-admin session", async t => {
    const env = { STRATOPS_ACCOUNTS_DEV_FIXTURE: "true", STRATOPS_ACCOUNTS_DEV_AUTO_SESSION: "true" };
    const app = express();
    mountDevStratOpsAccounts(app, env, { allowAutoSession: true });
    const base = await listen(t, app);
    assert.equal((await post(base, "session", { Origin: "https://app.stratops.space" })).status, 403);
    assert.equal((await (await post(base, "session", { "X-Forwarded-For": "192.0.2.1" })).json()).member, null);
    const response = await post(base, "session");
    const { member } = await response.json();
    assert.deepEqual(Object.keys(member).sort(), ["developmentFixture", "expiresAt", "name"]);
    assert.equal(member.developmentFixture, true);
    const cookie = response.headers.get("Set-Cookie").split(";")[0];
    assert.deepEqual((await (await post(base, "session", { Cookie: cookie })).json()).member, member);
    const marketing = express();
    mountDevStratOpsAccounts(marketing, env);
    assert.equal((await (await post(await listen(t, marketing), "session")).json()).member, null);
});

test("the development membership proxy forwards only local account requests and the member cookie", async t => {
    const upstream = express();
    const key = "a".repeat(64);
    let requests = 0;
    upstream.post("/stratops/accounts/login", express.json(), (req, res) => {
        requests += 1;
        assert.equal(req.get("X-StratOps-Account-Origin"), key);
        assert.equal(req.get("Origin"), "https://app.stratops.space");
        assert.equal(req.get("Cookie"), "__Host-stratops-member=fixture");
        assert.deepEqual(req.body, { fixture: true });
        res.set("Set-Cookie", "__Host-stratops-member=new; Path=/; HttpOnly; Secure; SameSite=Strict");
        res.json({ name: "Local fixture" });
    });
    const dev = express();
    mountDevStratOpsAccounts(dev, {
        STRATOPS_ACCOUNTS_DEV_API_URL: await listen(t, upstream),
        STRATOPS_ACCOUNTS_DEV_ORIGIN_KEY: key,
    });
    const base = await listen(t, dev);
    const readiness = await fetch(base + "/__stratops_dev_accounts");
    assert.equal(readiness.status, 204);
    assert.equal(readiness.headers.get("X-StratOps-Dev-Accounts"), "loopback");
    assert.equal((await post(base, "login", { Origin: "https://stratops.space" })).status, 403);
    assert.equal((await post(base, "unknown")).status, 404);
    const login = await post(base, "login", {
        Cookie: "legacy=private; __Host-stratops-member=fixture",
        "X-StratOps-Account-Origin": "viewer-value",
    });
    assert.equal(login.status, 200);
    assert.equal(login.headers.get("X-StratOps-Dev-Accounts"), "loopback");
    assert.equal(login.headers.get("Cache-Control"), "no-store");
    assert.match(login.headers.get("Set-Cookie"), /^__Host-stratops-member=new;/);
    assert.deepEqual(await login.json(), { name: "Local fixture" });
    assert.equal(requests, 1);
});

test("unconfigured and non-loopback account API destinations fail closed in development", async t => {
    for (const url of [undefined, "https://app.stratops.space", "http://127.0.0.1:8080/private"]) {
        const dev = express();
        mountDevStratOpsAccounts(dev, {
            STRATOPS_ACCOUNTS_DEV_API_URL: url,
            STRATOPS_ACCOUNTS_DEV_ORIGIN_KEY: "a".repeat(64),
        });
        dev.use((_req, res) => res.sendStatus(418));
        const base = await listen(t, dev);
        const response = await post(base, "register");
        assert.equal(response.status, 503);
        assert.equal(response.headers.get("X-StratOps-Dev-Accounts"), "unconfigured");
        assert.equal((await fetch(base + "/__stratops_dev_accounts")).status, 503);
    }
});

test("opt-in loopback fixture uses the membership API for verification, sign-in and recovery without sending mail", async t => {
    const messages = t.mock.method(console, "info", () => {});
    const dev = express();
    mountDevStratOpsAccounts(dev, { STRATOPS_ACCOUNTS_DEV_FIXTURE: "true" });
    const base = await listen(t, dev);
    const request = (action, body, cookie) => fetch(`${base}/api/stratops/accounts/${action}`, {
        method: "POST", headers: { Origin: base, "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) },
        body: JSON.stringify(body),
    });
    const email = "inline-membership@example.test";
    const password = "disposable local password";
    const registration = { email, name: "Inline fixture", consent: true };
    assert.equal((await request("register", { ...registration, email: "real@example.com" })).status, 202);
    assert.equal(messages.mock.callCount(), 0);
    const accepted = await request("register", registration);
    assert.equal(accepted.status, 202);
    assert.equal(accepted.headers.get("X-StratOps-Dev-Accounts"), "fixture");
    const verifyLink = messages.mock.calls[0].arguments[0];
    const verify = verifyLink.split("#stratops-account-verify=")[1];
    assert.match(verify, /^[A-Za-z0-9_-]{43}$/);
    assert.equal((await request("login", { email, password })).status, 401);
    assert.equal((await request("verify", { token: verify, password })).status, 204);
    assert.equal((await request("verify", { token: verify, password })).status, 400);
    const login = await request("login", { email, password });
    const loginMember = await login.json();
    assert.equal(loginMember.name, "Inline fixture");
    assert.ok(Date.parse(loginMember.expiresAt) > Date.now());
    const cookie = login.headers.get("Set-Cookie").split(";")[0];
    const { member } = await (await request("session", {}, cookie)).json();
    assert.equal(member.name, "Inline fixture");
    assert.ok(Date.parse(member.expiresAt) > Date.now());
    assert.equal((await request("recover", { email })).status, 202);
    const resetLink = messages.mock.calls[1].arguments[0];
    const reset = resetLink.split("#stratops-account-reset=")[1];
    const newPassword = "new disposable local password";
    assert.equal((await request("reset", { token: reset, password: newPassword })).status, 204);
    assert.deepEqual(await (await request("session", {}, cookie)).json(), { member: null });
    assert.equal((await request("login", { email, password })).status, 401);
    assert.equal((await request("login", { email, password: newPassword })).status, 200);
});
