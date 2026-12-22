import { createRequire } from "node:module";

const { retiredOrigin, portalOrigin } = createRequire(import.meta.url)("./stratops-domains.json");

export function normalizeStratOpsAssetOrigin(value) {
    const origin = String(value || "").trim().replace(/\/+$/, "");
    return [retiredOrigin, new URL(retiredOrigin).hostname].includes(origin.toLowerCase()) ? portalOrigin : origin;
}

export function readStratOpsAssetOrigin(env) {
    return normalizeStratOpsAssetOrigin(env.CLOUDFRONT_URL || env.AWS_CLOUDFRONT_URL || env.CLOUDFRONT_DOMAIN);
}
