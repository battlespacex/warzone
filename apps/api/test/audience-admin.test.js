import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import express from "express";
import { mountAudienceAdmin } from "../src/routes.audience-admin.js";
import { sendStratOpsMail } from "../src/stratops-mail.js";

const origin = "https://app.stratops.space";
const originKey = "a".repeat(64);
const token = "b".repeat(43);
const cookie = `__Host-stratops-member=${token}`;
const session = createHash("sha256").update(token).digest("hex");
const id = "10000000-0000-0000-0000-000000000001";
const content = { template: "briefing", subject: "Briefing", heading: "Research",
    intro: "Overview", body: "<script>alert(1)</script>", cta: "Read", url: "https://stratops.space/about/", hero: 1 };

test("pending campaigns show delivery controls only when the API enables campaigns", () => {
    const source = readFileSync(new URL("../src/audience-admin/admin.js", import.meta.url), "utf8");
    const render = source.slice(source.indexOf("function renderDirectory("), source.indexOf("async function deliverBatch("));
    const actions = [];
    const context = {
        $: () => ({ replaceChildren() {} }), add: () => ({}), cell: () => ({}), timestamp: () => "",
        view: "campaign", headings: { campaign: [] }, offset: 0, templates: { campaigns: false },
        actionButton: (_parent, label) => actions.push(label),
    };
    const show = runInNewContext(render + "\nrenderDirectory", context);
    const pending = [{ state: "pending", outcomes: { pending: 1 } }];
    show(pending);
    assert.deepEqual(actions, []);
    context.templates = { campaigns: true };
    show(pending);
    assert.deepEqual(actions, ["Deliver up to 10"]);
});

test("directory controls reflect membership status and retain subscriber suppression", () => {
    const source = readFileSync(new URL("../src/audience-admin/admin.js", import.meta.url), "utf8");
    const render = source.slice(source.indexOf("function renderDirectory("), source.indexOf("async function deliverBatch("));
    const cells = [];
    const actions = [];
    const context = {
        $: () => ({ replaceChildren() {} }), add: () => ({}), cell: (_row, value) => cells.push(value), timestamp: () => "",
        view: "members", headings: { members: [], subscribers: [] }, offset: 0,
        directoryAction: (_parent, _record, action) => actions.push(action),
    };
    const show = runInNewContext(render + "\nrenderDirectory", context);
    show([{ suspended_at: "today" }, { verified_at: "today", session_expires_at: "tomorrow" },
        { administrator: true, verified_at: "today", suspended_at: "today" }]);
    assert.ok(cells.includes("Suspended (Administrator)"));
    assert.deepEqual(actions, ["reactivate", "disable", "revoke_session"]);
    actions.length = 0;
    context.view = "subscribers";
    show([{ status: "active" }, { status: "suppressed" }]);
    assert.deepEqual(actions, ["suppress"]);
});

async function fixture(t, respond = () => ({ authorized: true }), options = {}) {
    const app = express();
    const calls = [];
    const mail = [];
    mountAudienceAdmin(app, {
        settings: { enabled: true, originKey, campaignsEnabled: true, testRecipient: "test@example.test",
            mail: { mailReady: true, secret: Buffer.alloc(32), senderIdentity: "Fixture", mailingAddress: "Authorized test address" } },
        getDb: () => ({ rpc: (name, { p_session, p_action, p_data }) => ({
            abortSignal: async () => {
                calls.push(p_action);
                assert.equal(name, "stratops_audience_admin");
                assert.equal(p_session, session);
                return { data: await respond(p_action, p_data) };
            },
        }) }),
        send: async (message) => { mail.push(message); },
        ...options,
    });
    const server = app.listen(0, "127.0.0.1");
    t.after(() => server.close());
    await new Promise((resolve, reject) => server.once("listening", resolve).once("error", reject));
    const base = `http://127.0.0.1:${server.address().port}/api/stratops/audience-admin`;
    return {
        calls, mail,
        request: (body, headers = {}, path = body ? "/action" : "/") => fetch(base + path, {
            redirect: "manual",
            headers: { Cookie: cookie, Origin: origin, "X-StratOps-Account-Origin": originKey,
                ...(body && { "Content-Type": "application/json" }), ...headers },
            ...(body && { method: "POST", body: JSON.stringify(body) }),
        }),
    };
}

test("guest, direct origin, cross-origin POST and ordinary member cannot read admin data or assets", async (t) => {
    const { request, calls, mail } = await fixture(t, () => null);
    assert.equal((await request(null, { Cookie: "" })).status, 401);
    assert.equal((await request(null, { "X-StratOps-Account-Origin": "" })).status, 403);
    const crossOrigin = await request({ action: "members" }, { Origin: "https://stratops.space" });
    assert.equal(crossOrigin.status, 403);
    assert.equal(crossOrigin.headers.get("access-control-allow-origin"), null);
    assert.deepEqual(calls, []);
    assert.equal((await request(null)).status, 403);
    assert.equal((await request(null, {}, "/admin.js")).status, 403);
    assert.equal((await request(null, {}, "/admin.css")).status, 403);
    for (const action of ["overview", "members", "subscribers", "audit", "campaign", "preview", "review", "disable",
        "reactivate", "revoke_session", "suppress", "reserve", "test_send"]) {
        assert.equal((await request({ action, content, id, confirm: true })).status, 403, action);
    }
    assert.deepEqual(mail, []);
});

test("authorized dashboard, scoped member/subscriber queries and sanitized previews stay uncached", async (t) => {
    const { request } = await fixture(t, (action, data) => {
        if (["members", "subscribers"].includes(action)) {
            assert.deepEqual(data, { search: "fixture", filter: "active", offset: 25 });
            return [{ id }];
        }
        return { authorized: true };
    });
    const dashboard = await request(null);
    assert.equal(dashboard.status, 200);
    assert.match(dashboard.headers.get("cache-control"), /no-store/);
    assert.match(dashboard.headers.get("content-security-policy"), /frame-ancestors 'none'/);
    const canonical = await request(null, {}, "");
    assert.equal(canonical.status, 302);
    assert.equal(canonical.headers.get("location"), "/api/stratops/audience-admin/");
    for (const asset of ["/admin.js", "/admin.css"]) {
        const response = await request(null, {}, asset);
        assert.equal(response.status, 200);
        assert.match(response.headers.get("cache-control"), /no-store/);
    }
    for (const action of ["members", "subscribers"]) {
        assert.deepEqual(await (await request({ action, search: " fixture ", filter: "active", offset: 25 })).json(), [{ id }]);
    }
    const templates = await (await request({ action: "templates" })).json();
    assert.equal(templates.templates.length, 6);
    assert.equal(templates.templates.filter((entry) => entry.campaign).length, 3);
    const preview = await (await request({ action: "preview", content })).json();
    assert.match(preview.html, /&lt;script&gt;/);
    assert.match(preview.html, /header-1.jpg/);
    assert.doesNotMatch(preview.html, /<script|example\.test/);
    assert.equal((await request({ action: "preview", content: { ...content, url: "javascript:alert(1)" } })).status, 400);
    assert.equal((await request({ action: "approve", id, count: 1, confirm: true })).status, 400);
    assert.equal((await request({ action: "disable", id })).status, 400);
});

test("directory actions require confirmation and a successful database receipt", async (t) => {
    const seen = [];
    let receipt = { ok: true };
    const { request, mail } = await fixture(t, (action, data) => {
        seen.push({ action, data });
        return receipt;
    });
    for (const action of ["disable", "reactivate", "revoke_session", "suppress"]) {
        assert.equal((await request({ action, id })).status, 400);
        assert.equal((await request({ action, id: "invalid", confirm: true })).status, 400);
        assert.deepEqual(await (await request({ action, id, confirm: true, status: "paid" })).json(), { ok: true });
        assert.deepEqual(seen.at(-1), { action, data: { id } });
    }
    assert.equal(seen.length, 4);
    receipt = { error: "protected_or_missing" };
    assert.equal((await request({ action: "disable", id, confirm: true })).status, 409);
    receipt = { ok: false };
    assert.equal((await request({ action: "reactivate", id, confirm: true })).status, 503);
    assert.deepEqual(mail, []);
});

test("dashboard stays closed when disabled or when authorization is not explicitly granted", async (t) => {
    const closed = await fixture(t, undefined, { settings: { enabled: false, originKey } });
    assert.equal((await closed.request(null)).status, 404);
    assert.equal((await closed.request({ action: "members" })).status, 404);
    assert.deepEqual(closed.calls, []);

    const denied = await fixture(t, () => ({ authorized: false }));
    for (const asset of ["/", "/admin.js", "/admin.css"]) assert.equal((await denied.request(null, {}, asset)).status, 403);
    assert.equal((await denied.request({ action: "templates" })).status, 403);
});

test("source diagnostics are loaded only after explicit administrator authorization", async (t) => {
    let calls = 0;
    const sourceSummary = async () => { calls++; return { sources: [] }; };
    const denied = await fixture(t, () => ({ authorized: false }), { sourceSummary });
    assert.equal((await denied.request({ action: "sources" })).status, 403);
    assert.equal((await denied.request({ action: "sources" }, { Cookie: "" })).status, 401);
    assert.equal(calls, 0);
    const allowed = await fixture(t, undefined, { sourceSummary });
    const response = await allowed.request({ action: "sources" });
    assert.equal(response.status, 200);
    assert.match(response.headers.get("cache-control"), /private, no-store/);
    assert.deepEqual(await response.json(), { sources: [] });
    assert.equal(calls, 1);
});

test("source view filters publishers and regions and sorts available counts first", () => {
    const source = readFileSync(new URL("../src/audience-admin/admin.js", import.meta.url), "utf8");
    const body = source.slice(source.indexOf("function renderSourceRows("), source.indexOf("function renderSourceSummary("));
    const elements = { "source-query": { value: "alpha" }, "source-region": { value: "Africa" },
        "source-status": { value: "healthy" }, "source-sort": { value: "reports24h" },
        "source-rows": { rows: [], replaceChildren() { this.rows = []; } } };
    runInNewContext(body + "\nrenderSourceRows()", {
        sourceSummary: { sources: [
            { publisher: "Alpha unavailable", region: "Africa", availability: "healthy", reports24h: null, freshness: "unknown" },
            { publisher: "Alpha higher", region: "Africa", availability: "healthy", reports24h: 10, freshness: "within 24h" },
            { publisher: "Alpha other region", region: "Asia", availability: "healthy", reports24h: 50 },
            { publisher: "Beta", region: "Africa", availability: "healthy", reports24h: 50 },
            { publisher: "Alpha failed", region: "Africa", availability: "failed", reports24h: 50 },
        ] },
        $: id => elements[id], add: parent => { const row = []; parent.rows.push(row); return row; },
        cell: (row, value) => row.push(value), timestamp: () => "—",
    });
    assert.deepEqual(elements["source-rows"].rows.map(row => row[0]), ["Alpha higher", "Alpha unavailable"]);
});

test("configured test mailbox only, idempotent reservation, and suppressed recipient skipped", async (t) => {
    const digests = new Set();
    const settled = [];
    const { request, mail } = await fixture(t, (action, data) => {
        if (action === "authorize") return { authorized: true };
        if (action === "test_send") {
            if (digests.has(data.digest)) return { error: "duplicate_test" };
            digests.add(data.digest);
            assert.equal(data.email, undefined);
            return { deliveryId: id, content: data.content };
        }
        if (action === "reserve") return { deliveryId: id, content };
        if (action === "recipient") return {};
        if (action === "settle") settled.push(data.outcome);
        return { ok: true };
    });
    const input = { action: "test_send", content, email: "arbitrary@example.test", confirm: true };
    const responses = await Promise.all([request(input), request(input)]);
    assert.deepEqual(responses.map((result) => result.status).sort(), [200, 409]);
    assert.equal(mail.length, 1);
    assert.equal(mail[0].email, "test@example.test");
    assert.match(mail[0].subject, /^\[TEST\]/);
    assert.equal((await (await request({ action: "reserve", id, confirm: true })).json()).outcome, "skipped");
    assert.deepEqual(settled, ["accepted", "skipped"]);
    assert.equal(mail.length, 1);
});

test("uncertain SMTP handoff is recorded with no second send and disabled campaigns never reserve", async (t) => {
    let sends = 0;
    const { request } = await fixture(t, (action, data) => {
        if (action === "authorize") return { authorized: true };
        if (action === "reserve") return { deliveryId: id, content };
        if (action === "recipient") return { id, email: "subscriber@example.test" };
        if (action === "settle") assert.equal(data.outcome, "unconfirmed");
        return { ok: true };
    }, { send: async (message) => {
        sends++;
        assert.match(message.html, /unsubscribe/i);
        throw new Error("SMTP response lost");
    } });
    assert.equal((await (await request({ action: "reserve", id, confirm: true })).json()).outcome, "unconfirmed");
    assert.equal(sends, 1);
    const disabled = await fixture(t, undefined, { settings: { enabled: true, originKey, campaignsEnabled: false } });
    assert.equal((await (await disabled.request({ action: "templates" })).json()).campaigns, false);
    assert.equal((await disabled.request({ action: "test_send", content, confirm: true })).status, 503);
    assert.equal((await disabled.request({ action: "reserve", id, confirm: true })).status, 503);
    assert.deepEqual(disabled.calls, ["authorize", "authorize", "authorize"]);
    assert.deepEqual(disabled.mail, []);

    const unready = await fixture(t, undefined, { settings: { enabled: true, originKey, campaignsEnabled: true,
        mail: { mailReady: true, secret: Buffer.alloc(32) } } });
    assert.equal((await (await unready.request({ action: "templates" })).json()).campaigns, false);
    assert.equal((await unready.request({ action: "reserve", id, confirm: true })).status, 503);
    assert.deepEqual(unready.mail, []);
});

test("campaign SMTP builds multipart email with intact text, HTML and Unicode subject", async () => {
    const subject = "StratOps — ".repeat(10) + "café";
    const body = "Plain-text copy.";
    const html = "<p>HTML copy.</p>";
    let wire;
    await sendStratOpsMail({ smtp: "smtp://fixture.example.test:587" }, {
        email: "test@example.test", subject, body, html,
    }, (_command, args) => {
        assert.ok(args.includes("--ssl-reqd"));
        const process = new EventEmitter();
        process.stdin = new EventEmitter();
        process.stdin.end = (message) => {
            wire = message;
            process.emit("close", 0);
        };
        return process;
    });
    const boundary = wire.match(/multipart\/alternative; boundary="([^"]+)"/)[1];
    const parts = wire.split(`--${boundary}`);
    assert.equal(Buffer.from(parts[1].split("\r\n\r\n")[1].trim(), "base64").toString(), body);
    assert.equal(Buffer.from(parts[2].split("\r\n\r\n")[1].trim(), "base64").toString(), html);
    const decodedSubject = [...parts[0].matchAll(/=\?UTF-8\?B\?([^?]+)\?=/g)]
        .map(([, encoded]) => Buffer.from(encoded, "base64").toString("utf8")).join("");
    assert.equal(decodedSubject, subject);
});
