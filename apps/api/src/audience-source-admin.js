import { readWorkerSnapshot } from "./audience-source-summary.js";

const sourceId = /^[a-z0-9][a-z0-9._-]{0,99}$/;

export function createAudienceSourceAdmin({ port = process.env.STRATOPS_ADMIN_WORKER_PORT || "", fetchImpl = fetch } = {}) {
    return async (db, session, { id, operation, confirm }) => {
        if (typeof id !== "string" || !sourceId.test(id) || !["enable", "disable", "test"].includes(operation) ||
            (operation !== "test" && confirm !== true)) return { status: 400 };
        const snapshot = await readWorkerSnapshot(port, fetchImpl);
        if (!snapshot?.sourceInventory) return { status: 503, body: { error: "source_control_unavailable" } };
        const source = snapshot.sourceInventory.find(row => row.job === "conflict" && row.id === id);
        if (!source?.sourceControl?.[operation === "test" ? "testable" : "manageable"]) {
            return { status: 409, body: { error: "source_not_manageable" } };
        }
        if (operation === "test") {
            const response = await fetchImpl(`http://127.0.0.1:${port}/diagnostics/source-test/${id}`, {
                headers: { "X-StratOps-Admin-Session": session }, signal: AbortSignal.timeout(24000), redirect: "error",
            });
            if (!response.headers.get("content-type")?.includes("application/json")) return { status: 503 };
            const body = await response.json();
            const validStatus = new Set([200, 403, 409, 429, 503]);
            return { status: validStatus.has(response.status) ? response.status : 503, body };
        }
        const receipt = await db.rpc("stratops_conflict_source_admin", {
            p_session: session, p_id: id, p_operation: operation,
            p_requires_probe: source.sourceControl.requiresProbe === true,
        }).abortSignal(AbortSignal.timeout(5000));
        if (receipt.error) return { status: 503, body: { error: "source_control_unavailable" } };
        if (receipt.data == null) return { status: 403 };
        if (receipt.data.error) return { status: 409, body: { error: receipt.data.error } };
        if (receipt.data.ok !== true) return { status: 503 };
        return { status: 200, body: { ok: true } };
    };
}
