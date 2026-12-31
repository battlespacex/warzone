import { randomUUID } from "node:crypto";
import { collectionHold, managedSourceId, PERMISSIONS, publicSourceUrl, readManagedSourceRegistry,
    SOURCE_LIMIT, SOURCE_SCHEMA, sourceDuplicateIndex, sourceFingerprint, sourceKey, sourceUrlKey } from "../../shared/managed-source-registry.js";
import { readContextArticlePolicy } from "../../worker/src/context-article-policy.js";
import { readSourceCsv, readSourceWorkbook, writeSourceWorkbook, WORKBOOK_LIMIT } from "./source-workbook.js";

const editableFields = ["publisher", "name", "family", "endpoint", "type", "category", "region", "country",
    "language", "enabled", "reuseDocumentation", "attributionRequirements", "notes", "articlePath"];
const types = ["rss", "atom", "website", "html", "telegram", "api", "candidate"];
const maxText = { notes: 1000, attributionRequirements: 300, articlePath: 250, endpoint: 2048, reuseDocumentation: 2048 };
const text = (value) => typeof value === "string" ? value.trim() : "";
const same = (a, b) => (a ?? "") === (b ?? "");

function buildSourceChange(input, existing) {
    const fields = {};
    for (const field of editableFields) {
        if (!Object.hasOwn(input, field)) continue;
        if (field === "enabled") {
            if (input[field] === "" || input[field] == null) continue;
            const value = String(input[field]).trim().toLowerCase();
            if (!["true", "false", "1", "0"].includes(value)) throw new Error("Enabled must be TRUE or FALSE");
            fields.enabled = value === "true" || value === "1";
            continue;
        }
        const value = text(input[field]);
        if (!same(existing?.[field], value) &&
            (value.length > (maxText[field] || 100) || /[\x00-\x1f]/.test(value))) throw new Error(`Invalid ${field}`);
        fields[field] = value;
    }
    for (const field of ["endpoint", "reuseDocumentation"]) {
        if (fields[field] && !same(existing?.[field], fields[field])) {
            fields[field] = publicSourceUrl(fields[field], { httpsOnly: field === "reuseDocumentation" });
            if (!fields[field]) throw new Error(`Invalid public URL in ${field}`);
        }
    }
    const source = Object.fromEntries(editableFields.flatMap(field => {
        const value = fields[field] ?? existing?.[field];
        return value == null ? [] : [[field, value]];
    }));
    source.name ||= source.publisher;
    const migrating = existing?.canManageEndpoint === true && existing.runtimeMode === "static" &&
        ["endpoint", "type", "articlePath"].some(field => !same(existing[field], source[field]));
    const runtimeMode = migrating ? "managed" : existing?.runtimeMode || (existing && existing.origin !== "review" ? "static" : "managed");
    const job = existing?.job || "conflict";
    const id = existing?.id || (source.endpoint && managedSourceId(source.endpoint));
    if (!source.publisher || !source.name || !id || (!source.endpoint && !existing)) throw new Error("Publisher, name and source URL are required");
    if (existing && input.job && text(input.job) !== job) throw new Error("Collection Pipeline is protected");
    if (!existing && input.job && text(input.job) !== "conflict") throw new Error("New sources use the conflict registry");
    if (runtimeMode === "managed") {
        source.type = (source.type || "rss").toLowerCase();
        if (!types.includes(source.type)) throw new Error("Unknown source type");
        if (migrating && !["rss", "atom"].includes(source.type)) throw new Error("This contextual source requires RSS or Atom");
    } else {
        if (["endpoint", "type", "articlePath"].some(field => !same(existing[field], source[field]))) {
            throw new Error("The existing adapter owns its URL, source type and article policy");
        }
        if (!same(source.enabled, existing.enabled) && (!existing.sourceControl?.manageable || job !== "conflict")) {
            throw new Error("The existing adapter owns its enabled status");
        }
        if (source.enabled && !existing.enabled && existing.sourceControl?.requiresProbe && !existing.sourceControl.probeReady) {
            throw new Error("Run the existing source test before enabling");
        }
    }
    if (source.articlePath && runtimeMode === "managed") {
        const address = new URL(source.endpoint);
        address.protocol = "https:";
        const origin = address.origin;
        if (!readContextArticlePolicy({ url: address.href, context_article_policy: { origin, paths: [source.articlePath] } })) {
            throw new Error("Use an approved article path pattern");
        }
    }
    if (source.country && !same(existing?.country, source.country)) {
        if (!/^[A-Z]{2}$/i.test(source.country)) throw new Error("Use an ISO two-letter country code");
        source.country = source.country.toUpperCase();
    }
    const baseline = { ...source, id, job, runtimeMode, knownSource: Boolean(existing), permission: existing?.permission || "unconfirmed",
        validation: existing?.validation || null, lastTest: existing?.lastTest || null };
    if (runtimeMode === "managed" && existing && sourceFingerprint(baseline) !== sourceFingerprint(existing)) {
        baseline.permission = existing.permission === "restricted" ? "restricted" : "unconfirmed";
        baseline.validation = null;
        baseline.lastTest = null;
    }
    return baseline;
}

export function previewSourceChanges(inventory, inputs) {
    if (!Array.isArray(inputs) || inputs.length > SOURCE_LIMIT) throw new Error("Too many source rows");
    const existing = new Map(inventory.map(row => [sourceKey(row), row]));
    const existingIds = new Map();
    const duplicates = sourceDuplicateIndex(inventory);
    for (const row of inventory) {
        const matches = existingIds.get(row.id) || [];
        matches.push(row);
        existingIds.set(row.id, matches);
    }
    const seen = new Map();
    return inputs.map((input, index) => {
        const number = Number.isSafeInteger(input?.rowNumber) && input.rowNumber >= 2 ? input.rowNumber : index + 2;
        try {
            const id = text(input.id);
            const job = text(input.job);
            const identities = existingIds.get(id);
            const before = id ? (job && existing.get(`${job}/${id}`)) || (identities?.length === 1 && identities[0]) : null;
            if (id && !before) throw new Error("Unknown or ambiguous Source ID");
            const next = buildSourceChange(input, before);
            const key = sourceKey(next);
            const newEndpoint = !before || sourceUrlKey(before.endpoint) !== sourceUrlKey(next.endpoint);
            const enabling = Boolean(before && !before.enabled && next.enabled);
            const submitted = { publisher: next.publisher, url: next.endpoint };
            const matches = duplicates.matches(next, before, { enabling: enabling && !newEndpoint });
            if (seen.has(key) || ((newEndpoint || enabling) && matches.exact.length)) {
                const prior = seen.get(key);
                const exact = matches.exact.length || !prior ? matches.exact : [{
                    id: prior.id, publisher: prior.publisher, url: prior.endpoint, region: prior.region,
                    category: prior.category, pipeline: prior.job, enabled: prior.enabled === true,
                    rowNumber: prior.rowNumber, reason: "Same Source ID in this workbook",
                }];
                return { number, status: "duplicate", submitted, exact,
                    reason: seen.has(key) ? "Source ID appears more than once in this import" : "The feed already exists" };
            }
            seen.set(key, { ...next, rowNumber: number });
            if (newEndpoint) duplicates.add({ ...next, rowNumber: number });
            const changes = editableFields.flatMap(field => !same(before?.[field], next[field]) ?
                [{ field, before: before?.[field] ?? null, after: next[field] ?? null }] : []);
            const hold = next.runtimeMode === "managed" ? collectionHold(next, { fresh: !before?.enabled }) : null;
            if (next.enabled && hold) next.enabled = false;
            return { number, status: before ? changes.length ? "modified" : "unchanged" : "new",
                changes, next, hold, overlaps: matches.overlaps,
                previouslyEnabled: before?.enabled === true, requestedEnabled: fieldsEnabled(input, before) };
        } catch (error) {
            const draft = Object.fromEntries(editableFields.flatMap(key =>
                typeof input?.[key] === "string" ? [[key, key === "endpoint" || key === "reuseDocumentation" ?
                    publicSourceUrl(input[key]) || "" : input[key].slice(0, maxText[key] || 100)]] : []));
            return { number, status: "invalid", reason: error.message, draft };
        }
    });
}

const fieldsEnabled = (input, before) => input.enabled == null || input.enabled === "" ? before?.enabled === true :
    ["true", "1"].includes(String(input.enabled).trim().toLowerCase());

function reviewPreview(preview) {
    const nextRows = preview.rows.filter(row => row.next);
    return { id: preview.id, revision: preview.revision, rows: preview.rows, summary: {
        total: preview.rows.length,
        ...Object.fromEntries(["new", "modified", "unchanged", "duplicate", "invalid"].map(status =>
            [status, preview.rows.filter(row => row.status === status).length])),
        permissionReview: nextRows.filter(row => row.next.runtimeMode === "managed" && row.next.permission !== "approved").length,
        technicalValidation: nextRows.filter(row => row.next.runtimeMode === "managed" && !row.next.validation?.ok).length,
        eligible: nextRows.filter(row => row.next.runtimeMode === "managed" && !row.hold).length,
    } };
}

export function createAudienceSourceRegistry({ sourceSummary, clock = Date.now, fetchImpl = fetch,
    port = process.env.STRATOPS_ADMIN_WORKER_PORT || "" }) {
    const previews = new Map();
    async function mutation(db, session, operation, revision, changes) {
        const result = await db.rpc("stratops_manage_source_registry", {
            p_session: session, p_operation: operation, p_revision: revision, p_changes: changes,
        }).abortSignal(AbortSignal.timeout(8000));
        if (result.error) return { status: 503, body: { error: "source_registry_unavailable" } };
        if (result.data == null) return { status: 403 };
        if (result.data.error) return { status: 409, body: result.data };
        sourceSummary.invalidate?.();
        return { status: 200, body: result.data };
    }
    async function test(session, source) {
        if (!/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535 || source.runtimeMode !== "managed" ||
            !["rss", "atom"].includes(source.type)) return { ok: false, reason: "Unsupported collection adapter" };
        const response = await fetchImpl(`http://127.0.0.1:${port}/diagnostics/source-preview`, {
            method: "POST", headers: { "content-type": "application/json", "X-StratOps-Admin-Session": session },
            body: JSON.stringify({ id: source.id, endpoint: source.endpoint, articlePath: source.articlePath,
                showPreviews: source.permission === "approved" }),
            redirect: "error", signal: AbortSignal.timeout(22000),
        });
        if (!response.ok) return { ok: false, busy: response.status === 429, httpStatus: null,
            reason: response.status === 429 ? "Worker probe limit reached" : "Worker probe unavailable" };
        const result = await response.json();
        if (source.permission !== "approved") delete result.previews;
        return result;
    }
    return async (db, session, action, body = {}) => {
        if (action === "history") return mutation(db, session, "history", null, null);
        if (action === "refresh") { sourceSummary.invalidate?.(); return { status: 200, body: { ok: true } }; }
        const state = await readManagedSourceRegistry(db);
        if (action === "snapshot") return { status: 200, body: { schemaVersion: SOURCE_SCHEMA, ...state } };
        if (action === "restore" && body.confirm === true && Number.isSafeInteger(body.revision)) {
            if (!Number.isSafeInteger(body.expectedRevision)) return { status: 400 };
            return mutation(db, session, "restore", body.expectedRevision, { revision: body.revision });
        }
        let current = await sourceSummary(db);
        if (current.revision !== state.revision) {
            sourceSummary.invalidate?.();
            current = await sourceSummary(db);
        }
        if (action === "template") return { status: 200, workbook: await writeSourceWorkbook(current, { template: true }) };
        if (current.inventory !== "worker" || current.inventoryLimited || current.revision !== state.revision) {
            return { status: 503, body: { error: "source_inventory_unavailable" } };
        }
        if (action === "export") return { status: 200, workbook: await writeSourceWorkbook(current) };
        if (action === "preview") {
            let inputs;
            if (typeof body.workbook === "string" && body.workbook.length <= Math.ceil(WORKBOOK_LIMIT / 3) * 4 &&
                /^[a-z0-9+/]+={0,2}$/i.test(body.workbook)) {
                const bytes = Buffer.from(body.workbook, "base64");
                inputs = body.format === "csv" ? readSourceCsv(bytes) : await readSourceWorkbook(bytes);
            } else if (Array.isArray(body.rows)) inputs = body.rows;
            else return { status: 400, body: { error: "source_invalid_workbook" } };
            for (const [id, entry] of previews) if (entry.expires <= clock()) previews.delete(id);
            if (previews.size >= 12) previews.delete(previews.keys().next().value);
            const preview = { id: randomUUID(), owner: session, expires: clock() + 15 * 60_000, revision: state.revision, inputs,
                rows: previewSourceChanges(current.sources, inputs) };
            previews.set(preview.id, preview);
            return { status: 200, body: reviewPreview(preview) };
        }
        if (["apply", "test_preview", "match_existing", "correct_row"].includes(action)) {
            const preview = previews.get(body.preview);
            if (preview?.owner !== session || preview.expires <= clock() || preview.revision !== state.revision) {
                return { status: 409, body: { error: "source_revision_changed" } };
            }
            if (action === "correct_row") {
                const index = preview.rows.findIndex(row => row.number === body.row && row.status === "invalid");
                if (index < 0 || !body.values || typeof body.values !== "object") return { status: 400 };
                preview.inputs[index] = { ...preview.inputs[index], ...body.values, rowNumber: body.row };
                preview.rows = previewSourceChanges(current.sources, preview.inputs);
                return { status: 200, body: reviewPreview(preview) };
            }
            if (action === "match_existing") {
                const index = preview.rows.findIndex(row => row.number === body.row && row.status === "duplicate");
                const match = preview.rows[index]?.exact.find(row => !row.rowNumber &&
                    row.id === body.id && row.pipeline === body.pipeline);
                if (!match) return { status: 400 };
                const original = current.sources.find(row => row.id === match.id && row.job === match.pipeline);
                if (!original) return { status: 409, body: { error: "source_revision_changed" } };
                const proposed = { ...preview.inputs[index], id: match.id, job: match.pipeline, rowNumber: body.row };
                if (original.runtimeMode === "static") {
                    for (const field of ["endpoint", "type", "articlePath", "enabled"]) delete proposed[field];
                }
                preview.inputs[index] = proposed;
                preview.rows = previewSourceChanges(current.sources, preview.inputs);
                return { status: 200, body: reviewPreview(preview) };
            }
            const selected = Array.isArray(body.rows) ? new Set(body.rows) : new Set();
            const chosen = preview.rows.filter(row => selected.has(row.number) && ["new", "modified"].includes(row.status));
            if (!chosen.length || chosen.length !== selected.size) return { status: 400 };
            if (action === "test_preview") {
                if (chosen.length !== 1) return { status: 400 };
                preview.expires = clock() + 15 * 60_000;
                const row = chosen[0];
                const result = await test(session, row.next);
                const { previews: articles, rejections, ...validation } = result;
                row.articles = articles;
                row.testResult = result.busy ? result : validation;
                if (!result.busy) row.next.validation = { ...validation, fingerprint: sourceFingerprint(row.next), at: new Date(clock()).toISOString() };
                row.hold = collectionHold(row.next, { fresh: true });
                row.next.enabled = row.requestedEnabled && !row.hold;
                return { status: 200, body: reviewPreview(preview) };
            }
            if (body.confirm !== true) return { status: 400 };
            const receipt = await mutation(db, session, "import", state.revision, chosen.map(({ next, requestedEnabled, previouslyEnabled }) => ({
                ...next, enabled: next.runtimeMode === "managed" ?
                    requestedEnabled && !collectionHold(next, { fresh: !previouslyEnabled }) : next.enabled,
            })));
            if (receipt.status === 200) previews.delete(body.preview);
            return receipt;
        }
        if (!["test", "enable", "disable", "permission"].includes(action)) return { status: 400 };
        const keys = new Set(Array.isArray(body.keys) ? body.keys : []);
        if (keys.size < 1 || keys.size > 25 || (action !== "test" && body.confirm !== true)) return { status: 400 };
        const sources = current.sources.filter(row => keys.has(sourceKey(row)));
        if (sources.length !== keys.size || (["permission", "test"].includes(action) && keys.size !== 1)) return { status: 400 };
        const changes = [];
        let tested;
        const duplicateIndex = sourceDuplicateIndex(current.sources);
        for (const original of sources) {
            const next = buildSourceChange({}, original);
            if (action === "permission") {
                if (next.runtimeMode !== "managed" || !PERMISSIONS.includes(body.permission) ||
                    (body.permission === "approved" && (body.attributionConfirmed !== true || !next.reuseDocumentation || !next.attributionRequirements))) return { status: 400 };
                next.permission = body.permission;
                if (next.permission !== "approved") next.enabled = false;
            } else if (action === "test") {
                const result = await test(session, next);
                if (result.busy) return { status: 429, body: result };
                tested = result;
                const { previews: _articles, rejections, ...validation } = result;
                next.lastTest = { ...validation, fingerprint: sourceFingerprint(next), at: new Date(clock()).toISOString() };
                if (result.ok || !next.enabled || collectionHold(next)) next.validation = next.lastTest;
            } else {
                next.enabled = action === "enable";
                if (next.enabled && !original.enabled) {
                    const { exact } = duplicateIndex.matches(next, original, { enabling: true });
                    if (exact.length) return { status: 409, body: { error: "source_duplicate", exact,
                        submitted: { publisher: next.publisher, url: next.endpoint } } };
                    duplicateIndex.add(next);
                }
                if ((next.runtimeMode === "static" && (!original.sourceControl?.manageable ||
                    (next.enabled && original.sourceControl.requiresProbe && !original.sourceControl.probeReady))) ||
                    (next.enabled && next.runtimeMode === "managed" && collectionHold(next, { fresh: !original.enabled }))) {
                    return { status: 409, body: { error: "source_not_eligible" } };
                }
            }
            changes.push(next);
        }
        const receipt = await mutation(db, session, action, state.revision, changes);
        return action === "test" && receipt.status === 200 ? { ...receipt, body: { ...receipt.body, validation: tested } } : receipt;
    };
}
