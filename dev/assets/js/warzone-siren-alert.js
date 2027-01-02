// File Path: /assets/js/warzone-siren-alert.js
// ── Config ─────────────────────────────────────────────────────────────────────
import { isStratOpsFeatureEnabled } from "./stratops-feature-config.js";
import { isLayerEnabled, onLayerChange } from "./warzone-layers.js";
import { isUnverifiedSirenReport } from "../../../apps/shared/event-location-policy.js";

const MAX_VISIBLE = 8; 
const AUTO_DISMISS = {
    red: 15000,   // 12s
    orange: 12000,   // 10s
    yellow: 10000,    // 8s
};
// ── Stack ──────────────────────────────────────────────────────────────────────
// Stack container lives in partials/popups.html → #wz-siren-stack
// Banner template lives in partials/popups.html → #tpl-siren-banner
let __stack = [];   // [ { id, el, timer } ]
let __seq = 0;
let __sirenLoopTimer = null;
let __sirenAudioEl = null;
let __devAlertPreviewActive = false;
let alertSoundEnabled = false;
const seenNotifications = new Map();
const notificationWindow = 15 * 60_000;
const SIREN_STYLE_MODE = false;
const ALERT_EMOJI_RE = /(?:\p{Extended_Pictographic}|\p{Emoji_Presentation}|[\u{1F1E6}-\u{1F1FF}]|[\uFE0E\uFE0F\u200D\u20E3])/gu;
function getStack() {
    return document.getElementById("wz-siren-stack");
}
export function sanitizeAlertDisplayText(value = "") {
    return String(value || "")
        .replace(ALERT_EMOJI_RE, " ")
        .replace(/\s+/g, " ")
        .trim();
}
export function getAlertCategory(title = "", meta = "", level = "orange") {
    const text = `${title} ${meta}`.toLowerCase();
    if (/\b(sirens?|air raid|red alert|take shelter)\b/.test(text)) return "SIREN ACTIVITY";
    if (/\b(airspace|notam|flight restriction)\b/.test(text)) return "AIRSPACE ACTIVITY";
    if (/\b(strike|missile|rocket|drone attack|impact)\b/.test(text)) return "STRIKE ACTIVITY";
    if (/\b(gnss|gps|navigation|jamming|spoofing)\b/.test(text)) return "NAVIGATION / GNSS ALERT";
    if (/\b(security|evacuation|infrastructure)\b/.test(text)) return "SECURITY EVENT";
    return level === "yellow" ? "INTELLIGENCE UPDATE" : "OPERATIONAL ALERT";
}
// ── Classify level from event ──────────────────────────────────────────────────
export function classifyAlertLevel(event) {
    if (!event) return "orange";
    const title = String(event.title || "").toLowerCase();
    const summary = String(event.summary || "").toLowerCase();
    const full = `${title} ${summary}`;
    // Red — active, immediate, going off right now
    if (
        full.includes("going off") ||
        full.includes("activated") ||
        full.includes("firing") ||
        full.includes("take shelter immediately") ||
        (full.includes("siren") && full.includes("now")) ||
        event.severity === "critical"
    ) return "red";
    // Yellow — unconfirmed, incoming warning
    if (
        full.includes("incoming") ||
        full.includes("unconfirmed") ||
        full.includes("warning") ||
        full.includes("possible") ||
        full.includes("expected")
    ) return "yellow";
    // Orange — default confirmed siren report
    return "orange";
}
// ── Source + time meta line ────────────────────────────────────────────────────
function formatMeta(event) {
    const parts = [];
    const src = String(event?.source_name || "").toLowerCase().trim();
    if (src && !src.includes("dev test")) {
        let sourceLabel = "";
        if (src.includes("telegram")) sourceLabel = "Telegram OSINT";
        else if (src.includes("reddit")) sourceLabel = "Reddit";
        else if (src.includes("ads-b")) sourceLabel = "ADS-B";
        else if (src.includes("ais")) sourceLabel = "AIS";
        else sourceLabel = "OSINT Feed";
        parts.push(`via ${sourceLabel}`);
    }
    if (event?.occurred_at) {
        try {
            const d = new Date(event.occurred_at);
            const hh = String(d.getHours()).padStart(2, "0");
            const mm = String(d.getMinutes()).padStart(2, "0");
            parts.push(`${hh}:${mm}`);
        } catch { }
    }
    return parts.join(" · ");
}
// ── Dismiss one banner ─────────────────────────────────────────────────────────
function dismiss(id) {
    const idx = __stack.findIndex(s => s.id === id);
    if (idx < 0) return;
    const item = __stack[idx];
    clearTimeout(item.timer);
    item.el.classList.add("is-closing");
    item.el.addEventListener("animationend", () => {
        try { item.el.remove(); } catch { }
    }, { once: true });
    // Fallback remove
    setTimeout(() => { try { item.el.remove(); } catch { } }, 400);
    __stack.splice(idx, 1);
    if (!__stack.some(entry => entry.sound)) {
        stopSirenLoop();
    }
}
// ── Remove oldest if over cap ──────────────────────────────────────────────────
function enforceCap() {
    while (__stack.length >= MAX_VISIBLE) {
        dismiss(__stack[0].id);
    }
}
function startSirenLoop() {
    if (
        !alertSoundEnabled ||
        !isStratOpsFeatureEnabled("alerts.audibleSirens")
    ) return;
    if (__sirenLoopTimer) return;
    if (!__sirenAudioEl) return;
    const play = () => {
        try {
            __sirenAudioEl.currentTime = 0;
            __sirenAudioEl.play().catch(stopSirenLoop);
        } catch { }
    };
    // play once immediately
    play();
    // then every 10 seconds
    __sirenLoopTimer = setInterval(() => {
        play();
    }, 10000);
}
function stopSirenLoop() {
    if (__sirenLoopTimer) {
        clearInterval(__sirenLoopTimer);
        __sirenLoopTimer = null;
    }
    try { __sirenAudioEl?.pause(); } catch { }
}
export function bindAlertSoundControl(button = document.getElementById("wz-alert-sound-toggle")) {
    if (!button || button.dataset.bound) return;
    button.dataset.bound = "true";
    button.hidden = !isStratOpsFeatureEnabled("alerts.audibleSirens");
    try { alertSoundEnabled = localStorage.getItem("wz_alert_sound") === "on"; } catch { }
    const sync = () => button.setAttribute("aria-pressed", String(alertSoundEnabled));
    sync();
    button.addEventListener("click", () => {
        alertSoundEnabled = !alertSoundEnabled;
        try { localStorage.setItem("wz_alert_sound", alertSoundEnabled ? "on" : "off"); } catch { }
        sync();
        if (!alertSoundEnabled) { stopSirenLoop(); return; }
        try {
            __sirenAudioEl ||= new Audio("/assets/audio/stratops-siren.mp3");
            __sirenAudioEl.volume = 0.7;
            // The opt-in click previews the alert sound and supplies a user gesture.
            if (__stack.some(item => item.sound)) startSirenLoop();
            else __sirenAudioEl.play().catch(() => {});
        } catch { }
    });
    if (alertSoundEnabled) {
        try {
            __sirenAudioEl = new Audio("/assets/audio/stratops-siren.mp3");
            __sirenAudioEl.volume = 0.7;
        } catch { }
    }
}
function clearSirenStackImmediately() {
    __stack.forEach((item) => {
        clearTimeout(item.timer);
        try { item.el.remove(); } catch { }
    });
    __stack = [];
    stopSirenLoop();
    if (__sirenAudioEl) {
        try {
            __sirenAudioEl.pause();
            __sirenAudioEl.currentTime = 0;
        } catch { }
    }
}
onLayerChange((id) => {
    if ((id === "alerts" || id === "*") && !isLayerEnabled("alerts")) {
        clearSirenStackImmediately();
    }
});
export function setSirenAlertDevPreviewActive(active = false) {
    const nextActive = active === true;
    if (__devAlertPreviewActive === nextActive) return __devAlertPreviewActive;
    __devAlertPreviewActive = nextActive;
    clearSirenStackImmediately();
    return __devAlertPreviewActive;
}
// ── Main API ───────────────────────────────────────────────────────────────────
export function showSirenAlert({ title, meta = "", category = "", level = "orange", sound = true, pulse = true, devPreview = false } = {}) {
    const isDevPreview = devPreview === true;
    if (!isDevPreview && !isLayerEnabled("alerts")) return null;
    if (__devAlertPreviewActive && !isDevPreview) return null;
    if (isDevPreview && !__devAlertPreviewActive) return null;
    if (!isDevPreview) enforceCap();
    const id = ++__seq;
    const stack = getStack();
    if (!stack) return null;
    const tpl = document.getElementById("tpl-siren-banner");
    if (!tpl) return null;
    const banner = tpl.content.cloneNode(true).firstElementChild;
    if (!Object.hasOwn(AUTO_DISMISS, level)) level = "orange";
    banner.className = `wz-siren-banner wz-siren-banner--${level}`;
    banner.classList.toggle("wz-siren-banner--steady", pulse === false);
    banner.dataset.alertId = id;
    if (isDevPreview) banner.dataset.devAlertPreview = "1";
    const displayTitle = sanitizeAlertDisplayText(title) || "Operational activity reported";
    const displayMeta = sanitizeAlertDisplayText(meta);
    banner.querySelector(".wz-siren-category").textContent = sanitizeAlertDisplayText(category) || getAlertCategory(displayTitle, displayMeta, level);
    banner.querySelector(".wz-siren-title").textContent = displayTitle;
    const metaEl = banner.querySelector(".wz-siren-meta");
    if (displayMeta) {
        metaEl.textContent = displayMeta;
        metaEl.hidden = false;
    } else {
        metaEl.hidden = true;
    }
    banner.querySelector(".wz-siren-close").addEventListener("click", (e) => {
        e.stopPropagation();
        if (isDevPreview && __devAlertPreviewActive) return;
        dismiss(id);
    });
    stack.appendChild(banner);
    if (!isDevPreview && sound) {
        startSirenLoop();
    }
    const timer = isDevPreview || SIREN_STYLE_MODE
        ? null
        : setTimeout(() => dismiss(id), AUTO_DISMISS[level] || 10000);
    __stack.push({ id, el: banner, timer, sound, devPreview: isDevPreview });
    return banner;
}
// ── From normalized event ──────────────────────────────────────────────────────
export function sirenAlertFromEvent(event) {
    if (!isStratOpsFeatureEnabled("alerts.sirenBroadcasts")) return;
    const eligible = automaticAlertEligibility(event);
    if (!eligible) return;
    const { warning, key, time } = eligible;
    if (seenNotifications.has(key)) return;
    for (const [id, timestamp] of seenNotifications) {
        if (timestamp < Date.now() - notificationWindow || seenNotifications.size >= 256) seenNotifications.delete(id);
    }
    const level = classifyAlertLevel(event);
    const title = event.display_title || event.title;
    const meta = formatMeta(event);
    const shown = showSirenAlert({ title, meta, level, sound: warning,
        category: warning ? "PUBLIC SAFETY WARNING" : "REPORTED DEVELOPMENT" });
    if (shown) seenNotifications.set(key, time);
}
export function automaticAlertEligibility(event = {}, now = Date.now()) {
    if (event.raw?._context_only || event.isSimulation || event.is_simulation || event.disputed ||
        isUnverifiedSirenReport(event) || /disputed/i.test(event.verification_state || event.metadata?.event_quality?.corroboration_state || "")) return null;
    const disposition = event.metadata?.incident_disposition || event.metadata?.normalization?.incident_disposition;
    if (disposition && disposition !== "reported_incident") return null;
    const title = event.display_title || event.title;
    const key = event.alert_key || event.dedupe_key || event.id;
    const time = Date.parse(event.metadata?.timeline?.published_at || event.published_at || event.occurred_at || "");
    if (!key || !title || !Number.isFinite(time) || time > now || time < now - notificationWindow) return null;
    const warning = event.category === "alert" && /\b(?:warning|sirens?|air raid|shelter|evacuat\w*|all clear)\b/i.test(title);
    const significant = ["high", "critical"].includes(event.severity) && ["strike", "alert", "airspace"].includes(event.category);
    return warning || significant ? { key: String(key), time, warning } : null;
}
// ── isSirenEvent — tighter check than before ──────────────────────────────────
// Only real siren/air-raid events, NOT news articles that mention sirens
export function isSirenEvent(event) {
    if (!event) return false;
    const category = String(event.category || "").toLowerCase();
    const title = String(event.title || "").toLowerCase();
    const summary = String(event.summary || "").toLowerCase();
    // Category-based: explicit alert type
    if (category === "alert") return true;
    // Title must START with or be primarily about sirens
    // NOT just mentioning sirens in passing (like a news article)
    const sirenPhrases = [
        "sirens", "air raid", "red alert", "take shelter",
        "rocket alert", "incoming missile", "missile alert",
        "air defense", "home front", "color red",
    ];
    // Title must contain siren phrase AND be short (< 120 chars — real alert, not article)
    const hasSirenPhrase = sirenPhrases.some(p => title.includes(p));
    const isShortTitle = title.length < 120;
    if (hasSirenPhrase && isShortTitle) return true;
    // Summary-based only if category strongly suggests it
    if (category === "strike" && summary.includes("siren") && summary.length < 200) return true;
    return false;
}
if (SIREN_STYLE_MODE) {
    window.addEventListener("DOMContentLoaded", () => {
        setTimeout(() => {
            showSirenAlert({
                title: "SIRENS GOING OFF IN: TEL AVIV, HAIFA, CENTRAL ISRAEL",
                meta: "via Telegram",
                level: "red",
                sound: false
            });
            showSirenAlert({
                title: "SIRENS REPORTED IN: BEIRUT, SOUTHERN LEBANON",
                meta: "via Telegram",
                level: "orange",
                sound: false
            });
            showSirenAlert({
                title: "INCOMING THREAT — NORTHERN ISRAEL",
                meta: "via Alert Feed",
                level: "yellow",
                sound: false
            });
        }, 300);
    });
}
