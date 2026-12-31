import express from "express";
import { createClient } from "@supabase/supabase-js";
import { fileURLToPath } from "node:url";
import { mountAccounts } from "./routes.accounts.js";
import { mountAudienceAdmin } from "./routes.audience-admin.js";
import { isLocalAdminRequest, localAdminDatabase } from "./local-audience-admin.js";

const { url, key } = localAdminDatabase();
const app = express();
const getDb = () => createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
const settings = { enabled: true, localDev: true, campaignsEnabled: false, mail: {} };
app.use((req, res, next) => isLocalAdminRequest(req) ? next() : res.sendStatus(403));
for (const [path, file] of [["/audience-admin-sign-in", "local-sign-in.html"], ["/audience-admin-sign-in.js", "local-sign-in.js"]]) {
    app.get(path, (_req, res) => {
        res.set({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "default-src 'none'; script-src 'self'; connect-src 'self'; form-action 'none'; frame-ancestors 'none'" });
        res.sendFile(fileURLToPath(new URL(`./audience-admin/${file}`, import.meta.url)), { cacheControl: false });
    });
}
mountAudienceAdmin(app, { settings, getDb });
mountAccounts(app, { settings, getDb });
export const server = app.listen(8080, "127.0.0.1", () =>
    console.log("Local Audience Administration at http://localhost:8080/api/stratops/audience-admin/"));
