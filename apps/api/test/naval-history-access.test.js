import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { authorizeNavalHistory } from "../src/naval-history-access.js";
import { createNavalHistoryHandler, createNavalPositionHistoryHandler } from "../src/routes.events.js";

function response() {
    return {
        statusCode: 200, headers: {}, body: null,
        setHeader(key, value) { this.headers[key] = value; },
        status(code) { this.statusCode = code; return this; },
        json(body) { this.body = body; return this; },
    };
}

test("naval history requires a verified StratOps session RPC before access", async () => {
    const request = { headers: { cookie: "legacy=session", "x-user-email": "forged@example.test" } };
    assert.equal((await authorizeNavalHistory(request, {
        getSupabaseClient: () => assert.fail("guest should not access storage"),
    })).status, 401);
    for (const [data, error, status] of [[{ name: "Member" }, null, 200], [null, null, 401], [null, new Error(), 503]]) {
        const token = "a".repeat(43);
        const result = await authorizeNavalHistory(request, {
            getSessionToken: () => token,
            getSupabaseClient: () => ({
                rpc(name, args) {
                    assert.equal(name, "stratops_member_session");
                    assert.equal(args.p_session, createHash("sha256").update(token).digest("hex"));
                    assert.equal(args.p_logout, false);
                    return { abortSignal: async () => ({ data, error }) };
                },
            }),
        });
        assert.equal(result.status, status);
        assert.equal(result.allowed, status === 200);
    }
});

test("both private history routes reject unauthenticated requests before any database query", async () => {
    let queried = 0;
    const getSupabaseClient = () => { queried += 1; throw new Error("must not query"); };
    for (const handler of [createNavalHistoryHandler, createNavalPositionHistoryHandler]) {
        const res = response();
        await handler({ getSupabaseClient, authorize: async () => ({ allowed: false, status: 401 }) })({
            headers: {}, query: {}, params: { assetKey: "imo-1234567" },
        }, res);
        assert.equal(res.statusCode, 401);
        assert.equal(res.headers["Cache-Control"], "private, no-store");
    }
    assert.equal(queried, 0);
});

test("authorized search and position queries use bounded private tables only", async () => {
    const calls = [];
    const asset = { asset_key: "imo-9876543", vessel_name: "USS EXAMPLE", last_seen_at: "2026-11-01T12:00:00Z" };
    const point = { observed_at: "2026-11-01T12:00:00Z", lat: 36, lon: -72 };
    const client = {
        from(table) {
            calls.push(["from", table]);
            const query = {
                select(...args) { calls.push(["select", ...args]); return this; },
                gte(...args) { calls.push(["gte", ...args]); return this; },
                lte(...args) { calls.push(["lte", ...args]); return this; },
                lt(...args) { calls.push(["lt", ...args]); return this; },
                ilike(...args) { calls.push(["ilike", ...args]); return this; },
                eq(...args) { calls.push(["eq", ...args]); return this; },
                order(...args) { calls.push(["order", ...args]); return this; },
                async range(...args) { calls.push(["range", ...args]); return { data: [asset], error: null }; },
                async limit(...args) { calls.push(["limit", ...args]); return { data: [point], error: null }; },
            };
            return query;
        },
    };
    const authorized = async () => ({ allowed: true, status: 200 });
    const list = createNavalHistoryHandler({ getSupabaseClient: () => client, authorize: authorized,
        clock: () => Date.parse("2026-11-03T12:00:00Z") });
    const listResponse = response();
    await list({ query: { search: "USS EXAMPLE", status: "historical", limit: "300" } }, listResponse);
    assert.equal(listResponse.statusCode, 200);
    assert.deepEqual(listResponse.body.assets, [asset]);
    assert.deepEqual(calls.find(([name]) => name === "range"), ["range", 0, 199]);
    assert.deepEqual(calls.find(([name]) => name === "ilike"), ["ilike", "search_text", "%USS EXAMPLE%"]);
    assert.ok(calls.some(([name, field, value]) => name === "gte" && field === "last_seen_at" && value === "2026-10-27T12:00:00.000Z"));

    const positions = createNavalPositionHistoryHandler({ getSupabaseClient: () => client, authorize: authorized });
    const positionResponse = response();
    await positions({ params: { assetKey: "imo-9876543" } }, positionResponse);
    assert.equal(positionResponse.statusCode, 200);
    assert.deepEqual(positionResponse.body.points, [point]);
    assert.deepEqual(calls.filter(([name]) => name === "from").map(([, table]) => table),
        ["naval_asset_history", "naval_position_history"]);
});

test("history search rejects malformed input after entitlement check", async () => {
    const res = response();
    await createNavalHistoryHandler({ authorize: async () => ({ allowed: true, status: 200 }) })(
        { query: { search: "USS;DROP" } }, res);
    assert.equal(res.statusCode, 400);
});
