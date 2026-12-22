import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const workerRoot = path.resolve(__dirname, "..");

let envLoaded = false;

export function isProductionSeedEndpoint(value) {
    try {
        const endpoint = new URL(value);
        return endpoint.protocol === "https:" && !endpoint.username && !endpoint.password &&
            !/^(?:localhost\.?$|.*\.localhost\.?$|127\.|0\.0\.0\.0$|\[(?:::|::1|::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4})\]$)/i.test(endpoint.hostname);
    } catch {
        return false;
    }
}

export function loadWorkerEnv() {
    if (envLoaded) return;
    const envFile = process.env.NODE_ENV === "production" ? ".env.production" : ".env.local";
    const result = dotenv.config({
        path: path.join(workerRoot, envFile),
        override: false,
    });
    if (result.error && result.error.code !== "ENOENT") {
        throw new Error(`Unable to read worker configuration ${envFile}`);
    }
    envLoaded = true;
}
