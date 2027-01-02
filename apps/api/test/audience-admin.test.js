import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import express from "express";
import { mountAudienceAdmin } from "../src/routes.audience-admin.js";
import { createAudienceSourceAdmin } from "../src/audience-source-admin.js";
import { createAudienceXNews } from "../src/audience-x-news.js";
import { fingerprint } from "../../shared/provider-quota-store.js";
import { X_NEWS_KEY } from "../../shared/x-news-state.js";
import { newsletterUnsubscribeUrl, sendConfirmation } from "../src/routes.newsletter.js";
import { sendStratOpsMail } from "../src/stratops-mail.js";

const origin = "https://app.stratops.space";
const originKey = "a".repeat(64);
const token = "b".repeat(43);
const cookie = `__Host-stratops-member=${token}`;
const session = createHash("sha256").update(token).digest("hex");
const id = "10000000-0000-0000-0000-000000000001";

test("administration forms use native dialogs and dirty close requires confirmation", async () => {
    const html = readFileSync(new URL("../src/audience-admin/index.html", import.meta.url), "utf8");
    for (const id of ["source-editor-dialog", "source-import-preview", "source-history-view", "composer",
        "source-detail-dialog", "permission-dialog", "confirm-dialog"]) {
        assert.match(html, new RegExp(`<dialog id="${id}"[^>]*aria-labelledby=`));
    }
    const source = readFileSync(new URL("../src/audience-admin/admin.js", import.meta.url), "utf8");
    const nodes = new Map();
    class Dialog extends EventTarget {
        open = false;
        querySelector() { return null; }
        showModal() { this.open = true; }
        close(value = "") { this.returnValue = value; this.open = false; this.dispatchEvent(new Event("close")); }
    }
    for (const id of ["source-editor-dialog", "confirm-dialog", "confirm-message"]) nodes.set(id, Object.assign(new Dialog(), { id }));
    const { openDialog, closeAdminDialog, dirtyDialogs } = runInNewContext(
        source.slice(0, source.indexOf("const labels =")) + "\n({ openDialog, closeAdminDialog, dirtyDialogs })",
        { document: { getElementById: id => nodes.get(id), querySelectorAll: () => [] } },
    );
    const editor = openDialog("source-editor-dialog");
    dirtyDialogs.add("source-editor-dialog");
    const cancelled = closeAdminDialog(editor);
    nodes.get("confirm-dialog").close("cancel");
    await cancelled;
    assert.equal(editor.open, true);
    const confirmed = closeAdminDialog(editor);
    nodes.get("confirm-dialog").close("confirm");
    await confirmed;
    assert.equal(editor.open, false);
    assert.equal(dirtyDialogs.size, 0);
});
const content = { template: "briefing", subject: "Briefing", heading: "Research",
    intro: "Overview", body: "<script>alert(1)</script>", cta: "Read", url: "https://stratops.space/about/", hero: 1 };

test("pending campaigns show delivery controls only when the API enables campaigns", () => {
    const source = readFileSync(new URL("../src/audience-admin/admin.js", import.meta.url), "utf8");
    const render = source.slice(source.indexOf("function renderDirectory("), source.indexOf("async function deliverBatch("));
    const actions = [];
    const context = {
        $: () => ({ replaceChildren() {} }), add: () => ({}), cell: () => ({}), timestamp: () => "",
        selection: new Set(), isPeopleView: () => false,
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
        $: () => ({ replaceChildren() {}, querySelectorAll: () => [] }), add: () => ({}), cell: (_row, value) => cells.push(value), timestamp: () => "",
        selection: new Set(), isPeopleView: () => true, selectionCheckbox: () => ({ dataset: {}, addEventListener() {} }),
        updateSelection() {}, subscriptionActions() {}, subscriptionLabels: { active: "Subscribed" },
        view: "members", headings: { members: [], subscribers: [] }, offset: 0,
        directoryAction: (_parent, _record, action) => actions.push(action),
    };
    const show = runInNewContext(render + "\nrenderDirectory", context);
    show([{ suspended_at: "today" }, { verified_at: "today", session_expires_at: "tomorrow" },
        { administrator: true, verified_at: "today", suspended_at: "today" }]);
    assert.ok(cells.includes("Suspended"));
    assert.ok(cells.includes("Administrator"));
    assert.ok(cells.includes("Standard User"));
    assert.deepEqual(actions, ["reactivate", "disable", "revoke_session"]);
    actions.length = 0;
    context.view = "subscribers";
    show([{ status: "active" }, { status: "suppressed" }]);
    assert.deepEqual(actions, ["suppress"]);
});

test("visible selection maintains the bulk count and indeterminate header state", () => {
    const source = readFileSync(new URL("../src/audience-admin/admin.js", import.meta.url), "utf8");
    const section = source.slice(source.indexOf("function updateSelection("), source.indexOf("function renderDirectory("));
    const items = Object.fromEntries(["rows", "bulk", "selection-count"].map(id => [id, {}]));
    const boxes = ["one", "two"].map(id => ({ dataset: { recordId: id } }));
    items.rows.querySelectorAll = () => boxes;
    const context = {
        $: id => items[id], view: "members", isPeopleView: () => true,
        selectVisible: {}, selection: new Set(["two"]), visibleRows: boxes,
    };
    const update = runInNewContext(section + "\nupdateSelection", context);
    update();
    assert.equal(context.selectVisible.indeterminate, true);
    assert.equal(items["selection-count"].textContent, "1 selected");
    assert.deepEqual(boxes.map(box => box.checked), [false, true]);
    context.selection.add("one");
    update();
    assert.equal(context.selectVisible.checked, true);
    assert.equal(context.selectVisible.indeterminate, false);
    context.selection.clear();
    update();
    assert.equal(items.bulk.hidden, true);
    assert.deepEqual(boxes.map(box => box.checked), [false, false]);
});

test("confirmation controls show the cooldown and become available without a reload", () => {
    const source = readFileSync(new URL("../src/audience-admin/admin.js", import.meta.url), "utf8");
    const presentation = source.slice(source.indexOf("function confirmationAvailability("), source.indexOf("function addNewBadge("));
    const subscription = source.slice(source.indexOf("function subscriptionActions("), source.indexOf("function directoryAction("));
    const availableAt = "2026-12-31T18:15:00Z";
    let now = Date.parse(availableAt) - 90_000;
    let timer;
    const buttons = new Map();
    const note = {};
    const clock = { parse: Date.parse, now: () => now };
    const { subscriptionActions, updateConfirmationControls } = runInNewContext(presentation + subscription +
        "\n({ subscriptionActions, updateConfirmationControls })", {
        Date: clock, timestamp: value => value, confirmationClockOffset: 0, confirmationControls: [],
        confirmationTimer: null, setTimeout: (callback, delay) => { timer = { callback, delay }; },
        add: () => note,
        directoryAction: (_parent, _item, action) => {
            const button = { disabled: false };
            buttons.set(action, button);
            return button;
        },
    });
    subscriptionActions({}, { confirmation_available_at: availableAt }, "pending");
    updateConfirmationControls();
    assert.equal(buttons.get("send_confirmation").disabled, true);
    assert.equal(buttons.get("subscribe").disabled, true);
    assert.equal(buttons.get("unsubscribe").disabled, false);
    assert.equal(note.textContent, `2 min remaining. Another confirmation is available at ${availableAt}.`);
    assert.equal(timer.delay, 30_000);
    now += timer.delay;
    timer.callback();
    assert.match(note.textContent, /^1 min remaining/);
    now += timer.delay;
    timer.callback();
    assert.equal(buttons.get("send_confirmation").disabled, false);
    assert.equal(note.hidden, true);
});

test("audit rows show identities and action labels, with UUIDs in collapsed details", () => {
    const source = readFileSync(new URL("../src/audience-admin/admin.js", import.meta.url), "utf8");
    const presentation = source.slice(source.indexOf("const directoryActions ="), source.indexOf("function addNewBadge("));
    const add = (parent, tag, text) => {
        const element = { tag, text, children: [] };
        parent.children.push(element);
        return element;
    };
    const render = runInNewContext(presentation + "\nrenderAuditRow", {
        timestamp: value => value, add, cell: (row, text) => add(row, "td", text),
    });
    const row = { children: [] };
    render(row, { actor_id: id, actor_name: "Admin", actor_email: "admin@example.test", target_id: "subscriber-uuid",
        target_name: "Reader", target_email: "reader@example.test", action: "send_confirmation", result: "confirmation_sent" });
    assert.deepEqual(row.children.slice(1).map(cell => cell.text), ["Admin · admin@example.test", "Send Subscription Confirmation",
        "Reader · reader@example.test", "Confirmation accepted for delivery"]);
    const [details] = row.children[4].children;
    assert.equal(details.tag, "details");
    assert.ok(!details.open);
    assert.deepEqual(details.children.map(element => element.text), ["Audit details", `Administrator ID ${id}`, "Target ID subscriber-uuid"]);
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
                const directory = ["overview", "members", "subscribers", "audit", "disable", "reactivate",
                    "revoke_session", "suppress", "promote", "demote", "bulk", "review_notifications",
                    "subscribe", "unsubscribe", "send_confirmation", "confirmation_result", "confirmation_recipient"].includes(p_action);
                assert.equal(name, directory ? "stratops_audience_directory" : "stratops_audience_admin");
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

test("X administration requires the same administrator session and POST origin as the existing dashboard", async t => {
    let calls = 0;
    const xNews = async (_db, digest, body) => {
        assert.equal(digest, session);
        assert.equal(body.action, "snapshot");
        calls++;
        return { status: 200, body: { ok: true } };
    };
    const denied = await fixture(t, () => null, { xNews });
    assert.equal((await denied.request({ action: "snapshot" }, { Cookie: "" }, "/x-news")).status, 401);
    assert.equal((await denied.request({ action: "snapshot" }, { Origin: "https://stratops.space" }, "/x-news")).status, 403);
    assert.equal((await denied.request({ action: "snapshot" }, {}, "/x-news")).status, 403);
    assert.equal(calls, 0);
    const allowed = await fixture(t, () => ({ authorized: true }), { xNews });
    const response = await allowed.request({ action: "snapshot" }, {}, "/x-news");
    assert.equal(response.status, 200);
    assert.match(response.headers.get("cache-control"), /no-store/);
    assert.equal(calls, 1);
});

test("X settings use revision-checked storage, notify the local worker and expose only approved admin references", async () => {
    const source = { id, handle: "publisher", name: "Publisher", category: "", region: "", interval: null,
        enabled: true, authorId: "", rssSourceId: "", generation: 1, startAt: 1 };
    const config = { revision: 2, enabled: true, interval: 5, sources: [source] };
    const calls = [];
    const requests = [];
    const service = createAudienceXNews({ port: 9000, clock: () => 60_000,
        fetchImpl: async (url, options) => {
            assert.equal(url, "http://127.0.0.1:9000/diagnostics/x-news");
            assert.equal(options.headers["X-StratOps-Admin-Session"], session);
            requests.push(options.method);
            return options.method === "POST" ? new Response(null, { status: 204 }) : Response.json({
                configured: true, posts: [{ id, generation: 1, postId: "1234", time: 50000 },
                    { id, generation: 0, postId: "5678", time: 30000 }],
            });
        } });
    const db = { rpc(name, args) { return { async abortSignal() {
        calls.push(name);
        if (name === "stratops_quota_read") return { data: { state: { config } } };
        assert.equal(name, "stratops_x_news_configure");
        assert.equal(args.p_revision, 2);
        assert.equal(args.p_session, session);
        assert.equal(args.p_config.interval, 45);
        return { data: { ok: true } };
    } }; } };
    assert.equal((await service(db, session, { action: "settings", revision: 1 })).status, 409);
    assert.equal((await service(db, session, { action: "settings", revision: 2, interval: 45,
        enabled: true, applyAll: false })).body.notified, true);
    const result = await service(db, session, { action: "snapshot" });
    assert.deepEqual(result.body.references, [{ id, url: "https://x.com/publisher/status/1234", time: 50000,
        verification: "Unverified X reference" }]);
    assert.deepEqual(requests, ["POST", "GET"]);
    assert.deepEqual(calls, ["stratops_quota_read", "stratops_quota_read", "stratops_x_news_configure", "stratops_quota_read"]);
});

test("X migration targets the worker ledger and pairs the locked update with administrator audit", () => {
    const sql = readFileSync(new URL("../../../docs/04-development/stratops-x-news-admin.sql", import.meta.url), "utf8");
    assert.ok(sql.includes(fingerprint(X_NEWS_KEY)));
    assert.match(sql, /s\.digest = p_session[\s\S]*actor is null/);
    assert.match(sql, /\) > 6[\s\S]*from public\.stratops_provider_quota where key = ledger_key for update[\s\S]*p_revision is distinct from/);
    assert.match(sql, /update public\.stratops_provider_quota[\s\S]*insert into public\.stratops_audience_audit/);
    assert.match(sql, /revoke all on function .* from public, anon, authenticated/);
});

test("authorized dashboard, scoped member/subscriber queries and sanitized previews stay uncached", async (t) => {
    const { request } = await fixture(t, (action, data) => {
        if (["members", "subscribers"].includes(action)) {
            assert.deepEqual(data, { search: "fixture", filter: "active", offset: 25, unread: false,
                ...(action === "members" && { role: "all", verification: "all", subscription: "all" }) });
            return { rows: [{ id }], notifications: { members: 1, subscribers: 0 } };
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
        assert.deepEqual(await (await request({ action, search: " fixture ", filter: "active", offset: 25 })).json(),
            { rows: [{ id }], notifications: { members: 1, subscribers: 0 } });
    }
    const templates = await (await request({ action: "templates" })).json();
    assert.deepEqual(templates.templates.map(({ id }) => id).sort(),
        ["account-reset", "account-verify", "briefing", "confirm", "editorial", "subscribed", "unsubscribe", "update"]);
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
    let receipt = { ok: true, results: [{ id, result: "ok" }] };
    const { request, mail } = await fixture(t, (action, data) => {
        seen.push({ action, data });
        return receipt;
    });
    for (const action of ["disable", "reactivate", "revoke_session", "suppress", "promote", "demote"]) {
        assert.equal((await request({ action, id })).status, 400);
        assert.equal((await request({ action, id: "invalid", confirm: true })).status, 400);
        assert.deepEqual(await (await request({ action, id, confirm: true, status: "paid" })).json(), receipt);
        assert.deepEqual(seen.at(-1), { action, data: { id, confirm: true, kind: action === "suppress" ? "subscribers" : "members" } });
    }
    assert.equal(seen.length, 6);
    receipt = { error: "protected_or_missing" };
    assert.equal((await request({ action: "disable", id, confirm: true })).status, 409);
    receipt = { ok: false };
    assert.equal((await request({ action: "reactivate", id, confirm: true })).status, 503);
    assert.deepEqual(mail, []);
});

test("bulk permissions and notification acknowledgements stay bounded, and confirmation tokens stay private", async (t) => {
    const skipped = "10000000-0000-0000-0000-000000000002";
    let digest;
    const attempts = [];
    const { request, calls } = await fixture(t, (action, data) => {
        if (action === "review_notifications") {
            assert.deepEqual(data.ids, [id]);
            assert.equal(data.kind, "members");
            return { ok: true, notifications: { members: 0, subscribers: 1 } };
        }
        if (action === "confirmation_result") {
            assert.deepEqual(data, { id: "42", outcome: "sent" });
            return { ok: true };
        }
        if (action === "confirmation_recipient") {
            assert.deepEqual(data, { id: "42", subscriber: id, digest });
            return { id, email: "consented@example.test" };
        }
        digest = data.digests[id];
        return { ok: true, results: [{ id, result: "confirmation_reserved" }, { id: skipped, result: "consent_required" }],
            confirmations: [{ target: id, recipient: { id, email: "consented@example.test" }, auditId: "42" }] };
    }, { sendSubscriptionConfirmation: async recipient => attempts.push(recipient) });
    assert.equal((await request({ action: "bulk", operation: "promote", ids: [id], confirm: true })).status, 400);
    assert.equal((await request({ action: "bulk", operation: "subscribe", ids: [id] })).status, 400);
    assert.equal((await request({ action: "review_notifications", ids: Array(26).fill(id) })).status, 400);
    assert.deepEqual(calls, []);
    assert.equal((await request({ action: "review_notifications", ids: [id], kind: "members" })).status, 200);
    const result = await (await request({ action: "bulk", operation: "subscribe", ids: [id, skipped], confirm: true })).json();
    assert.deepEqual(result, { ok: true, results: [{ id, result: "confirmation_sent" }, { id: skipped, result: "consent_required" }] });
    assert.equal(attempts.length, 1);
    assert.equal(createHash("sha256").update(attempts[0].confirmation).digest("hex"), digest);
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
    const body = source.slice(source.indexOf("function getMatchingSourceRows("), source.indexOf("function renderSourceRows("));
    const elements = { "source-query": { value: "alpha" }, "source-region": { value: "Africa" },
        "source-status": { value: "healthy" }, "source-sort": { value: "reports24h" }, "source-type": { value: "rss" } };
    const rows = runInNewContext(body + "\ngetMatchingSourceRows().map(row => row.publisher).join('|')", {
        sourceSummary: { sources: [
            { publisher: "Alpha unavailable", region: "Africa", type: "rss", availability: "healthy", reports24h: null, freshness: "unknown" },
            { publisher: "Alpha higher", region: "Africa", type: "rss", availability: "healthy", reports24h: 10, freshness: "within 24h" },
            { publisher: "Alpha HTML", region: "Africa", type: "html", availability: "healthy", reports24h: 20 },
            { publisher: "Alpha other region", region: "Asia", availability: "healthy", reports24h: 50 },
            { publisher: "Beta", region: "Africa", availability: "healthy", reports24h: 50 },
            { publisher: "Alpha failed", region: "Africa", availability: "failed", reports24h: 50 },
        ] },
        $: id => elements[id],
    });
    assert.equal(rows, "Alpha higher|Alpha unavailable");
});

test("source controls require a current administrator and use only approved worker registry IDs", async (t) => {
    const calls = [];
    const sourceAdmin = createAudienceSourceAdmin({
        port: "3400",
        fetchImpl: async (url, options) => {
            calls.push(url);
            if (url.endsWith("/health")) return Response.json({ sourceInventory: [
                { job: "conflict", id: "staged-rss", sourceControl: { manageable: true, testable: true, requiresProbe: true } },
                { job: "conflict", id: "held-rss" },
                { job: "conflict", id: "held-reuse", sourceControl: { manageable: false, testable: true, requiresProbe: true } },
            ] });
            assert.equal(url, "http://127.0.0.1:3400/diagnostics/source-test/staged-rss");
            assert.equal(options.headers["X-StratOps-Admin-Session"], session);
            return Response.json({ ok: true, recent72h: 2, eligible: 1 });
        },
    });
    let authorized = false;
    const { request } = await fixture(t, action => action === "authorize" && authorized ? { authorized: true } : null, { sourceAdmin });
    const action = { action: "source_control", id: "staged-rss", operation: "test" };
    assert.equal((await request(action)).status, 403);
    assert.deepEqual(calls, []);
    authorized = true;
    assert.equal((await request({ ...action, id: "http://localhost" })).status, 400);
    assert.equal((await request({ ...action, operation: "enable" })).status, 400);
    assert.equal((await request({ ...action, id: "held-rss" })).status, 409);
    assert.equal((await request({ ...action, id: "held-reuse", operation: "enable", confirm: true })).status, 409);
    assert.equal((await request({ ...action, id: "review-c2adf21cd83d4e8a" })).status, 409);
    assert.equal((await (await request(action)).json()).recent72h, 2);
    const db = { rpc(name, args) {
        assert.equal(name, "stratops_conflict_source_admin");
        assert.deepEqual(args, { p_session: session, p_id: "staged-rss", p_operation: "enable", p_requires_probe: true });
        return { abortSignal: async () => ({ data: { error: "source_probe_required" } }) };
    } };
    assert.equal((await sourceAdmin(db, session, { id: "staged-rss", operation: "enable", confirm: true })).status, 409);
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

    const placeholder = await fixture(t, undefined, { settings: { enabled: true, originKey, campaignsEnabled: true,
        testRecipient: "test@example.test", mail: { mailReady: true, secret: Buffer.alloc(32),
            senderIdentity: "Fixture sender", mailingAddress: "[Your mailing address]" } } });
    assert.equal((await placeholder.request({ action: "reserve", id, confirm: true })).status, 503);
    assert.equal((await placeholder.request({ action: "test_send", content, confirm: true })).status, 503);
    const blocked = await placeholder.request({ action: "send_confirmation", kind: "subscribers", id, confirm: true });
    assert.equal(blocked.status, 503);
    assert.deepEqual(await blocked.json(), { error: "newsletter_mailing_details_required" });
    assert.deepEqual(placeholder.calls, ["authorize", "authorize", "authorize"]);
    assert.deepEqual(placeholder.mail, []);
});

test("eligible confirmation resends use the automatic email, with or without a configured address", async (t) => {
    const email = "reader@example.test";
    for (const mailingAddress of ["", "Fixture mailing address"]) {
        const mail = { mailReady: true, secret: Buffer.alloc(32), senderIdentity: "Fixture sender", mailingAddress };
        const settings = { enabled: true, originKey, addressFreeConfirmationResends: true, mail };
        let digest;
        let eligible = true;
        const outcomes = [];
        const messages = [];
        const capture = async (recipient, policy) => {
            await sendConfirmation(mail, recipient, () => {
                const child = new EventEmitter();
                child.stdin = new EventEmitter();
                child.stdin.end = (wire) => {
                    const boundary = wire.match(/multipart\/alternative; boundary="([^"]+)"/)[1];
                    messages.push(wire.split(`--${boundary}`).slice(1, 3)
                        .map(part => Buffer.from(part.split("\r\n\r\n")[1].trim(), "base64").toString()));
                    child.emit("close", 0);
                };
                return child;
            }, policy);
        };
        const { request } = await fixture(t, (action, data) => {
            if (action === "authorize") return { authorized: true };
            if (action === "confirmation_result") {
                outcomes.push(data.outcome);
                return { ok: true };
            }
            if (action === "confirmation_recipient") {
                assert.deepEqual(data, { id: "42", subscriber: id, digest });
                return eligible ? { id, email } : null;
            }
            digest = data.digest;
            return { ok: true, results: [{ id, result: "confirmation_reserved" }],
                confirmations: [{ target: id, recipient: { id }, auditId: "42" }] };
        }, { settings, sendSubscriptionConfirmation: async (recipient, policy) => {
            assert.equal(createHash("sha256").update(recipient.confirmation).digest("hex"), digest);
            await capture(recipient, policy);
            await capture(recipient);
        } });
        const resend = { action: "send_confirmation", kind: "subscribers", id, confirm: true };
        assert.equal((await (await request(resend)).json()).results[0].result, "confirmation_sent");
        assert.equal(messages.length, 2);
        assert.deepEqual(messages[0], messages[1]);
        for (const part of messages[0]) {
            assert.doesNotMatch(part, /Fixture mailing address/);
            assert.match(part, /newsletter-confirm=[A-Za-z0-9_-]{43}/);
            assert.ok(part.includes(newsletterUnsubscribeUrl(id, mail.secret)));
        }
        assert.match(messages[0][1], /stratops-full-logo\.png/);
        eligible = false;
        assert.equal((await (await request(resend)).json()).results[0].result, "confirmation_cancelled");
        assert.equal(messages.length, 2);
        assert.deepEqual(outcomes, ["sent", "cancelled"]);
        if (!mailingAddress) {
            const subscribe = await request({ ...resend, action: "subscribe" });
            assert.equal(subscribe.status, 503);
            assert.deepEqual(await subscribe.json(), { error: "newsletter_mailing_details_required" });
        }
    }
});

test("blocked confirmation resends report the failed prerequisite to authorized administrators", async (t) => {
    for (const [mail, error] of [
        [{ mailReady: false, mailBlock: "newsletter_sender_unverified" }, "newsletter_sender_unverified"],
        [{ mailReady: true }, "newsletter_signing_unavailable"],
    ]) {
        const { request, calls } = await fixture(t, undefined, {
            settings: { enabled: true, originKey, addressFreeConfirmationResends: true, mail },
        });
        const response = await request({ action: "send_confirmation", kind: "subscribers", id, confirm: true });
        assert.equal(response.status, 503);
        assert.deepEqual(await response.json(), { error });
        assert.deepEqual(calls, ["authorize"]);
    }
});

test("confirmation results distinguish blocked eligibility checks, uncertain SMTP, and missing audit receipts", async (t) => {
    for (const [failure, result, outcome, attempts] of [
        ["eligibility", { result: "confirmation_check_unavailable" }, "cancelled", 0],
        ["smtp", { result: "delivery_unconfirmed" }, "unconfirmed", 1],
        ["audit", { result: "confirmation_sent", audit_unconfirmed: true }, "sent", 1],
    ]) {
        let sends = 0;
        const { request } = await fixture(t, (action, data) => {
            if (action === "confirmation_recipient") {
                if (failure === "eligibility") throw new Error("Unavailable");
                return { id, email: "reader@example.test" };
            }
            if (action === "confirmation_result") {
                assert.equal(data.outcome, outcome);
                return { ok: failure !== "audit" };
            }
            return { ok: true, results: [{ id, result: "confirmation_reserved" }],
                confirmations: [{ target: id, recipient: { id }, auditId: "42" }] };
        }, { sendSubscriptionConfirmation: async () => {
            sends++;
            if (failure === "smtp") throw new Error("SMTP response lost");
        } });
        const response = await request({ action: "send_confirmation", id, kind: "subscribers", confirm: true });
        assert.equal(response.status, 200);
        assert.deepEqual((await response.json()).results, [{ id, ...result }]);
        assert.equal(sends, attempts);
    }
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
