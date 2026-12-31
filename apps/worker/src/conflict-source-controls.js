import { getAllConflictSources } from "./conflict-sources.js";
import { createQuotaFetch } from "../../shared/provider-quota.js";
import { parseAbsolutePublicationDate } from "./conflict-article-publication.js";
import { parseLiveHtmlSource } from "./conflict-live-fetcher.js";
import { extractTelegramPreviewMessages } from "./conflict-telegram-fetcher.js";
import { probeConflictRssSource } from "./conflict-rss-fetcher.js";
import { publicSourceFetch } from "./public-source-fetch.js";

const prefix = "conflict-source:";
const probePrefix = "conflict-probe:";
const day = 24 * 60 * 60 * 1000;
const manageableTypes = new Set(["rss", "html", "telegram"]);

export function conflictSourceControls(source) {
    const supported = manageableTypes.has(source.type) && (source.enabled !== false || source.requires_context_probe === true);
    const manageable = supported && source.context_reuse_hold !== true;
    let publicUrl = false;
    try {
        const url = new URL(source.url);
        publicUrl = url.protocol === "https:" && !url.username && !url.password &&
            ![...url.searchParams.keys()].some(name => /key|token|secret|auth|pass|sig/i.test(name));
    } catch { /* Registry entries without a public URL are status-only. */ }
    return { manageable, testable: supported && publicUrl, requiresProbe: source.requires_context_probe === true };
}

export async function probeConfiguredConflictSource(source, now = Date.now()) {
    if (!conflictSourceControls(source).testable) return { ok: false, httpStatus: null };
    if (source.type === "rss") return probeConflictRssSource(source, now, { fetchImpl: publicSourceFetch });
    try {
        const response = await createQuotaFetch({ fetchImpl: publicSourceFetch })(source.url, { redirect: "error", signal: AbortSignal.timeout(8000) });
        if (!response.ok || !response.body || !response.headers.get("content-type")?.includes("text/html")) {
            return { ok: false, httpStatus: response.status };
        }
        const chunks = [];
        let size = 0;
        for await (const chunk of response.body) {
            size += chunk.length;
            if (size > 1_048_576) return { ok: false, httpStatus: response.status };
            chunks.push(chunk);
        }
        const html = Buffer.concat(chunks).toString("utf8");
        const parser = source.type === "telegram" ? extractTelegramPreviewMessages : parseLiveHtmlSource;
        const entries = parser(html, source);
        const dates = entries.map(item => Date.parse(parseAbsolutePublicationDate(item.published_at) || ""))
            .filter(time => Number.isFinite(time) && time <= now);
        return { ok: true, entries: entries.length, recent72h: dates.filter(time => time > now - 3 * day).length,
            latestPublication: dates.length ? new Date(Math.max(...dates)).toISOString() : null };
    } catch { return { ok: false, httpStatus: null }; }
}

export async function readConflictSourceControls(db) {
    const { data, error } = await db.from("worker_state").select("state_key,last_message_id,updated_at")
        .or("state_key.like.conflict-source:*,state_key.like.conflict-probe:*")
        .limit(800).abortSignal(AbortSignal.timeout(4000));
    if (error) throw error;
    return new Map((data || []).map(row => [row.state_key, row]));
}

export function configuredConflictSources(controls, now = Date.now(), sources = getAllConflictSources({ includeDisabled: true })) {
    return sources.map(source => {
        const capabilities = conflictSourceControls(source);
        if (!capabilities.manageable) return capabilities.testable ? { ...source, sourceControl: capabilities } : source;
        const override = controls.get(prefix + source.id);
        const probe = controls.get(probePrefix + source.id);
        const probeAt = probe?.updated_at || null;
        const probeReady = Number(probe?.last_message_id) === 1 && Date.parse(probeAt) > now - day;
        // Require fresh evidence when switching a staged feed on. A later failing
        // collection is handled by the existing worker cooldown and health checks.
        const enabled = override ? Number(override.last_message_id) === 1 &&
            (!source.requires_context_probe || Number(probe?.last_message_id) === 1) : source.enabled !== false;
        return { ...source, enabled, sourceControl: { ...capabilities, probeAt, probeReady, override: Boolean(override) },
            ...(override && !enabled && { disabled_reason: "Disabled by an administrator." }) };
    });
}
