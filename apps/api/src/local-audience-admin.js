export const localAdminOrigin = "http://localhost:8080";

export function localAdminEnabled(env = process.env) {
    return env.NODE_ENV === "development" && env.STRATOPS_LOCAL_ADMIN_ENABLED === "true";
}

export function isLocalAdminRequest(req, env = process.env) {
    return localAdminEnabled(env) && req.get("Host") === "localhost:8080" &&
        ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress) &&
        !Object.keys(req.headers).some(name => name === "forwarded" || name === "via" || name.startsWith("x-forwarded-"));
}

export function localAdminDatabase(env = process.env) {
    if (!localAdminEnabled(env)) throw new Error("Enable the development-only Audience Administration server");
    const raw = env.STRATOPS_LOCAL_ADMIN_SUPABASE_URL || "";
    const url = new URL(raw);
    if (!["http:", "https:"].includes(url.protocol) || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
        url.username || url.password || url.pathname !== "/" || url.search || url.hash ||
        !env.STRATOPS_LOCAL_ADMIN_SUPABASE_SERVICE_ROLE_KEY) {
        throw new Error("Set the dedicated local Supabase URL and local service role key");
    }
    return { url: url.origin, key: env.STRATOPS_LOCAL_ADMIN_SUPABASE_SERVICE_ROLE_KEY };
}
