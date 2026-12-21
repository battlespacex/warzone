import { createHash } from "node:crypto";
import { navalHistoryMemberToken } from "./routes.accounts.js";

export async function authorizeNavalHistory(req, {
    getSupabaseClient,
    getSessionToken = navalHistoryMemberToken,
} = {}) {
    const token = getSessionToken(req);
    if (!token) return { allowed: false, status: 401 };
    try {
        const { data, error } = await getSupabaseClient().rpc("stratops_member_session", {
            p_session: createHash("sha256").update(token).digest("hex"),
            p_logout: false,
        }).abortSignal(AbortSignal.timeout(5500));
        if (error) return { allowed: false, status: 503 };
        const allowed = typeof data?.name === "string";
        return { allowed, status: allowed ? 200 : 401 };
    } catch {
        return { allowed: false, status: 503 };
    }
}
