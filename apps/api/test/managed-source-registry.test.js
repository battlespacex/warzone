import assert from "node:assert/strict";
import test from "node:test";
import { TextReader, Uint8ArrayWriter, ZipWriter } from "@zip.js/zip.js";
import { createAudienceSourceRegistry, previewSourceChanges } from "../src/audience-source-registry.js";
import { readSourceCsv, readSourceWorkbook, writeSourceWorkbook } from "../src/source-workbook.js";
import { createPublicSourceFetch } from "../../worker/src/public-source-fetch.js";
import { mergeManagedConflictSources } from "../../worker/src/managed-conflict-sources.js";
import { sourceDuplicateIndex, sourceFingerprint, sourceUrlKey } from "../../shared/managed-source-registry.js";
import { isLocalAdminRequest, localAdminDatabase } from "../src/local-audience-admin.js";
import { createAudienceSourceSummary } from "../src/audience-source-summary.js";
import { getAllConflictSources } from "../../worker/src/conflict-sources.js";
import { getStatusSources } from "../../worker/src/status-sources.js";
import { readFileSync } from "node:fs";

const time = Date.now();
const original = { id: "world-rss", publisher: "Publisher", name: "World News", job: "general", type: "rss",
    enabled: true, endpoint: "https://publisher.org/world/rss.xml", category: "world", region: "Global", runtimeMode: "static" };
const candidate = { publisher: "New Publisher", name: "Regional Review", type: "atom", enabled: true,
    endpoint: "https://other.org/feed", articlePath: "/news/:slug", reuseDocumentation: "https://other.org/rights",
    attributionRequirements: "Publisher and original link" };

test("XLSX round-trips every row, protects generated columns and keeps unchanged rows unchanged", async () => {
    const inventory = { sources: [original, { ...original, id: "pending-status", job: "status", type: "api",
        endpoint: null, enabled: false }], asOf: new Date(time).toISOString(), revision: 3 };
    const bytes = await writeSourceWorkbook(inventory);
    const rows = await readSourceWorkbook(bytes);
    assert.equal(rows.length, inventory.sources.length);
    assert.equal(rows[0].job, "general");
    assert.equal(rows[1].endpoint, "");
    assert.deepEqual(previewSourceChanges(inventory.sources, rows).map(row => row.status), ["unchanged", "unchanged"]);
    const csv = Buffer.from('Source ID,Publisher Name,Source URL,Enabled\r\n,"New, Publisher",https://other.org/feed,FALSE\r\n');
    assert.equal(readSourceCsv(csv)[0].publisher, "New, Publisher");
    assert.throws(() => readSourceCsv(Buffer.from("Source ID,Publisher Name,Source URL\n,=HYPERLINK(),https://other.org/")), /unsafe/);
});

test("administrator totals reconcile with the full export across real checked-in registries", async () => {
    const general = JSON.parse(readFileSync(new URL("../../worker/src/sources.json", import.meta.url))).feeds;
    const workerRows = [["general", general], ["conflict", getAllConflictSources({ includeDisabled: true })],
        ["status", getStatusSources({})]].flatMap(([job, list]) => list.map(item => ({
            job, id: item.id || item.name, publisher: item.name, name: item.name, type: item.parser || item.type,
            publicEndpoint: item.url, scope: item.region_scope, enabled: item.enabled !== false,
        })));
    const db = {
        rpc() { return { abortSignal: async () => ({ data: { revision: 0, rows: [] } }) }; },
        from(table) {
            const query = { abortSignal: async () => ({ data: table === "source_registry" ? [
                { source_key: "fixture-provider", source_name: "Database fixture provider", source_type: "api", enabled: false },
            ] : [] }) };
            for (const method of ["select", "eq", "gt", "lte", "order", "limit"]) query[method] = () => query;
            return query;
        },
    };
    const summary = createAudienceSourceSummary({ port: "3000", clock: () => time,
        fetchImpl: async () => Response.json({ sourceInventory: workerRows }) });
    const inventory = await summary(db);
    const exportRows = await readSourceWorkbook(await writeSourceWorkbook(inventory));
    assert.equal(exportRows.length, inventory.totals.configured);
    assert.equal(exportRows.filter(row => row.enabled).length, inventory.totals.enabled);
    assert.equal(exportRows.filter(row => !row.enabled).length, inventory.totals.disabled);
    assert.deepEqual(new Set(exportRows.map(row => row.job)), new Set(["general", "conflict", "status"]));
    assert.ok(exportRows.length > workerRows.length);
    assert.ok(exportRows.some(row => row.id === "fixture-provider"));
    const parsed = previewSourceChanges(inventory.sources, exportRows);
    assert.deepEqual(parsed.filter(row => row.status !== "unchanged").slice(0, 3), []);
});

test("exact URL and channel identities block new rows and preserve distinct coverage", () => {
    assert.equal(sourceUrlKey("http://www.publisher.org/world/atom.xml/?utm_source=x&utm_medium=y"),
        sourceUrlKey(original.endpoint));
    assert.equal(sourceUrlKey("https://t.me/s/NewsChannel/123"), sourceUrlKey("http://telegram.me/newschannel/"));
    const [duplicate, overlapping, crossWorkbook] = previewSourceChanges([original], [
        { ...candidate, endpoint: "http://publisher.org/world/atom.xml?utm_campaign=draft" },
        { ...candidate, publisher: original.publisher, endpoint: "https://publisher.org/asia/rss.xml" },
        { ...candidate, endpoint: "https://publisher.org/asia/atom.xml" },
    ]);
    assert.equal(duplicate.status, "duplicate");
    assert.equal(duplicate.exact[0].pipeline, "general");
    assert.equal(duplicate.exact[0].enabled, true);
    assert.equal(overlapping.status, "new");
    assert.equal(overlapping.overlaps[0].region, "Global");
    assert.equal(crossWorkbook.exact[0].rowNumber, 3);
    const oldDisabled = { ...original, id: "same-feed", enabled: false, job: "conflict" };
    assert.equal(sourceDuplicateIndex([original, oldDisabled]).matches(oldDisabled, oldDisabled, { enabling: true }).exact.length, 1);
});

test("workbook upload rejects formulas and external relationships before using rows", async () => {
    for (const part of [
        '<worksheet><sheetData><row><c><f>1+1</f></c></row></sheetData></worksheet>',
        '<Relationships><Relationship Id="rId1" TargetMode="External" Target="https://publisher.org/" /></Relationships>',
    ]) {
        const zip = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false });
        await zip.add("xl/worksheets/sheet1.xml", new TextReader(part));
        await assert.rejects(readSourceWorkbook(await zip.close()), /external link|formula/);
    }
});

test("preview is dry, activation is gated, and the saved stable ID enters the existing context pipeline", async () => {
    let revision = 0;
    let stored = [];
    let writes = 0;
    const db = { rpc(name, parameters) {
        return { async abortSignal() {
            if (name === "stratops_source_registry_snapshot") return { data: { revision, rows: stored } };
            assert.equal(parameters.p_revision, revision);
            writes++;
            stored = parameters.p_changes;
            return { data: { ok: true, revision: ++revision } };
        } };
    } };
    const sourceSummary = async () => ({ inventory: "worker", revision, sources: [original, ...stored] });
    const run = createAudienceSourceRegistry({ sourceSummary, clock: () => time, port: "3000",
        fetchImpl: async () => Response.json({ ok: true, entries: 0, recent72h: 0, adapterCompatible: true, httpStatus: 200 }) });
    const first = await run(db, "admin", "preview", { rows: [candidate] });
    assert.equal(first.body.summary.permissionReview, 1);
    assert.equal(writes, 0);
    assert.equal((await run(db, "other-admin", "apply", { preview: first.body.id, rows: [2], confirm: true })).status, 409);
    assert.equal((await run(db, "admin", "apply", { preview: first.body.id, rows: [2], confirm: true })).status, 200);
    assert.equal(stored[0].enabled, false);
    const id = stored[0].id;
    const keys = [`conflict/${id}`];
    assert.equal((await run(db, "admin", "enable", { keys, confirm: true })).status, 409);
    assert.equal((await run(db, "admin", "permission", { keys, permission: "approved", attributionConfirmed: true, confirm: true })).status, 200);
    assert.equal((await run(db, "admin", "test", { keys })).status, 200);
    assert.equal(stored[0].validation.fingerprint, sourceFingerprint(stored[0]));
    assert.equal((await run(db, "admin", "enable", { keys, confirm: true })).status, 200);
    const runtime = mergeManagedConflictSources([], { rows: stored, status: "current" });
    assert.equal(runtime[0].id, id);
    assert.equal(runtime[0].enabled, true);
    assert.equal(runtime[0].type, "rss");
    assert.equal(runtime[0].context_only, true);
    assert.equal(runtime[0].map_eligible, false);
    assert.equal(mergeManagedConflictSources([], { rows: stored, status: "unavailable" })[0].enabled, false);
    assert.equal(mergeManagedConflictSources([], { rows: stored, status: "current" }, ["https://other.org/atom.xml"]).length, 0);
});

test("provider probing refuses private, mixed-resolution and metadata destinations before connecting", async () => {
    let requests = 0;
    for (const address of ["127.0.0.1", "169.254.169.254", "172.20.0.10", "100.64.1.1", "::ffff:127.0.0.1", "fd00::1"]) {
        const fetch = createPublicSourceFetch({
            resolve: async () => [{ address: "1.1.1.1", family: 4 }, { address, family: address.includes(":") ? 6 : 4 }],
            connect: () => { requests++; },
        });
        await assert.rejects(fetch("https://publisher.org/feed"), /Blocked source address/);
        await assert.rejects(fetch("https://169.254.169.254/latest/meta-data/"), /Blocked source URL/);
    }
    assert.equal(requests, 0);
});

test("local admin requires an explicit development flag, loopback peer and dedicated database", () => {
    const env = { NODE_ENV: "development", STRATOPS_LOCAL_ADMIN_ENABLED: "true",
        STRATOPS_LOCAL_ADMIN_SUPABASE_URL: "http://127.0.0.1:54321", STRATOPS_LOCAL_ADMIN_SUPABASE_SERVICE_ROLE_KEY: "local-test" };
    const req = { get: () => "localhost:8080", socket: { remoteAddress: "127.0.0.1" }, headers: {} };
    assert.equal(isLocalAdminRequest(req, env), true);
    assert.equal(isLocalAdminRequest(req, { ...env, NODE_ENV: "production" }), false);
    assert.equal(isLocalAdminRequest({ ...req, headers: { "x-forwarded-host": "localhost:8080" } }, env), false);
    assert.deepEqual(localAdminDatabase(env), { url: "http://127.0.0.1:54321", key: "local-test" });
    assert.throws(() => localAdminDatabase({ ...env, STRATOPS_LOCAL_ADMIN_SUPABASE_URL: "https://production.supabase.co" }));
});
