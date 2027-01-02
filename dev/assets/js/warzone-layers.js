// File Path: /assets/js/warzone-layers.js
import { cloneComponentTemplate } from "./warzone-component-templates.js";
import { civilianObservationLayer } from "../../../apps/shared/civilian-map-observations.js";
import {
    getStratOpsLayerFeaturePath,
    getStratOpsWidgetFeaturePath,
    isStratOpsFeatureEnabled,
} from "./stratops-feature-config.js";

const LAYER_WIDGETS = {
    aircraft: ["aircraft", "Air Tracker"],
    naval: ["naval", "Naval Tracker"],
    "orbital-assets": ["orbital", "Orbital Satellite Intel"],
    airspace: ["airspace", "Airspace Status"],
    cyber: ["cyber", "Cyber Status"],
    gnss: ["gnss", "GNSS Interference"],
    aoi: ["aoi", "AOI Intelligence"],
    "aviation-notam": ["notices", "Published Notices"],
    "airspace-tfr": ["notices", "Published Notices"],
    "naval-warnings": ["notices", "Published Notices"],
    "military-exercises": ["notices", "Published Notices"],
};

const ALL_LAYER_DEFS = [
    ...['aviation-notam','airspace-tfr','naval-warnings','military-exercises'].map((id,i)=>({id,label:['Aviation NOTAM','Airspace / TFR','Naval Warnings','Military Exercise Areas'][i],description:'Published notices; coverage depends on approved sources',icon:'AREA',color:'#ff7820',uiOnly:true})),
    { id: "strikes", label: "Shelling / Ground Strikes", description: "Artillery, shelling, and uncategorized impact reports", icon: "STK", color: "#ff2a2a" },
    { id: "missiles", label: "Missiles & Rockets", description: "Missile and rocket activity on the map", icon: "MSL", color: "#ff5500" },
    { id: "drones", label: "Drone / UAV Activity", description: "Drone sightings and drone-delivered strike reports", icon: "UAV", color: "#ffcc00" },
    { id: "airstrikes", label: "Air-Delivered Strikes", description: "Aircraft-delivered strike and bombing reports", icon: "AIR", color: "#ff7820" },
    { id: "aircraft", label: "Air Tracker", description: "Live military aircraft telemetry and movement", icon: "TRK", color: "#33d90a", premium: true },
    // airspace is uiOnly — it controls the Airspace Status widget visibility.
    // It is intentionally decoupled from the "aircraft" layer so toggling
    // live flight tracks on the globe does NOT affect the airspace panel.
    { id: "airspace", label: "Airspace Status", description: "Regional closure and restriction status widget", icon: "GLO", color: "#33d9ff", uiOnly: true, premium: true },
    { id: "naval", label: "Naval Activity", description: "Military naval contacts and vessel-linked signals", icon: "NAV", color: "#9b7bff", premium: true },
    { id: "military-bases", label: "Military Bases", description: "Known military base and installation locations", icon: "BASE", color: "#3a8eff", uiOnly: true, premium: true },
    { id: "gnss", label: "GNSS Jamming", description: "Sanitized GNSS/GPS Jamming zones and navigation anomaly cells", icon: "GNSS", color: "#ffd24d", premium: true },
    { id: "ranges", label: "Radar / Threat Ranges", description: "Estimated fighter, AWACS, naval-defense, and SAM coverage envelopes", icon: "RNG", color: "#33d9ff", premium: true },
    { id: "sweepers", label: "Radar Sweepers", description: "Animated sweep sectors for active radar and air-defense envelopes", icon: "SWP", color: "#18e2db", uiOnly: true, premium: true },
    { id: "alerts", label: "Alerts & Sirens", description: "Warning banners, sirens, and alert signals", icon: "ALT", color: "#ff2a2a" },
    { id: "cyber", label: "Cyber Operations", description: "Cyber threat and network disruption signals", icon: "CYB", color: "#9b7bff", premium: true },
    { id: "thermal", label: "Thermal / Fires", description: "Thermal anomalies, fires, and heat events", icon: "THM", color: "#ff6600" },
    { id: "recon", label: "Recon / Intelligence", description: "Reconnaissance and intelligence-linked events", icon: "REC", color: "#00d9b2" },
    { id: "seismic", label: "Seismic / Explosions", description: "Seismic signals and blast-related detections", icon: "SEIS", color: "#ffdd00" },
    // { id: "news", label: "News / Reports", icon: "NEWS", color: "#888" },
    { id: "hotspots", label: "Activity Areas", description: "Passive density circles behind clickable event markers", icon: "AREA", color: "#00d8b2", uiOnly: true },
    { id: "aoi", label: "Areas of Interest", description: "Draw and scan a selected operational area", icon: "AOI", color: "#18e2db", uiOnly: true },
    { id: "orbital-assets", label: "Orbital Satellite Intel", description: "Public orbital estimates for military-associated and dual-use satellites", icon: "ORB", color: "#9fd7ff", premium: true },
    { id: "satellite-imagery", label: "Satellite Observations", description: "Available Sentinel imagery and geographically matched event observations", icon: "IMG", color: "#18e2db", uiOnly: true, premium: true },
    { id: "terrain", label: "Satellite Basemap", description: "Satellite basemap imagery on the globe", icon: "SAT", color: "#4a9eff", uiOnly: true },
    { id: "map-labels", label: "Map Labels", description: "Country, province, city and place names on the map", icon: "LBL", color: "#9fd7ff", uiOnly: true },
    { id: "region-plate", label: "Raised Regions", description: "Elevated selected-region focus plate", icon: "REG", color: "#18e2db", uiOnly: true },
    { id: "country-borders", label: "Country Borders", description: "Country boundary line overlay on the globe", icon: "BRD", color: "#33e1ff", uiOnly: true },
];

const LAYER_DEFS = ALL_LAYER_DEFS.filter((layer) => {
    const featurePath = getStratOpsLayerFeaturePath(layer.id);
    return !featurePath || isStratOpsFeatureEnabled(featurePath);
});
const PANEL_LAYER_DEFS = LAYER_DEFS.filter((layer) => layer.panelHidden !== true);

const STORAGE_KEY = "wz_layer_state";
const WZ_LAYER_LAYOUT_VERSION_KEY = "wz_layer_layout_version";
const WZ_LAYER_LAYOUT_VERSION = "2026-07-map-layers-pane";
export const DASHBOARD_DEFAULT_LAYER_STATE = Object.freeze({
    "aviation-notam": false,
    "airspace-tfr": false,
    "naval-warnings": false,
    "military-exercises": false,
    strikes: true,
    missiles: true,
    drones: true,
    airstrikes: true,
    aircraft: false,
    airspace: true,
    naval: false,
    "military-bases": false,
    gnss: false,
    ranges: false,
    sweepers: false,
    alerts: true,
    cyber: true,
    thermal: true,
    recon: true,
    seismic: true,
    hotspots: true,
    aoi: false,
    "orbital-assets": false,
    "satellite-imagery": true,
    terrain: true,
    "map-labels": false,
    "region-plate": false,
    "country-borders": false,
});
const TRACKER_ISOLATION_BASE_LAYER_IDS = new Set([
    'aviation-notam','airspace-tfr','naval-warnings','military-exercises',
    "gnss",
    "orbital-assets",
    "aoi",
    "terrain",
    "map-labels",
    "region-plate",
    "country-borders",
]);
let __layerWarningPending = false;
let __layerStateGeneration = 0;
let __startupLayerStateRestored = false;
const LAYER_SECTIONS = [
    {
        id: "kinetic-activity",
        title: "Kinetic Activity",
        layers: ["strikes", "missiles", "drones", "airstrikes"],
    },
    {
        id: "intelligence-threat-monitoring",
        title: "Threat Intelligence",
        layers: ["recon", "ranges", "sweepers"],
    },
    {
        id: "alerts-detection",
        title: "Alerts Detection",
        layers: ["alerts", "thermal", "seismic"],
    },
    {
        id: "operational-areas",
        title: "Operational Areas",
        layers: ["hotspots", "aoi",'aviation-notam','airspace-tfr','naval-warnings','military-exercises'],
    },
    {
        id: "live-operations",
        title: "Live Operations",
        layers: ["aircraft", "airspace", "naval"],
    },
    {
        id: "infrastructure-disruptions",
        title: "Infrastructure Disruptions",
        layers: ["cyber", "gnss"],
    },
    {
        id: "space-intelligence",
        title: "Space Intelligence",
        layers: ["orbital-assets", "satellite-imagery"],
    },
    {
        id: "strategic-overlays",
        title: "Strategic Overlays",
        layers: ["military-bases", "terrain", "map-labels", "country-borders", "region-plate"],
    },
];
const LAYER_ICON_CLASS_BY_ID = {
    strikes: "stratops-ico-assets-alert-1",
    missiles: "stratops-ico-assets-alert-1",
    drones: "stratops-ico-assets-alert-1",
    airstrikes: "stratops-ico-assets-alert-1",
    alerts: "stratops-ico-assets-alert-1",
    thermal: "stratops-ico-assets-alert-1",
    seismic: "stratops-ico-assets-alert-1",
    aircraft: "stratops-ico-circle-1",
    airspace: "stratops-ico-circle-1",
    naval: "stratops-ico-circle-1",
    cyber: "stratops-ico-circle-1",
    gnss: "stratops-ico-circle-1",
    recon: "stratops-ico-focus-1",
    hotspots: "stratops-ico-focus-1",
    aoi: "stratops-ico-focus-1",
    "military-bases": "stratops-ico-focus-1",
    ranges: "stratops-ico-focus-1",
    sweepers: "stratops-ico-focus-1",
    "region-plate": "stratops-ico-focus-1",
    "orbital-assets": "stratops-ico-hexa-1",
    "satellite-imagery": "stratops-ico-hexa-1",
    terrain: "stratops-ico-hexa-1",
    "map-labels": "stratops-ico-hexa-1",
    "country-borders": "stratops-ico-hexa-1",
};

let __layerState = {};
let __callbacks = [];
let __layerStateLoaded = false;
const PERFORMANCE_WARNING_LIMIT = 3;
const PERFORMANCE_WARNING_EXCLUDED = new Set(["terrain", "map-labels", "region-plate", "satellite-imagery", "aoi"]);
const DEV_INSPECTION_LAYER_IDS = new Set(["sweepers", "satellite-imagery"]);
const EVENT_CONTEXT_LAYER_IDS = [
    "strikes",
    "missiles",
    "drones",
    "airstrikes",
    "recon",
    "alerts",
    "thermal",
    "seismic",
    "cyber",
];
const RECOMMENDED_EVENT_CONTEXT_LAYER_IDS = [
    "strikes",
    "missiles",
    "drones",
    "airstrikes",
    "recon",
];
const DERIVED_LAYER_DEPENDENCY_IDS = new Set(["satellite-imagery"]);
const NAVAL_LAYER_SUBTYPES = new Set([
    "carrier",
    "amphibious",
    "cruiser",
    "destroyer",
    "frigate",
    "corvette",
    "submarine",
    "ssbn",
    "ssn",
    "ssk",
    "aip_submarine",
    "missile_boat",
    "naval",
    "logistics",
    "patrol",
    "minesweeper",
]);
const AIRCRAFT_LAYER_SUBTYPES = new Set([
    "aircraft",
    "fighter",
    "awacs",
    "recon",
    "isr",
    "tanker",
    "refueler",
    "transport",
    "logistics",
    "logistic",
    "patrol",
    "bomber",
    "vip",
    "helicopter",
]);

LAYER_DEFS.forEach((l) => {
    __layerState[l.id] = DASHBOARD_DEFAULT_LAYER_STATE[l.id] === true;
});

function getLayerDef(id) {
    return LAYER_DEFS.find((l) => l.id === id) || null;
}

function hasPremiumAccess() {
    if (typeof STRATOPS_ACCOUNTS_PUBLIC !== "undefined" && STRATOPS_ACCOUNTS_PUBLIC) return !!window.__stratopsMember;
    if (isStratOpsFeatureEnabled("access.public")) return true;
    const isAuthenticated = !!window.__stratopsAuthState?.isAuthenticated;
    if (!isAuthenticated) return false;
    const body = document.body;
    if (!body?.classList?.contains("is-billing-enabled")) return true;
    return body.classList.contains("is-advanced-tier") || body.classList.contains("is-expert-tier");
}

function isPremiumLayer(id) {
    return !!getLayerDef(id)?.premium;
}

function isDevInspectionEnvironment() {
    if (import.meta.env?.DEV === true) return true;
    if (typeof window === "undefined") return false;
    const hostname = String(window.location?.hostname || "").toLowerCase();
    return hostname === "localhost"
        || hostname === "127.0.0.1"
        || hostname === ""
        || hostname.includes("staging");
}

function canUseLayer(id) {
    if (!isPremiumLayer(id)) return true;
    if (!(typeof STRATOPS_ACCOUNTS_PUBLIC !== "undefined" && STRATOPS_ACCOUNTS_PUBLIC) &&
        DEV_INSPECTION_LAYER_IDS.has(id) && isDevInspectionEnvironment()) return true;
    return hasPremiumAccess();
}

function openPremiumAccessFlow() {
    try {
        if (typeof STRATOPS_ACCOUNTS_PUBLIC !== "undefined" && STRATOPS_ACCOUNTS_PUBLIC) {
            window.__openStratOpsAccount?.(document.activeElement);
            return;
        }
        if (window.__stratopsAuthState?.isAuthenticated) {
            window.__stratopsBilling?.openUpgradeForFeature?.("premiumLayers");
            return;
        }
        window.__openLoginModal?.();
    } catch {
        // ignore
    }
}

function getEffectiveLayerState(id) {
    if (!getLayerDef(id)) return false;
    if (!canUseLayer(id)) return false;
    return __layerState[id] !== false;
}

function isTrackerBlockedLayer(id, state = __layerState) {
    // Layer admission is independent.
    return false;
}

function applyTrackerPriority(state) {
    return state;
}

function enforceBasemapBorders(state, changedId = "") {
    if (state.terrain !== true && state["country-borders"] !== true) {
        state[changedId === "terrain" ? "country-borders" : "terrain"] = true;
    }
    return state;
}
function reconcileTrackerPriority(previousState) {
    // Toggling a tracker must not restore defaults or rewrite other selections.
    return __layerState;
}

function notifyStateTransition(previousState, id, enabled = __layerState[id]) {
    const changedIds = LAYER_DEFS.map(({ id: layerId }) => layerId)
        .filter((layerId) => previousState[layerId] !== __layerState[layerId]);
    if (!changedIds.length) return;
    if (id === "*" || changedIds.length > 1) {
        notifyChange("*", enabled, changedIds);
    } else {
        notifyChange(id, __layerState[id]);
    }
}

function loadState() {
    if (__layerStateLoaded) return;

    LAYER_DEFS.forEach((layer) => {
        __layerState[layer.id] = DASHBOARD_DEFAULT_LAYER_STATE[layer.id] === true;
    });
    __layerStateGeneration += 1;
    __layerStateLoaded = true;
}

export function hydrateLayerStateFromStorage() {
    loadState();
}

export function restoreLayerStateForStartup() {
    if (__startupLayerStateRestored) return;
    __startupLayerStateRestored = true;
    resetLayerStateForFreshLoad();
}

export function resetLayerStateForFreshLoad() {
    __layerStateLoaded = false;
    loadState();
    saveState();
}

function saveState() {
    enforceBasemapBorders(__layerState);
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(__layerState));
        localStorage.setItem(WZ_LAYER_LAYOUT_VERSION_KEY, WZ_LAYER_LAYOUT_VERSION);
    } catch {
        // ignore storage failures
    }
}

// ── Event classifier ───────────────────────────────────────────────────────────
function getEventMetadata(event = {}) {
    const raw = event.metadata;
    if (!raw) return {};
    if (typeof raw === "object") return raw;
    try {
        return JSON.parse(raw);
    } catch {
        return {};
    }
}

function isAircraftTelemetryLayerEvent(event = {}, subcat = "") {
    const metadata = getEventMetadata(event);
    const sourceName = String(event.source_name || "").toLowerCase();
    const reportType = String(event.report_type || "").toLowerCase();
    const trackType = String(event.track_type || metadata.track_type || "").toLowerCase();
    const tags = Array.isArray(event.tags)
        ? event.tags.map((tag) => String(tag || "").toLowerCase())
        : String(event.tags || "").toLowerCase().split(/[,\s]+/).filter(Boolean);
    return (
        trackType === "aircraft" ||
        reportType === "flight_tracking" ||
        sourceName.includes("ads-b") ||
        sourceName.includes("airplanes.live") ||
        sourceName.includes("opensky") ||
        tags.includes("adsb") ||
        tags.includes("flight-tracking") ||
        !!metadata.icao ||
        !!metadata.callsign ||
        !!metadata.registration ||
        !!metadata.type_code ||
        !!metadata.model_name ||
        AIRCRAFT_LAYER_SUBTYPES.has(subcat)
    );
}

export function getEventLayerId(event) {
    if (!event) return "strikes";
    if (civilianObservationLayer(event)) return "environmental";

    const incident = getIncidentClassification(event);
    const cat = incident?.category || String(event.category || "").toLowerCase();
    const weapon = String(incident ? incidentWeaponType(incident) || "" : event.weapon_type || "").toLowerCase();
    const subcat = String(event.subcategory || "").toLowerCase();
    const src = String(event.source_name || "").toLowerCase();
    const metadata = getEventMetadata(event);
    const trackType = String(event.track_type || metadata.track_type || "").toLowerCase();
    const aisKey = String(event.dedupe_key || event.source_key || "").toLowerCase();
    // Routing telemetry is not a claim of verified military identity. Worker
    // candidates deliberately retain category "unverified".
    if (trackType === "naval" || (trackType !== "aircraft" && event.report_type === "signal" &&
        (aisKey.startsWith("ais-") || metadata.mmsi))) return "naval";
    if (trackType === "aircraft") return "aircraft";

    const reportedIncident = /^(?:news|osint|conflict|reddit|strike)$/i.test(event.report_type || "");
    if (reportedIncident && ["air_activity", "naval_activity"].includes(cat)) return "recon";
    if (reportedIncident && cat === "airspace") return "recon";

    if (cat === "alert" || cat === "hazard") return "alerts";
    if (cat === "cyber") return "cyber";
    if (cat === "thermal") return "thermal";
    if (cat === "air_activity") return "aircraft";
    if (cat === "naval_activity") return "naval";
    if (cat === "ground_activity") return "recon";
    if (cat === "recon_intel") return "recon";
    if (cat === "unknown_activity") return "strikes";
    if (cat === "recon") return "recon";
    if (cat === "seismic" || cat === "signal") return "seismic";

    if (cat === "military") {
        if (!reportedIncident && NAVAL_LAYER_SUBTYPES.has(subcat)) return "naval";
        if (!reportedIncident && isAircraftTelemetryLayerEvent(event, subcat)) return "aircraft";
        if (["drone", "uav", "shahed"].includes(subcat)) return "drones";
        return "recon";
    }

    if (cat === "strike") {
        if (/drone|uav|shahed|kamikaze/.test(weapon)) return "drones";
        if (/air.?strike|bomb|f-\d+|jas/.test(weapon)) return "airstrikes";
        if (/missile|rocket|ballistic|cruise/.test(weapon)) return "missiles";
        return "strikes";
    }

    if (src.includes("telegram") || src.includes("reddit") || src.includes("gdelt") || src.includes("twitter")) {
        // "news" is not an active layer toggle in the current UI, so keep
        // these events on the default combat layer instead of hiding them.
        return "strikes";
    }

    return "strikes";
}

export function isEventVisible(event) {
    const layerId = getEventLayerId(event);
    if (layerId === "environmental") return false;
    if (!getLayerDef(layerId)) {
        return getEffectiveLayerState("strikes");
    }
    return getEffectiveLayerState(layerId);
}

export function isLayerEnabled(id) {
    return getEffectiveLayerState(id);
}

function countWarnableEnabledLayers(state = __layerState) {
    return LAYER_DEFS.reduce((count, layer) => {
        if (PERFORMANCE_WARNING_EXCLUDED.has(layer.id)) return count;
        if (!canUseLayer(layer.id)) return count;
        return count + (state[layer.id] ? 1 : 0);
    }, 0);
}

function buildSingleToggleState(id, enabled) {
    const state = {
        ...__layerState,
        [id]: !!enabled,
    };
    return enforceBasemapBorders(enabled && (id === "aircraft" || id === "naval")
        ? applyTrackerPriority(state)
        : state, id);
}

function getTrackerIncompatibleActiveLayerIds(id) {
    if (id !== "aircraft" && id !== "naval") return [];
    const nextState = buildSingleToggleState(id, true);
    return LAYER_DEFS
        .map((layer) => layer.id)
        .filter((layerId) => getEffectiveLayerState(layerId) && nextState[layerId] === false);
}

function buildAllEnabledState() {
    const nextState = { ...__layerState };
    PANEL_LAYER_DEFS.forEach((layer) => {
        if (!canUseLayer(layer.id)) return;
        nextState[layer.id] = true;
    });
    return applyTrackerPriority(nextState);
}

function shouldWarnForLayerTransition(nextState) {
    const currentCount = countWarnableEnabledLayers(__layerState);
    const nextCount = countWarnableEnabledLayers(nextState);
    return nextCount > PERFORMANCE_WARNING_LIMIT && nextCount > currentCount;
}

function openSharedModal(modal, callback) {
    if (!modal) return;
    if (typeof window.__warzoneOpenSharedModal === "function") {
        window.__warzoneOpenSharedModal(modal, callback);
        return;
    }
    modal.hidden = false;
    requestAnimationFrame(() => {
        modal.classList.add("is-visible");
        callback?.();
    });
}

function closeSharedModal(modal, callback) {
    if (!modal) {
        if (typeof callback === "function") callback();
        return;
    }
    if (typeof window.__warzoneCloseSharedModal === "function") {
        window.__warzoneCloseSharedModal(modal, callback);
        return;
    }
    modal.classList.remove("is-visible");
    window.setTimeout(() => {
        modal.hidden = true;
        if (typeof callback === "function") callback();
    }, 220);
}

function requestPerformanceApproval({ mode = "toggle", pendingId = "", nextCount = 0 } = {}) {
    const modal = document.getElementById("wz-layer-warning-modal");
    if (!modal) return Promise.resolve(mode !== "tracker");
    if (__layerWarningPending) return Promise.resolve(false);
    __layerWarningPending = true;

    const titleEl = document.getElementById("wz-layer-warning-title");
    const summaryEl = document.getElementById("wz-layer-warning-summary");
    const detailEl = document.getElementById("wz-layer-warning-detail");
    const closeBtn = document.getElementById("wz-layer-warning-close");
    const backBtn = document.getElementById("wz-layer-warning-back");
    const confirmBtn = document.getElementById("wz-layer-warning-confirm");
    const pendingDef = getLayerDef(pendingId);
    const nextLabel = pendingDef?.label || "additional layer";
    const trackerLabel = pendingId === "aircraft" ? "Aircraft Tracking"
        : pendingId === "naval" ? "Naval Tracking" : "Orbital Intelligence";
    const activityLabel = pendingId === "aircraft" ? "live aircraft activity"
        : pendingId === "naval" ? "naval activity" : "satellite tracking";
    const previousFocus = document.activeElement;
    const setButtonLabel = (button, label) => {
        if (!button) return;
        const text = Array.from(button.childNodes || []).find((node) => node.nodeType === 3 && node.textContent.trim());
        if (text) text.textContent = ` ${label} `;
        else button.append(document.createTextNode(label));
    };
    setButtonLabel(backBtn, "Cancel");
    setButtonLabel(confirmBtn, "Continue");

    if (titleEl) {
        titleEl.textContent = mode === "tracker"
            ? `Enable ${trackerLabel}?`
            : mode === "all"
                ? "Maximum Sensor Loadout"
                : "High-Load Layer Activation";
    }
    if (summaryEl) {
        summaryEl.textContent = mode === "tracker"
            ? `Enabling ${trackerLabel} adds ${activityLabel} alongside your selected map layers. Additional tracking may increase resource usage.`
            : mode === "all"
                ? "Activating the full multi-domain stack will increase render load and can slow battlespace responsiveness across the globe."
                : `Enabling ${nextLabel} will raise the live stack to ${nextCount} active layers and can slow tactical map performance.`;
    }
    if (detailEl) {
        detailEl.textContent = mode === "tracker"
            ? "Your other layer selections will remain unchanged."
            : "Heavy radar envelopes, sweeper sectors, hotspot labels, and dense event overlays increase processing load. Proceed only if you want the expanded operational picture despite the slower response time.";
    }

    return new Promise((resolve) => {
        let settled = false;
        const finish = (approved) => {
            if (settled) return;
            settled = true;
            closeBtn?.removeEventListener("click", handleCancel);
            backBtn?.removeEventListener("click", handleCancel);
            confirmBtn?.removeEventListener("click", handleApprove);
            document.removeEventListener("keydown", handleKeydown, true);
            closeSharedModal(modal, () => {
                __layerWarningPending = false;
                previousFocus?.focus?.();
                resolve(approved);
            });
        };
        const handleCancel = () => finish(false);
        const handleApprove = () => finish(true);
        const handleKeydown = (event) => {
            if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                handleCancel();
            } else if (event.key === "Tab") {
                const controls = [closeBtn, backBtn, confirmBtn].filter((control) => control && !control.disabled);
                const index = controls.indexOf(document.activeElement);
                if (controls.length && (index < 0 || (event.shiftKey ? index === 0 : index === controls.length - 1))) {
                    event.preventDefault();
                    controls[event.shiftKey ? controls.length - 1 : 0]?.focus?.();
                }
            }
        };
        closeBtn?.addEventListener("click", handleCancel);
        backBtn?.addEventListener("click", handleCancel);
        confirmBtn?.addEventListener("click", handleApprove);
        document.addEventListener("keydown", handleKeydown, true);
        openSharedModal(modal, () => { if (!settled) backBtn?.focus?.(); });
    });
}
export function setLayer(id, enabled) {
    if (!getLayerDef(id)) return false;
    if (enabled && (isTrackerBlockedLayer(id))) return false;

    if (enabled && !canUseLayer(id)) {
        notifyChange(id, false);
        return false;
    }

    const previousState = { ...__layerState };
    if (previousState[id] === !!enabled) return previousState[id];
    const previousTrackerState = { ...__layerState };
    __layerState[id] = !!enabled;
    enforceBasemapBorders(__layerState, id);
    reconcileTrackerPriority(previousTrackerState);
    saveState();
    notifyStateTransition(previousState, id);
    return __layerState[id];
}

export function toggleLayer(id) {
    if (!getLayerDef(id)) return false;

    if (!canUseLayer(id)) {
        openPremiumAccessFlow();
        notifyChange(id, false);
        return false;
    }

    return setLayer(id, !__layerState[id]);
}

export async function requestLayerToggle(id) {
    if (!getLayerDef(id)) return false;
    if (__layerWarningPending) return false;
    if (isTrackerBlockedLayer(id)) return false;

    const currentlyEnabled = getEffectiveLayerState(id);
    if (currentlyEnabled) {
        return setLayer(id, false);
    }

    if (!canUseLayer(id)) {
        openPremiumAccessFlow();
        notifyChange(id, false);
        return false;
    }

    const generation = __layerStateGeneration;
    const isTracker = id === "aircraft" || id === "naval" || id === "orbital-assets";
    if (isTracker) {
        const approved = await requestPerformanceApproval({ mode: "tracker", pendingId: id });
        if (!approved) {
            return false;
        }
        if (generation !== __layerStateGeneration || !canUseLayer(id)) return false;
    }
    const nextState = buildSingleToggleState(id, true);
    if (!isTracker && shouldWarnForLayerTransition(nextState)) {
        const approved = await requestPerformanceApproval({
            mode: "toggle",
            pendingId: id,
            nextCount: countWarnableEnabledLayers(nextState),
        });
        if (!approved) {
            notifyChange(id, false);
            return false;
        }
    }
    if (generation !== __layerStateGeneration) return false;
    return setLayer(id, true);
}

function getAvailableLayerDefs(ids = []) {
    return ids
        .map((id) => getLayerDef(id))
        .filter(Boolean)
        .filter((layer) => canUseLayer(layer.id));
}

function hasAnyEventContextLayerEnabled() {
    return EVENT_CONTEXT_LAYER_IDS.some((id) => getEffectiveLayerState(id));
}

function getDerivedLayerDependencyState(targetId = "") {
    if (!DERIVED_LAYER_DEPENDENCY_IDS.has(targetId)) {
        return { ready: true, missingLayers: [] };
    }

    const missingIds = [];

    // Satellite observations are attached to report markers and Activity Areas.
    if (!hasAnyEventContextLayerEnabled()) {
        missingIds.push(...RECOMMENDED_EVENT_CONTEXT_LAYER_IDS);
    }

    // Satellite Observations are event-linked and, at regional zoom levels,
    // rely on Activity Areas for visible operational context.
    if (targetId === "satellite-imagery" && !getEffectiveLayerState("hotspots")) {
        missingIds.unshift("hotspots");
    }

    const uniqueIds = [...new Set(missingIds)];
    return {
        ready: uniqueIds.length === 0,
        missingLayers: getAvailableLayerDefs(uniqueIds),
    };
}

function requestDerivedLayerDependencyApproval(targetId = "", missingLayers = []) {
    const modal = document.getElementById("wz-layer-dependency-warning-modal");
    if (!modal) return Promise.resolve(false);

    const headerEl = document.getElementById("wz-layer-dependency-warning-header");
    const titleEl = document.getElementById("wz-layer-dependency-warning-title");
    const summaryEl = document.getElementById("wz-layer-dependency-warning-summary");
    const detailEl = document.getElementById("wz-layer-dependency-warning-detail");
    const listEl = document.getElementById("wz-layer-dependency-required-layers");
    const closeBtn = document.getElementById("wz-layer-dependency-warning-close");
    const cancelBtn = document.getElementById("wz-layer-dependency-warning-cancel");
    const confirmBtn = document.getElementById("wz-layer-dependency-warning-confirm");

    const targetDef = getLayerDef(targetId);
    const targetLabel = targetDef?.label || "Selected layer";

    if (headerEl) headerEl.textContent = targetLabel;
    if (titleEl) titleEl.textContent = "Supporting Layers Required";

    if (summaryEl) {
        summaryEl.textContent = targetId === "hotspots"
            ? "Activity Areas visualize concentrations derived from operational event layers. No compatible event context is currently active."
            : "Satellite Observations are linked to operational events and regional activity context. One or more supporting layers are currently disabled.";
    }

    if (detailEl) {
        detailEl.textContent =
            "Activate the required supporting layers to use this feature now. Cancel keeps the selected feature off and leaves your current map layers unchanged.";
    }

    if (listEl) {
        listEl.replaceChildren(...missingLayers.map(layer => {
            const item = document.createElement("li");
            item.textContent = layer.label;
            return item;
        }));
        listEl.hidden = missingLayers.length === 0;
    }

    if (confirmBtn) confirmBtn.textContent = "Activate Layers";

    return new Promise((resolve) => {
        let settled = false;

        const finish = (approved) => {
            if (settled) return;
            settled = true;
            closeBtn?.removeEventListener("click", handleCancel);
            cancelBtn?.removeEventListener("click", handleCancel);
            confirmBtn?.removeEventListener("click", handleApprove);
            closeSharedModal(modal, () => resolve(approved));
        };

        const handleCancel = () => finish(false);
        const handleApprove = () => finish(true);

        closeBtn?.addEventListener("click", handleCancel);
        cancelBtn?.addEventListener("click", handleCancel);
        confirmBtn?.addEventListener("click", handleApprove);

        openSharedModal(modal);
    });
}

function activateDerivedLayerWithDependencies(targetId = "", missingLayers = [], container) {
    if (isTrackerBlockedLayer(targetId)) return false;
    missingLayers.forEach((layer) => {
        if (!layer?.id || !canUseLayer(layer.id) || isTrackerBlockedLayer(layer.id)) return;
        __layerState[layer.id] = true;
    });
    __layerState[targetId] = true;
    applyTrackerPriority(__layerState);

    saveState();
    syncAllLayerItemStates(container);
    notifyChange("*", true);
    updateBulkToggleState(container);

    return getEffectiveLayerState(targetId);
}

export function onLayerChange(cb) {
    __callbacks.push(cb);
    return () => { const index = __callbacks.indexOf(cb); if (index >= 0) __callbacks.splice(index, 1); };
}

function notifyChange(id, val, changedIds = null) {
    enforceBasemapBorders(__layerState, id);
    __layerStateGeneration += 1;
    const container = document.getElementById("wz-layer-panel");
    if (container) {
        if (id === "*") {
            syncAllLayerItemStates(container);
        } else if (id === "aircraft" || id === "naval" || id === "orbital-assets") {
            syncAllLayerItemStates(container);
        } else {
            const item = container.querySelector(`[data-layer="${id}"]`);
            if (item) syncLayerItemState(item, id);
        }
        updateBulkToggleState(container);
    }

    __callbacks.forEach((cb) => {
        try {
            cb(id, id === "*" ? val : getEffectiveLayerState(id), { ...__layerState }, changedIds);
        } catch {
            // ignore callback errors
        }
    });
}

function syncLayerItemState(item, id) {
    const def = getLayerDef(id);
    const enabled = getEffectiveLayerState(id);
    const blocked = isTrackerBlockedLayer(id);
    const locked = (!!def?.premium && !canUseLayer(id)) || blocked;
    item.setAttribute("tabindex", blocked ? "-1" : "0");
    item.setAttribute("title", def?.description || def?.label || "");

    item.classList.toggle("is-on", enabled);
    item.classList.toggle("is-locked", locked);
    item.classList.toggle("is-premium", !!def?.premium && !isStratOpsFeatureEnabled("access.public"));
    item.setAttribute("aria-disabled", locked ? "true" : "false");
    item.setAttribute("aria-pressed", String(enabled));
    item.setAttribute("data-locked", locked ? "true" : "false");
    const open = item.nextElementSibling;
    if (open?.dataset.openLayerWidget) {
        const feature = getStratOpsWidgetFeaturePath(open.dataset.openLayerWidget);
        open.hidden = !enabled || locked || Boolean(feature && !isStratOpsFeatureEnabled(feature));
    }

    const toggle = item.querySelector(".wz-layer-toggle, .wz-layer-section-toggle");
    if (toggle) {
        toggle.classList.toggle("is-locked", locked);
    }
}

function syncAllLayerItemStates(container) {
    container.querySelectorAll(".wz-layer-item").forEach((item) => {
        syncLayerItemState(item, item.dataset.layer);
    });
    syncAllSectionToggleStates(container);
}

function updateBulkToggleState(container) {
    if (!container) return;

    const allOnBtn = container.querySelector("#wz-layers-all-on");
    const allOffBtn = container.querySelector("#wz-layers-all-off");

    if (!allOnBtn || !allOffBtn) return;

    const actionableItems = Array.from(container.querySelectorAll(".wz-layer-item"))
        .filter((item) => item.getAttribute("aria-disabled") !== "true");

    const allOn = actionableItems.length > 0
        && actionableItems.every((item) => item.classList.contains("is-on"));
    const allOff = actionableItems.length > 0
        && actionableItems.every((item) => !item.classList.contains("is-on"));

    allOnBtn.classList.toggle("is-active", allOn);
    allOffBtn.classList.toggle("is-active", allOff);
    updateLayerSummary(container);
    syncAllSectionToggleStates(container);
}

function updateLayerSummary(container) {
    const summary = container?.querySelector(".wz-layers__summary");
    if (!summary) return;
    const enabledCount = PANEL_LAYER_DEFS.reduce((count, layer) => count + (getEffectiveLayerState(layer.id) ? 1 : 0), 0);
    summary.textContent = `${enabledCount} active layer${enabledCount === 1 ? "" : "s"} across the current operational view.`;
}

function setAllLayers(enabled, container) {
    const previousState = { ...__layerState };
    const previousTrackerState = { ...__layerState };
    PANEL_LAYER_DEFS.forEach((l) => {
        if (!canUseLayer(l.id)) return;
        __layerState[l.id] = !!enabled;
    });
    if (enabled) reconcileTrackerPriority(previousTrackerState);

    enforceBasemapBorders(__layerState);
    saveState();
    syncAllLayerItemStates(container);
    notifyStateTransition(previousState, "*", !!enabled);
    updateBulkToggleState(container);
}

function getSectionLayerIds(sectionId = "") {
    const section = getRenderedSections().find((item) => item.id === sectionId);
    return (section?.layers || []).map((layer) => layer.id);
}

function syncSectionToggleState(button, sectionId) {
    if (!button) return;
    const layerIds = getSectionLayerIds(sectionId).filter(canUseLayer);
    const enabledCount = layerIds.filter(getEffectiveLayerState).length;
    const allOn = layerIds.length > 0 && enabledCount === layerIds.length;
    const someOn = enabledCount > 0 && !allOn;
    button.classList.toggle("is-on", allOn);
    button.classList.toggle("is-partial", someOn);
    button.setAttribute("aria-pressed", allOn ? "true" : "false");
    button.setAttribute("title", allOn ? "Turn category off" : "Turn category on");
}

function syncAllSectionToggleStates(container) {
    container?.querySelectorAll("[data-layer-section-toggle]").forEach((button) => {
        syncSectionToggleState(button, button.getAttribute("data-layer-section-toggle") || "");
    });
}

function setSectionLayers(sectionId, enabled, container) {
    const previousState = { ...__layerState };
    const previousTrackerState = { ...__layerState };
    getSectionLayerIds(sectionId).forEach((id) => {
        if (!canUseLayer(id)) return;
        __layerState[id] = !!enabled;
    });
    reconcileTrackerPriority(previousTrackerState);
    enforceBasemapBorders(__layerState);
    saveState();
    syncAllLayerItemStates(container);
    notifyStateTransition(previousState, "*", !!enabled);
    updateBulkToggleState(container);
}

export function refreshLayerAccessUi(changedIds = null) {
    const container = document.getElementById("wz-layer-panel");
    if (!container) return;

    syncAllLayerItemStates(container);
    notifyChange("*", true, changedIds);
    updateBulkToggleState(container);
}

function shouldShowLayerBadge(layer) {
    if (typeof STRATOPS_ACCOUNTS_PUBLIC !== "undefined" && STRATOPS_ACCOUNTS_PUBLIC) return false;
    return Boolean(layer.premium && !isStratOpsFeatureEnabled("access.public"));
}

function getLayerIconClass(layer) {
    return LAYER_ICON_CLASS_BY_ID[layer?.id] || "stratops-ico-circle-1";
}

function renderLayerRow(layer) {
    const wrapper = cloneComponentTemplate("tpl-wz-layer-row");
    const row = wrapper.querySelector(".wz-layer-item");
    const blocked = isTrackerBlockedLayer(layer.id);
    const locked = (layer.premium && !canUseLayer(layer.id)) || blocked;
    row.classList.toggle("is-on", Boolean(getEffectiveLayerState(layer.id)));
    row.classList.toggle("is-premium", Boolean(layer.premium && !isStratOpsFeatureEnabled("access.public")));
    row.classList.toggle("is-locked", Boolean(locked));
    row.dataset.layer = layer.id;
    row.dataset.locked = String(Boolean(locked));
    row.setAttribute("aria-disabled", String(Boolean(locked)));
    row.tabIndex = blocked ? -1 : 0;
    row.title = layer.description || layer.label;
    const icon = row.querySelector(".wz-layer-icon");
    icon.classList.add(getLayerIconClass(layer));
    icon.style.color = layer.color;
    row.querySelector(".wz-layer-label").prepend(document.createTextNode(layer.label));
    if (!shouldShowLayerBadge(layer)) row.querySelector(".wz-layer-badge").remove();
    row.querySelector(".wz-layer-desc").textContent = layer.description || "";
    row.querySelector(".wz-layer-toggle").classList.toggle("is-locked", Boolean(locked));
    const widget = LAYER_WIDGETS[layer.id];
    if (widget) {
        const open = wrapper.querySelector("[data-open-layer-widget]");
        open.dataset.openLayerWidget = widget[0];
        open.setAttribute("aria-label", `Open ${widget[1]} from ${layer.label}`);
    }
    return wrapper;
}

function getRenderedSections() {
    const defsById = new Map(PANEL_LAYER_DEFS.map((layer) => [layer.id, layer]));
    const consumed = new Set();
    const sections = [];

    LAYER_SECTIONS.forEach((section) => {
        const layers = section.layers
            .map((id) => defsById.get(id))
            .filter(Boolean);
        if (!layers.length) return;
        layers.forEach((layer) => consumed.add(layer.id));
        sections.push({
            ...section,
            layers,
        });
    });

    const uncategorized = PANEL_LAYER_DEFS.filter((layer) => !consumed.has(layer.id));
    if (uncategorized.length) {
        sections.push({
            id: "additional-overlays",
            title: "Additional Overlays",
            layers: uncategorized,
        });
    }

    return sections;
}

function bindLayerItem(container, item) {
    const handleToggle = async () => {
        const id = item.dataset.layer;
        if (__layerWarningPending) return;
        if (id === "aircraft" || id === "naval" || id === "orbital-assets") {
            const enabled = await requestLayerToggle(id);
            syncAllLayerItemStates(container);
            updateBulkToggleState(container);
            return enabled;
        }
        if (isTrackerBlockedLayer(id)) return;
        const currentlyEnabled = getEffectiveLayerState(id);
        let newVal = currentlyEnabled;

        if (currentlyEnabled) {
            newVal = setLayer(id, false);
        } else {
            if (DERIVED_LAYER_DEPENDENCY_IDS.has(id)) {
                if (!canUseLayer(id)) {
                    syncLayerItemState(item, id);
                    updateBulkToggleState(container);
                    openPremiumAccessFlow();
                    return;
                }

                const dependencyState = getDerivedLayerDependencyState(id);
                if (!dependencyState.ready) {
                    const approved = await requestDerivedLayerDependencyApproval(
                        id,
                        dependencyState.missingLayers
                    );
                    if (!approved) {
                        syncLayerItemState(item, id);
                        updateBulkToggleState(container);
                        return;
                    }

                    newVal = activateDerivedLayerWithDependencies(
                        id,
                        dependencyState.missingLayers,
                        container
                    );
                    return newVal;
                }
            }

            const nextState = buildSingleToggleState(id, true);
            const incompatibleLayerIds = getTrackerIncompatibleActiveLayerIds(id);
            if (incompatibleLayerIds.length) {
                const approved = await requestPerformanceApproval({ mode: "tracker", pendingId: id });
                if (!approved) {
                    syncLayerItemState(item, id);
                    updateBulkToggleState(container);
                    return;
                }
            }
            if (shouldWarnForLayerTransition(nextState)) {
                const approved = await requestPerformanceApproval({
                    mode: "toggle",
                    pendingId: id,
                    nextCount: countWarnableEnabledLayers(nextState),
                });
                if (!approved) {
                    syncLayerItemState(item, id);
                    updateBulkToggleState(container);
                    return;
                }
            }
            newVal = setLayer(id, true);
        }

        syncLayerItemState(item, id);
        updateBulkToggleState(container);

        if (!newVal && isPremiumLayer(id) && !canUseLayer(id)) {
            openPremiumAccessFlow();
        }
        return newVal;
    };

    const open = item.nextElementSibling;
    const openFeature = () => {
        if (open?.dataset.openLayerWidget && !open.hidden && getEffectiveLayerState(item.dataset.layer)) {
            window.__showWarzoneWidget?.(open.dataset.openLayerWidget, { focus: true });
        }
    };
    if (open?.dataset.openLayerWidget) open.addEventListener("click", openFeature);
    const toggleFromControl = async () => {
        if (await handleToggle()) openFeature();
    };
    item.addEventListener("click", toggleFromControl);
    item.addEventListener("keydown", (event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        void toggleFromControl();
    });
}

// ── Layer panel UI ─────────────────────────────────────────────────────────────
export function initLayerPanel() {
    loadState();

    const container = document.getElementById("wz-layer-panel");
    if (!container) return;

    const list = cloneComponentTemplate("tpl-wz-layer-list");
    for (const section of getRenderedSections()) {
        const group = cloneComponentTemplate("tpl-wz-layer-section");
        const title = group.querySelector("h3");
        title.id = "wz-layer-section-" + section.id;
        title.textContent = section.title.trim().split(/\s+/).join("\n");
        group.setAttribute("aria-labelledby", title.id);
        const toggle = group.querySelector("[data-layer-section-toggle]");
        toggle.dataset.layerSectionToggle = section.id;
        toggle.setAttribute("aria-label", "Toggle " + section.title + " category");
        group.querySelector(".wz-layer-section__count").textContent = section.layers.length;
        const rows = group.querySelector(".wz-layer-section__list");
        rows.id = `${title.id}-layers`;
        const disclosure = group.querySelector("[data-layer-section-disclosure]");
        disclosure.setAttribute("aria-label", `Show or hide ${section.title} layers`);
        disclosure.setAttribute("aria-controls", rows.id);
        disclosure.addEventListener("click", () => {
            const collapsed = group.classList.toggle("wz-layer-section--collapsed");
            disclosure.setAttribute("aria-expanded", String(!collapsed));
        });
        rows.append(...section.layers.map(renderLayerRow));
        list.append(group);
    }
    container.replaceChildren(list);

    syncAllLayerItemStates(container);
    updateBulkToggleState(container);

    container.querySelectorAll(".wz-layer-item").forEach((item) => {
        bindLayerItem(container, item);
    });

    container.querySelectorAll("[data-layer-section-toggle]").forEach((button) => {
        button.addEventListener("click", async (event) => {
            event.stopPropagation();
            if (__layerWarningPending) return;
            const sectionId = button.getAttribute("data-layer-section-toggle") || "";
            const layerIds = getSectionLayerIds(sectionId).filter(canUseLayer);
            const allOn = layerIds.length > 0 && layerIds.every(getEffectiveLayerState);
            if (!allOn) {
                const generation = __layerStateGeneration;
                for (const id of layerIds.filter((id) => ["aircraft", "naval", "orbital-assets"].includes(id) && !getEffectiveLayerState(id))) {
                    if (!await requestPerformanceApproval({ mode: "tracker", pendingId: id }) ||
                        generation !== __layerStateGeneration || !canUseLayer(id)) return;
                }
            }
            setSectionLayers(sectionId, !allOn, container);
        });
    });

    setTimeout(() => {
        LAYER_DEFS.forEach((l) => {
            if (!getEffectiveLayerState(l.id)) {
                notifyChange(l.id, false);
            }
        });

        updateBulkToggleState(container);
    }, 200);

    const handleAuthRefresh = () => {
        refreshLayerAccessUi(LAYER_DEFS.filter(layer => layer.premium).map(layer => layer.id));
    };

    window.addEventListener("stratops-auth-changed", handleAuthRefresh);
    document.addEventListener("wz:auth-success", handleAuthRefresh);
}

export { LAYER_DEFS };
import { getIncidentClassification, incidentWeaponType } from "../../../apps/shared/incident-classification.js";
