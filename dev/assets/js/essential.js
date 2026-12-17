import { isExcludedTrainerAircraftText } from "../../../apps/shared/aircraft-trainer-exclusions.js";
import { mergeMapSnapshot } from "../../../apps/shared/map-event-pages.js";
import { createCountryStatusClassifier, countryStatusTooltip } from "../../../apps/shared/status-signal-policy.js";
import { installCountryStatusTooltip } from './warzone-country-status-tooltip.js';
// File Path: /assets/js/essential.js
import * as Cesium from "cesium";
import { mountEventReplayAction } from "./warzone-event-replay.js";
import { classifyStrikeIntelligence } from "./warzone-event-replay-policy.js";
import { syncStrikeEventArcs } from "./warzone-strike-arc-layer.js";
import { cleanReportMarkupFragments } from "./warzone-report-text.js";
import { aircraftTelemetryNumber, getAircraftTelemetry, renderAircraftTelemetry } from "./warzone-aircraft-telemetry.js";
import { createTrackUpdateQueue, instrumentRealtimeCallback, installRealtimeSocketDiagnostics, recordRealtimeChannelError, recordRealtimeWork, measureRealtimeStage } from "./warzone-realtime-performance.js";
import { initSmoothHomeAnchors } from "./home-anchors.js";
import { supabase, api } from "./supabase.js";
import { aircraftFeedPresentation } from "./warzone-aircraft-feed-state.js";
import { mountObservationControls, closeObservationControls } from './warzone-observation-controls.js';
import { getNavalContactStatus, matchesNavalContactStatus } from "../../../apps/shared/naval-contact-lifecycle.js";
import { updateNewsTicker, updateDefcon } from "./warzone-ui.js";
import { createWarzoneHotspotLayer } from "./warzone-hotspots.js";
import { showSirenAlert, sirenAlertFromEvent, isSirenEvent } from "./warzone-siren-alert.js";
import { initMilitaryTracks, isMilitaryTrackEvent } from "./warzone-military-tracks.js";
import { onRegionChange, filterEventsByRegion, getActiveRegion, getActiveLens, getRegionRequestBounds, isRegionTransitionInFlight } from "./warzone-region-selector.js";
import { initLayerPanel, onLayerChange, isEventVisible, isLayerEnabled, getEventLayerId, LAYER_DEFS, hydrateLayerStateFromStorage, requestLayerToggle } from "./warzone-layers.js";
import { renderRanges, clearRanges, getRangeDiagnostics } from "./warzone-ranges.js";
import { renderSweepers, clearSweepers, getSweeperDiagnostics } from "./warzone-sweeper.js";
import { renderGnssInterferenceLayer, clearGnssInterferenceLayer, getGnssDiagnostics } from "./warzone-gnss.js";
import { resolveEventTheater, getTheaterById } from "./warzone-theaters.js";
import { theaterMatchesRegion } from "./warzone-theaters.js";
import { refreshTheaterReportSummary, updateTheaterPanel } from "./warzone-theater-panel.js";
import {
    getPlatformCategoryClass,
    getPlatformCategoryLabel,
    getPlatformSeverityClass,
    getPlatformSeverityLabel,
} from "./warzone-taxonomy.js";
import {
    MAP_EVENT_HISTORY_WINDOW_MS,
    getReportedConflictMapTimestamp,
    isMapEventHistoricallyRelevant,
    isReportedConflictMapEvent,
    isProcurementHeadline,
    retainReportedConflictMapEvent,
} from "../../../apps/shared/map-event-policy.js";
import {
    hasTrustedMapCoordinates,
    readEventLocation,
} from "../../../apps/shared/event-location-policy.js";
import {
    getAircraftIdentifierAliases,
    getAircraftIdentifierCandidates,
    normalizeAircraftIdentifier,
} from "../../../apps/shared/aircraft-identifiers.js";
import { resolveDisplayCoordinates, eventMatchesBounds } from "./warzone-location-resolver.js";
import {
    upsertLiveTrack,
    clearLiveTrack,
    removeManualLiveTrack,
    clearAllLiveTracks,
    startDevTrackSimulation,
    stopDevTrackSimulation,
    clearLiveTrackSelection,
    focusLiveTrack,
    getAllLiveTrackSnapshots,
    toggleLiveTrackSelection,
    getLiveTrackSelection,
    resumeLiveTrackMotionAfterVisibility,
    bindLiveTrackLifecycleRecovery,
    syncLiveTrackRenderPopulation,
    setLiveTrackVisibilityFilter,
    getLiveTrackDiagnostics,
    getTrackSourceTimestamp,
    mergeLiveTrackHistory,
} from "./warzone-live-airforce.js";
import {
    upsertNavalVessel,
    clearNavalVessel,
    clearPrivateNavalHistory,
    clearNavalSelection,
    renderNavalTrackerWidget,
    getAllNavalSnapshots,
    setNavalLayerVisible,
    setNavalVisibilityFilter,
    getNavalDiagnostics,
} from "./warzone-live-naval.js";
import {
    getPublicAirFeedStatus,
    startPublicAirIngestion,
    refreshPublicAirTracksNow,
    stopPublicAirIngestion,
    getPublicAirIngestionDiagnostics,
} from "./warzone-air-ingestion.js";
import {
    applyStratOpsFeatureVisibility,
    isStratOpsPublicAccessEnabled,
    isStratOpsFeatureEnabled,
    isLocalDeveloperFeatureEnabled,
} from "./stratops-feature-config.js";
import { initPreEntryShowcase } from "./pre-entry-showcase.js";
import { getAssetFocusController } from "./warzone-asset-focus-controller.js";
let __warzoneMilSatsModulePromise = null;
let __warzoneMilSatsInitialized = false;
let __warzoneMilSatsEnableGeneration = 0;
function loadWarzoneMilSatsModule() {
    if (!__warzoneMilSatsModulePromise) {
        __warzoneMilSatsModulePromise = import("./warzone-mil-sats.js")
            .catch((error) => {
                console.warn("Mil-sat module failed to load:", error);
                return null;
            });
    }
    return __warzoneMilSatsModulePromise;
}
function setWarzoneMilSatsEnabledDeferred(enabled) {
    const shouldEnable = enabled !== false;
    const generation = ++__warzoneMilSatsEnableGeneration;
    if (!shouldEnable && !__warzoneMilSatsModulePromise) {
        return Promise.resolve();
    }
    return loadWarzoneMilSatsModule()
        .then((module) => {
            if (!module || generation !== __warzoneMilSatsEnableGeneration ||
                (!shouldEnable && !__warzoneMilSatsInitialized)) return;
            if (!__warzoneMilSatsInitialized) {
                module.initWarzoneMilSats?.(window.__warzoneViewer || null);
                __warzoneMilSatsInitialized = true;
            }
            module.setWarzoneMilSatsEnabled?.(shouldEnable);
        });
}
let __eventsCache = [];
let __allEventsCache = [];
let __visibleEventsCache = [];
let __viewportScoped = false;
let __liveRecentEvents = [];
let __statusEventsCache = [];
let __statusFeedItemsCache = [];
let __statusFeedUnavailable = false;
let __statusFeedPartial = false;
let __statusFeedLoading = false;
let __regionalEventFeed = { state: "loading", lastSuccessAt: null, lastFailureAt: null };
let __statusRefreshPromise = null;
let __statusFeedNextRefreshAt = 0;
let __statusFeedScope = '';
let __statusRefreshTimer = 0;
let __statusAlertsCache = [], __statusAirspaceCache = [];
let __statusNextRefreshAt = 0;
let __gnssInterferenceCellsCache = [];
let __gnssInterferenceMeta = {
    demoMode: false,
    updatedAt: null,
    sourceMode: "unavailable",
    liveAvailable: false,
    tableAvailable: false,
    message: "",
};
let __gnssInterferenceLoadingPromise = null;
let __gnssInterferenceController = null;
let __gnssInterferenceLastLoadedAt = 0;
let __gnssObservationPeriod = "72h";
let __statusEventsLastLoadedAt = 0;
let __alertAudio = null;
let __assetFocusUiSignature = "";
let __scrollClassBound = false;
let __scrollToTargetBound = false;
let __lastSeenOccurredAt = null;
let __hotspotLayer = null;
let __militaryTracks = null;
let __eventPopupBound = false;
const __eventDetailCache = new Map();
let __pollTimer = null;
let __operationalGlobalUiInitialized = false;
let __warzoneAppInitPromise = null;
let __pollInFlight = false;
let __pollInFlightSince = 0;
let __pollRequestSeq = 0;
let __pollEmptyStreak = 0;
let __focusModeLastEventPollAt = 0;
let __eventsApiRestrictedUntil = 0;
let __eventsApiLastErrorKey = "";
let __eventsApiLastErrorLoggedAt = 0;
let __viewportFetchTimer = null;
let __viewportFetchInFlight = false;
let __viewportFetchSeq = 0;
let __lastViewportKey = "";
let __lastGlobeSyncKey = "";
let __lastGlobeClusterBucket = "";
let __globeReclusterTimer = 0;
let __lastRangesSyncKey = "";
let __lastSweepersSyncKey = "";
let __lastOverlaySourceKey = "__empty__";
let __lastOverlayClusterRadiusBucket = "";
let __cachedOverlayClusters = [];
let __lastNavalSignalsSyncKey = "__empty__";
const __layerLifecycleState = new Map();
const STATUS_REQUEST_TIMEOUT_MS = 8000;

function markStartupPerformance(name) {
    if (!name || typeof performance?.mark !== "function") return;
    try {
        if (!performance.getEntriesByName(name, "mark").length) {
            performance.mark(name);
        }
    } catch { }
}

function measureStartupPerformance(name, startMark, endMark) {
    if (!name || typeof performance?.measure !== "function") return;
    try {
        performance.clearMeasures(name);
        performance.measure(name, startMark, endMark);
    } catch { }
}
let __eventPopupDevInspectionFrozen = false;
let __widgetLayerControlsBound = false;
let __aircraftLayerChangeReady = false;
let __aircraftWidgetBound = false;
let __aircraftCollapsedDetailsKey = "";
let __aircraftWidgetFilter = "active";
let __aircraftWidgetSubtypeFilter = "all";
const AIRCRAFT_WIDGET_SUBTYPES = Object.freeze([
    "awacs", "bomber", "drone", "fighter", "helicopter", "isr", "logistic",
    "logistics", "recon", "refueler", "tanker", "transport", "uav", "vip",
]);
let __aircraftWidgetScopeFilter = "region";
let __aircraftWidgetPage = 1;
let __aircraftWidgetCountryFilter = "all";
let __aircraftGlobeFilterSignature = "";
const __manualAircraftSearch = { identifier: "", trackKey: "", reused: false, timer: 0, controller: null, generation: 0 };
const __focusedAircraftTrailHistory = { trackKey: "", controller: null, generation: 0, bound: false };
let __aircraftHistoryCache = [];

function syncWidgetLayerToggleState(layerId = "*") {
    const selector = layerId && layerId !== "*"
        ? `[data-widget-layer-toggle="${layerId}"]`
        : "[data-widget-layer-toggle]";

    document.querySelectorAll(selector).forEach((control) => {
        const id = String(control.dataset.widgetLayerToggle || "").trim();
        if (!id) return;

        const enabled = isLayerEnabled(id);
        const label = String(
            control.dataset.widgetLayerLabel ||
            LAYER_DEFS.find((layer) => layer.id === id)?.label ||
            id
        ).trim();

        control.classList.toggle("is-on", enabled);
        control.setAttribute("aria-pressed", enabled ? "true" : "false");
        control.dataset.layerState = enabled ? "on" : "off";
        control.title = `Turn ${enabled ? "off" : "on"} ${label.toLowerCase()} layer`;
        control.setAttribute("aria-label", control.title);

        const widget = control.closest?.('[data-widget-id]');
        const stateLabel = widget?.querySelector("[data-widget-layer-state]");
        if (stateLabel) {
            stateLabel.textContent = `${label} layer is off`;
            stateLabel.setAttribute("aria-hidden", enabled ? "true" : "false");
        }

        if (widget) {
            widget.classList.toggle("is-layer-disabled", !enabled);
            widget.dataset.layerState = enabled ? "on" : "off";
            widget.querySelector(".wz-widget-layer-content")
                ?.setAttribute("aria-hidden", enabled ? "false" : "true");
        }
    });
}

function bindWidgetLayerToggles() {
    if (__widgetLayerControlsBound) {
        syncWidgetLayerToggleState("*");
        return;
    }

    __widgetLayerControlsBound = true;
    document.addEventListener("click", async (event) => {
        const control = event.target.closest?.("[data-widget-layer-toggle]");
        if (!control) return;

        const layerId = String(control.dataset.widgetLayerToggle || "").trim();
        if (!layerId) return;

        event.preventDefault();
        event.stopPropagation();

        control.disabled = true;
        try {
            if (layerId === "aircraft" && !isLayerEnabled("aircraft")) markTrackerPerf("aircraft", "toggle clicked");
            await requestLayerToggle(layerId);
            if (layerId === "aircraft" && isLayerEnabled("aircraft") && !__aircraftLayerChangeReady) {
                // The layer listener is installed after map-event startup. Start
                // aircraft independently when the toggle is used before then.
                markTrackerPerf("aircraft", "tracker enabled");
                syncAircraftLivePipelines({ forceRefresh: true });
                syncLiveAircraftFromHistoryRows(__aircraftHistoryCache);
                requestAircraftMovementsWidgetRender(0);
            }
        } finally {
            control.disabled = false;
            syncWidgetLayerToggleState(layerId);
        }
    });

    syncWidgetLayerToggleState("*");
}

function getWarzoneAoiDataSnapshot() {
    return {
        events: applyOperationalScopeFilters(__eventsCache).filter((event) =>
            retainReportedConflictMapEvent(event)),
        state: __regionalEventFeed.state,
        bounds: getMapEventsRegionRequest()?.bounds || null,
    };
}

if (typeof window !== "undefined") {
    window.__getWarzoneAoiDataSnapshot = getWarzoneAoiDataSnapshot;
}
let __aircraftHistoryLastLoadedAt = 0;
let __aircraftHistoryLoadingPromise = null;
let __aircraftHistoryController = null;
let __aircraftHistoryFetchError = null;
let __aircraftWidgetRenderTimer = 0;
let __aircraftWidgetLastRenderedAt = 0;
let __aircraftHistoryRefreshTimer = 0;
let __aircraftLiveSyncTimer = 0;
let __tracksRealtimeChannel = null;
let __aircraftSubtypeOptionsKey = "";
let __widgetLoadingState = new Map();
let __navalWidgetRenderTimer = 0;
let __navalInitialRequestPending = false;
let __navalRegionReadError = "";
const __trackerPerfState = { aircraft: null, naval: null };
function markTrackerPerf(kind, stage, details = null) {
    if (kind === "aircraft" && !isDevInspectionEnvironment()) return;
    if (!["localhost", "127.0.0.1", "::1"].includes(String(window.location?.hostname || "").toLowerCase())) return;
    const now = performance.now();
    if (stage === "toggle clicked" || !__trackerPerfState[kind] ||
        (stage === "tracker enabled" && !__trackerPerfState[kind].seen.has("toggle clicked"))) {
        __trackerPerfState[kind] = { startedAt: now, seen: new Set() };
        if (__STRATOPS_DEV_TOOLS__) {
            window.__stratopsTrackerTimings ??= {};
            window.__stratopsTrackerTimings[kind] = { startedMs: Math.round(now), stages: {} };
        }
    }
    const state = __trackerPerfState[kind];
    if (state.seen.has(stage)) return;
    state.seen.add(stage);
    if (__STRATOPS_DEV_TOOLS__) {
        window.__stratopsTrackerTimings[kind].stages[stage] = Math.round(now - state.startedAt);
    }
    console.info(`[${kind === "naval" ? "NAVAL PERF" : "AIR STARTUP"}] ${stage}: ${Math.round(now - state.startedAt)}ms`, details || "");
}
let __navalWidgetScopeFilter = "region";
let __navalWidgetSubtypeFilter = "all";
let __navalWidgetStatusFilter = "recent";
let __navalWidgetPage = 1;
let __navalHistoryRequest = null;
let __navalHistoryGeneration = 0;
let __navalHistoryLoadedKey = "";
let __navalHistoryOffset = 0;
let __navalHistoryHasMore = false;
let __navalHistoryMessage = "";
let __navalHistoryPathEntity = null;
let __navalHistoryPathGeneration = 0;
let __navalSubtypeOptionsKey = "";
let __navalGlobeFilterSignature = "";
let __lastStatusWidgetSignature = null;
let __lastRawWidgetSignature = null;
let __lastFeedSignature = null;
let __lastHeavyWidgetSignature = null;
let __lastFeedDataSignature = null;
let __incomingEventUiFrame = 0;
let __incomingEventUiBatchDepth = 0;
const __incomingEventUiIds = new Set();
let __feedVisibleCount = 12;
let __feedControlsBound = false;
let __intelWireFilterControlsBound = false;
let __intelWireItemsCache = [];
let __intelWireCountryFilter = "all";
let __intelWireTimeFilter = "all";
let __intelWireMediaControlsBound = false;
let __intelWireRenderedItems = new Map();
let __intelWireMediaState = new Map();
let __intelWireNextRefreshAt = 0;
let __intelWireRefreshInterval = null;
let __intelWireRefreshInFlight = false;
let __intelWireEndpointBackoffUntil = 0;
let __intelWireRelativeTimeInterval = null;
let __intelWireDetailModalBound = false;
let __intelWireDetailModalLastFocusedElement = null;
let __intelWireLastViewModel = null;
let __intelWirePanelObserver = null;
let __intelWirePanelActive = false;
let __intelWireRenderPending = false;
const __intelWireCountryLabelCache = new WeakMap();
const __intelWireMediaCache = new WeakMap();
let __layerDeferredRefreshTimer = 0;
let __hotspotDeferredSyncTimer = 0;
let __seededAircraftTrackKeys = new Set();
let __aircraftHistorySeedGeneration = 0;
let __aircraftHistorySeedRaf = 0;
let __aircraftHistorySeeding = false;
let __visibilityRecoveryBound = false;
let __foregroundRenderWakeRaf = 0;
let __warzoneLifecycleCallbacks = new Map();
let __warzoneLifecyclePaused = false;
let __warzoneLifecyclePausedAt = 0;
let __warzoneLifecycleZeroSizePaused = false;
let __warzoneLifecycleRenderBurstRaf = 0;
let __warzoneLifecycleRenderBurstUntil = 0;
let __warzoneLifecycleResizeObserver = null;
let __warzoneLifecycleObservedElement = null;
let __foregroundRecoveryLoaderTimer = 0;
let __foregroundRecoveryLoaderShownAt = 0;
let __foregroundRecoverySeq = 0;
let __lastBackgroundAt = 0;
let __lastForegroundRecoveryAt = 0;
let __foregroundAdaptiveRecoveryTimer = 0;
let __foregroundPipelineResumeTimer = 0;
let __visibilityPipelinesSuspended = false;
let __authModalRenderBudgetBackup = null;
let __regionReloadSeq = 0;
let __regionReloadController = null;
const FOREGROUND_RECOVERY_LOADER_MIN_MS = 320;
const FOREGROUND_RECOVERY_LOADER_MAX_MS = 4200;
const FOREGROUND_RECOVERY_LOADER_THRESHOLD_MS = 60 * 1000;
const FOREGROUND_RECOVERY_WORK_THRESHOLD_MS = 15 * 1000;
const FOREGROUND_RECOVERY_THROTTLE_MS = 3000;
const FOREGROUND_ADAPTIVE_RECOVERY_THRESHOLD_MS = 45 * 1000;
const FOREGROUND_ADAPTIVE_RECOVERY_DEEP_MS = 10 * 60 * 1000;
const LIVE_AIRCRAFT_WIDGET_MAX_ITEMS = 8;
const LIVE_NAVAL_WIDGET_MAX_ITEMS = 8;
const LIVE_AIRCRAFT_WIDGET_TITLE_MAX_COUNT = 99;
const AIRCRAFT_HISTORY_WINDOW_MS = 72 * 60 * 60 * 1000;
const AIRCRAFT_RECENT_WINDOW_MS = 72 * 60 * 60 * 1000;
const AIRCRAFT_HISTORY_REFRESH_MS = 3 * 60 * 1000;
const AIRCRAFT_HISTORY_ACTIVE_WINDOW_MS = 8 * 60 * 1000;
const AIRCRAFT_HISTORY_CACHE_MAX_ROWS = 1200;
const AIRCRAFT_LIVE_SYNC_DB_MS = 12 * 1000;
const AIRCRAFT_WIDGET_RENDER_THROTTLE_MS = 500;
const NAVAL_WIDGET_RENDER_THROTTLE_MS = 120;
const FEED_INITIAL_VISIBLE_COUNT = 12;
const FEED_LOAD_MORE_COUNT = 12;
const FEED_EXPAND_VIEWPORT_PAD = 16;
const FEED_EXPAND_MAX_WIDTH = 1120;
const INTEL_WIRE_REFRESH_MS = 5 * 60 * 1000;
const INTEL_WIRE_ENDPOINT_BACKOFF_MS = 30 * 60 * 1000;
const INTEL_WIRE_MAX_ITEMS = 120;
const INTEL_WIRE_RELATIVE_TIME_REFRESH_MS = 30 * 1000;
const INTEL_WIRE_COLLAPSED_MEDIA_PREVIEW_COUNT = 2;
const GNSS_LAYER_REFRESH_MS = 10 * 60 * 1000;
const FOCUS_MODE_STATUS_REFRESH_MS = 45 * 1000;
const FOCUS_MODE_GNSS_REFRESH_MS = 60 * 1000;
const FOCUS_MODE_EVENT_POLL_MS = 30 * 1000;
const HIGH_VALUE_ASSET_ALERT_THROTTLE_MS = 10 * 60 * 1000;
const HIGH_VALUE_ASSET_NOTIFICATION_COOLDOWN_MS = 45 * 1000;
const EVENT_POLL_INTERVAL_MS = 12 * 1000;
const EVENT_CACHE_MAX_ITEMS = 2600;
const EVENT_VISIBLE_CACHE_MAX_ITEMS = 1800;
const EVENT_CACHE_RETENTION_MS = MAP_EVENT_HISTORY_WINDOW_MS;
const EVENT_DETAIL_CACHE_TTL_MS = 5 * 60 * 1000;
const EVENT_DETAIL_CACHE_MAX_ITEMS = 64;
const POLL_SINCE_MAX_FUTURE_SKEW_MS = 60 * 1000;
const POLL_FULL_REFRESH_EMPTY_STREAK = 15;
const EVENTS_API_ERROR_LOG_THROTTLE_MS = 45 * 1000;
const EVENTS_API_RESTRICTED_BACKOFF_MS = 2 * 60 * 1000;
const WZ_PERF_ADVISORY_VERSION = "2026-04-adaptive-v1";
const WZ_PERF_ADVISORY_OPTOUT_KEY = `wz_perf_advisory_optout_${WZ_PERF_ADVISORY_VERSION}`;
const WZ_PERF_ADVISORY_SESSION_KEY = `wz_perf_advisory_session_${WZ_PERF_ADVISORY_VERSION}`;
const WZ_PERF_ADVISORY_LAST_PROFILE_KEY = `wz_perf_advisory_profile_${WZ_PERF_ADVISORY_VERSION}`;
const ADAPTIVE_PROFILE_ORDER = ["normal", "balanced", "conservative", "safe"];
const IDLE_SUSPEND_EXCLUDED_LAYER_IDS = new Set([
    // These toggles are visual/static-only and should not keep live polling active.
    "terrain",
    "gnss",
    "region-plate",
    "hotspots",
    "military-bases",
    "satellite-imagery",
    "country-borders",
]);
const IDLE_SUSPEND_LAYER_IDS = LAYER_DEFS
    .map((layer) => layer.id)
    .filter((id) => !IDLE_SUSPEND_EXCLUDED_LAYER_IDS.has(id));
const GLOBE_EVENT_RESYNC_EXEMPT_LAYER_IDS = new Set([
    "aviation-notam", "airspace-tfr", "naval-warnings", "military-exercises",
    "aircraft",
    "naval",
    "airspace",
    "gnss",
    "region-plate",
    "military-bases",
    "hotspots",
    "satellite-imagery",
]);
const GLOBE_EVENT_LAYER_IDS = [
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
const NAVAL_EVENT_SUBTYPES = new Set([
    "carrier",
    "amphibious",
    "cruiser",
    "destroyer",
    "frigate",
    "corvette",
    "intelligence",
    "submarine",
    "ssbn",
    "ssn",
    "ssk",
    "aip_submarine",
    "missile_boat",
    "logistics",
    "patrol",
    "minesweeper",
    "naval",
]);
const HIGH_VALUE_AIRCRAFT_SUBTYPES = new Map([
    ["bomber", { level: "red", label: "Bomber" }],
    ["awacs", { level: "red", label: "AWACS" }],
]);
const HIGH_VALUE_NAVAL_SUBTYPES = new Map([
    ["carrier", { level: "red", label: "Aircraft Carrier" }],
    ["ssbn", { level: "red", label: "SSBN Submarine" }],
    ["intelligence", { level: "orange", label: "Intelligence Vessel" }],
]);
const __highValueAssetAlertedAt = new Map();
const __highValueAssetLastNotifiedAt = new Map();
function isHighValueAssetDetectionEnabled() {
    return typeof window !== "undefined" &&
        window.__stratopsConfig?.enableHighValueAssetDetection === true &&
        isStratOpsFeatureEnabled("tracking.highValueAssetDetection");
}
function isAircraftTrackingFeatureEnabled() {
    return isStratOpsFeatureEnabled("tracking.aircraft") && isStratOpsFeatureEnabled("mapLayers.aircraft");
}
function isNavalTrackingFeatureEnabled() {
    return isStratOpsFeatureEnabled("tracking.naval") && isStratOpsFeatureEnabled("mapLayers.naval");
}
const AIS_CIVILIAN_VESSEL_PATTERNS = [
    /\bMV\b/i,
    /\bM\/V\b/i,
    /\bMT\b/i,
    /\bFV\b/i,
    /\bSV\b/i,
    /\bMY\b/i,
    /\bRV\b/i,
    /\bGENERAL CARGO\b/i,
    /\bBULK CARRIER\b/i,
    /\bCAR CARRIER\b/i,
    /\bVEHICLE CARRIER\b/i,
    /\bCONTAINER\b/i,
    /\bCONTAINER SHIP\b/i,
    /\bTANKER\b/i,
    /\bCHEMICAL TANKER\b/i,
    /\bCRUDE OIL\b/i,
    /\bLNG\b/i,
    /\bLPG\b/i,
    /\bCARGO\b/i,
    /\bFERRY\b/i,
    /\bCRUISE\b/i,
    /\bPASSENGER\b/i,
    /\bYACHT\b/i,
    /\bDREDGER\b/i,
    /\bTUG\b/i,
    /\bTRAWLER\b/i,
    /\bFREIGHTER\b/i,
    /\bFEEDER\b/i,
    /\bCOASTER\b/i,
    /\bLIVESTOCK\b/i,
    /\bREEFER\b/i,
    /\bHOPPER\b/i,
    /\bRO-RO\b/i,
    /\bROLL ON ROLL OFF\b/i,
    /\bSUPPLY VESSEL\b/i,
    /\bOFFSHORE SUPPORT\b/i,
    /\bPLATFORM SUPPLY\b/i,
    /\bANCHOR HANDLING\b/i,
    /\bWORKBOAT\b/i,
    /\bRESEARCH VESSEL\b/i,
    /\bSURVEY VESSEL\b/i,
    /\bCABLE LAYER\b/i,
    /\bPILOT\b/i,
];
const AIS_MILITARY_VESSEL_PATTERNS = [
    /\bUSS\b/i,
    /\bUSNS\b/i,
    /\bHMS\b/i,
    /\bRFA\b/i,
    /\bHMAS\b/i,
    /\bHMCS\b/i,
    /\bHMNZS\b/i,
    /\bHNLMS\b/i,
    /\bORP\b/i,
    /\bNRP\b/i,
    /\bBRP\b/i,
    /\bBAP\b/i,
    /\bARA\b/i,
    /\bROKS\b/i,
    /\bKRI\b/i,
    /\bKDB\b/i,
    /\bRFS\b/i,
    /\bINS\b/i,
    /\bPNS\b/i,
    /\bTCG\b/i,
    /\bJDS\b/i,
    /\bJS\s+[A-Z0-9]/i,
    /\bFGS\b/i,
    /\bIRIS\b/i,
    /\bSLNS\b/i,
    /\bRBNS\b/i,
    /\bHSWMS\b/i,
    /\bITS\b/i,
    /\bSPS\b/i,
    /\bBNS\b/i,
    /\bFFG[-\s]?\d+\b/i,
    /\bDDG[-\s]?\d+\b/i,
    /\bCG[-\s]?\d+\b/i,
    /\bSSN[-\s]?\d+\b/i,
    /\bSSBN[-\s]?\d+\b/i,
    /\bSSK[-\s]?\d+\b/i,
    /\bAIP\b/i,
    /AIR INDEPENDENT PROPULSION/i,
    /\bCVN[-\s]?\d+\b/i,
    /\bCV[-\s]?\d+\b/i,
    /\bLHD[-\s]?\d+\b/i,
    /\bLHA[-\s]?\d+\b/i,
    /\bLPD[-\s]?\d+\b/i,
    /\bLPH[-\s]?\d+\b/i,
    /\bLSD[-\s]?\d+\b/i,
    /\bLST[-\s]?\d+\b/i,
    /\bAOR[-\s]?\d+\b/i,
    /\bAOE[-\s]?\d+\b/i,
    /\bT-AO[-\s]?\d+\b/i,
    /\bT-AKE[-\s]?\d+\b/i,
    /\bT-AKR[-\s]?\d+\b/i,
    /\bUS NAVY\b/i,
    /\bMILITARY SEALIFT COMMAND\b/i,
    /\bROYAL NAVY\b/i,
    /\bROYAL AUSTRALIAN NAVY\b/i,
    /\bROYAL CANADIAN NAVY\b/i,
    /\bROYAL NEW ZEALAND NAVY\b/i,
    /\bROYAL NETHERLANDS NAVY\b/i,
    /\bDUTCH NAVY\b/i,
    /\bGERMAN NAVY\b/i,
    /\bFRENCH NAVY\b/i,
    /\bITALIAN NAVY\b/i,
    /\bSPANISH NAVY\b/i,
    /\bPORTUGUESE NAVY\b/i,
    /\bPOLISH NAVY\b/i,
    /\bINDIAN NAVY\b/i,
    /\bPAKISTAN NAVY\b/i,
    /\bJMSDF\b/i,
    /\bJAPAN MARITIME SELF[- ]DEFENSE FORCE\b/i,
    /\bREPUBLIC OF KOREA NAVY\b/i,
    /\bROK NAVY\b/i,
    /\bPLA NAVY\b/i,
    /\bPLAN\b/i,
    /\bTURKISH NAVY\b/i,
    /\bRUSSIAN NAVY\b/i,
    /\bIRIN\b/i,
    /\bIRGCN\b/i,
    /\bSINGAPORE NAVY\b/i,
    /\bRSN\b/i,
    /\bROYAL SAUDI NAVAL FORCES\b/i,
    /\bEGYPTIAN NAVY\b/i,
    /\bBRAZILIAN NAVY\b/i,
    /\bARGENTINE NAVY\b/i,
    /\bPERUVIAN NAVY\b/i,
    /\bPHILIPPINE NAVY\b/i,
    /\bBANGLADESH NAVY\b/i,
    /\bBELGIAN NAVY\b/i,
    /\bROYAL BRUNEI NAVY\b/i,
    /\bINDONESIAN NAVY\b/i,
    /\bUKRAINIAN NAVY\b/i,
    /\bGUIDED MISSILE DESTROYER\b/i,
    /AIRCRAFT CARRIER/i,
    /HELICOPTER CARRIER/i,
    /LIGHT CARRIER/i,
    /DESTROYER/i,
    /GUIDED MISSILE CRUISER/i,
    /FRIGATE/i,
    /CORVETTE/i,
    /SUBMARINE/i,
    /AMPHIBIOUS ASSAULT/i,
    /LANDING HELICOPTER DOCK/i,
    /LANDING PLATFORM DOCK/i,
    /AMPHIBIOUS TRANSPORT DOCK/i,
    /MINE COUNTERMEASURE/i,
    /MINEHUNTER/i,
    /MINESWEEPER/i,
    /REPLENISHMENT/i,
    /FLEET OILER/i,
    /COMBAT SUPPORT SHIP/i,
    /OFFSHORE PATROL VESSEL/i,
    /MISSILE BOAT/i,
    /FAST ATTACK CRAFT/i,
];
const AIS_NON_OPERATIONAL_NAVAL_PATTERNS = [
    /\bCV[-\s]?0?9\b/i, // USS Essex (CV-9), decommissioned in 1969.
    /\b(?:DECOMMISSIONED|RETIRED|MUSEUM(?:\s+SHIP)?|PRESERVED|SCRAPPED|STRICKEN|DISPOSED)\b/i,
];
function isDocumentHidden() {
    return document.visibilityState === "hidden";
}


function removeDeviceElements() {
    const isMobile = window.matchMedia("(max-width: 767px)").matches;
    const selector = isMobile ? ".hidden-on-mob" : ".hidden-on-web";

    document.querySelectorAll(selector).forEach(element => {
        element.remove();
    });
}

if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", removeDeviceElements, {
        once: true
    });
} else {
    removeDeviceElements();
}


function clearForegroundRecoveryLoaderTimer() {
    if (__foregroundRecoveryLoaderTimer) {
        clearTimeout(__foregroundRecoveryLoaderTimer);
        __foregroundRecoveryLoaderTimer = 0;
    }
}
function endForegroundRecoveryLoader({ force = false } = {}) {
    void force;
    clearForegroundRecoveryLoaderTimer();
    window.__wzKeepSiteLoaderVisible = false;
    window.__wzKeepSiteLoaderVisibleUntil = 0;
    window.SiteLoader?.stop?.();
}
function beginForegroundRecoveryLoader() {
    // Foreground recovery loader intentionally disabled to avoid visible reload flashes
    // when the user returns from another tab/app.
    endForegroundRecoveryLoader({ force: true });
}
function startForegroundRenderWakeBurst(durationMs = 1200) {
    const viewer = window.__warzoneViewer;
    if (!viewer?.scene?.requestRender) return;
    if (__foregroundRenderWakeRaf) {
        cancelAnimationFrame(__foregroundRenderWakeRaf);
        __foregroundRenderWakeRaf = 0;
    }
    const start = performance.now();
    const step = () => {
        if (isDocumentHidden()) {
            __foregroundRenderWakeRaf = 0;
            return;
        }
        viewer.scene.requestRender?.();
        if (performance.now() - start >= durationMs) {
            __foregroundRenderWakeRaf = 0;
            return;
        }
        __foregroundRenderWakeRaf = requestAnimationFrame(step);
    };
    __foregroundRenderWakeRaf = requestAnimationFrame(step);
}
function getWarzoneLifecycleViewerElement(viewer = window.__warzoneViewer) {
    return viewer?.container || viewer?.canvas?.parentElement || document.getElementById("warzone-globe") || null;
}
function notifyWarzoneLifecycle(type, payload = {}) {
    __warzoneLifecycleCallbacks.forEach((callbacks, name) => {
        const handler = callbacks?.[type];
        if (typeof handler !== "function") return;
        try {
            handler(payload);
        } catch (error) {
            if (window.__STRATOPS_DEBUG_LIFECYCLE === true) {
                console.warn(`[stratops] lifecycle ${type} handler failed: ${name}`, error);
            }
        }
    });
}
function requestWarzoneLifecycleRenderBurst(reason = "lifecycle", durationMs = 900) {
    void reason;
    const viewer = window.__warzoneViewer;
    if (!viewer?.scene?.requestRender || isDocumentHidden()) return false;
    const now = performance.now();
    __warzoneLifecycleRenderBurstUntil = Math.max(
        __warzoneLifecycleRenderBurstUntil,
        now + Math.max(120, Number(durationMs) || 900)
    );
    if (__warzoneLifecycleRenderBurstRaf) return true;
    const step = () => {
        if (isDocumentHidden()) {
            __warzoneLifecycleRenderBurstRaf = 0;
            return;
        }
        try {
            viewer.resize?.();
        } catch { }
        viewer.scene.requestRender?.();
        if (performance.now() >= __warzoneLifecycleRenderBurstUntil) {
            __warzoneLifecycleRenderBurstRaf = 0;
            return;
        }
        __warzoneLifecycleRenderBurstRaf = requestAnimationFrame(step);
    };
    __warzoneLifecycleRenderBurstRaf = requestAnimationFrame(step);
    return true;
}
function forceForegroundViewerWake({ reason = "foreground", backgroundIdleMs = 0 } = {}) {
    const viewer = window.__warzoneViewer;
    const scene = viewer?.scene;
    if (!viewer || !scene || isDocumentHidden()) return;
    try {
        viewer.resize?.();
    } catch { }
    try {
        scene.requestRender?.();
    } catch { }
    const idleMs = Math.max(0, Number(backgroundIdleMs || 0));
    const longIdle = idleMs >= 5 * 60 * 1000;
    window.__warzoneLifecycle?.requestRenderBurst?.(reason, longIdle ? 2600 : 900);
    startForegroundRenderWakeBurst(longIdle ? 2200 : 900);
    // The bounded bursts already request frames. A temporary mode override can
    // survive tab freezing, then be saved as the original mode on the next wake.
    // Leave the viewer's render policy unchanged across every resume.
}
function pauseWarzoneLifecycle(reason = "pause") {
    if (__warzoneLifecyclePaused) return false;
    __warzoneLifecyclePaused = true;
    __warzoneLifecyclePausedAt = Date.now();
    notifyWarzoneLifecycle("pause", { reason, pausedAt: __warzoneLifecyclePausedAt });
    return true;
}
function resumeWarzoneLifecycle(reason = "resume") {
    if (isDocumentHidden()) return false;
    const wasPaused = __warzoneLifecyclePaused;
    const pausedAt = __warzoneLifecyclePausedAt;
    __warzoneLifecyclePaused = false;
    __warzoneLifecyclePausedAt = 0;
    const suspendedMs = pausedAt > 0 ? Math.max(0, Date.now() - pausedAt) : 0;
    notifyWarzoneLifecycle("resume", { reason, suspendedMs, wasPaused });
    requestWarzoneLifecycleRenderBurst(reason, wasPaused ? 1200 : 520);
    return wasPaused;
}
function observeWarzoneLifecycleViewer(viewer = window.__warzoneViewer) {
    const target = getWarzoneLifecycleViewerElement(viewer);
    if (!target || typeof ResizeObserver === "undefined") return false;
    if (__warzoneLifecycleObservedElement === target && __warzoneLifecycleResizeObserver) return true;
    if (__warzoneLifecycleResizeObserver) {
        try {
            __warzoneLifecycleResizeObserver.disconnect();
        } catch { }
    }
    __warzoneLifecycleObservedElement = target;
    __warzoneLifecycleResizeObserver = new ResizeObserver((entries) => {
        const rect = entries?.[0]?.contentRect || target.getBoundingClientRect?.();
        const zeroSized = !rect || rect.width <= 1 || rect.height <= 1;
        if (zeroSized) {
            __warzoneLifecycleZeroSizePaused = true;
            pauseWarzoneLifecycle("viewer-zero-size");
            return;
        }
        if (__warzoneLifecycleZeroSizePaused) {
            __warzoneLifecycleZeroSizePaused = false;
            resumeWarzoneLifecycle("viewer-resized");
            return;
        }
        if (!isDocumentHidden()) {
            requestWarzoneLifecycleRenderBurst("viewer-resized", 240);
        }
    });
    __warzoneLifecycleResizeObserver.observe(target);
    return true;
}
function installWarzoneLifecycleApi() {
    if (window.__warzoneLifecycle?.__stratopsLifecycleApi) return;
    window.__warzoneLifecycle = {
        __stratopsLifecycleApi: true,
        register(name, callbacks = {}) {
            if (!name) return () => { };
            const key = String(name);
            __warzoneLifecycleCallbacks.set(key, callbacks);
            return () => __warzoneLifecycleCallbacks.delete(key);
        },
        pause: pauseWarzoneLifecycle,
        resume: resumeWarzoneLifecycle,
        requestRenderBurst: requestWarzoneLifecycleRenderBurst,
        observeViewer: observeWarzoneLifecycleViewer,
        getState() {
            return {
                paused: __warzoneLifecyclePaused,
                pausedAt: __warzoneLifecyclePausedAt,
                zeroSizePaused: __warzoneLifecycleZeroSizePaused,
                observerBound: Boolean(__warzoneLifecycleResizeObserver),
            };
        },
    };
}
function isStrictAisMilitaryNavalEvent(event = {}) {
    const metadata = getEventMetadata(event);
    const sourceName = String(event.source_name || "").toLowerCase();
    const dedupeKey = String(event.dedupe_key || event.source_key || "").toLowerCase();
    const hasNavalTelemetrySignature = Boolean(
        sourceName.includes("ais") ||
        dedupeKey.startsWith("ais-") ||
        metadata.mmsi ||
        metadata.ship_type != null ||
        metadata.shipType != null ||
        metadata.vessel_name ||
        metadata.vessel_class ||
        metadata.ship_class ||
        metadata.call_sign ||
        metadata.callSign
    );
    // Critical: this gate should only classify AIS-like naval telemetry.
    // Non-AIS events must pass through to normal relevance filters.
    if (!hasNavalTelemetrySignature) return true;
    const shipType = Number(metadata.ship_type ?? metadata.shipType ?? null);
    const vesselName = String(metadata.vessel_name || event.title || "");
    const callSign = String(metadata.call_sign || metadata.callSign || "");
    const haystack = [vesselName, callSign].filter(Boolean).join(" ");
    const statusHaystack = [
        haystack,
        event.operational_status,
        event.operationalStatus,
        event.service_status,
        event.serviceStatus,
        event.status,
        metadata.operational_status,
        metadata.operationalStatus,
        metadata.service_status,
        metadata.serviceStatus,
        metadata.status,
    ].filter(Boolean).join(" ");
    if (AIS_NON_OPERATIONAL_NAVAL_PATTERNS.some((pattern) => pattern.test(statusHaystack))) {
        return false;
    }
    const hasCivilianIdentity = AIS_CIVILIAN_VESSEL_PATTERNS.some((pattern) => pattern.test(haystack));
    const hasMilitaryIdentity = AIS_MILITARY_VESSEL_PATTERNS.some((pattern) => pattern.test(haystack));
    if (hasCivilianIdentity && !hasMilitaryIdentity) {
        return false;
    }
    if (hasMilitaryIdentity) return true;
    return shipType === 35 && !hasCivilianIdentity;
}
function isClearlyAircraftContact(event = {}) {
    const metadata = getEventMetadata(event);
    const trackType = String(event.track_type || metadata.track_type || "").toLowerCase();
    if (trackType === "aircraft") return true;
    const sourceName = String(event.source_name || "").toLowerCase();
    if (
        sourceName.includes("ads-b") ||
        sourceName.includes("airplanes.live") ||
        sourceName.includes("aircraft")
    ) {
        return true;
    }
    if (
        metadata.icao ||
        metadata.callsign ||
        metadata.registration ||
        metadata.type_code ||
        metadata.model_name ||
        metadata.on_ground != null
    ) {
        return true;
    }
    const haystack = [
        event.title,
        event.summary,
        event.description,
        event.subcategory,
        event.weapon_type,
        metadata.model_name,
        metadata.type_code,
        metadata.callsign,
        metadata.registration,
        metadata.operator,
    ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
    return /\bcessna\b|\bcitation\b|\blearjet\b|\bgulfstream\b|\bembraer\b|\bbombardier\b|\bboeing\b|\bairbus\b|\bhelicopter\b|\bfighter\b|\bawacs\b|\brecon\b|\btanker\b|\btransport\b|\buav\b|\bdrone\b/.test(haystack);
}
function isClearlyNavalContact(event = {}) {
    const metadata = getEventMetadata(event);
    const trackType = String(event.track_type || metadata.track_type || "").toLowerCase();
    const sourceName = String(event.source_name || metadata.source_name || "").toLowerCase();
    const dedupeKey = String(event.dedupe_key || event.source_key || event.track_key || "").toLowerCase();
    if (trackType === "aircraft" || sourceName.includes("ads-b") || sourceName.includes("airplanes.live")) {
        return false;
    }
    const navalIdentity = [
        event.category,
        event.subcategory,
        event.title,
        event.summary,
        event.description,
        metadata.vessel_name,
        metadata.vessel_class,
        metadata.ship_class,
    ].filter(Boolean).join(" ");
    return Boolean(
        trackType === "naval" ||
        trackType === "vessel" ||
        sourceName.includes("ais") ||
        dedupeKey.startsWith("ais-") ||
        event.mmsi ||
        metadata.mmsi ||
        metadata.ship_type != null ||
        metadata.shipType != null ||
        metadata.vessel_name ||
        metadata.vessel_class ||
        metadata.ship_class ||
        /\bwarship\b|\bfrigate\b|\bdestroyer\b|\baircraft carrier\b|\bsubmarine\b|\bcruiser\b|\bcorvette\b|\bmissile boat\b|\bnaval activity\b/i.test(navalIdentity)
    );
}
function isEventInLens(event, lens) {
    if (!event) return false;
    const category = String(event.category || "").toLowerCase();
    const severity = String(event.severity || "").toLowerCase();
    const weapon = String(event.weapon_type || "").toLowerCase();
    const place = eventPlaceText(event);
    const occurredAt = new Date(event.occurred_at || 0).getTime();
    const ageMs = Date.now() - occurredAt;
    const isRecent = Number.isFinite(ageMs) && ageMs <= MAP_EVENT_HISTORY_WINDOW_MS;
    const isHighSignal =
        category === "alert" ||
        category === "strike" ||
        category === "military" ||
        category === "air_activity" ||
        category === "naval_activity" ||
        category === "ground_activity" ||
        severity === "critical" ||
        severity === "high";
    const isStandoffZone =
        place.includes("kashmir") ||
        place.includes("taiwan") ||
        place.includes("south china sea") ||
        place.includes("north korea") ||
        place.includes("south korea") ||
        place.includes("korean peninsula") ||
        place.includes("palestine") ||
        place.includes("israel") ||
        place.includes("levant") ||
        place.includes("armenia") ||
        place.includes("azerbaijan") ||
        place.includes("gulf");
    switch (lens) {
        case "flashpoint":
            return isHighSignal || isRecent;
        case "standoff":
            return isStandoffZone ||
                category === "military" ||
                category === "air_activity" ||
                category === "naval_activity" ||
                category === "ground_activity" ||
                category === "airspace" ||
                category === "cyber" ||
                weapon.includes("naval") ||
                weapon.includes("fighter") ||
                weapon.includes("missile");
        case "all":
            return true;
        case "live":
            return isRecent || isHighSignal || category === "cyber" || category === "airspace" || category === "thermal" || category === "recon" || category === "recon_intel" || category === "military";
        default:
            return true;
    }
}
// Frontend civilian noise blocklist — mirrors worker-side list
const FRONTEND_CIVILIAN_NOISE = [
    "murder", "homicide", "stabbing", "robbery", "armed robbery",
    "carjacking", "kidnapping", "domestic violence", "sexual assault",
    "gang shooting", "drive-by", "mass shooting", "school shooting",
    "police chase", "police arrest", "drug bust", "narcotics",
    "nypd", "police department", "public safety", "event security",
    "crowd control", "security training", "train officers", "law enforcement training",
    "sheriff", "law enforcement", "crime scene", "criminal investigation",
    "car accident", "traffic accident", "road accident", "train derailment",
    "gas leak", "house fire", "building fire", "chemical spill",
    "election", "vote", "ballot", "parliament", "sanctions",
    "world cup", "fifa", "america 250", "stadium", "sports", "sporting event",
    "festival", "concert", "wedding", "parade", "marathon",
    "ceasefire talks", "peace talks", "trade war", "stock market",
    "protest", "demonstration", "refugee", "migrant",
    "weather alert", "storm warning", "flood warning", "earthquake alert"
];

function hasHardMilitaryConflictSignal(text = "") {
    return (
        text.includes("missile") ||
        text.includes("rocket attack") ||
        text.includes("rocket barrage") ||
        text.includes("drone strike") ||
        text.includes("drone attack") ||
        text.includes("uav strike") ||
        text.includes("uav attack") ||
        text.includes("loitering munition") ||
        text.includes("airstrike") ||
        text.includes("air strike") ||
        text.includes("air raid") ||
        text.includes("bombardment") ||
        text.includes("artillery") ||
        text.includes("shelling") ||
        text.includes("fighter jet") ||
        text.includes("combat aircraft") ||
        text.includes("awacs") ||
        text.includes("warship") ||
        text.includes("frigate") ||
        text.includes("destroyer") ||
        text.includes("carrier group") ||
        text.includes("submarine") ||
        text.includes("air defense") ||
        text.includes("air-defence") ||
        text.includes("sam site") ||
        text.includes("military base") ||
        text.includes("military convoy") ||
        text.includes("troop movement") ||
        text.includes("ground offensive") ||
        text.includes("red alert") ||
        text.includes("take shelter") ||
        text.includes("siren") ||
        text.includes("sortie") ||
        text.includes("intercept") ||
        text.includes("notam") ||
        text.includes("cyberattack") ||
        text.includes("cyber attack")
    );
}

const INTEL_WIRE_ONLY_EVENT_RE = /\b(contract|contract award|procurement|acquisition|arms deal|arms sale|arms sales|foreign military sale|foreign military sales|fms|budget|funding|lawmakers|approved sale|purchase|order|program|prototype|production|manufacturing|shipbuilding|industry|startup)\b/i;
const OPERATIONAL_MAP_SIGNAL_RE = /\b(airstrike|air strike|missile strike|drone strike|strike|strikes|struck|attack|attacks|attacked|shelling|artillery|bombardment|explosion|explosions|exploded|explodes|blast|blasts|detonation|detonated|launched|launches|fired|fires|intercepted|interception|shot down|shoots down|downed|crash|crashed|hit|hits|impact|killed|wounded|casualties|clash|clashes|fighting|combat|offensive|incursion|raid|raids|troop movement|deployed|deployment|convoy|patrol|sortie|scramble|air raid|siren|red alert|take shelter|notam|airspace closed|airspace restricted|closure|restriction|blockade|seized|spotted|detected|cyberattack|cyber attack|outage|disrupted|disruption|ransomware|malware|power grid attack|infrastructure attack)\b/i;
const LIVE_HAPPENING_MAP_SIGNAL_RE = /\b(airstrike|air strike|missile strike|drone strike|strikes|struck|attacks|attacked|shelling|bombardment|explosion|explosions|exploded|explodes|blast|blasts|detonation|detonated|launched|launches|fired|fires|intercepted|interception|shot down|shoots down|downed|crash|crashed|hit|hits|impact|killed|wounded|casualties|clash|clashes|fighting|combat|offensive|incursion|raid|raids|air raid|siren|red alert|take shelter|notam|airspace closed|airspace restricted|closure|restriction|blockade|seized|cyberattack|cyber attack|outage|disrupted|disruption|ransomware|malware|power grid attack|infrastructure attack)\b/i;
const OPERATIONAL_MAP_REPORT_TYPES = new Set([
    "flight_tracking",
    "siren_alert",
    "notam",
    "airspace_status",
    "thermal_anomaly",
    "seismic",
    "cyber",
    "network",
    "internet_outage",
    "network_blocking",
    "conflict",
    "signal",
    "osint"
]);
function getOperationalMapText(event = {}) {
    return [
        event.title,
        event.summary,
        event.description,
        event.weapon_type,
        event.target_type,
        event.impact_type,
        event.report_type,
        event.source_name,
        Array.isArray(event.tags) ? event.tags.join(" ") : event.tags,
    ].filter(Boolean).join(" ");
}
function getEventMetadataValue(event = {}, key = "") {
    const metadata = getEventMetadata(event);
    return metadata && Object.prototype.hasOwnProperty.call(metadata, key)
        ? metadata[key]
        : undefined;
}
function isNewsLikeMapEvent(event = {}) {
    const reportType = String(event.report_type || "").toLowerCase();
    const sourceName = String(event.source_name || "").toLowerCase();
    const tags = getEventTags(event);
    return (
        ["news", "signal", "osint", "reddit"].includes(reportType) ||
        sourceName.includes("gdelt") ||
        tags.includes("rss") ||
        tags.includes("gdelt")
    );
}
function hasOperationalMapSignal(event = {}) {
    const reportType = String(event.report_type || "").toLowerCase();
    if (OPERATIONAL_MAP_REPORT_TYPES.has(reportType)) return true;
    return OPERATIONAL_MAP_SIGNAL_RE.test(getOperationalMapText(event));
}
function isIntelWireOnlyEvent(event = {}) {
    const tags = getEventTags(event);
    const displaySurface = String(
        event.display_surface ||
        event.displaySurface ||
        getEventMetadataValue(event, "display_surface") ||
        getEventMetadataValue(event, "displaySurface") ||
        ""
    ).toLowerCase();
    if (displaySurface === "intel_wire" || displaySurface === "intel-wire") return true;
    if (tags.includes("intel-wire-only") || tags.includes("intel_wire_only")) return true;
    if (isProcurementHeadline(event.title)) return true;
    // Source names and classification tags do not describe the incident.
    const text = [event.title, event.summary, event.description].filter(Boolean).join(" ");
    if (isReportedConflictMapEvent(event) && event.metadata?.intelligence_pipeline === "conflict" &&
        tags.includes("normalized") && tags.includes("operational") && event.map_eligible === true) return false;
    return INTEL_WIRE_ONLY_EVENT_RE.test(text) && !LIVE_HAPPENING_MAP_SIGNAL_RE.test(text);
}
function isOperationalMapEvent(event = {}) {
    if (!event || !isMilitaryRelevant(event)) return false;
    if (!isMapEventHistoricallyRelevant(event)) return false;
    if (event.map_eligible === false || event.mapEligible === false || event.metadata?.normalization?.map_eligible === false) return false;
    if (!hasTrustedMapCoordinates(event)) return false;
    if (isLowInformationPublicSignal(event)) return false;
    if (isIntelWireOnlyEvent(event)) return false;
    const category = String(event.category || "").toLowerCase();
    if (["strike", "alert", "airspace", "cyber", "thermal", "signal", "seismic", "network"].includes(category)) {
        return hasOperationalMapSignal(event);
    }
    if (isNewsLikeMapEvent(event)) return hasOperationalMapSignal(event);
    if (["military", "recon", "recon_intel", "air_activity", "naval_activity", "ground_activity", "unknown_activity"].includes(category)) {
        return hasOperationalMapSignal(event);
    }
    return hasOperationalMapSignal(event);
}

function isMilitaryRelevant(event) {
    const category = String(event.category || "").toLowerCase();
    if (isTrainerAircraftSignalEvent(event)) return false;
    if (!isReportedConflictMapEvent(event) && !isStrictAisMilitaryNavalEvent(event)) return false;
    const text = [
        event.title,
        event.summary,
        event.description,
        event.weapon_type,
        event.subtype,
        event.subcategory,
        event.source_name
    ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();

    // Hard reject civilian/public-safety/sports noise before trusting upstream categories.
    // Generic "drone threat" around events is not a StratOps strike unless combat context is explicit.
    if (
        FRONTEND_CIVILIAN_NOISE.some((term) => text.includes(term)) &&
        !hasHardMilitaryConflictSignal(text)
    ) {
        return false;
    }

    // Trusted military categories always pass
    if ([
        "strike", "military", "air_activity", "naval_activity", "ground_activity", "cyber", "airspace",
        "recon", "recon_intel", "thermal", "alert", "signal", "seismic", "network"
    ].includes(category)) return true;

    // Must contain at least one hard military signal
    if (hasHardMilitaryConflictSignal(text) || text.includes("naval")) {
        return true;
    }

    return false;
}
function resolveStrikeGeometry(event) {
    // keep real data if already present
    if (
        typeof event.origin_lat === "number" &&
        typeof event.origin_lon === "number" &&
        typeof event.impact_lat === "number" &&
        typeof event.impact_lon === "number"
    ) {
        return event;
    }
    const text = `
        ${event.title || ""}
        ${event.summary || ""}
        ${event.location || ""}
        ${event.country || ""}
        ${event.category || ""}
        ${event.subcategory || ""}
        ${event.weapon_type || ""}
    `.toLowerCase();
    const isStrikeLike =
        text.includes("missile") ||
        text.includes("rocket") ||
        text.includes("drone") ||
        text.includes("uav") ||
        text.includes("airstrike") ||
        text.includes("air strike");
    if (!isStrikeLike) return event;
    // no real origin data available → do not fake it
    return {
        ...event,
        impact_lat: event.impact_lat ?? event.lat ?? null,
        impact_lon: event.impact_lon ?? event.lon ?? null
    };
}
function applyAllFilters(events) {
    const scoped = applyOperationalScopeFilters(events);
    return scoped.filter((e) => isEventVisible(e));
}
function filterEventsToActiveRegion(events = [], region = getActiveRegion?.()) {
    const source = Array.isArray(events) ? events : [];
    if (!filterEventsByRegion || !region || region.id === "global") return source;
    return filterEventsByRegion(source, region);
}
function getMapEventsRegionRequest(region = getActiveRegion?.()) {
    const bounds = getRegionRequestBounds?.(region) || region?.bounds || null;
    return region && bounds ? { id: region.id, bounds } : null;
}
function mergeMapBootstrapWithRealtime(events = [], region = getActiveRegion?.()) {
    const byId = new Map();
    [...(Array.isArray(events) ? events : []), ...filterEventsToActiveRegion(__liveRecentEvents, region)]
        .forEach((event) => {
            const id = String(event?.id || "").trim();
            if (id) byId.set(id, event);
        });
    return mergeMapSnapshot(filterEventsToActiveRegion(__eventsCache, region), byId.values());
}
function isEventInsideActiveRegion(event = {}, region = getActiveRegion?.()) {
    if (!event) return false;
    if (!filterEventsByRegion || !region || region.id === "global") return true;
    return filterEventsByRegion([event], region).length > 0;
}
function applyScopeFilters(events) {
    const lens = getActiveLens?.() || "live";
    const regionalRaw = filterEventsToActiveRegion(events);
    const regional = regionalRaw.filter(isMilitaryRelevant);
    return regional.filter((e) => isEventInLens(e, lens));
}
function applyOperationalScopeFilters(events) {
    return applyScopeFilters(events).filter(isOperationalMapEvent);
}
function applyHotspotFilters(events, { respectRegion = false } = {}) {
    const lens = getActiveLens?.() || "live";
    const region = getActiveRegion?.();
    const source = Array.isArray(events) ? events : [];
    let filtered = getHotspotSourceEvents(source).filter((event) => isEventInLens(event, lens));
    if (respectRegion && filterEventsByRegion) {
        filtered = filterEventsByRegion(filtered, region);
    }
    return filtered;
}
function isHotspotEventEligible(event, { respectRegion = false } = {}) {
    if (!event) return false;
    if (!isMilitaryRelevant(event)) return false;
    if (!isOperationalMapEvent(event)) return false;
    const lens = getActiveLens?.() || "live";
    if (!isEventInLens(event, lens)) return false;
    if (respectRegion) {
        const region = getActiveRegion?.();
        const inRegion =
            !filterEventsByRegion ||
            !region ||
            region.id === "global" ||
            filterEventsByRegion([event], region).length > 0;
        if (!inRegion) return false;
    }
    if (isAircraftTelemetryEvent(event)) return false;
    if (isMilitaryTrackEvent(event)) return false;
    if (isNavalSignalEvent(event)) return false;
    return true;
}
function isPointInsideRegion(lat, lon, region = getActiveRegion?.()) {
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return false;
    if (!region || region.id === "global") return true;
    const bounds = region.bounds || {};
    return (
        lat >= Number(bounds.minLat) &&
        lat <= Number(bounds.maxLat) &&
        lon >= Number(bounds.minLon) &&
        lon <= Number(bounds.maxLon)
    );
}
function isTrackerItemVisibleInScope(item = {}, scope = "region") {
    if (scope === "all") return true;
    const lat = Number(item.lat);
    const lon = Number(item.lon);
    return isPointInsideRegion(lat, lon, getActiveRegion?.());
}
function isDatabaseAircraftLiveSourceEnabled() {
    if (window.__stratopsConfig?.enablePublicAirFallback !== true) return true;
    return getPublicAirFeedStatus().state !== "active";
}
function getAircraftLiveSyncIntervalMs() {
    return isDatabaseAircraftLiveSourceEnabled()
        ? AIRCRAFT_LIVE_SYNC_DB_MS
        : AIRCRAFT_HISTORY_REFRESH_MS;
}
function getHotspotSourceEvents(events = []) {
    return (Array.isArray(events) ? events : []).filter((event) => {
        if (!event) return false;
        if (isCountryLevelHotspotFallback(event)) return false;
        if (!isOperationalMapEvent(event)) return false;
        if (isAircraftTelemetryEvent(event)) return false;
        if (isMilitaryTrackEvent(event)) return false;
        if (isNavalSignalEvent(event)) return false;
        return true;
    });
}
function getIntelWireTimestamp(item = {}) {
    return item.timestamp || item.published_at || item.publishedAt || item.fetched_at || item.fetchedAt || new Date().toISOString();
}
function getIntelWireVerificationState(item = {}) {
    const value = String(
        item.corroboration_state
        || item.verification_state
        || item.metadata?.corroboration_state
        || item.metadata?.verification_state
        || "REPORTED"
    ).trim().toUpperCase();
    return ["CONFIRMED", "CORROBORATED", "REPORTED", "UNVERIFIED", "DISPUTED"].includes(value)
        ? value
        : "REPORTED";
}
function getLongestIntelWireTextCandidate(values = []) {
    return (Array.isArray(values) ? values : [])
        .map((value) => sanitizeIntelWireStructuredText(value))
        .filter(Boolean)
        .sort((a, b) => b.length - a.length)[0] || "";
}
function normalizeIntelWireItem(item = {}) {
    const occurredAt = getIntelWireTimestamp(item);
    const verificationState = getIntelWireVerificationState(item);
    const idSource = item.id || item.guid || item.publicUrl || item.public_url || item.url || `${item.title || "intel"}-${occurredAt}`;
    const rawSummary = sanitizeIntelWireSummary(
        item.summary
        || item.display_summary
        || item.displaySummary
        || item.description
        || item.content
        || item.content_text
        || ""
    );
    const summary = stripIntelWirePrivateSourceEcho(rawSummary, item);
    const title = repairIntelWireTitle(item.title || item.display_title || item.displayTitle || "", summary);
    const fullContent = getLongestIntelWireTextCandidate([
        item.full_content,
        item.fullContent,
        item.content_text,
        item.contentText,
        item.content,
        item.description,
        item.body,
        item.article_text,
        item.articleText,
        item.raw?.stratops_full_content,
        item.raw?.full_content,
        item.raw?.contentEncoded,
        item.raw?.["content:encoded"],
        item.summary,
        item.display_summary,
        item.displaySummary,
    ]) || summary;
    const sourceName = getIntelWirePublicSourceDisplay(item);
    const rawLocationLabel = sanitizeEventPopupText(item.region || item.country || item.location_label || item.locationLabel || "", "");
    const locationLabel = isMeaningfulIntelWireText(rawLocationLabel) ? rawLocationLabel : "";
    const rawMedia = item.media && typeof item.media === "object"
        ? item.media
        : (item.metadata?.media && typeof item.metadata.media === "object"
            ? item.metadata.media
            : (item.raw?.stratops_media && typeof item.raw.stratops_media === "object"
                ? item.raw.stratops_media
                : (item.raw?.media && typeof item.raw.media === "object" ? item.raw.media : null)));
    const media = rawMedia
        ? {
            images: Array.isArray(rawMedia.images) ? rawMedia.images : [],
            videos: Array.isArray(rawMedia.videos) ? rawMedia.videos : [],
        }
        : null;
    const sourceUrl = getIntelWireSafeSourceUrl(item);
    return {
        id: `intel-${idSource}`,
        title,
        summary,
        description: fullContent,
        content: fullContent,
        full_content: fullContent,
        category: item.category || "intel",
        severity: isUnknownEventDisplayValue(item.severity) ? "medium" : (item.severity || "medium"),
        source_name: sourceName,
        source_type_label: item.sourceTypeLabel || item.source_type_label || null,
        source_attribution_level: item.sourceAttributionLevel || item.source_attribution_level || "grouped",
        source_url: sourceUrl,
        occurred_at: occurredAt,
        published_at: occurredAt,
        country: item.country || "",
        region: item.region || "",
        location_precision: item.location_precision || null,
        location_confidence: item.location_confidence ?? null,
        location_label: locationLabel,
        report_type: "intel_wire",
        display_surface: "intel_wire",
        corroboration_state: verificationState,
        verification_state: verificationState,
        raw_report_count: Number(item.raw_report_count || 1),
        independent_source_family_count: Number(item.independent_source_family_count || 1),
        official_confirmation: item.official_confirmation === true,
        direct_evidence: item.direct_evidence === true,
        disputed: item.disputed === true || verificationState === "DISPUTED",
        source_class: item.source_class || null,
        source_tier: item.source_tier || null,
        source_reliability: Number.isFinite(Number(item.source_reliability)) ? Number(item.source_reliability) : null,
        tags: ["intel-wire-only", "conflict-feed"],
        media,
        satellite_context: item.satellite_context || item.satelliteContext || null,
        metadata: {
            ...(item.metadata && typeof item.metadata === "object" ? item.metadata : {}),
            display_surface: "intel_wire",
            confidence_score: item.confidence_score ?? item.confidence ?? item.metadata?.confidence_score ?? null,
            corroboration_state: verificationState,
            raw_report_count: Number(item.raw_report_count || 1),
            independent_source_family_count: Number(item.independent_source_family_count || 1),
            source_attribution_level: item.sourceAttributionLevel || item.source_attribution_level || "grouped",
            source_type_label: item.sourceTypeLabel || item.source_type_label || null,
            full_content: fullContent,
            media,
            satellite_context: item.satellite_context || item.satelliteContext || null,
        }
    };
}
function sortIntelWireItems(items = []) {
    return sortEvents(items).slice(0, INTEL_WIRE_MAX_ITEMS);
}
async function refreshIntelWireItems({ force = false } = {}) {
    if (isDocumentHidden()) return;
    if (!force && shouldDeferBackgroundMapWork()) return __intelWireItemsCache;
    if (__intelWireRefreshInFlight) return;
    const now = Date.now();
    if (!force && __intelWireEndpointBackoffUntil && now < __intelWireEndpointBackoffUntil) return;
    if (!force && __intelWireNextRefreshAt && now < __intelWireNextRefreshAt) return;
    __intelWireRefreshInFlight = true;
    __intelWireNextRefreshAt = now + INTEL_WIRE_REFRESH_MS;
    const shouldShowLoader = force || !__intelWireItemsCache.length;
    if (shouldShowLoader) {
        setWidgetLoading("feed", true);
    }
    try {
        const { data, error } = await api.getIntelFeedItems();
        if (isDocumentHidden()) return;
        if (error) {
            console.warn("Intel Wire feed fetch error:", error);
            return;
        }
        const rows = Array.isArray(data)
            ? data.map((row) => normalizeIntelWireItem(row)).filter(Boolean)
            : [];
        __intelWireItemsCache = sortIntelWireItems(rows);
        debouncedRenderFeed(getFeedEvents());
    } catch (err) {
        console.warn("Intel Wire feed refresh failed:", err);
        const message = String(err?.message || "");
        if (/returned non-JSON response|warzone worker running/i.test(message)) {
            __intelWireEndpointBackoffUntil = Date.now() + INTEL_WIRE_ENDPOINT_BACKOFF_MS;
        }
    } finally {
        __intelWireRefreshInFlight = false;
        if (shouldShowLoader) {
            setWidgetLoading("feed", false);
        }
    }
}
function startIntelWireRefreshLoop(options = {}) {
    if (!isStratOpsFeatureEnabled("system.intelWireFeed") || !isStratOpsFeatureEnabled("widgets.intelWire")) return;
    bindIntelWirePanelLifecycle();
    if (__intelWireRefreshInterval) return;
    if (options?.forceInitial !== false) {
        refreshIntelWireItems({ force: true });
    }
    __intelWireRefreshInterval = window.setInterval(() => {
        if (isDocumentHidden()) return;
        refreshIntelWireItems();
    }, INTEL_WIRE_REFRESH_MS);
}
function stopIntelWireRefreshLoop() {
    if (!__intelWireRefreshInterval) return;
    window.clearInterval(__intelWireRefreshInterval);
    __intelWireRefreshInterval = null;
}
function isCountryLevelHotspotFallback(event = {}) {
    const precision = String(event.display_precision || "").toLowerCase();
    const source = String(event.display_source || "").toLowerCase();
    return (
        precision === "country" ||
        source === "country_fallback" ||
        source === "country_center" ||
        source === "subdivision_to_country_center"
    );
}
function getFeedSourceEvents({ includeAllEvents = false } = {}) {
    const seen = new Set();
    const merged = [];
    const pushUnique = (event) => {
        if (!event) return;
        const key = String(event.id || `${event.title}-${event.occurred_at}`);
        if (seen.has(key)) return;
        seen.add(key);
        merged.push(event);
    };
    __liveRecentEvents.forEach(pushUnique);
    __intelWireItemsCache.forEach(pushUnique);
    (includeAllEvents ? __allEventsCache : __eventsCache).forEach(pushUnique);
    return sortEvents(merged);
}
function getIntelWireBaseEvents() {
    const globalFeedEvents = selectFeedEventsFromSource(getFeedSourceEvents({ includeAllEvents: true }));
    if (globalFeedEvents.length) return globalFeedEvents;
    return selectFeedEventsFromSource(getFeedSourceEvents());
}
function normalizeIntelWireCountryFilterValue(country = "") {
    const normalized = normalizeCountryName(country || "").trim().toLowerCase();
    if (!normalized || normalized === "unknown / unassigned" || normalized === "unresolved location") return "unknown";
    return normalized;
}
function getIntelWireCountryLabel(event = {}) {
    const cacheVersion = [
        event.updated_at,
        event.country,
        event.countryName,
        event.country_code,
        event.inferred_country_name,
        event.inferred_place_name,
        event.location_label,
        event.region,
        event.title,
        event.summary,
    ].map((value) => String(value || "")).join("\u001f");
    if (event && typeof event === "object") {
        const cached = __intelWireCountryLabelCache.get(event);
        if (cached?.version === cacheVersion) return cached.label;
    }
    const explicit = normalizeCountryName(getEventResolvedCountry(event));
    if (explicit) {
        if (event && typeof event === "object") __intelWireCountryLabelCache.set(event, { version: cacheVersion, label: explicit });
        return explicit;
    }
    const locationBits = String(event.location_label || "")
        .split(",")
        .map((bit) => normalizeCountryName(bit))
        .filter(Boolean);
    if (locationBits.length > 1) {
        const trailingCountry = locationBits[locationBits.length - 1];
        if (trailingCountry && trailingCountry.toLowerCase() !== "unknown location") {
            if (event && typeof event === "object") __intelWireCountryLabelCache.set(event, { version: cacheVersion, label: trailingCountry });
            return trailingCountry;
        }
    }
    const inferred = normalizeCountryName(
        inferCountryFromStatusText(
            event.location_label,
            event.region,
            event.title,
            event.summary,
            event.location,
            event.country,
        )
    );
    const label = inferred || "Unresolved location";
    if (event && typeof event === "object") __intelWireCountryLabelCache.set(event, { version: cacheVersion, label });
    return label;
}
function getIntelWireCountryFilterOptions(items = []) {
    const options = new Map();
    let hasUnknown = false;
    (Array.isArray(items) ? items : []).forEach((event) => {
        const label = getIntelWireCountryLabel(event);
        const value = normalizeIntelWireCountryFilterValue(label);
        if (value === "unknown") {
            hasUnknown = true;
            return;
        }
        if (!options.has(value)) {
            options.set(value, label);
        }
    });
    const rows = [...options.entries()]
        .map(([value, label]) => ({ value, label }))
        .sort((a, b) => a.label.localeCompare(b.label));
    if (hasUnknown) {
        rows.push({ value: "unknown", label: "Unresolved location" });
    }
    return rows;
}
function getIntelWireTimeFilterCutoff(value = "all") {
    const normalized = String(value || "all").toLowerCase();
    if (normalized === "24h") return Date.now() - (24 * 60 * 60 * 1000);
    if (normalized === "72h") return Date.now() - (72 * 60 * 60 * 1000);
    if (normalized === "7d") return Date.now() - (7 * 24 * 60 * 60 * 1000);
    if (normalized === "30d") return Date.now() - (30 * 24 * 60 * 60 * 1000);
    return null;
}
function applyIntelWireFilters(items = []) {
    const countryFilter = String(__intelWireCountryFilter || "all").toLowerCase();
    const cutoff = getIntelWireTimeFilterCutoff(__intelWireTimeFilter);
    return (Array.isArray(items) ? items : []).filter((event) => {
        if (countryFilter !== "all") {
            const eventCountry = normalizeIntelWireCountryFilterValue(getIntelWireCountryLabel(event));
            if (eventCountry !== countryFilter) return false;
        }
        if (cutoff) {
            const occurredAt = Date.parse(getIntelWireTimestamp(event));
            if (!Number.isFinite(occurredAt) || occurredAt < cutoff) return false;
        }
        return true;
    });
}
function hasActiveIntelWireFilters() {
    return (
        String(__intelWireCountryFilter || "all").toLowerCase() !== "all" ||
        String(__intelWireTimeFilter || "all").toLowerCase() !== "all"
    );
}
function buildIntelWireViewModel(baseEventsOverride = null) {
    const baseEvents = Array.isArray(baseEventsOverride) ? baseEventsOverride : getIntelWireBaseEvents();
    const filteredEvents = applyIntelWireFilters(baseEvents);
    const countryOptions = baseEvents === __intelWireLastViewModel?.baseEvents
        ? __intelWireLastViewModel.countryOptions
        : getIntelWireCountryFilterOptions(baseEvents);
    return {
        baseEvents,
        filteredEvents,
        countryOptions,
        total: baseEvents.length,
        filteredTotal: filteredEvents.length,
        hasActiveFilters: hasActiveIntelWireFilters(),
    };
}
function getEventTags(event = {}) {
    const raw = event.tags;
    if (Array.isArray(raw)) {
        return raw.map((tag) => String(tag || "").toLowerCase()).filter(Boolean);
    }
    if (typeof raw === "string") {
        return raw.split(",").map((tag) => String(tag || "").trim().toLowerCase()).filter(Boolean);
    }
    return [];
}
const BREAKING_NEWS_ALLOWED_REPORT_TYPES = new Set([
    "news",
    "osint",
    "reddit",
    "conflict",
    "intel_wire",
    "signal",
]);
const BREAKING_NEWS_BLOCKED_REPORT_TYPES = new Set([
    "flight_tracking",
    "airspace_status",
    "notam",
    "siren_alert",
    "thermal_anomaly",
    "seismic",
    "hazard",
    "internet_outage",
    "network",
    "network_blocking",
]);
function isBreakingNewsEvent(event = {}) {
    const sourceName = String(event.source_name || "").toLowerCase();
    const reportType = String(event.report_type || "").toLowerCase();
    const tags = getEventTags(event);
    if (
        sourceName.includes("ads-b") ||
        sourceName.includes("airplanes.live") ||
        sourceName.includes("aviation edge") ||
        sourceName.includes("opensky") ||
        sourceName.includes("ais")
    ) {
        return false;
    }
    if (BREAKING_NEWS_BLOCKED_REPORT_TYPES.has(reportType)) return false;
    if (tags.includes("adsb") || tags.includes("ais") || tags.includes("flight-tracking")) return false;
    if (BREAKING_NEWS_ALLOWED_REPORT_TYPES.has(reportType)) return true;
    if (tags.includes("rss")) return true;
    return (
        sourceName.includes("telegram") ||
        sourceName.includes("reddit") ||
        sourceName.includes("gdelt") ||
        sourceName.includes("acled") ||
        sourceName.includes("ucdp")
    );
}
function isAircraftTelemetryEvent(event = {}) {
    if (isClearlyNavalContact(event)) return false;
    const sourceName = String(event.source_name || "").toLowerCase();
    const reportType = String(event.report_type || "").toLowerCase();
    const tags = getEventTags(event);
    return (
        reportType === "flight_tracking" ||
        tags.includes("adsb") ||
        tags.includes("flight-tracking") ||
        sourceName.includes("ads-b") ||
        sourceName.includes("airplanes.live") ||
        sourceName.includes("aviation edge") ||
        sourceName.includes("opensky")
    );
}
function selectFeedEventsFromSource(source = []) {
    const strict = source.filter((event) => (
        isIntelWireOnlyEvent(event) ||
        isMilitaryRelevant(event)
    ) && isBreakingNewsEvent(event));
    if (strict.length) return strict;
    // Fallback: if upstream metadata/report_type is sparse, still keep the
    // breaking-news panel populated with relevant conflict events.
    return source.filter((event) => {
        const intelWireOnly = isIntelWireOnlyEvent(event);
        if (!intelWireOnly && !isMilitaryRelevant(event)) return false;
        if (isAircraftTelemetryEvent(event)) return false;
        if (isNavalSignalEvent(event)) return false;
        const reportType = String(event.report_type || "").toLowerCase();
        if (BREAKING_NEWS_BLOCKED_REPORT_TYPES.has(reportType)) return false;
        if (intelWireOnly) return true;
        const category = String(event.category || "").toLowerCase();
        return ["alert", "strike", "military", "air_activity", "naval_activity", "ground_activity", "cyber", "airspace", "signal", "recon", "recon_intel"].includes(category);
    });
}
function getFeedEvents() {
    return buildIntelWireViewModel().filteredEvents;
}
function roundCoord(value, step = 2) {
    return Math.round(Number(value) / step) * step;
}
function makeViewportKey(bounds, regionId = "global") {
    if (!bounds) return `${regionId}:none`;
    return [
        regionId,
        roundCoord(bounds.minLat, 2),
        roundCoord(bounds.maxLat, 2),
        roundCoord(bounds.minLon, 2),
        roundCoord(bounds.maxLon, 2),
    ].join("|");
}
function makeEventSignature(events = []) {
    return events
        .map((event) => `${event.id || ""}:${event.occurred_at || ""}`)
        .join("|");
}
function makeWidgetRenderSignature(events = []) {
    const scope = `${getActiveRegion?.()?.id || "global"}:${getActiveLens?.() || "live"}`;
    const data = events
        .map((event) => [
            event.id || "",
            event.occurred_at || "",
            event.updated_at || "",
            event.category || "",
            event.severity || "",
            event.title || "",
        ].join(":"))
        .join("|") || "__empty__";
    return `${scope}|${data}`;
}
function debounce(fn, ms) {
    let timer;
    return (...args) => {
        clearTimeout(timer);
        timer = setTimeout(() => fn(...args), ms);
    };
}
// ── Region/Lens-scoped widgets (independent of map layer toggles) ─────────────
const debouncedRenderUI = debounce((events) => {
    const statusEvents = getWidgetStatusEvents(events);
    const signature = makeWidgetRenderSignature(statusEvents);
    if (signature === __lastStatusWidgetSignature) return;
    __lastStatusWidgetSignature = signature;
    renderCyberStatus(statusEvents);
    renderAirspaceStatus(statusEvents);
}, 800);

// ── Scope widgets — use current region/lens from full cache ────────────────────
// Theater Intelligence (strike counts) and Escalation Meter should reflect
// the currently selected theater scope, not camera zoom level.
// Stored as a closure so it always reads the live cache at call time.
const debouncedRenderRaw = debounce(() => {
    const region = getActiveRegion();
    const scopedEvents = applyOperationalScopeFilters(__eventsCache || []);
    refreshTheaterReportSummary(() => api.getRegionalIntelligenceSummary());
    const signature = `${region?.id}:${__regionalEventFeed.state}:${makeWidgetRenderSignature(scopedEvents)}`;
    if (signature === __lastRawWidgetSignature) return;
    __lastRawWidgetSignature = signature;
    updateTheaterPanel(scopedEvents, getRegionalEventFeedMessage(), region);
    renderStrikeCounters(scopedEvents);
    renderEscalation(scopedEvents, region);
    renderSummary(scopedEvents);
}, 800);
function getRegionalEventFeedMessage() {
    switch (__regionalEventFeed.state) {
        case "loading": return "Loading regional data";
        case "partial": return "Partial regional data";
        case "stale": return "Regional refresh failed. Showing available reports";
        case "unavailable": return "Regional data unavailable";
        case "failed": return "Regional data request failed";
        default: return "";
    }
}
function recordRegionalEventRead(state, meta) {
    __regionalEventFeed.state = state;
    if (state === "ready" || state === "partial") {
        __regionalEventFeed.lastSuccessAt = meta?.loadedAt || new Date().toISOString();
    } else if (state === "stale" || state === "unavailable" || state === "failed") {
        __regionalEventFeed.lastFailureAt = new Date().toISOString();
    }
    debouncedRenderRaw();
}
function isIntelWirePanelActive() {
    const panel = document.querySelector('[data-widget-id="feed"]');
    return Boolean(
        panel &&
        !panel.classList.contains("wz-is-hidden") &&
        !panel.classList.contains("is-collapsed") &&
        !isDocumentHidden()
    );
}
function renderCurrentIntelWireView() {
    bindIntelWirePanelLifecycle();
    if (!isIntelWirePanelActive()) {
        __intelWireRenderPending = true;
        return;
    }
    const feedView = buildIntelWireViewModel();
    const signature = `${makeWidgetRenderSignature(feedView.baseEvents)}|country:${__intelWireCountryFilter}|time:${__intelWireTimeFilter}`;
    if (signature === __lastFeedSignature) return;
    __lastFeedSignature = signature;
    __intelWireRenderPending = false;
    renderFeed(feedView);
}
const debouncedRenderFeed = debounce(() => {
    renderCurrentIntelWireView();
}, 400);
const debouncedRenderHeavy = debounce((events, regionId, lens) => {
    if (regionId !== getActiveRegion()?.id || lens !== getActiveLens()) return;
    const signature = makeWidgetRenderSignature(events);
    if (signature === __lastHeavyWidgetSignature) return;
    __lastHeavyWidgetSignature = signature;
    renderTimeline(events);
    renderAnalytics(events);
    renderRecon(events);
    renderWeapons(events);
    renderKillChain(events);
}, 2000);
function scheduleViewportFetch(delay = 500) {
    clearTimeout(__viewportFetchTimer);
    if (shouldSuspendMapWork() || isDocumentHidden() || shouldDeferBackgroundMapWork()) {
        __viewportFetchTimer = null;
        return;
    }
    __viewportFetchTimer = setTimeout(() => {
        fetchViewportEvents();
    }, delay);
}
function getSafePollSinceIso() {
    const fallbackIso = new Date(Date.now() - 30000).toISOString();
    const raw = String(__lastSeenOccurredAt || "").trim();
    if (!raw) return fallbackIso;
    const parsed = Date.parse(raw);
    if (!Number.isFinite(parsed)) return fallbackIso;
    const now = Date.now();
    if (parsed > (now + POLL_SINCE_MAX_FUTURE_SKEW_MS)) {
        return new Date(now - (5 * 60 * 1000)).toISOString();
    }
    return new Date(parsed).toISOString();
}
function describeEventsApiError(error) {
    if (!error) return "";
    if (typeof error === "string") return error;
    const message = String(error?.message || "").trim();
    if (message) return message;
    try {
        return JSON.stringify(error);
    } catch {
        return String(error);
    }
}
function isEventsApiRestrictedError(error) {
    const text = describeEventsApiError(error).toLowerCase();
    return text.includes("service for this project is restricted");
}
function isRequestAbortError(error) {
    return error?.name === "AbortError" || String(error?.message || "").toLowerCase().includes("aborted");
}
function logEventsApiError(prefix, error) {
    if (isRequestAbortError(error)) return;
    const now = Date.now();
    const detail = describeEventsApiError(error) || "unknown_error";
    const key = `${prefix}:${detail}`;
    if (
        __eventsApiLastErrorKey === key &&
        (now - __eventsApiLastErrorLoggedAt) < EVENTS_API_ERROR_LOG_THROTTLE_MS
    ) {
        return;
    }
    __eventsApiLastErrorKey = key;
    __eventsApiLastErrorLoggedAt = now;
    console.error(prefix, error);
}
function setAuthModalRenderBudget(paused) {
    const viewer = window.__warzoneViewer;
    const scene = viewer?.scene;
    const globe = scene?.globe;
    if (!viewer || !scene || !globe) return;
    if (paused) {
        if (!__authModalRenderBudgetBackup) {
            __authModalRenderBudgetBackup = {
                maximumRenderTimeChange: scene.maximumRenderTimeChange,
                maximumScreenSpaceError: Number(globe.maximumScreenSpaceError || 1.6),
                fxaaEnabled: !!scene.postProcessStages?.fxaa?.enabled,
            };
        }
        scene.maximumRenderTimeChange = 1.6;
        globe.maximumScreenSpaceError = Math.max(3.2, Number(globe.maximumScreenSpaceError || 1.6));
        if (scene.postProcessStages?.fxaa) {
            scene.postProcessStages.fxaa.enabled = false;
        }
        return;
    }
    if (__authModalRenderBudgetBackup) {
        scene.maximumRenderTimeChange = __authModalRenderBudgetBackup.maximumRenderTimeChange;
        globe.maximumScreenSpaceError = __authModalRenderBudgetBackup.maximumScreenSpaceError;
        if (scene.postProcessStages?.fxaa) {
            scene.postProcessStages.fxaa.enabled = __authModalRenderBudgetBackup.fxaaEnabled;
        }
        __authModalRenderBudgetBackup = null;
    }
    const visibleCount = Math.max(0, Number(viewer.__warzonePerformanceState?.visibleCount || 0));
    viewer.__warzone?.setPerformanceMode?.(visibleCount);
}
function shouldSuspendMapWork() {
    return IDLE_SUSPEND_LAYER_IDS.every((id) => !isLayerEnabled(id));
}
function isAircraftFocusPerformanceMode() {
    if (window.__stratopsConfig?.optimizeBackgroundOnAircraftFocus === false) return false;
    const selection = getLiveTrackSelection?.() || window.__warzoneLiveTrackSelection || {};
    return String(selection?.mode || "") === "focus" && Boolean(selection?.trackKey || selection?.track_key);
}
function isAircraftFocusModeActive() {
    const selection = getLiveTrackSelection?.() || window.__warzoneLiveTrackSelection || {};
    return String(selection?.mode || "") === "focus" && Boolean(selection?.trackKey || selection?.track_key);
}
function shouldDeferBackgroundMapWork() {
    return isAircraftFocusPerformanceMode();
}
function shouldRunFocusModeTask(lastRunAt = 0, cooldownMs = 0) {
    if (!shouldDeferBackgroundMapWork()) return true;
    return (Date.now() - Number(lastRunAt || 0)) >= Math.max(0, Number(cooldownMs || 0));
}
function syncNewsTickerForCurrentMode() {
    if (shouldDeferBackgroundMapWork()) return;
    updateNewsTicker(applyOperationalScopeFilters(__eventsCache).slice(0, 20));
}
function syncFocusAwareBackgroundLoops() {
    if (shouldDeferBackgroundMapWork()) {
        stopIntelWireRefreshLoop();
        return;
    }
    startIntelWireRefreshLoop({ forceInitial: false });
    syncNewsTickerForCurrentMode();
    scheduleViewportFetch(180);
}
function shouldEnableMilSatsLayer() {
    return (
        window.__stratopsConfig?.enableMilSatsLayer !== false &&
        isStratOpsFeatureEnabled("tracking.strategicSatellites") &&
        isLayerEnabled("orbital-assets")
    );
}
function hasEnabledGlobeEventLayer() {
    return GLOBE_EVENT_LAYER_IDS.some((id) => isLayerEnabled(id));
}
function syncOrbitalWidgetVisibilityForLayer() {
    const enabled = shouldEnableMilSatsLayer();
    const widget = document.querySelector('[data-widget-id="orbital"]');
    if (!widget || enabled) return;
    widget.classList.add("wz-is-hidden");
    try {
        const saved = JSON.parse(localStorage.getItem("wz_widget_visibility") || "{}");
        saved.orbital = false;
        localStorage.setItem("wz_widget_visibility", JSON.stringify(saved));
    } catch { }
    window.__syncWarzoneDock?.();
}
function syncIdleSceneState({ syncOrbital = true } = {}) {
    if (syncOrbital) {
        syncOrbitalWidgetVisibilityForLayer();
        void setWarzoneMilSatsEnabledDeferred(shouldEnableMilSatsLayer());
    }
    if (isStratOpsFeatureEnabled("system.eventPolling")) {
        if (shouldSuspendMapWork() || isDocumentHidden()) {
            stopEventPollingFallback();
        } else {
            startEventPollingFallback();
        }
    }
}
function isAuthModalVisible() {
    const introModal = document.getElementById("wz-intro-modal");
    const loginModal = document.getElementById("wz-login-modal");
    return Boolean(
        (introModal && !introModal.hidden) ||
        (loginModal && !loginModal.hidden)
    );
}
function isSupportModalVisible() {
    const supportModal = document.getElementById("wz-donate-modal");
    return Boolean(supportModal && !supportModal.hidden);
}
function syncModalRenderBudget() {
    setAuthModalRenderBudget(false);
}
function onAuthModalVisibilityChanged() {
    const modalPaused = false;
    syncModalRenderBudget();
    const hotspotEnabled = isLayerEnabled("hotspots");
    syncHotspotRootVisibility(!modalPaused && hotspotEnabled);
    if (modalPaused) {
        window.__warzoneViewer?.scene?.requestRender?.();
        return;
    }
    __lastViewportKey = "";
    scheduleViewportFetch(220);
    requestAircraftMovementsWidgetRender(0);
    requestNavalWidgetRender(0);
    window.__warzoneViewer?.scene?.requestRender?.();
}
function syncHotspotRootVisibility(enabled) {
    const hotspotRootEl = document.getElementById("warzone-hotspot-layer");
    if (!hotspotRootEl) return;
    const show = !!enabled;
    const active = document.activeElement;
    if (!show && active && hotspotRootEl.contains(active) && typeof active.blur === "function") {
        active.blur();
    }
    hotspotRootEl.style.display = show ? "" : "none";
    hotspotRootEl.setAttribute("aria-hidden", show ? "false" : "true");
}
function destroyHotspotLayer() {
    clearTimeout(__hotspotDeferredSyncTimer);
    __hotspotDeferredSyncTimer = 0;
    try {
        __hotspotLayer?.destroy?.();
    } catch (error) {
        console.warn("Hotspot layer cleanup failed:", error);
    }
    __hotspotLayer = null;
}
function bindScrollClassToggles() {
    if (__scrollClassBound) return;
    __scrollClassBound = true;
    const body = document.body;
    const main = document.querySelector("main");
    const docEl = document.scrollingElement || document.documentElement;
    let ticking = false;
    let lastScrolled = null;
    const getScrollContainer = () => {
        const docScrollable = docEl.scrollHeight - docEl.clientHeight > 2;
        if (docScrollable) return window;
        if (main && main.scrollHeight - main.clientHeight > 2) return main;
        return window;
    };
    let scroller = getScrollContainer();
    const getScrollTop = () => {
        if (scroller === window) {
            return window.pageYOffset || docEl.scrollTop || document.body.scrollTop || 0;
        }
        return scroller.scrollTop || 0;
    };
    const apply = () => {
        const scrolled = getScrollTop() > 2;
        if (scrolled !== lastScrolled) {
            lastScrolled = scrolled;
            body.classList.toggle("on--scroll", scrolled);
        }
        ticking = false;
    };
    const onScroll = () => {
        if (ticking) return;
        ticking = true;
        requestAnimationFrame(apply);
    };
    const refreshScroller = () => {
        scroller = getScrollContainer();
        apply();
    };
    refreshScroller();
    window.addEventListener("scroll", onScroll, { passive: true });
    if (main) main.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", refreshScroller, { passive: true });
}
function bindScrollToTargets() {
    if (__scrollToTargetBound) return;
    __scrollToTargetBound = true;
    document.addEventListener("click", (e) => {
        const btn = e.target.closest("button[data-target]");
        if (!btn) return;
        const el = document.querySelector(btn.dataset.target);
        if (el) el.scrollIntoView({ behavior: "smooth" });
    });
}
function initNav() {
    const yearEl = document.getElementById("year");
    if (yearEl) yearEl.textContent = new Date().getFullYear();
}
function formatTime(value) {
    try {
        return new Date(value).toLocaleString();
    } catch {
        return value || "";
    }
}
function toUiLabel(value, fallback = "Unknown") {
    const raw = String(value || "").trim();
    if (!raw) return fallback;
    return raw
        .replace(/[_-]+/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .replace(/\b\w/g, (char) => char.toUpperCase());
}
function isUnknownEventDisplayValue(value = "") {
    const clean = String(value || "").replace(/\s+/g, " ").trim().toLowerCase();
    return !clean || /^(unknown|unknown source|unknown location|unknown origin|reported location|untitled|untitled event|n\/a|null|undefined|-)+$/.test(clean);
}
const RAW_EVENT_TIMESTAMP_RE = /^\s*(?:\d{8}T\d{4,6}Z|\d{4}-\d{2}-\d{2}(?:[T\s]\d{2}:?\d{2}(?::?\d{2})?(?:\.\d+)?Z?)?)\s*$/i;
const FRAGMENTARY_EVENT_SIGNAL_RE = /^\s*[:;|,\-]*\s*(?:drones?|uavs?|missiles?|rockets?|strikes?|attacks?|explosions?|blasts?|shelling|artillery|airstrikes?|air strikes?)(?:\s*[-:]\s*\d+)?\s*$/i;
function isRawEventTimestampText(value = "") {
    return RAW_EVENT_TIMESTAMP_RE.test(String(value || "").trim());
}
function isFragmentaryEventSignalText(value = "") {
    const clean = String(value || "").replace(/\s+/g, " ").trim();
    if (!clean) return false;
    if (FRAGMENTARY_EVENT_SIGNAL_RE.test(clean)) return true;
    const withoutPrefix = clean.replace(/^[\s:;|,\-]+/, "").trim();
    return withoutPrefix !== clean && withoutPrefix.split(/\s+/).length <= 5;
}
function isLowInformationPublicSignal(event = {}) {
    const source = [
        event.display_source_name,
        event.source_name,
        Array.isArray(event.tags) ? event.tags.join(" ") : event.tags,
    ].filter(Boolean).join(" ").toLowerCase();
    if (!source.includes("gdelt")) return false;
    const title = event.display_title || event.displayTitle || event.title || "";
    const summary = event.display_summary || event.displaySummary || event.summary || "";
    return isFragmentaryEventSignalText(title) && (!summary || isRawEventTimestampText(summary));
}
function sanitizeEventPopupText(value = "", fallback = "") {
    const cleaned = sanitizeIntelWireSummary(value || fallback || "")
        .replace(/https?:\/\/\S+/gi, " ")
        .replace(/t\.me\/\S+/gi, " ")
        .replace(/@[A-Za-z0-9_]+/g, " ")
        .replace(/\b(?:img|image)\s+width\s*=?\s*["']?\d+["']?\s+height\s*=?\s*["']?\d+["']?[^.?!|]*?(?=\s+[A-Z][a-z]|\s+Top reports:|$)/gi, " ")
        .replace(/\b(?:attachment|attachment-featured-img|size|featured|wp-post-image|fetchpriority|decoding|async|max-width|sizes|srcset|class|alt|loading|data-[a-z0-9_-]+)\b\s*=?\s*["']?[^.?!|]*?(?=\s+[A-Z][a-z]|\s+Top reports:|$)/gi, " ")
        .replace(/\b(?:float|left|right|high|medium|thumbnail|large|full)\s+sizes\s*=?\s*["']?[^.?!|]*?(?=\s+[A-Z][a-z]|\s+Top reports:|$)/gi, " ")
        .replace(/\(\s*max-width\s*:\s*\d+px\s*\)\s*\d+vw\s*,?\s*\d+px/gi, " ");
    const normalized = stripNonEnglishText(stripPresentationEmoji(cleaned), fallback)
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^\x20-\x7E]/g, " ")
        .replace(/[^A-Za-z0-9\s.,:;!?()\-\/&%'""]/g, " ")
        .replace(/\s+/g, " ")
        .trim();
    if (!isUnknownEventDisplayValue(normalized)) return normalized;
    const fallbackText = String(fallback || "").trim();
    return isUnknownEventDisplayValue(fallbackText) ? "" : fallbackText;
}
function comparableEventText(value = "") {
    return String(value || "")
        .toLowerCase()
        .replace(/\b\d{8}t\d{6}z\b/g, " ")
        .replace(/[^a-z0-9]+/g, " ")
        .replace(/\b(the|a|an|and|or|of|in|on|near|to|for|as|at|by|with|from)\b/g, " ")
        .replace(/\s+/g, " ")
        .trim();
}
function stripRepeatedEventTitle(summary = "", title = "") {
    let cleanSummary = sanitizeEventPopupText(summary || "");
    const cleanTitle = sanitizeEventPopupText(title || "");
    if (!cleanSummary) return "";
    if (isRawEventTimestampText(cleanSummary)) return "";
    cleanSummary = cleanSummary
        .replace(/^\d{8}T\d{6}Z\s+/i, "")
        .replace(/^top reports:\s*/i, "")
        .trim();
    if (!cleanTitle) return cleanSummary;
    const summaryKey = comparableEventText(cleanSummary);
    const titleKey = comparableEventText(cleanTitle);
    if (!summaryKey || !titleKey) return cleanSummary;
    if (summaryKey === titleKey) return "";
    if (summaryKey.startsWith(titleKey)) {
        return cleanSummary.slice(cleanTitle.length).replace(/^[\s.:;|\-]+/, "").trim();
    }
    return cleanSummary;
}
function buildEventPopupSummary(detail = {}, clusterCount = 1) {
    const displayTitle = detail.displayTitle || detail.display_title || detail.title || "";
    const baseSummary = stripRepeatedEventTitle(detail.display_summary || detail.summary || "", displayTitle);
    if (clusterCount <= 1) {
        return baseSummary;
    }
    if (baseSummary) return baseSummary;
    return `${clusterCount} related events are grouped in this operational area.`;
}
function normalizeSatelliteContextForPopup(value = null) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const status = String(value.status || "").toLowerCase();
    if (!["available", "pending", "searching", "processing", "retryable_error"].includes(status)) return null;
    const imageUrl = String(value.imageUrl || value.image_url || "").trim();
    if (status === "available" && !/^https?:\/\//i.test(imageUrl)) return null;
    const isCopernicus = !value.provider || value.provider === 'Copernicus';
    return {
        status,
        providerId: value.providerId || (isCopernicus ? 'copernicus' : null),
        productId: value.productId || null,
        mission: value.mission || null,
        producer: value.producer || null,
        acquisitionDate: value.acquisitionDate || null,
        acquisitionStart: value.acquisitionStart || null,
        acquisitionEnd: value.acquisitionEnd || null,
        publicationTime: value.publicationTime || null,
        nativeResolution: value.nativeResolution ?? null,
        nativeResolutions: value.nativeResolutions || [],
        previewResolution: value.previewResolution ?? null,
        coverage: value.coverage || null,
        originalProductReference: value.originalProductReference || null,
        polarization: value.polarization || null,
        processingLevel: value.processingLevel || null,
        attribution: value.attribution || (isCopernicus ? 'Contains Copernicus Sentinel data' : 'Not available'),
        license: value.license || (isCopernicus ? 'Copernicus Sentinel data terms' : 'Not available'),
        authentication: value.authentication || (isCopernicus ? 'Public quicklook' : 'Not available'),
        alternativeSources: value.alternativeSources || [],
        provider: sanitizeEventPopupText(value.provider || "Copernicus", "Copernicus"),
        collection: sanitizeEventPopupText(value.collection || ""),
        observationType: sanitizeEventPopupText(value.observationType || value.observation_type || ""),
        acquisitionTime: value.acquisitionTime || value.acquisition_time || null,
        eventTimeRelation: sanitizeEventPopupText(value.eventTimeRelation || value.event_time_relation || "unknown", "unknown"),
        cloudCover: value.observationType === 'sar_radar' || value.imageryType === 'SAR radar' ? null : (value.cloudCover ?? value.cloud_cover) != null && Number.isFinite(Number(value.cloudCover ?? value.cloud_cover)) ? Number(value.cloudCover ?? value.cloud_cover) : null,
        imageUrl,
        width: Number.isFinite(Number(value.width)) ? Number(value.width) : null,
        height: Number.isFinite(Number(value.height)) ? Number(value.height) : null,
        updatedAt: value.updatedAt || value.updated_at || null,
        imageryType: sanitizeEventPopupText(value.imageryType || value.imagery_type || ""),
        approximateResolution: sanitizeEventPopupText(value.approximateResolution || value.approximate_resolution || ""),
        disclaimer: sanitizeEventPopupText(value.disclaimer || "Latest available satellite observation for contextual reference. It is not live imagery and does not independently confirm the reported event or its cause."),
        radarDisclaimer: sanitizeEventPopupText(value.radarDisclaimer || value.radar_disclaimer || ""),
    };
}
function formatSatelliteRelation(value = "") {
    const relation = String(value || "").toLowerCase();
    if (relation === "after") return "After reported event";
    if (relation === "before") return "Before reported event";
    return "";
}
function formatSatelliteUtcTime(value = "") {
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return sanitizeEventPopupText(value || "");
    return parsed.toISOString().replace("T", " ").replace(".000Z", "Z");
}
function renderEventPopupSatelliteContext(host, contextValue) {
    if (!host) return;
    const context = normalizeSatelliteContextForPopup(contextValue);
    if (!context) {
        host.hidden = true;
        host.innerHTML = "";
        return;
    }
    const isAvailable = context.status === "available";
    const collectionLabel = context.collection === "sentinel-2-l2a"
        ? "Sentinel-2 L2A"
        : context.collection === "sentinel-1-grd"
            ? "Sentinel-1 GRD"
            : toUiLabel(context.collection, "Observation");
    const relationLabel = formatSatelliteRelation(context.eventTimeRelation);
    const metaRows = [
        `Provider: ${context.provider}`,
        `Satellite/collection: ${collectionLabel}`,
        context.acquisitionTime ? `Acquisition: ${formatSatelliteUtcTime(context.acquisitionTime)}` : "",
        relationLabel ? `Relation: ${relationLabel}` : "",
        context.cloudCover != null ? `Cloud cover: ${context.cloudCover.toFixed(0)}%` : "",
        context.imageryType ? `Imagery type: ${context.imageryType}` : "",
        context.approximateResolution ? `Approx. resolution: ${context.approximateResolution}` : "",
    ].filter(Boolean);
    host.hidden = false;
    host.innerHTML = `
        <h4 class="wz-event-popup-satellite__title">Satellite Context</h4>
        ${isAvailable ? `
            <img
                class="wz-event-popup-satellite__image"
                src="${escapeHtml(context.imageUrl)}"
                alt="Copernicus satellite context preview"
                loading="lazy"
                decoding="async">
        ` : `<div class="wz-event-popup-satellite__status">Satellite context is being prepared.</div>`}
        <div class="wz-event-popup-satellite__meta">
            ${metaRows.map((row) => `<span>${escapeHtml(row)}</span>`).join("")}
        </div>
        <p class="wz-event-popup-satellite__note">${escapeHtml(context.disclaimer)}</p>
        ${context.radarDisclaimer ? `<p class="wz-event-popup-satellite__note">${escapeHtml(context.radarDisclaimer)}</p>` : ""}
    `;
}
function debugSatelliteImagery(message, detail = null) {
    if (window.__stratopsDebugSatelliteImagery !== true) return;
    if (detail) {
        console.debug(`[satellite-imagery] ${message}`, detail);
    } else {
        console.debug(`[satellite-imagery] ${message}`);
    }
}
function getSatelliteCollectionLabel(collection = "") {
    if (collection === "sentinel-2-l2a") return "Sentinel-2 L2A";
    if (collection === "sentinel-1-grd") return "Sentinel-1 GRD";
    return toUiLabel(collection, "Observation");
}
function formatSatelliteViewerCoord(lat, lon) {
    const latNum = Number(lat);
    const lonNum = Number(lon);
    if (!Number.isFinite(latNum) || !Number.isFinite(lonNum)) return "";
    return `${latNum.toFixed(4)}°, ${lonNum.toFixed(4)}°`;
}
function ensureSatelliteImageryViewer() {
    let viewer = document.getElementById("wz-satellite-imagery-viewer");
    if (viewer) return viewer;

    viewer = document.createElement("section");
    viewer.id = "wz-satellite-imagery-viewer";
    viewer.className = "wz-satellite-imagery-viewer";
    viewer.hidden = true;

    viewer.setAttribute("role", "dialog");
    viewer.setAttribute("aria-labelledby", "wz-satellite-imagery-title");

    viewer.innerHTML = `
        <div class="wz-satellite-imagery-viewer__panel">
            <div class="panel-container">

                <div class="panel-head wz-satellite-imagery-viewer__head">
                    <h2>
                        Satellite Observation
                    </h2>

                    <div class="panel-actions">
                        <button
                            type="button"
                            class="static-icon"
                            data-satellite-imagery-close
                            aria-label="Close satellite observation"
                            title="Close">
                            <span class="stratops-ico-close-1" aria-hidden="true"></span>
                        </button>
                    </div>
                </div>

                <div
                    class="panel-content wz-satellite-imagery-viewer__body"
                    data-satellite-imagery-body>
                </div>

            </div>
        </div>
    `;

    document.body.appendChild(viewer);

    viewer.addEventListener("click", (event) => {
        if (event.target?.closest?.("[data-satellite-imagery-close]")) {
            closeSatelliteImageryViewer();
        }
    });

    return viewer;
}
function closeSatelliteImageryViewer() {
    closeObservationControls();
    const viewer = document.getElementById("wz-satellite-imagery-viewer");
    if (!viewer) return;
    viewer.querySelector('[data-satellite-imagery-image]')?.removeAttribute('src');
    viewer.hidden = true;
    viewer.classList.remove("is-visible", "is-loading", "has-error");
}
export function openSatelliteImageryViewer(detail = {}) {
    const discoveryAllowed = isLayerEnabled('satellite-imagery') && /^[a-f0-9-]{36}$/i.test(String(detail.id || '')) && hasTrustedMapCoordinates(detail);
    const context = normalizeSatelliteContextForPopup(detail.satelliteContext || detail.satellite_context || null)
        || (discoveryAllowed ? {status:'searching',provider:'Satellite imagery',collection:'',imageUrl:'',nativeResolutions:[],attribution:'',license:'',authentication:'',disclaimer:'Imagery availability is being checked.'} : null);
    if (!context || (context.status !== "available" && !discoveryAllowed && !detail._observationSession)) {
        debugSatelliteImagery("ignored unavailable observation", detail);
        return false;
    }
    const viewer = ensureSatelliteImageryViewer();
    const body = viewer.querySelector("[data-satellite-imagery-body]");
    const titleEl = viewer.querySelector("#wz-satellite-imagery-title");
    const title = sanitizeEventPopupText(detail.displayTitle || detail.title || "Satellite observation", "Satellite observation");
    const summary = sanitizeEventPopupText(detail.displaySummary || detail.summary || "", "");
    const location = sanitizeEventPopupText(detail.locationLabel || "", "");
    const coords = formatSatelliteViewerCoord(detail.lat, detail.lon);
    const collectionLabel = getSatelliteCollectionLabel(context.collection);
    const relationLabel = formatSatelliteRelation(context.eventTimeRelation);
    const sourceUrl = String(detail.sourceUrl || "").trim();
    const devPreview = detail.devInspectionPreview === true && isDevInspectionEnvironment();
    const primaryMetaRows = [
        ["Provider", context.provider],
        ["Collection", collectionLabel],
        ["Acquisition", context.acquisitionTime
            ? formatSatelliteUtcTime(context.acquisitionTime)
            : context.acquisitionDate ? `${context.acquisitionDate} (daily mosaic; exact acquisition time not available)` : context.acquisitionStart ? `${formatSatelliteUtcTime(context.acquisitionStart)} – ${formatSatelliteUtcTime(context.acquisitionEnd || '')} (composite period)` : "Not available"],
        ["Mission", context.mission || "Not available"],
        ["Producer", context.producer || "Not available"],
        ["Product", context.productId || "Not available"],
        ["Publication", context.publicationTime ? formatSatelliteUtcTime(context.publicationTime) : "Not available"],
        ["Attribution", context.attribution],
        ["Licence", context.license],
        ["Authentication", context.authentication],
        ["Original product reference", context.originalProductReference || "Not available"],
        ["Geographical coverage", Array.isArray(context.coverage) ? context.coverage.join(', ') + ' (WGS84 bounding box)' : "Not available"],
    ].filter((row) => row[1]);

    const bottomMetaRows = [
        ["Relation", relationLabel],
        ["Cloud Cover", context.cloudCover != null
            ? `${context.cloudCover.toFixed(0)}%`
            : context.imageryType === 'SAR radar' ? "Not applicable" : "Not available"],
        ["Imagery Type", context.imageryType],
        ["Resolution", context.approximateResolution],
        ["Native resolution", context.nativeResolution != null ? `${context.nativeResolution} m` : context.nativeResolutions.length ? context.nativeResolutions.join(' / ') + ' m (product bands)' : "Not available"],
        ["Preview resolution", context.previewResolution || "Reduced resolution; ground sampling not available"],
        ["Polarization", Array.isArray(context.polarization) ? context.polarization.join(', ') : context.polarization || "Not available"],
        ["Processing level", context.processingLevel || "Not available"],
        ["Location", location],
        ["Coordinates", coords],
    ].filter((row) => row[1]);
    if (titleEl) titleEl.textContent = title;
    if (body) {
        body.innerHTML = `
            <!-- TOP LEFT: SATELLITE IMAGE -->
            <div class="wz-satellite-imagery-viewer__image-wrap">
                <div
                    class="wz-satellite-imagery-viewer__status"
                    data-satellite-imagery-status>
                    Loading satellite observation...
                </div>
                <img
                    class="wz-satellite-imagery-viewer__image"
                    ${context.imageUrl ? `src="${escapeHtml(context.imageUrl)}"` : 'hidden'}
                    alt="Satellite observation for ${escapeHtml(title)}"
                    loading="eager"
                    decoding="async"
                    data-satellite-imagery-image>
                <div class="wz-satellite-imagery-viewer__image-footer">
                    <span>${escapeHtml(context.provider || "Copernicus")}</span>
                    <span>${escapeHtml(collectionLabel)}</span>
                </div>
            </div>
            <div class="wz-satellite-imagery-viewer__content">
                <div class="wz-satellite-imagery-viewer__event">
                    <span class="wz-satellite-imagery-viewer__eyebrow">
                        SATELLITE OBSERVATION
                    </span>
                    <h3>${escapeHtml(title)}</h3>
                    ${summary ? `
                        <p class="wz-satellite-imagery-viewer__summary">
                            ${escapeHtml(summary)}
                        </p>
                    ` : ""}
                </div>
                <dl class="
                    wz-satellite-imagery-viewer__meta
                    wz-satellite-imagery-viewer__meta--primary
                ">
                    ${primaryMetaRows.map(([label, value]) => `
                        <div>
                            <dt>${escapeHtml(label)}</dt>
                            <dd>${escapeHtml(value)}</dd>
                        </div>
                    `).join("")}
                </dl>
                <div class="wz-satellite-imagery-viewer__disclaimer">
                    <span>OBSERVATION NOTICE</span>
                    <p>${escapeHtml(context.disclaimer)}</p>
                    ${context.radarDisclaimer
                ? `<p>${escapeHtml(context.radarDisclaimer)}</p>`
                : ""}
                </div>
                <div class="wz-satellite-imagery-viewer__actions">
                    <a
                        href="${escapeHtml(context.imageUrl)}"
                        download
                        class="wz-satellite-imagery-viewer__action">
                        Download Image
                    </a>
                </div>
            </div>
            <dl class="wz-satellite-imagery-viewer__meta wz-satellite-imagery-viewer__meta--bottom">
                ${bottomMetaRows.map(([label, value]) => `
                    <div>
                        <dt>${escapeHtml(label)}</dt>
                        <dd>${escapeHtml(value)}</dd>
                    </div>
                `).join("")}
            </dl>
        `;
        const image = body.querySelector("[data-satellite-imagery-image]");
        image?.addEventListener("load", () => {
            viewer.classList.remove("is-loading", "has-error");
            viewer.querySelector("[data-satellite-imagery-status]")?.setAttribute("hidden", "");
            debugSatelliteImagery("image loaded", { id: detail.id, provider: context.provider });
        }, { once: true });
        image?.addEventListener("error", () => {
            viewer.classList.remove("is-loading");
            viewer.classList.add("has-error");
            const status = viewer.querySelector("[data-satellite-imagery-status]");
            if (status) {
                status.hidden = false;
                status.textContent = "Satellite image could not be loaded.";
            }
            debugSatelliteImagery("image failed", { id: detail.id, provider: context.provider });
        }, { once: true });
    }
    viewer.hidden = false;
    viewer.classList.add("is-visible", "is-loading");
    const observationSession = mountObservationControls({viewer,detail,context,load:(id,options)=>api.getSatelliteObservations(id,options),session:detail._observationSession,
        render:(observation,session)=>openSatelliteImageryViewer({...detail,satelliteContext:observation,_observationSession:session})});
    if(!context.imageUrl){const status=viewer.querySelector('[data-satellite-imagery-status]');if(status)status.textContent=observationSession.error||(observationSession.loading?'Checking imagery sources...':'No imagery available from this source.');viewer.classList.remove('is-loading');const download=viewer.querySelector('.wz-satellite-imagery-viewer__actions');if(download)download.hidden=true;}
    debugSatelliteImagery("viewer opened", { id: detail.id, provider: context.provider, collection: context.collection });
    return true;
}
function getEventSatelliteContext(event = {}) {
    return normalizeSatelliteContextForPopup(
        event.satellite_context ||
        event.satelliteContext ||
        event.metadata?.satellite_context ||
        event.metadata?.satelliteContext ||
        null
    );
}
function buildIntelWireSatelliteMarkup(event = {}) {
    const context = getEventSatelliteContext(event);
    if (!context || context.status !== "available") return "";
    const collectionLabel = context.collection === "sentinel-2-l2a"
        ? "Sentinel-2 L2A"
        : context.collection === "sentinel-1-grd"
            ? "Sentinel-1 GRD"
            : toUiLabel(context.collection, "Observation");
    const relationLabel = formatSatelliteRelation(context.eventTimeRelation);
    const metaRows = [
        context.provider,
        collectionLabel,
        context.acquisitionTime ? formatSatelliteUtcTime(context.acquisitionTime) : "",
        relationLabel,
    ].filter(Boolean);
    return `
        <div class="wz-feed-satellite" data-satellite-context>
            <div class="wz-feed-satellite__head">
                <span class="wz-feed-satellite__label">Satellite Context</span>
                <span class="wz-feed-satellite__meta">${escapeHtml(metaRows.join(" | "))}</span>
            </div>
            <img
                class="wz-feed-satellite__image"
                src="${escapeHtml(context.imageUrl)}"
                alt="Copernicus satellite context preview"
                loading="lazy"
                decoding="async">
            <p class="wz-feed-satellite__note">${escapeHtml(context.disclaimer)}</p>
        </div>
    `;
}
function normalizeEventPopupImageEntry(entry = {}, fallbackTitle = "") {
    if (!entry || typeof entry !== "object") return null;
    const previewUrl = String(
        entry.preview_url
        || entry.previewUrl
        || entry.thumb_url
        || entry.thumbUrl
        || entry.full_url
        || entry.fullUrl
        || ""
    ).trim();
    const fullUrl = String(entry.full_url || entry.fullUrl || previewUrl || "").trim();
    if (!isPublicRenderableMediaUrl(previewUrl || fullUrl)) return null;
    return {
        previewUrl: isPublicRenderableMediaUrl(previewUrl) ? previewUrl : fullUrl,
        fullUrl: isPublicRenderableMediaUrl(fullUrl) ? fullUrl : previewUrl,
        alt: sanitizeEventPopupText(entry.alt || entry.title || fallbackTitle || "Event image", "Event image") || "Event image",
        width: Number.isFinite(Number(entry.width)) ? Number(entry.width) : null,
        height: Number.isFinite(Number(entry.height)) ? Number(entry.height) : null,
    };
}
function getEventPopupMedia(detail = {}) {
    const images = [];
    const seen = new Set();
    const pushImage = (entry) => {
        const normalized = normalizeEventPopupImageEntry(entry, detail.displayTitle || detail.title || "");
        if (!normalized) return;
        const key = String(normalized.fullUrl || normalized.previewUrl || "").trim().toLowerCase();
        if (!key || seen.has(key)) return;
        seen.add(key);
        images.push(normalized);
    };
    const satelliteContext = getAvailablePopupSatelliteContext(detail);
    if (satelliteContext?.imageUrl) {
        pushImage({
            preview_url: satelliteContext.imageUrl,
            full_url: satelliteContext.imageUrl,
            alt: `Copernicus satellite preview for ${detail.displayTitle || detail.title || "event"}`,
            width: satelliteContext.width,
            height: satelliteContext.height,
        });
    }
    pushImage(detail.primaryImage || detail.primary_image || null);
    const additional = Array.isArray(detail.additionalImages)
        ? detail.additionalImages
        : (Array.isArray(detail.additional_images) ? detail.additional_images : []);
    additional.forEach(pushImage);
    const mediaImages = Array.isArray(detail?.media?.images) ? detail.media.images : [];
    mediaImages.forEach(pushImage);
    return {
        images,
        imageSource: satelliteContext ? "Copernicus" : sanitizeEventPopupText(detail.imageSource || detail.image_source || "", ""),
        imageCaption: sanitizeEventPopupText(detail.imageCaption || detail.image_caption || detail.displayTitle || detail.title || "", ""),
        imageCredit: satelliteContext ? "Copernicus" : sanitizeEventPopupText(detail.imageCredit || detail.image_credit || "", ""),
        imageType: satelliteContext ? "Satellite Observation" : sanitizeEventPopupText(detail.imageType || detail.image_type || "", ""),
    };
}
function hasPopupSatelliteContext(detail = {}) {
    return !!getAvailablePopupSatelliteContext(detail);
}
function getAvailablePopupSatelliteContext(detail = {}) {
    const context = normalizeSatelliteContextForPopup(detail.satelliteContext || detail.satellite_context || null);
    if (!context || context.status !== "available") return null;
    const imageUrl = String(context.imageUrl || "").trim();
    if (!/^https?:\/\//i.test(imageUrl)) return null;
    return context;
}
function buildPopupRelatedEventDetail(item = {}, parentDetail = {}) {
    const satelliteContext = item?.satellite_context || item?.satelliteContext || null;
    return {
        entityId: "",
        locationPrecision:item.location_precision,
        locationMethod:item.location_method,
        verificationState:item.verification_state,
        reported_origin_country:item.reported_origin_country || item.metadata?.reported_origin_country,
        reported_origin_region:item.reported_origin_region || item.metadata?.reported_origin_region,
        reported_responsible_party:item.reported_responsible_party || item.metadata?.reported_responsible_party,
        source_references:item.source_references,
        id: String(item?.id || ""),
        title: String(item?.display_title || item?.title || ""),
        displayTitle: String(item?.display_title || item?.title || ""),
        summary: String(item?.display_summary || item?.summary || ""),
        displaySummary: String(item?.display_summary || item?.summary || ""),
        sourceName: String(item?.display_source_name || item?.source_name || ""),
        category: String(item?.category || parentDetail.category || ""),
        severity: String(item?.severity || parentDetail.severity || ""),
        clusterCount: 1,
        lat: Number(item?.lat),
        lon: Number(item?.lon),
        locationLabel: String(item?.display_location_label || item?.location_label || parentDetail.locationLabel || ""),
        occurredAt: String(item?.occurred_at || ""),
        timestampBasis: item.metadata?.timeline?.timestamp_basis,
        confidence: item?.confidence ?? null,
        weaponType: String(item?.weapon_type || ""),
        sourceUrl: String(item?.source_url || ""),
        satelliteContext,
        satelliteAvailable: !!getAvailablePopupSatelliteContext({ satelliteContext }),
        media: item?.media || null,
        primaryImage: item?.primary_image || null,
        additionalImages: Array.isArray(item?.additional_images) ? item.additional_images : [],
        imageSource: String(item?.image_source || ""),
        imageCaption: String(item?.image_caption || ""),
        imageCredit: String(item?.image_credit || ""),
        imageType: String(item?.image_type || ""),
        clusterEvents: [],
        anchorCartesian: null,
        screenPosition: parentDetail.screenPosition || null,
    };
}
function normalizeRelatedEventText(value = "") {
    return String(value || "")
        .toLowerCase()
        .replace(/[^a-z0-9\s]+/g, " ")
        .replace(/\s+/g, " ")
        .trim();
}
function getRelatedEventTokens(value = "") {
    const stopWords = new Set([
        "the", "and", "for", "with", "from", "that", "this", "into", "over", "near", "after",
        "says", "said", "will", "has", "have", "been", "they", "their", "his", "her", "its",
        "strike", "strikes", "attack", "attacks", "drone", "missile", "reported", "reports",
    ]);
    return new Set(normalizeRelatedEventText(value)
        .split(" ")
        .filter((token) => token.length >= 4 && !stopWords.has(token))
        .slice(0, 28));
}
function getRelatedTokenOverlapScore(parentTokens, itemTokens) {
    if (!(parentTokens instanceof Set) || !(itemTokens instanceof Set) || !parentTokens.size || !itemTokens.size) return 0;
    let overlap = 0;
    itemTokens.forEach((token) => {
        if (parentTokens.has(token)) overlap += 1;
    });
    return overlap;
}
function getPopupRelatedItems(detail = {}) {
    const currentId = String(detail.id || "").trim();
    const parentText = [
        detail.displayTitle || detail.title || "",
        detail.displaySummary || detail.summary || "",
        detail.locationLabel || "",
        detail.sourceName || "",
    ].join(" ");
    const parentTokens = getRelatedEventTokens(parentText);
    const parentLocation = normalizeRelatedEventText(detail.locationLabel || "");
    const parentSource = normalizeRelatedEventText(detail.sourceName || "");
    const parentCategory = normalizeRelatedEventText(detail.category || "");
    const rawItems = Array.isArray(detail.clusterEvents) ? detail.clusterEvents : [];
    return rawItems
        .filter((item) => item && String(item.id || "").trim() !== currentId)
        .map((item) => {
            const itemText = [
                item.display_title || item.title || "",
                item.display_summary || item.summary || "",
                item.display_location_label || item.location_label || "",
                item.display_source_name || item.source_name || "",
            ].join(" ");
            const itemTokens = getRelatedEventTokens(itemText);
            const overlap = getRelatedTokenOverlapScore(parentTokens, itemTokens);
            const itemLocation = normalizeRelatedEventText(item.display_location_label || item.location_label || "");
            const itemSource = normalizeRelatedEventText(item.display_source_name || item.source_name || "");
            const itemCategory = normalizeRelatedEventText(item.category || "");
            const sameLocation = parentLocation && itemLocation && (parentLocation === itemLocation || parentLocation.includes(itemLocation) || itemLocation.includes(parentLocation));
            const sameSource = parentSource && itemSource && parentSource === itemSource;
            const sameCategory = parentCategory && itemCategory && parentCategory === itemCategory;
            const score = overlap + (sameLocation ? 4 : 0) + (sameSource ? 2 : 0) + (sameCategory ? 1 : 0);
            return { item, score };
        })
        .filter((entry) => entry.score >= 3)
        .sort((a, b) => b.score - a.score)
        .map((entry) => entry.item)
        .slice(0, 6);
}
function renderEventPopupMedia(host, detail = {}, state = {}) {
    if (!host) return;
    const media = getEventPopupMedia(detail);
    if (!media.images.length) {
        host.hidden = true;
        host.innerHTML = "";
        return;
    }
    const imageCount = media.images.length;
    const activeIndex = Math.max(0, Math.min(imageCount - 1, Number(state.activeIndex) || 0));
    const activeImage = media.images[activeIndex];
    const metaBits = [
        imageCount > 1 ? `${activeIndex + 1} of ${imageCount}` : "",
        media.imageType || "",
        media.imageSource || "",
    ].filter(Boolean);
    host.hidden = false;
    host.innerHTML = `
        <div class="wz-event-popup-media__frame">
            <img
                class="wz-event-popup-media__image"
                src="${escapeHtml(activeImage.previewUrl || activeImage.fullUrl)}"
                ${activeImage.fullUrl ? `data-full-src="${escapeHtml(activeImage.fullUrl)}"` : ""}
                alt="${escapeHtml(activeImage.alt)}"
                loading="lazy"
                decoding="async">
        </div>
        <div class="wz-event-popup-media__bar">
            <div class="wz-event-popup-media__text">
                ${metaBits.length ? `<p class="wz-event-popup-media__eyebrow">${escapeHtml(metaBits.join(" | "))}</p>` : ""}
                ${media.imageCaption ? `<p class="wz-event-popup-media__caption">${escapeHtml(media.imageCaption)}</p>` : ""}
                ${media.imageCredit ? `<p class="wz-event-popup-media__credit">Credit: ${escapeHtml(media.imageCredit)}</p>` : ""}
            </div>
            ${imageCount > 1 ? `
                <div class="wz-event-popup-media__nav">
                    <button type="button" data-popup-media-nav="-1" aria-label="Previous image" class="static-icon stratops-ico-previous-2"></button>
                    <button type="button" data-popup-media-nav="1" aria-label="Next image" class="static-icon stratops-ico-next-2"></button>
                </div>
            ` : ""}
        </div>
    `;
}
function renderEventPopupRelatedEvents(host, detail = {}) {
    if (!host) return;
    const items = getPopupRelatedItems(detail);
    if (!items.length) {
        host.hidden = true;
        host.innerHTML = "";
        return;
    }
    host.hidden = false;
    host.innerHTML = `
        <h4 class="wz-event-popup-related__title">Related Activity</h4>
        <div class="wz-event-popup-related__list">
            ${items.map((item, index) => {
        const severityClass = getPlatformSeverityClass(item?.severity || "medium");
        const severityLabel = sanitizeEventPopupText(getPlatformSeverityLabel(item?.severity || "", "Medium"), "Medium");
        const title = sanitizeEventPopupText(item?.display_title || item?.title || item?.summary || "", "Activity report") || "Activity report";
        const location = sanitizeEventPopupText(item?.display_location_label || item?.location_label || "", "");
        const source = sanitizeEventPopupText(item?.display_source_name || item?.source_name || "", "");
        const time = String(item?.occurred_at || "").trim();
        const satellite = item?.satellite_available === true || normalizeSatelliteContextForPopup(item?.satellite_context || null);
        return `
                    <button type="button" class="wz-event-popup-related__item" data-popup-related-index="${index}">
                        <div class="wz-event-popup-related__row">
                            <span class="wz-event-popup-related__pill wz-event-popup-related__pill--${escapeHtml(severityClass)}">${escapeHtml(severityLabel)}</span>
                            ${satellite ? `<span class="wz-event-popup-related__sat">Satellite</span>` : ""}
                        </div>
                        <p class="wz-event-popup-related__headline">${escapeHtml(title)}</p>
                        <div class="wz-event-popup-related__meta-row">
                            ${location ? `<span class="wz-event-popup-related__meta">${escapeHtml(location)}</span>` : `<span></span>`}
                            ${time ? `<span class="wz-event-popup-related__meta">${escapeHtml(formatTime(time))}</span>` : ""}
                        </div>
                    </button>
                `;
    }).join("")}
        </div>
    `;
    host.querySelectorAll('[data-popup-related-index]').forEach(button=>{
        const replay=document.createElement('div');
        button.insertAdjacentElement('afterend',replay);
        mountEventReplayAction(replay,items[Number(button.dataset.popupRelatedIndex)]);
    });
}
function mergeEnrichedEventPopupDetail(detail = {}, event = {}) {
    return {
        ...detail,
        id: String(event.id || detail.id || ""),
        title: event.display_title || event.title || detail.title || "",
        summary: event.display_summary || event.summary || detail.summary || "",
        displayTitle: event.display_title || event.title || detail.displayTitle || "",
        displaySummary: event.display_summary || event.summary || detail.displaySummary || "",
        sourceName: event.display_source_name || event.source_name || detail.sourceName || "",
        sourceUrl: event.source_url || detail.sourceUrl || "",
        category: event.category || detail.category || "",
        severity: event.severity || detail.severity || "",
        locationLabel: event.display_location_label || event.location_label || detail.locationLabel || "",
        occurredAt: event.occurred_at || detail.occurredAt || "",
        timestampBasis: event.metadata?.timeline?.timestamp_basis || detail.timestampBasis,
        confidence: event.confidence ?? detail.confidence,
        weaponType: event.weapon_type || detail.weaponType || "",
        satelliteContext: event.satellite_context || detail.satelliteContext || null,
        satelliteAvailable: event.satellite_available === true || detail.satelliteAvailable === true,
        media: event.media || detail.media || null,
        primaryImage: event.primary_image || detail.primaryImage || null,
        additionalImages: Array.isArray(event.additional_images) ? event.additional_images : (detail.additionalImages || []),
        imageSource: event.image_source || detail.imageSource || "",
        imageCaption: event.image_caption || detail.imageCaption || "",
        imageCredit: event.image_credit || detail.imageCredit || "",
        imageType: event.image_type || detail.imageType || "",
    };
}
function getCachedEventDetail(eventId) {
    const id = String(eventId || "").trim();
    if (!id) return Promise.resolve(null);
    const cached = __eventDetailCache.get(id);
    if (cached && (Date.now() - cached.storedAt) < EVENT_DETAIL_CACHE_TTL_MS) {
        return cached.promise;
    }
    const promise = api.getEventById(id)
        .then(({ data, error }) => {
            if (error) throw error;
            return data || null;
        })
        .catch((error) => {
            if (__eventDetailCache.get(id)?.promise === promise) __eventDetailCache.delete(id);
            throw error;
        });
    __eventDetailCache.set(id, { promise, storedAt: Date.now() });
    while (__eventDetailCache.size > EVENT_DETAIL_CACHE_MAX_ITEMS) {
        __eventDetailCache.delete(__eventDetailCache.keys().next().value);
    }
    return promise;
}
function bindGlobeEventPopup() {
    if (__eventPopupBound) return;
    __eventPopupBound = true;
    const popup = document.getElementById("wz-event-popup");
    if (!popup) return;
    const catEl = document.getElementById("wz-event-popup-cat");
    const sevEl = document.getElementById("wz-event-popup-sev");
    const titleEl = document.getElementById("wz-event-popup-title");
    const summaryEl = document.getElementById("wz-event-popup-summary");
    const locationEl = document.getElementById("wz-event-popup-location");
    const timeEl = document.getElementById("wz-event-popup-time");
    const weaponEl = document.getElementById("wz-event-popup-weapon");
    const confidenceEl = document.getElementById("wz-event-popup-confidence");
    const actionsEl = document.getElementById("wz-event-popup-actions");
    const bodyEl = popup.querySelector(".wz-event-popup__body");
    const mediaEl = document.getElementById("wz-event-popup-media");
    const satelliteEl = document.getElementById("wz-event-popup-satellite");
    const relatedEl = document.getElementById("wz-event-popup-related");
    const sourceEl = document.getElementById("wz-event-popup-source");
    const satelliteToggleEl = document.getElementById("wz-event-popup-satellite-toggle");
    const closeBtn = document.getElementById("wz-event-popup-close");
    let activePopupAnchor = null;
    let activePopupDetail = null;
    let popupMediaIndex = 0;
    let popupSatelliteOpen = false;
    let popupTrackingViewer = null;
    let popupDetailRequestSeq = 0;
    const popupScreenScratch = new Cesium.Cartesian2();
    const hidePopup = (options = {}) => {
        if (__eventPopupDevInspectionFrozen && options?.force !== true) return;
        activePopupAnchor = null;
        activePopupDetail = null;
        popupDetailRequestSeq += 1;
        popupMediaIndex = 0;
        popupSatelliteOpen = false;
        if (mediaEl) {
            mediaEl.hidden = true;
            mediaEl.innerHTML = "";
        }
        if (satelliteEl) {
            satelliteEl.hidden = true;
            satelliteEl.innerHTML = "";
        }
        if (relatedEl) {
            relatedEl.hidden = true;
            relatedEl.innerHTML = "";
        }
        popup.hidden = true;
        popup.classList.remove("is-visible");
    };
    const normalizePopupViewportPosition = (screenPosition = null) => {
        const x = Number(screenPosition?.x);
        const y = Number(screenPosition?.y);
        if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
        if (screenPosition?.space === "viewport") return { x, y };
        const canvas = window.__warzoneViewer?.scene?.canvas;
        const rect = canvas?.getBoundingClientRect?.();
        if (rect) {
            return { x: rect.left + x, y: rect.top + y };
        }
        return { x, y };
    };
    const getPopupAnchorScreenPosition = () => {
        const viewer = window.__warzoneViewer;
        const scene = viewer?.scene;
        const canvas = scene?.canvas;
        const rect = canvas?.getBoundingClientRect?.();
        if (!viewer || !scene || !canvas || !rect || !activePopupAnchor) return null;
        const anchorEntityId = String(activePopupAnchor.entityId || activePopupAnchor.id || "");
        const entity = anchorEntityId ? viewer.entities?.getById?.(anchorEntityId) : null;
        if (entity && entity.show === false) return null;
        let position = null;
        if (!position) {
            const x = Number(activePopupAnchor.anchorCartesian?.x);
            const y = Number(activePopupAnchor.anchorCartesian?.y);
            const z = Number(activePopupAnchor.anchorCartesian?.z);
            if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
                position = new Cesium.Cartesian3(x, y, z);
            }
        }
        try {
            position = position || entity?.position?.getValue?.(Cesium.JulianDate.now()) || null;
        } catch {
            position = position || null;
        }
        if (!position) {
            const lon = Number(activePopupAnchor.lon);
            const lat = Number(activePopupAnchor.lat);
            if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null;
            position = Cesium.Cartesian3.fromDegrees(lon, lat, 0);
        }
        let canvasPosition = null;
        try {
            canvasPosition = scene.cartesianToCanvasCoordinates(position, popupScreenScratch);
        } catch {
            canvasPosition = null;
        }
        const x = Number(canvasPosition?.x);
        const y = Number(canvasPosition?.y);
        if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
        const margin = 80;
        const canvasWidth = Number(canvas.clientWidth || rect.width || 0);
        const canvasHeight = Number(canvas.clientHeight || rect.height || 0);
        if (
            x < -margin ||
            y < -margin ||
            x > canvasWidth + margin ||
            y > canvasHeight + margin
        ) {
            return null;
        }
        return { x: rect.left + x, y: rect.top + y, space: "viewport" };
    };
    const positionPopupNearMarker = (screenPosition = null) => {
        const viewportPosition = normalizePopupViewportPosition(screenPosition);
        if (!viewportPosition) {
            popup.style.removeProperty("left");
            popup.style.removeProperty("top");
            popup.style.removeProperty("transform");
            return;
        }
        const x = viewportPosition.x;
        const y = viewportPosition.y;
        const gap = 14;
        const viewportPad = 16;
        const parentRect = popup.offsetParent?.getBoundingClientRect?.() || { left: 0, top: 0 };
        const popupSize = popup.__wzPopupSize || {
            width: popup.offsetWidth || 448,
            height: popup.offsetHeight || 260,
        };
        const width = Math.min(popupSize.width, window.innerWidth - (viewportPad * 2));
        const height = Math.min(popupSize.height, window.innerHeight - (viewportPad * 2));
        let left = x + gap;
        if (left + width > window.innerWidth - viewportPad) {
            left = x - width - gap;
        }
        left = Math.min(Math.max(viewportPad, left), window.innerWidth - width - viewportPad);
        const top = Math.min(
            Math.max(viewportPad, y - (height / 2)),
            window.innerHeight - height - viewportPad
        );
        popup.style.left = "0";
        popup.style.top = "0";
        popup.style.right = "auto";
        popup.style.bottom = "auto";
        popup.style.transform = `translate3d(${left - parentRect.left}px, ${top - parentRect.top}px, 0)`;
    };
    const syncAnchoredPopupPosition = () => {
        if (popup.hidden || !activePopupAnchor) return;
        if (__eventPopupDevInspectionFrozen) return;
        const screenPosition = getPopupAnchorScreenPosition();
        if (!screenPosition) {
            hidePopup();
            return;
        }
        positionPopupNearMarker(screenPosition);
    };
    const bindAnchoredPopupTracking = () => {
        const viewer = window.__warzoneViewer;
        if (!viewer?.scene?.postRender || popupTrackingViewer === viewer) return;
        if (popupTrackingViewer?.scene?.postRender) {
            try {
                popupTrackingViewer.scene.postRender.removeEventListener(syncAnchoredPopupPosition);
            } catch { }
        }
        popupTrackingViewer = viewer;
        viewer.scene.postRender.addEventListener(syncAnchoredPopupPosition);
    };
    const renderRichSections = () => {
        if (!activePopupDetail) return;
        const replayAction=mountEventReplayAction(actionsEl || popup, activePopupDetail);
        renderEventPopupMedia(mediaEl, activePopupDetail, { activeIndex: popupMediaIndex });
        renderEventPopupRelatedEvents(relatedEl, activePopupDetail);
        const satelliteContext = getAvailablePopupSatelliteContext(activePopupDetail);
        const hasSatellite = !!satelliteContext || (isLayerEnabled('satellite-imagery') && /^[a-f0-9-]{36}$/i.test(String(activePopupDetail.id || '')) && hasTrustedMapCoordinates(activePopupDetail));
        if (satelliteToggleEl) {
            satelliteToggleEl.hidden = !hasSatellite;
            satelliteToggleEl.classList.toggle("wz-event-popup__action--active", popupSatelliteOpen && hasSatellite);
            if (hasSatellite) {
                satelliteToggleEl.textContent = "Satellite";
            }
        }
        if (satelliteEl) {
            if (popupSatelliteOpen && hasSatellite) {
                renderEventPopupSatelliteContext(satelliteEl, satelliteContext);
            } else {
                satelliteEl.hidden = true;
                satelliteEl.innerHTML = "";
            }
        }
        if (actionsEl) {
            const hasSource = sourceEl && sourceEl.hidden === false;
            actionsEl.hidden = !(hasSource || replayAction || (satelliteToggleEl && satelliteToggleEl.hidden === false));
        }
        requestAnimationFrame(() => {
            popup.__wzPopupSize = {
                width: popup.offsetWidth || 448,
                height: popup.offsetHeight || 260,
            };
            positionPopupNearMarker(getPopupAnchorScreenPosition());
        });
    };
    const showPopup = (detail = {}, options = {}) => {
        if (__eventPopupDevInspectionFrozen && detail?.devInspectionPreview !== true) return;
        const newSelection = popup.hidden || String(activePopupDetail?.id || "") !== String(detail.id || "");
        const clusterCount = Math.max(1, Number(detail.clusterCount || detail.cluster_count || 1));
        const categoryLabel = sanitizeEventPopupText(
            getPlatformCategoryLabel(detail, { surface: "popup", fallback: "Event" }),
            "Event"
        );
        const categoryClass = getPlatformCategoryClass(detail, { surface: "popup" });
        const severityLabel = sanitizeEventPopupText(getPlatformSeverityLabel(detail.severity, "Medium"), "Medium");
        const severityClass = getPlatformSeverityClass(detail.severity || "medium");
        const locationText = sanitizeEventPopupText(detail.locationLabel || "");
        const occurredAt = String(detail.occurredAt || "").trim();
        const weaponType = sanitizeEventPopupText(detail.weaponType || "");
        const sourceName = sanitizeEventPopupText(detail.sourceName || detail.display_source_name || "", "");
        const sourceUrl = String(detail.sourceUrl || "").trim();
        const confidenceValue = Number(detail.confidence);
        activePopupDetail = { ...detail, clusterCount };
        popup.dataset.devInspectionPreview = detail?.devInspectionPreview === true ? "1" : "0";
        popupMediaIndex = 0;
        popupSatelliteOpen = false;
        if (catEl) {
            catEl.textContent = clusterCount > 1
                ? `${categoryLabel} • ${clusterCount}`
                : categoryLabel;
            catEl.className = `wz-event-popup__cat wz-event-popup__cat--${categoryClass}`;
            catEl.dataset.category = categoryClass;
        }
        if (sevEl) {
            sevEl.textContent = severityLabel;
            sevEl.className = `wz-event-popup__sev wz-event-popup__sev--${severityClass}`;
            sevEl.dataset.severity = severityClass;
        }
        if (titleEl) {
            titleEl.textContent = sanitizeEventPopupText(detail.displayTitle || detail.display_title || detail.title || "")
                || (clusterCount > 1 ? `${clusterCount} ${categoryLabel} events` : `${categoryLabel} event`);
        }
        if (summaryEl) {
            summaryEl.textContent = buildEventPopupSummary(detail, clusterCount);
        }
        if (locationEl) {
            const text = locationText ? `Location: ${locationText}` : "";
            locationEl.textContent = text;
            locationEl.hidden = !text;
        }
        if (timeEl) {
            const basis = detail.timestampBasis || __eventsCache.find((event) => event.id === detail.id)?.metadata?.timeline?.timestamp_basis;
            const label = basis === "source_indexed" ? "Indexed by source (incident time unknown)"
                : basis === "source_publication" ? "Published (incident time unknown)"
                : basis === "source_occurrence" ? "Reported occurrence" : "Time";
            const text = occurredAt ? `${label}: ${formatTime(occurredAt)}` : "";
            timeEl.textContent = text;
            timeEl.hidden = !text;
        }
        if (weaponEl) {
            const context=classifyStrikeIntelligence(activePopupDetail);
            const text = weaponType ? `Type: ${context.incidentType==='Reported activity'?toUiLabel(weaponType,weaponType):context.incidentType}` : "";
            weaponEl.textContent = text;
            weaponEl.hidden = !text;
        }
        if (confidenceEl) {
            const text = Number.isFinite(confidenceValue) ? `Confidence: ${Math.round(confidenceValue)}%` : "";
            confidenceEl.textContent = text;
            confidenceEl.hidden = !text;
        }
        if (sourceEl) {
            const hasSource = /^https?:\/\//i.test(sourceUrl);
            sourceEl.hidden = !hasSource;
            if (hasSource) {
                sourceEl.href = sourceUrl;
                sourceEl.textContent = sourceName ? `${sourceName} source` : "View source";
            } else {
                sourceEl.removeAttribute("href");
                sourceEl.textContent = "";
            }
        }
        activePopupAnchor = {
            entityId: String(detail.entityId || "").trim(),
            id: String(detail.id || "").trim(),
            lat: Number(detail.lat),
            lon: Number(detail.lon),
            anchorCartesian: detail.anchorCartesian || null,
        };
        popup.hidden = false;
        popup.style.transition = "opacity 350ms cubic-bezier(0.4, 0, 0.2, 1)";
        popup.classList.add("is-visible");
        bindAnchoredPopupTracking();
        renderRichSections();
        if (newSelection && bodyEl) bodyEl.scrollTop = 0;
        popup.__wzPopupSize = {
            width: popup.offsetWidth || 448,
            height: popup.offsetHeight || 260,
        };
        positionPopupNearMarker(detail.screenPosition || getPopupAnchorScreenPosition());
        window.__warzoneViewer?.scene?.requestRender?.();
        const detailId = String(detail.id || "").trim();
        if (options.hydrate !== false && detailId && detail?.devInspectionPreview !== true) {
            const requestSeq = ++popupDetailRequestSeq;
            getCachedEventDetail(detailId)
                .then((event) => {
                    if (!event || requestSeq !== popupDetailRequestSeq) return;
                    if (String(activePopupDetail?.id || "") !== detailId || popup.hidden) return;
                    showPopup(mergeEnrichedEventPopupDetail(activePopupDetail, event), { hydrate: false });
                })
                .catch(() => {
                    // The lightweight popup remains usable when enrichment is unavailable.
                });
        }
    };
    popup.addEventListener("click", (event) => {
        const mediaNav = event.target?.closest?.("[data-popup-media-nav]");
        if (mediaNav && activePopupDetail) {
            const imageCount = getEventPopupMedia(activePopupDetail).images.length;
            if (imageCount > 1) {
                const delta = Number(mediaNav.getAttribute("data-popup-media-nav")) || 0;
                popupMediaIndex = (popupMediaIndex + delta + imageCount) % imageCount;
                renderRichSections();
            }
            return;
        }
        const relatedButton = event.target?.closest?.("[data-popup-related-index]");
        if (relatedButton && activePopupDetail) {
            const index = Number(relatedButton.getAttribute("data-popup-related-index"));
            const relatedItems = getPopupRelatedItems(activePopupDetail);
            const item = relatedItems[index] || null;
            if (item) showPopup(buildPopupRelatedEventDetail(item, activePopupDetail));
            return;
        }
    });
    satelliteToggleEl?.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!activePopupDetail) return;
        if (!getAvailablePopupSatelliteContext(activePopupDetail)) { openSatelliteImageryViewer(activePopupDetail); return; }
        popupSatelliteOpen = !popupSatelliteOpen;
        renderRichSections();
    });
    closeBtn?.addEventListener("click", () => hidePopup());
    document.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && !event.defaultPrevented) {
            hidePopup();
            closeSatelliteImageryViewer();
        }
    });
    document.addEventListener("wz:event-marker-selected", (event) => {
        closeSatelliteImageryViewer();
        popup.classList.remove('wz-strike-popup-faded');
        showPopup(event?.detail || {});
    });
    document.addEventListener("wz:event-marker-cleared", hidePopup);
    let replayPopupDetail=null;
    document.addEventListener('wz:strike-playback-start',event=>{
        if(String(activePopupDetail?.id)!==String(event.detail.id))return;
        if(event.detail.hidePopup===false){replayPopupDetail=null;popup.classList.remove('wz-strike-popup-faded');return;}
        replayPopupDetail=activePopupDetail;popup.classList.add('wz-strike-popup-faded');
    });
    const restoreReplayPopup=event=>{
        if(!replayPopupDetail||String(replayPopupDetail.id)!==String(event.detail.id)||String(activePopupDetail?.id)!==String(event.detail.id))return;
        popup.classList.add('wz-strike-popup-restoring');popup.classList.remove('wz-strike-popup-faded');replayPopupDetail=null;
        positionPopupNearMarker(getPopupAnchorScreenPosition());
        popup.addEventListener('transitionend',()=>popup.classList.remove('wz-strike-popup-restoring'),{once:true});
    };
    document.addEventListener('wz:strike-popup-restore',restoreReplayPopup);
    document.addEventListener('wz:strike-playback-finish',restoreReplayPopup);
    document.addEventListener("wz:satellite-imagery-selected", (event) => {
        hidePopup();
        openSatelliteImageryViewer(event?.detail || {});
    });
}

function isDevInspectionEnvironment() {
    const hostname = String(window.location?.hostname || "").toLowerCase();
    return __STRATOPS_DEV_TOOLS__ === true &&
        ["localhost", "127.0.0.1", "::1", "[::1]"].includes(hostname);
}

export function setDevEventPopupInspectionFrozen(frozen = false) {
    if (!isDevInspectionEnvironment()) return false;
    __eventPopupDevInspectionFrozen = frozen === true;
    const popup = document.getElementById("wz-event-popup");
    if (popup) {
        popup.dataset.devInspectionFrozen = __eventPopupDevInspectionFrozen ? "1" : "0";
    }
    window.__warzoneViewer?.scene?.requestRender?.();
    return __eventPopupDevInspectionFrozen;
}
function getEventMetadata(event = {}) {
    const raw = event?.metadata;
    if (!raw) return {};
    if (typeof raw === "string") {
        try {
            const parsed = JSON.parse(raw);
            return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
        } catch {
            return {};
        }
    }
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
}
function getNavalTrackKey(event = {}) {
    const metadata = getEventMetadata(event);
    return String(
        event.dedupe_key ||
        event.source_key ||
        metadata.track_key ||
        (metadata.mmsi ? `ais-${metadata.mmsi}` : "") ||
        (event.id != null ? `naval-${event.id}` : "") ||
        ""
    ).trim();
}
const NAVAL_SUBTYPE_ALIAS_MAP = new Map([
    ["aircraft_carrier", "carrier"],
    ["helicopter_carrier", "carrier"],
    ["amphibious_assault", "amphibious"],
    ["landing_platform_dock", "amphibious"],
    ["landing_helicopter_dock", "amphibious"],
    ["guided_missile_cruiser", "cruiser"],
    ["guided_missile_destroyer", "destroyer"],
    ["guided_missile_frigate", "frigate"],
    ["surveillance", "intelligence"],
    ["tracking_ship", "intelligence"],
    ["reconnaissance_ship", "intelligence"],
    ["special_mission", "intelligence"],
    ["sigint", "intelligence"],
    ["elint", "intelligence"],
    ["agi", "intelligence"],
    ["isr", "intelligence"],
    ["auxiliary", "logistics"],
    ["fleet_oiler", "logistics"],
    ["replenishment", "logistics"],
    ["support_ship", "logistics"],
    ["attack_submarine", "ssn"],
    ["ballistic_missile_submarine", "ssbn"],
    ["diesel_electric_submarine", "ssk"],
    ["aip_sub", "aip_submarine"],
    ["missile_boat", "missile_boat"],
    ["fast_attack_craft", "missile_boat"],
    ["sub", "submarine"],
]);
function normalizeNavalSubtype(value = "") {
    const normalized = String(value || "")
        .toLowerCase()
        .replace(/[/-]+/g, " ")
        .replace(/\s+/g, "_")
        .trim();
    if (!normalized) return "";
    if (NAVAL_EVENT_SUBTYPES.has(normalized)) return normalized;
    return NAVAL_SUBTYPE_ALIAS_MAP.get(normalized) || normalized;
}
function formatNavalSubtypeLabel(subtype = "") {
    const key = normalizeNavalSubtype(subtype);
    if (key === "naval") return "Unknown / unclassified";
    if (!key) return "Naval";
    if (key === "ssbn") return "SSBN";
    if (key === "ssn") return "SSN";
    if (key === "ssk") return "SSK";
    if (key === "aip_submarine") return "AIP Sub";
    if (key === "missile_boat") return "Missile Boat";
    if (key === "amphibious") return "Amphibious";
    return key.charAt(0).toUpperCase() + key.slice(1).replace(/_/g, " ");
}
function getHighValueAircraftMeta(track = {}) {
    const subtype = String(resolveAircraftSubtype(track) || "").toLowerCase();
    return HIGH_VALUE_AIRCRAFT_SUBTYPES.get(subtype) || null;
}
function getHighValueNavalMeta(vessel = {}) {
    const subtype = normalizeNavalSubtype(vessel.subcategory || vessel.subtype || "");
    return HIGH_VALUE_NAVAL_SUBTYPES.get(subtype) || null;
}
function updateHighValueDockPulse(kind = "", count = 0) {
    const widgetId = kind === "naval" ? "naval" : "aircraft";
    const safeCount = Math.max(0, Math.floor(Number(count) || 0));
    const active = safeCount > 0;
    const label = widgetId === "naval" ? "Naval Tracker" : "Air Tracker";
    document.querySelectorAll(
        `.wz-dock__btn[data-dock-widget="${widgetId}"], `
        + `.wz-dock__btn[data-dock-proxy="${widgetId}"], `
        + `.wz-mobile-dock-menu__item[data-dock-proxy="${widgetId}"]`
    ).forEach((btn) => {
        btn.classList.toggle("has-hva-alert", active);
        btn.dataset.hvaCount = active ? String(safeCount) : "";
        btn.title = active ? `${label}: ${safeCount} high-value asset${safeCount === 1 ? "" : "s"}` : label;
    });
}
function buildHighValueAssetName(item = {}, kind = "aircraft") {
    if (kind === "naval") {
        return String(item.vessel_name || item.title || item.name || "").trim() || formatNavalSubtypeLabel(item.subcategory);
    }
    return getAircraftDisplayTitle(item);
}
function notifyHighValueAssets(kind = "aircraft", items = []) {
    if (!isHighValueAssetDetectionEnabled()) {
        updateHighValueDockPulse(kind, 0);
        return;
    }
    const sourceItems = Array.isArray(items) ? items : [];
    const metas = sourceItems
        .map((item) => ({
            item,
            meta: kind === "naval" ? getHighValueNavalMeta(item) : getHighValueAircraftMeta(item),
        }))
        .filter((entry) => entry.meta);
    updateHighValueDockPulse(kind, metas.length);
    if (!metas.length) return;
    const now = Date.now();
    const lastNotificationAt = Number(__highValueAssetLastNotifiedAt.get("global") || 0);
    if (lastNotificationAt && now - lastNotificationAt < HIGH_VALUE_ASSET_NOTIFICATION_COOLDOWN_MS) return;
    for (const { item, meta } of metas) {
        const itemKey = String(item.track_key || item.icao24 || item.mmsi || item.id || buildHighValueAssetName(item, kind)).trim();
        if (!itemKey) continue;
        const alertKey = `${kind}:${itemKey}:${meta.label}`;
        const lastShownAt = Number(__highValueAssetAlertedAt.get(alertKey) || 0);
        if (lastShownAt && now - lastShownAt < HIGH_VALUE_ASSET_ALERT_THROTTLE_MS) continue;
        __highValueAssetAlertedAt.set(alertKey, now);
        __highValueAssetLastNotifiedAt.set("global", now);
        const trackerLabel = kind === "naval" ? "Naval Tracker" : "Air Tracker";
        const name = buildHighValueAssetName(item, kind);
        const location = String(item.country || item.region || item.location_label || "").trim();
        const metaParts = [
            `${meta.label}${name && name !== meta.label ? ` - ${name}` : ""}`,
            location,
            trackerLabel,
        ].filter(Boolean);
        showSirenAlert({
            title: "HIGH-VALUE ASSET DETECTED",
            meta: metaParts.join(" | "),
            level: meta.level || "orange",
            sound: false,
            pulse: false,
        });
        break;
    }
}
document.addEventListener("wz:dev-high-value-aircraft-demo", (event) => {
    const items = Array.isArray(event.detail?.items) ? event.detail.items : [];
    if (!items.length) return;
    if (event.detail?.force === true) {
        __highValueAssetLastNotifiedAt.delete("global");
        items.forEach((item) => {
            const meta = getHighValueAircraftMeta(item);
            if (!meta) return;
            const itemKey = String(item.track_key || item.icao24 || item.mmsi || item.id || buildHighValueAssetName(item, "aircraft")).trim();
            if (itemKey) {
                __highValueAssetAlertedAt.delete(`aircraft:${itemKey}:${meta.label}`);
            }
        });
    }
    notifyHighValueAssets("aircraft", items);
});
function getNavalSubtypeOptions(items = []) {
    return [...new Set(items.map(item => normalizeNavalSubtype(item.subcategory)))]
        .filter(value => value === "naval" || NAVAL_EVENT_SUBTYPES.has(value)
            || ["cargo", "tanker", "passenger", "fishing", "search_and_rescue", "law_enforcement", "pilot", "other", "tug"].includes(value))
        .sort((a, b) => formatNavalSubtypeLabel(a).localeCompare(formatNavalSubtypeLabel(b)));
}
function syncTrackerSubtypeOptions(select, options, selectedValue, formatLabel) {
    if (!select) return;
    let state = select.__wzSubtypeOptions;
    if (!state) {
        state = select.__wzSubtypeOptions = { frame: 0 };
        state.apply = () => {
            let open;
            try { open = select.matches(":open"); }
            catch { open = document.activeElement === select; }
            if (open || !select.isConnected) return;
            const values = ["all", ...state.options];
            if (state.selected !== "all" && !values.includes(state.selected)) values.push(state.selected);
            const key = values.join("|");
            if (select.dataset.subtypeOptionsKey !== key) {
                const wanted = new Set(values);
                const existing = new Map([...select.options].map(option => [option.value, option]));
                values.forEach((value, index) => {
                    let option = existing.get(value);
                    if (!option) {
                        option = document.createElement("option");
                        option.value = value;
                        option.textContent = value === "all" ? "All Types" : state.format(value);
                    }
                    if (select.options[index] !== option) select.insertBefore(option, select.options[index] || null);
                });
                existing.forEach((option, value) => { if (!wanted.has(value)) option.remove(); });
                select.dataset.subtypeOptionsKey = key;
            }
            if (select.value !== state.selected) select.value = state.selected;
        };
        const flush = event => {
            // The target listener precedes the document's delegated change handler.
            // Preserve the user's newly committed value, not an older queued model.
            if (event.type === "change") state.selected = select.value || "all";
            if (!state.frame) state.frame = requestAnimationFrame(() => { state.frame = 0; state.apply(); });
        };
        for (const type of ["change", "blur", "keyup", "pointerup"]) select.addEventListener(type, flush);
    }
    state.options = options;
    state.selected = selectedValue || "all";
    state.format = formatLabel;
    state.apply();
}
function isNavalSignalEvent(event = {}) {
    // A vessel mentioned in incident reporting is not a vessel observation.
    if (isReportedConflictMapEvent(event)) return false;
    const metadata = getEventMetadata(event);
    if (isClearlyAircraftContact(event)) return false;
    const category = String(event.category || "").toLowerCase();
    const subcategory = normalizeNavalSubtype(String(event.subcategory || metadata.vessel_class || ""));
    const sourceName = String(event.source_name || "").toLowerCase();
    const title = String(event.title || "").toLowerCase();
    if (!isStrictAisMilitaryNavalEvent(event)) return false;
    if (NAVAL_EVENT_SUBTYPES.has(subcategory)) return true;
    if (metadata.mmsi || metadata.vessel_name) return true;
    if (sourceName.includes("ais") || sourceName.includes("vessel") || sourceName.includes("naval")) return true;
    return category === "military" && /warship|vessel|frigate|destroyer|carrier|submarine|ssbn|ssn|ssk|aip|cruiser|amphibious|missile boat|patrol ship|naval|intelligence|sigint|elint|tracking|surveillance|replenishment|oiler|auxiliary/.test(title);
}
function cancelNavalHistoryRequest({ clear = false } = {}) {
    ++__navalHistoryGeneration;
    __navalHistoryRequest?.abort();
    __navalHistoryRequest = null;
    if (clear) {
        clearNavalHistoryPath();
        clearPrivateNavalHistory();
        __navalHistoryLoadedKey = "";
        __navalHistoryOffset = 0;
        __navalHistoryHasMore = false;
        __navalHistoryMessage = "";
    }
}
function clearNavalHistoryPath() {
    ++__navalHistoryPathGeneration;
    if (__navalHistoryPathEntity) {
        window.__warzoneViewer?.entities.remove(__navalHistoryPathEntity);
        __navalHistoryPathEntity = null;
    }
}
async function showFocusedNavalHistoryPath(trackKey) {
    clearNavalHistoryPath();
    if (!trackKey || !isLayerEnabled("naval")) return;
    const asset = getAllNavalSnapshots().find((item) => item.track_key === trackKey);
    if (!asset?.history_asset_key) return;
    const generation = __navalHistoryPathGeneration;
    try {
        const points = await api.getNavalPositionHistory(asset.history_asset_key);
        if (generation !== __navalHistoryPathGeneration || !isLayerEnabled("naval")) return;
        const viewer = window.__warzoneViewer;
        if (!viewer || points.length < 2) return;
        const positions = points.slice().reverse()
            .filter((point) => Number.isFinite(Number(point.lat)) && Number.isFinite(Number(point.lon)))
            .map((point) => Cesium.Cartesian3.fromDegrees(Number(point.lon), Number(point.lat), 20));
        if (positions.length < 2) return;
        __navalHistoryPathEntity = viewer.entities.add({
            polyline: { positions, width: 2, material: Cesium.Color.CYAN.withAlpha(0.55) },
        });
        viewer.scene.requestRender();
    } catch {
        // A failed premium history request must not interrupt live naval Focus.
    }
}
function navalHistoryEventFromAsset(asset) {
    const identity = asset.mmsi || (asset.imo ? `imo-${asset.imo}` : asset.asset_key);
    return {
        dedupe_key: `ais-${identity}`,
        source_key: `ais-${identity}`,
        category: "military",
        subcategory: asset.vessel_class || "naval",
        title: asset.vessel_name || asset.callsign || identity,
        lat: asset.lat,
        lon: asset.lon,
        occurred_at: asset.last_seen_at,
        last_seen_at: asset.last_seen_at,
        first_seen_at: asset.first_seen_at,
        source_name: asset.source_name,
        source_confidence: asset.source_confidence,
        qualification_level: asset.qualification_level,
        qualification_reason: asset.qualification_reason,
        __privateNavalHistory: true,
        metadata: {
            history_asset_key: asset.asset_key,
            mmsi: asset.mmsi,
            imo: asset.imo,
            call_sign: asset.callsign,
            vessel_name: asset.vessel_name,
            vessel_class: asset.vessel_class,
            operator: asset.operator,
            country: asset.country,
            aliases: asset.aliases,
            speed_kts: asset.speed_kts,
            heading_deg: asset.heading_deg,
        },
    };
}
async function refreshPrivateNavalHistory({ append = false } = {}) {
    const status = __navalWidgetStatusFilter;
    const needsHistory = ["historical", "archived", "all"].includes(status);
    if (!isNavalTrackingFeatureEnabled() || !isLayerEnabled("naval") || !needsHistory) {
        cancelNavalHistoryRequest({ clear: true });
        requestNavalWidgetRender(0);
        return;
    }
    if (isStratOpsPublicAccessEnabled() && !window.__stratopsAuthState?.isAuthenticated) {
        cancelNavalHistoryRequest({ clear: true });
        __navalHistoryMessage = "Private naval archives are unavailable in public mode. Live contacts remain available.";
        requestNavalWidgetRender(0);
        return;
    }
    const region = getMapEventsRegionRequest();
    if (!region) return;
    const key = `${region.id || "global"}|${status}`;
    if (append && (!__navalHistoryHasMore || key !== __navalHistoryLoadedKey)) return;
    if (!append && key === __navalHistoryLoadedKey) return;
    cancelNavalHistoryRequest({ clear: !append });
    const generation = __navalHistoryGeneration;
    const controller = new AbortController();
    __navalHistoryRequest = controller;
    __navalHistoryMessage = "Loading naval history…";
    requestNavalWidgetRender(0);
    try {
        const result = await api.getNavalHistory(region, {
            status, offset: append ? __navalHistoryOffset : 0,
            limit: 200, signal: controller.signal,
        });
        if (generation !== __navalHistoryGeneration) return;
        const assets = Array.isArray(result.assets) ? result.assets : [];
        for (let index = 0; index < assets.length; index += 24) {
            if (generation !== __navalHistoryGeneration) return;
            assets.slice(index, index + 24).forEach((asset) => upsertNavalVessel(navalHistoryEventFromAsset(asset)));
            if (index + 24 < assets.length) await new Promise((resolve) => requestAnimationFrame(resolve));
        }
        if (generation !== __navalHistoryGeneration) return;
        __navalHistoryOffset += assets.length;
        __navalHistoryHasMore = result.meta?.has_more === true;
        __navalHistoryLoadedKey = key;
        __navalHistoryMessage = "";
    } catch (error) {
        if (generation !== __navalHistoryGeneration || controller.signal.aborted) return;
        __navalHistoryMessage = String(error?.message || "Naval history is unavailable");
    } finally {
        if (generation === __navalHistoryGeneration) {
            __navalHistoryRequest = null;
            requestNavalWidgetRender(0);
        }
    }
}
function requestNavalWidgetRender(delay = NAVAL_WIDGET_RENDER_THROTTLE_MS) {
    if (__navalWidgetRenderTimer) {
        if (delay !== 0) return;
        clearTimeout(__navalWidgetRenderTimer);
        __navalWidgetRenderTimer = 0;
    }
    __navalWidgetRenderTimer = window.setTimeout(() => {
        __navalWidgetRenderTimer = 0;
        const navalSubtypeSelect = document.getElementById("wz-naval-filter-subtype");
        __navalWidgetScopeFilter = "region";
        const allVessels = isLayerEnabled("naval") ? getAllNavalSnapshots() : [];
        const regionVessels = allVessels.filter((vessel) => isTrackerItemVisibleInScope(vessel, __navalWidgetScopeFilter));
        const scopedVessels = regionVessels;
        const highValueVessels = isHighValueAssetDetectionEnabled()
            ? scopedVessels.filter((vessel) => getHighValueNavalMeta(vessel))
            : [];
        syncTrackerSubtypeOptions(navalSubtypeSelect, getNavalSubtypeOptions(scopedVessels), __navalWidgetSubtypeFilter, formatNavalSubtypeLabel);
        const vessels = __navalWidgetSubtypeFilter && __navalWidgetSubtypeFilter !== "all"
            ? scopedVessels.filter((vessel) => normalizeNavalSubtype(vessel.subcategory) === __navalWidgetSubtypeFilter)
            : scopedVessels;
        const statusVessels = vessels.filter((vessel) => matchesNavalContactStatus(
            getNavalContactStatus(vessel.last_seen_at), __navalWidgetStatusFilter
        ));
        if (typeof __STRATOPS_DEV_TOOLS__ !== "undefined" && __STRATOPS_DEV_TOOLS__) {
            const states = {};
            for (const vessel of regionVessels) {
                const state = getNavalContactStatus(vessel.last_seen_at);
                states[state] = (states[state] || 0) + 1;
            }
            window.__stratopsNavalFilterDiagnostics = {
                region: getActiveRegion?.()?.id || "global", filter: __navalWidgetStatusFilter,
                contacts: allVessels.length, contacts_in_region: regionVessels.length,
                excluded_by_region: allVessels.length - regionVessels.length,
                excluded_by_type: scopedVessels.length - vessels.length,
                excluded_by_state: vessels.length - statusVessels.length, displayed: statusVessels.length, states,
            };
        }
        syncNavalGlobeVisibilityFilter();
        updateNavalWidgetTitleCount(statusVessels.length, highValueVessels.length);
        notifyHighValueAssets("naval", highValueVessels);
        const noContactsMessage = __navalWidgetSubtypeFilter !== "all"
            ? `No ${formatNavalSubtypeLabel(__navalWidgetSubtypeFilter)} contacts in selected region`
            : regionVessels.length ? "No AIS contacts match the selected contact-state filters"
                : "No AIS observations in the selected region";
        renderNavalTrackerWidget({
            vessels: statusVessels,
            visibleCount: LIVE_NAVAL_WIDGET_MAX_ITEMS * __navalWidgetPage,
            pageSize: LIVE_NAVAL_WIDGET_MAX_ITEMS,
            emptyMessage: __navalHistoryMessage || (__navalInitialRequestPending
                ? "Loading naval tracks…"
                : __navalRegionReadError || (["partial", "stale"].includes(__regionalEventFeed.state)
                    ? "Naval observation coverage is incomplete."
                    : noContactsMessage)),
        });
        if (statusVessels.length) markTrackerPerf("naval", "first tracker row rendered");
    }, getLiveWidgetRenderDelay(delay));
}
function syncNavalSignals(events = []) {
    if (!isNavalTrackingFeatureEnabled() || !isLayerEnabled("naval")) {
        setNavalLayerVisible(false);
        return;
    }
    setNavalLayerVisible(true);
    const navalEvents = events
        .filter((event) => isNavalSignalEvent(event) && isEventVisible(event));
    if (typeof __STRATOPS_DEV_TOOLS__ !== "undefined" && __STRATOPS_DEV_TOOLS__) {
        window.__stratopsNavalDeliveryDiagnostics = { captured_at: new Date().toISOString(),
            supplied: events.length, classified_and_layer_visible: navalEvents.length,
            retained_before_sync: getAllNavalSnapshots().length };
    }
    const signature = navalEvents
        .map((event) => {
            const key = String(getNavalTrackKey(event) || "").trim();
            if (!key) return "";
            const seenTs = Date.parse(event.updated_at || event.occurred_at || "") || 0;
            const lat = Number(event.lat);
            const lon = Number(event.lon);
            const latKey = Number.isFinite(lat) ? lat.toFixed(3) : "x";
            const lonKey = Number.isFinite(lon) ? lon.toFixed(3) : "x";
            return `${key}:${seenTs}:${latKey}:${lonKey}`;
        })
        .filter(Boolean)
        .sort()
        .join("|") || "__empty__";
    // A matching API signature does not guarantee the client registry still has
    // these tracks (for example, after a lifecycle/region refresh). Rehydrate
    // only missing keys instead of silently skipping the entire batch.
    const signatureUnchanged = signature === __lastNavalSignalsSyncKey;
    const knownKeys = signatureUnchanged
        ? new Set(getAllNavalSnapshots().map((vessel) => String(vessel.track_key || "")))
        : null;
    if (signatureUnchanged && navalEvents.every((event) => knownKeys.has(getNavalTrackKey(event)))) {
        return;
    }
    __lastNavalSignalsSyncKey = signature;
    navalEvents.forEach((event) => {
        const key = getNavalTrackKey(event);
        if (!key || (knownKeys && knownKeys.has(key))) return;
        markTrackerPerf("naval", "first valid naval track");
        if (upsertNavalVessel(event)) markTrackerPerf("naval", "first Cesium entity ready");
    });
    requestNavalWidgetRender(0);
}
function normalizeEvent(event = {}) {
    const eventLocation = readEventLocation(event);
    const report = isReportedConflictMapEvent(event);
    const reportTime = report ? getReportedConflictMapTimestamp(event) : null;
    const sourceLat = event.source_lat ?? event.raw_lat ?? null;
    const sourceLon = event.source_lon ?? event.raw_lon ?? null;
    const impactLatRaw = event.impact_lat ?? event.impactLatitude ?? event.impactLat ?? null;
    const impactLonRaw = event.impact_lon ?? event.impactLongitude ?? event.impactLon ?? null;
    const base = {
        ...event,
        id: event.id || crypto.randomUUID?.() || `evt-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        title: event.title || "",
        summary: event.summary || "",
        category: event.category || "",
        subcategory: event.subcategory || "",
        weapon_type: event.weapon_type || "",
        source_lat: sourceLat != null ? Number(sourceLat) : null,
        source_lon: sourceLon != null ? Number(sourceLon) : null,
        impact_lat: impactLatRaw != null ? Number(impactLatRaw) : null,
        impact_lon: impactLonRaw != null ? Number(impactLonRaw) : null,
        origin_lat: event.origin_lat != null ? Number(event.origin_lat) : null,
        origin_lon: event.origin_lon != null ? Number(event.origin_lon) : null,
        country: eventLocation.event_country || event.event_country || event.country || event.countryName || "",
        city: eventLocation.event_city || event.event_city || event.city || "",
        province: eventLocation.event_region || event.event_region || event.province || event.state || event.admin1 || "",
        location: eventLocation.event_place || event.event_place || event.location || "",
        location_label: event.location_label || event.impact_label || eventLocation.event_place || eventLocation.event_city || eventLocation.event_region || eventLocation.event_country || "",
        impact_label: event.impact_label || event.location_label || eventLocation.event_place || eventLocation.event_city || eventLocation.event_region || eventLocation.event_country || "",
        occurred_at: report
            ? (reportTime === null ? null : new Date(reportTime).toISOString())
            : (event.occurred_at || new Date().toISOString())
    };
    const placement = resolveDisplayCoordinates(base);
    const normalized = {
        ...base,
        display_lat: placement.lat,
        display_lon: placement.lon,
        display_source: placement.reason,
        display_precision: placement.precision,
        inferred_place_type: placement.placeType,
        inferred_country_code: placement.countryCode,
        inferred_country_name: placement.countryName,
        inferred_place_name: placement.resolvedPlaceName,
        location_mismatch: placement.mismatch,
        lat: placement.lat,
        lon: placement.lon
    };
    const impactFirstCategory = ["strike", "alert", "airspace", "thermal", "signal", "seismic", "cyber", "unknown_activity"].includes(
        String(normalized.category || "").toLowerCase()
    );
    if (
        impactFirstCategory &&
        (!Number.isFinite(normalized.impact_lat) || !Number.isFinite(normalized.impact_lon))
    ) {
        normalized.impact_lat = normalized.display_lat;
        normalized.impact_lon = normalized.display_lon;
    }
    return normalized;
}
function isTrackLikeEvent(event) {
    if (!isMilitaryRelevant(event)) return false;
    const hasOrigin =
        typeof event.origin_lat === "number" &&
        typeof event.origin_lon === "number";
    const hasImpact =
        typeof event.impact_lat === "number" &&
        typeof event.impact_lon === "number";
    if (!hasOrigin || !hasImpact) return false;
    const samePoint =
        Math.abs(event.origin_lat - event.impact_lat) < 0.01 &&
        Math.abs(event.origin_lon - event.impact_lon) < 0.01;
    if (samePoint) return false;
    return true;
}
async function fetchViewportEvents() {
    if (shouldSuspendMapWork() || isDocumentHidden()) return;
    if (shouldDeferBackgroundMapWork()) return;
    if (__viewportFetchInFlight) return;
    __viewportFetchInFlight = true;
    const requestSeq = ++__viewportFetchSeq;
    const region = getActiveRegion?.();
    const regionId = region?.id || "global";
    const globe = window.__warzoneViewer?.__warzone;
    const bounds = globe?.getViewportBounds?.();
    const viewportKey = makeViewportKey(bounds, regionId);
    if (viewportKey === __lastViewportKey) {
        __viewportFetchInFlight = false;
        return;
    }
    __lastViewportKey = viewportKey;
    try {
        const merged = [];
        const seen = new Set();
        const pushUnique = (evt) => {
            if (!evt) return;
            const key = String(evt.id || `${evt.title}-${evt.occurred_at}`);
            if (seen.has(key)) return;
            seen.add(key);
            merged.push(evt);
        };
        __eventsCache.forEach(pushUnique);
        __liveRecentEvents.forEach(pushUnique);
        const regionalMerged = filterEventsToActiveRegion(merged);
        const visible = regionalMerged.filter((evt) => {
            if (!bounds) return true;
            return eventMatchesBounds(evt, bounds);
        });
        const nextVisibleEvents = trimSortedEventList(sortEvents(visible), EVENT_VISIBLE_CACHE_MAX_ITEMS);
        __viewportScoped = true;
        __visibleEventsCache = nextVisibleEvents;
        if (requestSeq !== __viewportFetchSeq || isDocumentHidden()) return;
        // Keep widgets stable across camera zoom/pan by sourcing them from the
        // full cache (region/lens/layer filters still apply inside syncFilteredUi).
        syncFilteredUi(__eventsCache);
        requestAnimationFrame(() => {
            if (requestSeq !== __viewportFetchSeq || isDocumentHidden() ||
                regionId !== (getActiveRegion?.()?.id || "global")) return;
            syncInitialEventsToGlobe(nextVisibleEvents, { animateTracks: false, syncHotspots: false });
            window.__warzoneViewer?.scene?.requestRender?.();
        });
    } catch (err) {
        console.error("Viewport fetch failed:", err);
    } finally {
        __viewportFetchInFlight = false;
    }
}
function sortEvents(events) {
    return [...events].sort((a, b) => {
        const aa = new Date(a.occurred_at || 0).getTime();
        const bb = new Date(b.occurred_at || 0).getTime();
        return bb - aa;
    });
}
function trimSortedEventList(events = [], maxItems = EVENT_CACHE_MAX_ITEMS) {
    const list = Array.isArray(events) ? events : [];
    const max = Math.max(200, Number(maxItems || EVENT_CACHE_MAX_ITEMS));
    const now = Date.now();
    const cutoff = now - EVENT_CACHE_RETENTION_MS;
    const trimmed = [];
    const seen = new Set();
    for (const event of list) {
        if (!event) continue;
        const idKey = String(
            event.id ||
            `${event.title || ""}:${event.occurred_at || ""}:${event.lat || ""}:${event.lon || ""}`
        );
        if (!idKey || seen.has(idKey)) continue;
        seen.add(idKey);
        const occurredAtMs = Date.parse(event.occurred_at || "");
        if (Number.isFinite(occurredAtMs) && occurredAtMs < cutoff) continue;
        const conflict = isReportedConflictMapEvent(event);
        if (conflict && !retainReportedConflictMapEvent(event, now)) continue;
        if (!conflict && trimmed.length >= max) continue;
        trimmed.push(event);
    }
    return trimmed;
}
const REGION_COUNTRY_HINTS = {
    global: [],
    middle_east: ["Israel", "Palestine", "Lebanon", "Syria", "Jordan", "Iraq", "Iran", "Saudi Arabia", "United Arab Emirates", "Yemen", "Qatar", "Bahrain", "Oman", "Kuwait", "Turkey", "Egypt"],
    levant: ["Israel", "Palestine", "Lebanon", "Syria", "Jordan", "Cyprus", "Turkey", "Egypt"],
    ukraine: ["Ukraine", "Russia", "Belarus", "Poland", "Romania", "Moldova", "Lithuania", "Latvia", "Estonia"],
    central_asia: ["Kazakhstan", "Kyrgyzstan", "Tajikistan", "Turkmenistan", "Uzbekistan", "Afghanistan", "Pakistan", "Iran"],
    south_asia: ["Pakistan", "India", "Afghanistan", "China", "Bangladesh", "Sri Lanka", "Nepal"],
    europe: ["Ukraine", "Russia", "Poland", "Romania", "Germany", "France", "United Kingdom", "Belarus", "Lithuania", "Latvia", "Estonia"],
    north_america: ["United States", "Canada", "Mexico", "Greenland"],
    latin_america: ["Mexico", "Guatemala", "Belize", "Honduras", "El Salvador", "Nicaragua", "Costa Rica", "Panama", "Cuba", "Haiti", "Dominican Republic", "Jamaica"],
    south_america: ["Colombia", "Venezuela", "Guyana", "Suriname", "Ecuador", "Peru", "Bolivia", "Brazil", "Paraguay", "Chile", "Argentina", "Uruguay"],
    east_asia: ["China", "Taiwan", "North Korea", "South Korea", "Japan", "Philippines", "Vietnam"],
    oceania: ["Australia", "New Zealand", "Papua New Guinea", "Fiji", "Solomon Islands", "Vanuatu", "Samoa", "Tonga"],
    africa: ["Sudan", "South Sudan", "Ethiopia", "Somalia", "DR Congo", "Mali", "Niger", "Burkina Faso", "Libya"],
};
const COUNTRY_NAME_ALIASES = {
    "ae": "United Arab Emirates",
    "bh": "Bahrain",
    "eg": "Egypt",
    "il": "Israel",
    "iq": "Iraq",
    "ir": "Iran",
    "jo": "Jordan",
    "kw": "Kuwait",
    "lb": "Lebanon",
    "om": "Oman",
    "ps": "Palestine",
    "qa": "Qatar",
    "sa": "Saudi Arabia",
    "sy": "Syria",
    "tr": "Turkey",
    "ye": "Yemen",
    "ca": "Canada",
    "cn": "China",
    "gb": "United Kingdom",
    "mx": "Mexico",
    "ru": "Russia",
    "ua": "Ukraine",
    "us": "United States",
    "u.s.": "United States",
    "u.s.a.": "United States",
    "usa": "United States",
    "america": "United States",
    "united states of america": "United States",
    "uk": "United Kingdom",
    "u.k.": "United Kingdom",
    "britain": "United Kingdom",
    "great britain": "United Kingdom",
    "uae": "United Arab Emirates",
    "u.a.e.": "United Arab Emirates",
    "dr congo": "DR Congo",
    "drc": "DR Congo",
    "congo kinshasa": "DR Congo",
    "democratic republic of the congo": "DR Congo",
    "russian federation": "Russia",
    "republic of korea": "South Korea",
    "korea republic of": "South Korea",
    "democratic people's republic of korea": "North Korea",
    "dprk": "North Korea",
    "czech republic": "Czechia",
    "ivory coast": "Côte d’Ivoire",
    "laos": "Laos",
    "lao people's democratic republic": "Laos",
    "syria": "Syria",
    "syrian arab republic": "Syria",
    "iran": "Iran",
    "moldova": "Moldova",
    "venezuela": "Venezuela",
    "venezuela, bolivarian republic of": "Venezuela",
    "bolivarian republic of venezuela": "Venezuela",
    "bolivia": "Bolivia",
    "bolivia, plurinational state of": "Bolivia",
    "plurinational state of bolivia": "Bolivia",
    "tanzania": "Tanzania",
    "tanzania, united republic of": "Tanzania",
    "united republic of tanzania": "Tanzania",
    "vietnam": "Vietnam",
    "viet nam": "Vietnam",
    "u.n": "United Nation",
    "un": "United Nation"
};
function normalizeCountryName(value) {
    const raw = String(value || "")
        .replace(/\s+/g, " ")
        .trim();
    if (!raw) return "";
    const lower = raw.toLowerCase();
    return COUNTRY_NAME_ALIASES[lower] || raw;
}
function countryNameFromCode(value) {
    const code = String(value || "").trim().toLowerCase();
    if (!code) return "";
    if (COUNTRY_NAME_ALIASES[code]) return COUNTRY_NAME_ALIASES[code];
    if (/^[a-z]{2}$/.test(code) && typeof Intl.DisplayNames === 'function') {
        const names=countryNameFromCode.displayNames ||= new Intl.DisplayNames(['en'],{type:'region'});
        const name=names.of(code.toUpperCase());
        return name && name.toLowerCase()!==code ? normalizeCountryName(name) : '';
    }
    return '';
}
function inferCountryFromStatusText(...values) {
    const haystack = values
        .filter(Boolean)
        .join(" | ")
        .toLowerCase();
    if (!haystack) return "";
    const candidates = [...new Set([
        ...Object.values(REGION_COUNTRY_HINTS).flat(),
        "United States",
        "Canada",
        "Mexico",
        "China",
        "Russia",
        "Ukraine",
        "United Kingdom"
    ])]
        .map(normalizeCountryName)
        .filter(Boolean)
        .sort((a, b) => b.length - a.length);
    return candidates.find((country) => haystack.includes(country.toLowerCase())) || "";
}
function statusSeverityToCyberStatus(value = "") {
    const severity = String(value || "").toLowerCase();
    if (severity === "critical") return "critical";
    if (severity === "high") return "high";
    if (severity === "low" || severity === "minor") return "normal";
    return "elevated";
}
function isCyberShutdownStatusText(text = "") {
    const haystack = String(text || "").toLowerCase();
    return (
        haystack.includes("internet outage") ||
        haystack.includes("network outage") ||
        haystack.includes("network blocking") ||
        haystack.includes("service blocking") ||
        haystack.includes("shutdown") ||
        haystack.includes("censorship") ||
        haystack.includes("communications blackout")
    );
}
function isCyberSecurityAlertText(text = "") {
    const haystack = String(text || "").toLowerCase();
    return (
        haystack.includes("cisa kev") ||
        haystack.includes("cve-") ||
        haystack.includes("known exploited vulnerab") ||
        haystack.includes("vulnerability") ||
        haystack.includes("privilege escalation") ||
        haystack.includes("remote code execution") ||
        haystack.includes("malware") ||
        haystack.includes("ransomware")
    );
}
function isCyberShutdownSignalEvent(event = {}) {
    const category = String(event.category || "").toLowerCase();
    const reportType = String(event.report_type || "").toLowerCase();
    const sourceName = String(event.source_name || "").toLowerCase();
    const tags = getEventTags(event);
    const text = [
        event.title,
        event.summary,
        event.location_label,
        event.report_type,
        tags.join(" ")
    ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
    if (category === "network") return true;
    if (["internet_outage", "network_blocking", "network"].includes(reportType)) return true;
    if (
        sourceName.includes("cloudflare") ||
        sourceName.includes("ioda") ||
        sourceName.includes("ooni")
    ) {
        return true;
    }
    if (tags.some((tag) => ["network", "blocking", "censorship", "internet-outage"].includes(tag))) {
        return true;
    }
    return isCyberShutdownStatusText(text);
}
function isAirspaceRestrictionSignalEvent(event = {}) {
    const category = String(event.category || "").toLowerCase();
    const reportType = String(event.report_type || "").toLowerCase();
    const airspace = String(event.airspace_status || "").toLowerCase();
    const tags = getEventTags(event);
    return (
        (airspace && airspace !== "unknown") ||
        category === "airspace" ||
        reportType === "notam" ||
        reportType === "airspace_status" ||
        tags.includes("notam")
    );
}
function normalizeActiveAlertStatusEvent(alert = {}) {
    if (String(alert.status || "").toLowerCase() !== "active") return null;
    const category = String(alert.category || "").toLowerCase();
    const sourceName = String(alert.source_name || "").toLowerCase();
    const title = String(alert.title || "");
    const summary = String(alert.summary || "");
    const haystack = `${category} ${sourceName} ${title} ${summary}`.toLowerCase();
    const isCyber = (
        category === "cyber" ||
        category === "network" ||
        sourceName.includes("cisa") ||
        sourceName.includes("cloudflare") ||
        sourceName.includes("ioda") ||
        sourceName.includes("ooni") ||
        isCyberShutdownStatusText(haystack) ||
        isCyberSecurityAlertText(haystack)
    );
    const isAirspace = (
        category === "airspace" ||
        haystack.includes("airspace") ||
        haystack.includes("notam")
    );
    if (!isCyber && !isAirspace) return null;
    const region = alert.region || alert.location_label || "";
    const country = inferCountryFromStatusText(region, title, summary);
    const severity = String(alert.meta?.severity || alert.meta?.level || alert.category || "").toLowerCase();
    const airspaceStatus = isAirspace
        ? (severity === "critical" || severity === "red" ? "closed" : "restricted")
        : "unknown";
    const cyberStatus = isCyber ? statusSeverityToCyberStatus(alert.meta?.severity || alert.category) : "unknown";
    return normalizeEvent({
        id: `active-alert-${alert.alert_key || alert.id || title}`,
        category: isCyber ? "cyber" : "alert",
        title,
        summary,
        source_name: alert.source_name || "",
        source_url: alert.source_url || "",
        occurred_at: alert.updated_at || alert.started_at || new Date().toISOString(),
        location_label: region || country || null,
        country,
        confidence: 80,
        severity: isCyber ? cyberStatus : (airspaceStatus === "closed" ? "critical" : "high"),
        report_type: isCyber ? "network" : "airspace_status",
        airspace_status: airspaceStatus,
        cyber_status: cyberStatus,
        tags: [isCyber ? "network" : "airspace", "active-alert"].filter(Boolean)
    });
}
function normalizeAirspaceStatusEvent(row = {}) {
    const status = String(row.status || "").toLowerCase() || "unknown";
    if (!status || status === "unknown") return null;
    const expiresAt = Date.parse(row.expires_at || "");
    if (Number.isFinite(expiresAt) && expiresAt < Date.now()) return null;
    const country = countryNameFromCode(row.country_code) ||
        inferCountryFromStatusText(row.region, row.title, row.summary);
    return normalizeEvent({
        id: `airspace-status-${row.region || row.fir_code || row.id || row.title}`,
        category: "airspace",
        title: row.title || `${row.region || "Regional"} airspace ${status}`,
        summary: row.summary || "Airspace status update",
        source_name: row.source_name || "",
        source_url: row.source_url || "",
        occurred_at: row.updated_at || new Date().toISOString(),
        lat: row.lat,
        lon: row.lon,
        location_label: row.region || country || null,
        country,
        confidence: 85,
        severity: status === "closed" ? "critical" : status === "restricted" ? "high" : "low",
        report_type: "airspace_status",
        airspace_status: status,
        cyber_status: "unknown",
        fir_code: row.fir_code || "",
        tags: ["airspace", status].filter(Boolean)
    });
}
function dedupeStatusEvents(events = []) {
    const seen = new Set();
    const out = [];
    for (const event of events) {
        if (!event) continue;
        const key = [
            String(event.category || "").toLowerCase(),
            getEventResolvedCountry(event),
            String(event.title || "").toLowerCase(),
            String(event.airspace_status || "").toLowerCase(),
            String(event.cyber_status || "").toLowerCase()
        ].join("|");
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(event);
    }
    return out;
}
function refreshStatusEvents() {
    if (!__statusRefreshPromise) {
        __statusRefreshPromise = refreshStatusEventsOnce().finally(() => { __statusRefreshPromise = null; });
    }
    return __statusRefreshPromise;
}
function scheduleStatusRefresh() {
    if (__statusRefreshTimer) return;
    __statusRefreshTimer = setTimeout(() => {
        __statusRefreshTimer = 0;
        if (!document.body.classList.contains('is-app-active') || isRegionTransitionInFlight() || shouldSuspendMapWork()) return;
        void refreshStatusEvents().then(() => {
            if(__statusFeedScope!==JSON.stringify(getRegionRequestBounds() || null)){__statusFeedNextRefreshAt=0;scheduleStatusRefresh();return;}
            debouncedRenderUI(__eventsCache);
        })
            .catch(error => console.warn('Status refresh unavailable:', error?.name || 'Error'));
    }, 0);
}
async function refreshStatusEventsOnce() {
    const needsStatusEvents =
        isStratOpsFeatureEnabled("alerts.stickyAlerts") ||
        isStratOpsFeatureEnabled("alerts.airspaceStatus") ||
        isStratOpsFeatureEnabled("alerts.cyberStatus") ||
        isStratOpsFeatureEnabled("mapLayers.alerts") ||
        isStratOpsFeatureEnabled("mapLayers.airspace") ||
        isStratOpsFeatureEnabled("mapLayers.cyber");
    if (!needsStatusEvents) {
        __statusEventsCache = [];
        __statusFeedScope=JSON.stringify(getRegionRequestBounds() || null);
        return __statusEventsCache;
    }
    const now = Date.now();
    const statusBounds=getRegionRequestBounds();
    const statusScope=JSON.stringify(statusBounds || null);
    if(statusScope!==__statusFeedScope){__statusFeedScope=statusScope;__statusFeedNextRefreshAt=0;}
    if (now < __statusNextRefreshAt &&
        (!(isLayerEnabled('airspace') || isLayerEnabled('cyber')) || now < __statusFeedNextRefreshAt)) return __statusEventsCache;
    if (
        shouldDeferBackgroundMapWork() &&
        __statusEventsCache.length &&
        !shouldRunFocusModeTask(__statusEventsLastLoadedAt, FOCUS_MODE_STATUS_REFRESH_MS)
    ) {
        return __statusEventsCache;
    }
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), STATUS_REQUEST_TIMEOUT_MS);
    const refreshStatuses=now>=__statusNextRefreshAt;
    try {
        const results = await Promise.allSettled([
            refreshStatuses?api.getActiveAlerts({ signal: controller.signal }):Promise.resolve(null),
            refreshStatuses && isLayerEnabled('airspace') && api.getAirspaceStatuses
                ? api.getAirspaceStatuses({ signal: controller.signal })
                : Promise.resolve(null),
            (isLayerEnabled("airspace") || isLayerEnabled("cyber")) && now >= __statusFeedNextRefreshAt && api.getStatusFeedItems
                ? api.getStatusFeedItems({ signal: controller.signal, bounds:statusBounds, includeNotices:isLayerEnabled('airspace') })
                : Promise.resolve(null)
        ]);
        const feedResult = results[2];
        if (feedResult.status === "fulfilled" && feedResult.value && !feedResult.value.error) {
            __statusFeedItemsCache = feedResult.value.data || [];
            __statusFeedUnavailable = feedResult.value.meta?.state === "unavailable";
            __statusFeedPartial = ["partial", "stale"].includes(feedResult.value.meta?.state);
            __statusFeedLoading = feedResult.value.meta?.state==='loading';
            __statusFeedNextRefreshAt = now + (feedResult.value.meta?.state==='loading'?12000:15 * 60 * 1000);
        } else if (feedResult.status === "rejected" || feedResult.value?.error) {
            __statusFeedUnavailable = true;
            __statusFeedPartial = false;
            __statusFeedLoading = false;
            __statusFeedNextRefreshAt = now + 60 * 1000;
        }
        __lastStatusWidgetSignature = null;
        const alertsResult = results[0];
        const alertsAvailable = alertsResult.status === "fulfilled" && alertsResult.value && !alertsResult.value.error;
        if (alertsAvailable) {
            __statusAlertsCache = (alertsResult.value?.data || [])
                .map(normalizeActiveAlertStatusEvent)
                .filter(Boolean);
        }
        const airspaceResult = results[1];
        const airspaceAvailable = airspaceResult.status === "fulfilled" && airspaceResult.value && !airspaceResult.value.error;
        if (airspaceAvailable) {
            __statusAirspaceCache = (airspaceResult.value.data || [])
                .map(normalizeAirspaceStatusEvent)
                .filter(Boolean);
        }
        __statusEventsCache = dedupeStatusEvents([...__statusAlertsCache, ...__statusAirspaceCache]);
        if(refreshStatuses)__statusNextRefreshAt = now + 60000;
        if (alertsAvailable && airspaceAvailable) {
            __statusEventsLastLoadedAt = now;
        }
        return __statusEventsCache;
    } finally {
        window.clearTimeout(timeoutId);
    }
}
function normalizeGnssCell(cell = {}) {
    const lat = Number(cell.lat);
    const lon = Number(cell.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    return {
        id: String(cell.id || cell.cellId || cell.cell_id || `${lat}:${lon}`),
        cellId: String(cell.cellId || cell.cell_id || cell.id || `${lat}:${lon}`),
        lat,
        lon,
        polygon: Array.isArray(cell.polygon) ? cell.polygon : null,
        severity: String(cell.severity || "unknown").toLowerCase(),
        affectedPercent: Math.max(0, Math.min(100, Number(cell.affectedPercent ?? cell.affected_percent) || 0)),
        sampleCount: Math.max(0, Math.round(Number(cell.sampleCount ?? cell.sample_count) || 0)),
        affectedAircraftCount: Number.isFinite(Number(cell.affectedAircraftCount)) ? Number(cell.affectedAircraftCount) : null,
        observationPeriod: cell.observationPeriod || "",
        detectionLimitations: cell.detectionLimitations || "",
        confidence: String(cell.confidence || "low").toLowerCase(),
        country: cell.country || "Unresolved location",
        region: cell.region || "Global",
        sourceLabel: cell.sourceLabel || "GNSS Jamming Monitor",
        classification: cell.classification || "",
        sourceUrl: cell.sourceUrl || "",
        observedAt: cell.observedAt || cell.observed_at || cell.updatedAt || cell.updated_at || "",
        updatedAt: cell.updatedAt || cell.updated_at || cell.observedAt || cell.observed_at || "",
        isDemo: cell.isDemo === true || cell.is_demo === true,
    };
}
function getScopedGnssInterferenceCells(cells = __gnssInterferenceCellsCache) {
    if (!Array.isArray(cells)) return [];
    const bounds = getRegionRequestBounds(getActiveRegion?.());
    if (!bounds) return cells.slice();
    return cells.filter((cell) => {
        const polygon = Array.isArray(cell.polygon) && cell.polygon.length ? cell.polygon : [cell];
        let minLat = 90, maxLat = -90, minLon = 180, maxLon = -180;
        for (const point of polygon) {
            const lat = Number(point.lat), lon = Number(point.lon);
            if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
            minLat = Math.min(minLat, lat); maxLat = Math.max(maxLat, lat);
            minLon = Math.min(minLon, lon); maxLon = Math.max(maxLon, lon);
        }
        const longitudeOverlaps = maxLon - minLon > 180
            ? bounds.maxLon >= maxLon || bounds.minLon <= minLon
            : maxLon >= bounds.minLon && minLon <= bounds.maxLon;
        return maxLat >= bounds.minLat && minLat <= bounds.maxLat && longitudeOverlaps;
    });
}
function syncGnssInterferenceLayer() {
    const viewer = window.__warzoneViewer;
    if (!viewer) return;
    if (!isLayerEnabled("gnss")) {
        stopGnssInterferenceRefresh();
        clearGnssInterferenceLayer(viewer);
        __gnssInterferenceCellsCache = [];
        __gnssInterferenceMeta = {};
        __gnssInterferenceLastLoadedAt = 0;
        return;
    }
    const scopedCells = getScopedGnssInterferenceCells();
    renderGnssInterferenceLayer(viewer, scopedCells, {
        visible: true,
        regionId: getActiveRegion?.()?.id || "global",
        observationKey: __gnssObservationPeriod,
        demoMode: __gnssInterferenceMeta.demoMode === true,
        updatedAt: __gnssInterferenceMeta.updatedAt || null,
        sourceMode: __gnssInterferenceMeta.sourceMode || "unavailable",
        liveAvailable: __gnssInterferenceMeta.liveAvailable === true,
        tableAvailable: __gnssInterferenceMeta.tableAvailable === true,
        message: __gnssInterferenceMeta.message || "",
        totalCells: __gnssInterferenceMeta.totalCells,
        severityCounts: __gnssInterferenceMeta.severityCounts,
        truncated: __gnssInterferenceMeta.truncated,
        sourceHealth: __gnssInterferenceMeta.sourceHealth,
        sourceLabel: __gnssInterferenceMeta.sourceLabel,
        sourceUrl: __gnssInterferenceMeta.sourceUrl,
        observationPeriod: __gnssInterferenceMeta.observationPeriod,
        raster: __gnssInterferenceMeta.raster,
        normalizeCell: normalizeGnssCell,
        onRasterExpired: () => { void refreshGnssInterferenceCells({ force: true }); },
    });
}
function selectGnssObservationPeriod(period) {
    if (!["24h", "48h", "72h"].includes(period)) return;
    __gnssObservationPeriod = period;
    stopGnssInterferenceRefresh();
    __gnssInterferenceLastLoadedAt = 0;
    __gnssInterferenceCellsCache = [];
    __gnssInterferenceMeta = {
        sourceMode: "unavailable", sourceHealth: "Loading", liveAvailable: false,
        observationPeriod: `Last ${period.slice(0, -1)} hours`,
        message: `Loading GNSS observations for the last ${period.slice(0, -1)} hours.`,
        totalCells: 0, severityCounts: null,
    };
    syncGnssInterferenceLayer();
    if (isLayerEnabled("gnss")) void refreshGnssInterferenceCells({ force: true });
}
async function refreshGnssInterferenceCells({ force = false } = {}) {
    if (!isLayerEnabled("gnss")) return __gnssInterferenceCellsCache;
    if (__gnssInterferenceLoadingPromise) return __gnssInterferenceLoadingPromise;
    const now = Date.now();
    const refreshWindowMs = shouldDeferBackgroundMapWork()
        ? Math.max(GNSS_LAYER_REFRESH_MS, FOCUS_MODE_GNSS_REFRESH_MS)
        : GNSS_LAYER_REFRESH_MS;
    if (
        !force &&
        __gnssInterferenceLastLoadedAt &&
        (now - __gnssInterferenceLastLoadedAt) < refreshWindowMs
    ) {
        syncGnssInterferenceLayer();
        return __gnssInterferenceCellsCache;
    }
    const controller = new AbortController();
    __gnssInterferenceController = controller;
    __gnssInterferenceLoadingPromise = api.getGnssInterferenceCells({
        signal: controller.signal, bounds: getRegionRequestBounds(getActiveRegion?.()),
        date: __gnssObservationPeriod,
    })
        .then(({ data, error, meta }) => {
            if (controller.signal.aborted || __gnssInterferenceController !== controller || !isLayerEnabled("gnss")) return __gnssInterferenceCellsCache;
            if (error) throw error;
            __gnssInterferenceCellsCache = Array.isArray(data)
                ? data.map((row) => normalizeGnssCell(row)).filter(Boolean)
                : [];
            __gnssInterferenceMeta = {
                demoMode: meta?.demoMode === true,
                updatedAt: meta?.updatedAt || null,
                sourceMode: meta?.sourceMode || "unavailable",
                liveAvailable: meta?.liveAvailable === true,
                tableAvailable: meta?.tableAvailable === true,
                message: meta?.message || "",
                totalCells: meta?.totalCells ?? __gnssInterferenceCellsCache.length,
                severityCounts: meta?.severityCounts || null,
                truncated: meta?.truncated === true,
                sourceHealth: meta?.sourceHealth || "unavailable",
                sourceLabel: meta?.sourceLabel || "",
                sourceUrl: meta?.sourceUrl || "",
                observationPeriod: meta?.observationPeriod || `Last ${__gnssObservationPeriod.slice(0, -1)} hours`,
                raster: meta?.raster || null,
            };
            __gnssInterferenceLastLoadedAt = Date.now();
            syncGnssInterferenceLayer();
            return __gnssInterferenceCellsCache;
        })
        .catch((err) => {
            if (controller.signal.aborted || __gnssInterferenceController !== controller || !isLayerEnabled("gnss")) return __gnssInterferenceCellsCache;
            __gnssInterferenceMeta = {
                demoMode: false,
                updatedAt: null,
                sourceMode: "unavailable",
                liveAvailable: false,
                tableAvailable: true,
                message: err?.message || "GNSS Jamming endpoint is unavailable.",
                observationPeriod: `Last ${__gnssObservationPeriod.slice(0, -1)} hours`,
            };
            __gnssInterferenceCellsCache = [];
            __gnssInterferenceLastLoadedAt = Date.now();
            syncGnssInterferenceLayer();
            return __gnssInterferenceCellsCache;
        })
        .finally(() => {
            if (__gnssInterferenceController === controller) {
                __gnssInterferenceLoadingPromise = null;
                __gnssInterferenceController = null;
            }
        });
    return __gnssInterferenceLoadingPromise;
}
function stopGnssInterferenceRefresh() {
    const controller = __gnssInterferenceController;
    __gnssInterferenceController = null;
    __gnssInterferenceLoadingPromise = null;
    controller?.abort();
}
function getWidgetStatusEvents(events = []) {
    const base = Array.isArray(events) ? events : [];
    const globalStatusSeed = (__allEventsCache.length ? __allEventsCache : __eventsCache)
        .filter((event) => isOperationalMapEvent(event))
        .filter((event) => isCyberShutdownSignalEvent(event) || isAirspaceRestrictionSignalEvent(event));
    return dedupeStatusEvents([
        ...base,
        ...globalStatusSeed,
        ...__statusEventsCache,
    ]);
}
function normalizePlace(value) {
    return String(value || "")
        .replace(/\s+/g, " ")
        .replace(/[|]/g, ",")
        .trim();
}
function compactEventPlaceLabel(event = {}) {
    const raw =
        event.display_location_label ||
        event.location_label ||
        event.impact_label ||
        event.origin_label ||
        event.country ||
        event.region ||
        "";
    const clean = String(raw).trim();
    if (isUnknownEventDisplayValue(clean)) return "";
    const bits = clean.split(",").map((x) => x.trim()).filter(Boolean);
    if (bits.length > 1) {
        const last = bits[bits.length - 1];
        if (/[a-z]/i.test(last) && !/\d/.test(last)) {
            return last;
        }
    }
    return bits[0] || clean;
}
function eventPlaceText(event) {
    return [
        event.location_label,
        event.impact_label,
        event.origin_label,
        event.country,
        event.countryName,
        event.region,
        event.state,
        event.city,
        event.location,
        event.name,
        Array.isArray(event.tags) ? event.tags.join(" ") : "",
    ]
        .filter(Boolean)
        .join(" | ")
        .toLowerCase();
}
function getEventResolvedCountry(event = {}) {
    const explicit = normalizeCountryName(event.country || event.countryName || "");
    if (explicit) return explicit;
    const coded = countryNameFromCode(event.country_code || event.countryCode || event.inferred_country_code || "");
    if (coded) return coded;
    const locationCode = countryNameFromCode(normalizePlace(event.location_label || event.locationLabel || ""));
    if (locationCode) return locationCode;
    const inferredCountry = normalizeCountryName(event.inferred_country_name || "");
    if (inferredCountry) {
        const inferredType = String(event.inferred_place_type || "").toLowerCase();
        if (["country", "capital", "subdivision", "city"].includes(inferredType)) {
            return inferredCountry;
        }
    }
    const placeType = String(event.inferred_place_type || "").toLowerCase();
    if (placeType === "country" || placeType === "capital" || placeType === "subdivision") {
        const inferred = normalizeCountryName(event.inferred_place_name || "");
        if (inferred) return inferred;
    }
    return normalizeCountryName(
        inferCountryFromStatusText(
            event.location_label,
            event.locationLabel,
            event.title,
            event.summary,
            event.source_name,
        )
    );
}
function getRegionCountryWhitelist(regionId = "global") {
    return new Set((REGION_COUNTRY_HINTS[regionId] || []).map(normalizeCountryName).filter(Boolean));
}
function getCountryMatchCount(events, country) {
    const canonical = normalizeCountryName(country);
    if (!canonical) return 0;
    return events.reduce((count, event) => {
        return count + (getEventResolvedCountry(event) === canonical ? 1 : 0);
    }, 0);
}
function countryMentionCount(events, country) {
    const canonical = normalizeCountryName(country);
    if (!canonical) return 0;
    return getCountryMatchCount(events, canonical);
}
function deriveFocusCountries(events, max = 10) {
    const lens = getActiveLens?.() || "live";
    const regionId = getActiveRegion?.()?.id || "global";
    const whitelist = getRegionCountryWhitelist(regionId);
    const scoreCountry = (name) => {
        const canonical = normalizeCountryName(name);
        if (!canonical) return 0;
        return events.reduce((score, event) => {
            if (getEventResolvedCountry(event) !== canonical) return score;
            const category = String(event.category || "").toLowerCase();
            const severity = String(event.severity || "").toLowerCase();
            const airspace = String(event.airspace_status || "").toLowerCase();
            const cyber = String(event.cyber_status || "").toLowerCase();
            const occurredAt = new Date(event.occurred_at || 0).getTime();
            const ageMs = Date.now() - occurredAt;
            let points = 1;
            if (category === "alert") points += 6;
            if (category === "strike") points += 5;
            if (category === "military") points += 4;
            if (category === "air_activity") points += 4;
            if (category === "naval_activity") points += 4;
            if (category === "ground_activity") points += 4;
            if (category === "recon_intel") points += 3;
            if (category === "cyber") points += 3;
            if (category === "thermal") points += 2;
            if (severity === "critical") points += 6;
            else if (severity === "high") points += 4;
            else if (severity === "medium") points += 2;
            if (airspace === "closed") points += 6;
            else if (airspace === "restricted") points += 3;
            if (cyber === "critical") points += 4;
            else if (cyber === "high" || cyber === "elevated") points += 2;
            if (Number.isFinite(ageMs)) {
                if (ageMs <= 6 * 60 * 60 * 1000) points += 4;
                else if (ageMs <= 24 * 60 * 60 * 1000) points += 2;
            }
            return score + points;
        }, 0);
    };
    const dynamic = [...new Set(
        events
            .map((event) => getEventResolvedCountry(event))
            .filter(Boolean)
            .filter((country) => !whitelist.size || whitelist.has(country))
    )]
        .map((name) => ({ name, score: scoreCountry(name), count: getCountryMatchCount(events, name) }))
        .filter((item) => item.score > 0 || item.count > 0)
        .sort((a, b) => {
            if (b.score !== a.score) return b.score - a.score;
            if (b.count !== a.count) return b.count - a.count;
            return a.name.localeCompare(b.name);
        })
        .map((item) => item.name);
    const fallbackHints = [...whitelist]
        .filter((name) => !dynamic.includes(name))
        .map((name) => ({ name, score: scoreCountry(name), count: getCountryMatchCount(events, name) }))
        .filter((item) => item.score > 0 || item.count > 0)
        .sort((a, b) => {
            if (b.score !== a.score) return b.score - a.score;
            if (b.count !== a.count) return b.count - a.count;
            return a.name.localeCompare(b.name);
        })
        .map((item) => item.name);
    const merged = [...dynamic, ...fallbackHints];
    if (lens === "flashpoint") {
        return merged.slice(0, max);
    }
    return merged.slice(0, max);
}
function getEventTimestamp(event = {}) {
    const raw =
        event.occurred_at ||
        event.timestamp ||
        event.time ||
        event.datetime ||
        event.occurredAt ||
        event.publishedAt ||
        event.updatedAt ||
        event.updated_at ||
        event.createdAt ||
        event.created_at;
    const ts = raw ? new Date(raw).getTime() : 0;
    return Number.isFinite(ts) ? ts : 0;
}
function getEventSeverityScore(event = {}) {
    const severityMap = {
        critical: 5,
        severe: 4,
        high: 4,
        elevated: 3,
        medium: 3,
        moderate: 2,
        low: 1,
        minimal: 1
    };
    const severityRaw =
        String(event.severity || event.priority || event.level || "")
            .toLowerCase()
            .trim();
    let score = severityMap[severityRaw] || 0;
    const typeText = String(
        [
            event.category,
            event.subtype,
            event.type,
            event.title,
            event.summary
        ]
            .filter(Boolean)
            .join(" ")
    ).toLowerCase();
    if (/strike|missile|ballistic|drone attack|airstrike/.test(typeText)) score += 4;
    else if (/airspace|closure|intercept|scramble|military/.test(typeText)) score += 3;
    else if (/cyber|outage|jamming|gps spoof|disruption/.test(typeText)) score += 2;
    else if (/alert|warning|advisory/.test(typeText)) score += 1;
    return score;
}
function getRecencyScore(event = {}) {
    const ts = getEventTimestamp(event);
    if (!ts) return 0;
    const ageHours = (Date.now() - ts) / (1000 * 60 * 60);
    if (ageHours <= 6) return 5;
    if (ageHours <= 24) return 4;
    if (ageHours <= 72) return 3;
    if (ageHours <= 168) return 2;
    if (ageHours <= 336) return 1;
    return 0;
}
function getTheaterEventWeight(event = {}) {
    const text = String(
        [
            event.category,
            event.subtype,
            event.type,
            event.title,
            event.summary
        ]
            .filter(Boolean)
            .join(" ")
    ).toLowerCase();
    if (/strike|missile|ballistic|airstrike|uav strike|drone attack/.test(text)) return 5;
    if (/military|airspace|naval|carrier|awacs|intercept|troop/.test(text)) return 4;
    if (/cyber|jam|spoof|outage|intrusion/.test(text)) return 3;
    if (/alert|warning|advisory/.test(text)) return 2;
    return 1;
}
function theaterPassesLens(theaterDef, lensValue) {
    if (!lensValue || lensValue === "all") return true;
    if (!theaterDef?.lenses?.length) return true;
    return theaterDef.lenses.includes(lensValue) || theaterDef.lenses.includes("all");
}
export function deriveFocusTheaters(events = [], lensValue = "all", limit = 8) {
    const bucket = new Map();
    for (const event of events) {
        const theater = resolveEventTheater(event);
        if (!theater) continue;
        const theaterDef = getTheaterById(theater.id);
        if (!theaterPassesLens(theaterDef, lensValue)) continue;
        const activeRegion = getActiveRegion?.();
        if (!theaterMatchesRegion(theater, activeRegion)) continue;
        const severityScore = getEventSeverityScore(event);
        const recencyScore = getRecencyScore(event);
        const eventWeight = getTheaterEventWeight(event);
        const densityIncrement = 1;
        const weightedScore =
            ((severityScore * 2) + recencyScore + eventWeight + densityIncrement) *
            (theater.weight || 1);
        if (!bucket.has(theater.id)) {
            bucket.set(theater.id, {
                id: theater.id,
                label: theater.label,
                region: theater.region,
                score: 0,
                density: 0,
                maxSeverity: 0,
                latestTimestamp: 0,
                events: []
            });
        }
        const item = bucket.get(theater.id);
        item.score += weightedScore;
        item.density += 1;
        item.maxSeverity = Math.max(item.maxSeverity, severityScore);
        item.latestTimestamp = Math.max(item.latestTimestamp, getEventTimestamp(event));
        item.events.push(event);
    }
    return [...bucket.values()]
        .sort((a, b) => {
            if (b.score !== a.score) return b.score - a.score;
            if (b.maxSeverity !== a.maxSeverity) return b.maxSeverity - a.maxSeverity;
            if (b.latestTimestamp !== a.latestTimestamp) return b.latestTimestamp - a.latestTimestamp;
            return b.density - a.density;
        })
        .slice(0, limit);
}
export function deriveTheaterStatus(theaterItem = {}) {
    const score = Number(theaterItem.score || 0);
    const density = Number(theaterItem.density || 0);
    const maxSeverity = Number(theaterItem.maxSeverity || 0);
    if (maxSeverity >= 7 || score >= 40) {
        return "CLOSED";
    }
    if (maxSeverity >= 5 || score >= 24 || density >= 4) {
        return "RESTRICTED";
    }
    if (maxSeverity >= 3 || score >= 12 || density >= 2) {
        return "ELEVATED";
    }
    return "NORMAL";
}
function isStatusRelevantEvent(event = {}, type = "airspace") {
    if (type === "cyber") {
        return isCyberShutdownSignalEvent(event);
    }
    return isAirspaceRestrictionSignalEvent(event);
}
function isEventInsideRegionBounds(event = {}, region = getActiveRegion?.()) {
    if (!region || region.id === "global") return true;
    const bounds = region.bounds || {};
    if ((event.display_lat ?? event.lat ?? event.impact_lat) == null ||
        (event.display_lon ?? event.lon ?? event.impact_lon) == null) return false;
    const lat = Number(event.display_lat ?? event.lat ?? event.impact_lat);
    const lon = Number(event.display_lon ?? event.lon ?? event.impact_lon);
    return Number.isFinite(lat) && Number.isFinite(lon) &&
        lat >= Number(bounds.minLat) &&
        lat <= Number(bounds.maxLat) &&
        lon >= Number(bounds.minLon) &&
        lon <= Number(bounds.maxLon);
}
function getStatusScopedEvents(events = [], type = "airspace") {
    const base = (Array.isArray(events) ? events : [])
        .filter((event) => {
            const published = Date.parse(event.occurred_at || event.updated_at || "");
            return Number.isFinite(published) && published <= Date.now() + 300000 &&
                Date.now() - published <= (type === "airspace" ? 1 : 7) * 86400000;
        })
        .filter((event) => isMilitaryRelevant(event))
        .filter((event) => isStatusRelevantEvent(event, type));
    const region = getActiveRegion?.();
    if (!region || region.id === "global") return base;
    const whitelist = getRegionCountryWhitelist(region.id);
    return base.filter((event) => {
        if (isEventInsideRegionBounds(event, region)) return true;
        if (!whitelist.size) return false;
        const country = normalizeCountryName(getEventResolvedCountry(event));
        return !!country && whitelist.has(country);
    });
}
function deriveCountryStatus(events, country, type = "airspace") {
    const canonical = normalizeCountryName(country);
    const relevant = events.filter((event) =>
        getEventResolvedCountry(event) === canonical
    );
    if (!relevant.length) return "unknown";
    if (type === "cyber") {
        const cyberExplicit = relevant
            .map((e) => String(e.cyber_status || "").toLowerCase())
            .filter((s) => s && s !== "unknown");
        if (cyberExplicit.includes("critical")) return "critical";
        if (
            cyberExplicit.some((status) =>
                ["high", "degraded", "disrupted", "restricted", "warning"].includes(status)
            )
        ) {
            return "high";
        }
        if (cyberExplicit.some((status) => ["elevated", "medium"].includes(status))) {
            return "elevated";
        }
        if (cyberExplicit.some((status) => ["normal", "low", "minor"].includes(status))) {
            return "normal";
        }
        if (relevant.some((e) => ["critical", "high"].includes(String(e.severity || "").toLowerCase()))) {
            return "critical";
        }
        if (relevant.some((e) => String(e.severity || "").toLowerCase() === "medium")) {
            return "elevated";
        }
        if (
            relevant.some((e) =>
                ["critical", "high", "elevated", "degraded", "disrupted"].includes(
                    String(e.cyber_status || "").toLowerCase()
                )
            )
        ) {
            return "high";
        }
        return "elevated";
    }
    const explicitStatuses = relevant
        .map((e) => String(e.airspace_status || "").toLowerCase())
        .filter((s) => s && s !== "unknown");
    if (explicitStatuses.includes("closed")) return "closed";
    if (explicitStatuses.includes("restricted")) return "restricted";
    if (explicitStatuses.includes("elevated")) return "elevated";
    if (explicitStatuses.includes("normal")) return "normal";
    return "unknown";
}
function deriveAggregateStatus(events, type = "airspace") {
    const relevant = getStatusScopedEvents(events, type);
    if (!relevant.length) return "unknown";
    if (type === "cyber") {
        const cyberExplicit = relevant
            .map((e) => String(e.cyber_status || "").toLowerCase())
            .filter((s) => s && s !== "unknown");
        if (cyberExplicit.includes("critical")) return "critical";
        if (
            cyberExplicit.some((status) =>
                ["high", "degraded", "disrupted", "restricted", "warning"].includes(status)
            )
        ) {
            return "high";
        }
        if (cyberExplicit.some((status) => ["elevated", "medium"].includes(status))) return "elevated";
        if (cyberExplicit.some((status) => ["normal", "low", "minor"].includes(status))) return "normal";
        if (relevant.some((e) => ["critical", "high"].includes(String(e.severity || "").toLowerCase()))) {
            return "critical";
        }
        if (relevant.some((e) => String(e.severity || "").toLowerCase() === "medium")) return "elevated";
        return "unknown";
    }
    const airspaceExplicit = relevant
        .map((e) => String(e.airspace_status || "").toLowerCase())
        .filter((s) => s && s !== "unknown");
    if (airspaceExplicit.includes("closed")) return "closed";
    if (airspaceExplicit.includes("restricted")) return "restricted";
    if (airspaceExplicit.includes("elevated")) return "elevated";
    if (airspaceExplicit.includes("normal")) return "normal";
    return "unknown";
}
function topActors(events, max = 3) {
    return countBy(events, (e) => e.actor_side || "unknown")
        .filter(([name]) => name !== "unknown")
        .slice(0, max);
}
function topLocations(events, max = 3) {
    return countBy(events, (e) => e.location_label || e.impact_label || "unknown")
        .filter(([name]) => name !== "unknown")
        .slice(0, max);
}
function countBy(events, key) {
    const out = new Map();
    for (const item of events) {
        const raw = typeof key === "function" ? key(item) : item[key];
        const value = String(raw || "unknown");
        out.set(value, (out.get(value) || 0) + 1);
    }
    return [...out.entries()].sort((a, b) => b[1] - a[1]);
}
function setText(id, value) {
    const el = document.getElementById(id);
    if (el) el.textContent = String(value);
}
function escapeHtml(value = "") {
    return String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}
function stripPresentationEmoji(value = "") {
    return String(value ?? "")
        .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, " ")
        .replace(/\s+/g, " ")
        .trim();
}
function decodeBasicHtmlEntities(value = "") {
    let text = String(value ?? "");
    for (let index = 0; index < 3; index += 1) {
        const next = text
            .replace(/&nbsp;/gi, " ")
            .replace(/&amp;/gi, "&")
            .replace(/&quot;/gi, "\"")
            .replace(/&#39;|&#x27;/gi, "'")
            .replace(/&lt;/gi, "<")
            .replace(/&gt;/gi, ">");
        if (next === text) break;
        text = next;
    }
    return text;
}
function stripNonEnglishText(value = "", fallback = "") {
    const cleaned = String(value ?? "")
        .replace(/[\u0000-\u001F\u007F-\u009F]/g, " ")
        .replace(/\b[01]{12,}\b/g, " ")
        .replace(/\b(?:0x[0-9a-f]{8,}|[a-f0-9]{24,})\b/gi, " ")
        .replace(/[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}\p{Number}\s]/gu, " ")
        .replace(/\s+/g, " ")
        .trim();
    return cleaned || String(fallback || "").trim();
}
function stripIntelWirePromotionNoise(value = "") {
    let text = String(value || "");
    const promotionIndex = text.search(/\b(?:rainbet(?:\.com)?|non[-\s]?kyc\s+crypto\s+casino|crypto\s+casino\s*(?:&|and)\s*sportsbook|casino\s*(?:&|and)\s*sportsbook|sportsbook\s+rainbet(?:\.com)?|betting\s+bonus|bonus\s+code|promo\s+code|sign[- ]?up\s+bonus|join\s+our\s+(?:telegram\s+)?channel|subscribe\s+to\s+our\s+(?:telegram\s+)?channel)\b/i);
    if (promotionIndex >= 0) text = text.slice(0, promotionIndex);
    return text.trim();
}
function isIntelWireTelegramSource(event = {}) {
    const source = [
        event.sourceLabel, event.source_label, event.display_source_name, event.source_name, event.sourceName,
        event.source_type, event.sourceType, event.source_url, event.sourceUrl, event.publicUrl, event.public_url
    ].filter(Boolean).join(" ").toLowerCase();
    return /(?:^|\s)(?:tg|telegram)\s*\//i.test(source) || source.includes("telegram") || /(?:https?:\/\/)?t\.me\//i.test(source);
}
function getIntelWirePrivateSourceTokens(event = {}) {
    if (!isIntelWireTelegramSource(event)) return [];
    const raw = event.raw && typeof event.raw === "object" ? event.raw : {};
    const source = String(event.display_source_name || event.source_name || event.sourceName || "").trim();
    const sourceTail = /^(?:tg|telegram)\s*\/\s*(.+)$/i.exec(source)?.[1] || "";
    return [...new Set([raw.channel, raw.telegram_channel, raw.telegramChannel, sourceTail]
        .map((value) => String(value || "").replace(/^@+/, "").trim())
        .filter((value) => value.length >= 3 && value.length <= 80))];
}
function stripIntelWirePrivateSourceEcho(value = "", event = {}) {
    let text = String(value || "");
    for (const token of getIntelWirePrivateSourceTokens(event)) {
        const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        text = text.replace(new RegExp(`(^|[^A-Za-z0-9_])@?${escaped}(?=$|[^A-Za-z0-9_])`, "gi"), "$1");
    }
    return text.replace(/\s+/g, " ").trim();
}
function getIntelWirePublicSourceDisplay(event = {}) {
    if (isIntelWireTelegramSource(event)) return "Telegram OSINT Monitor";
    return sanitizeEventPopupText(
        event.sourceLabel || event.source_label || event.display_source_name || event.source_name || event.sourceName || "",
        ""
    );
}
function getIntelWireSafeSourceUrl(event = {}) {
    const raw = String(event.publicUrl || event.public_url || event.source_url || event.sourceUrl || event.url || "").trim();
    if (!/^https?:\/\//i.test(raw) || isIntelWireTelegramSource(event)) return "";
    try {
        const url = new URL(raw, window.location.origin);
        const host = url.hostname.toLowerCase();
        if (host === "t.me" || host === "telegram.me" || host.endsWith(".telegram.me")) return "";
        return url.href;
    } catch {
        return "";
    }
}
function repairIntelWireTitle(value = "", summary = "") {
    const title = sanitizeEventPopupText(value, "");
    const cleanSummary = sanitizeIntelWireSummary(summary);
    if (!title) return "";
    if (title.length >= 80 && !/[.!?]$/.test(title)) {
        const titleKey = normalizeIntelWireComparisonText(title);
        const summaryKey = normalizeIntelWireComparisonText(cleanSummary);
        if (titleKey && summaryKey.startsWith(titleKey)) {
            const sentence = cleanSummary.match(/^.*?[.!?](?=\s|$)/)?.[0]?.trim() || cleanSummary;
            if (sentence.length > title.length && sentence.length <= 280) return sentence;
        }
    }
    return title;
}

function sanitizeIntelWireSummary(value = "") {
    const decoded = decodeBasicHtmlEntities(value);
    const stripped = cleanReportMarkupFragments(decoded)
        .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
        .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
        .replace(/<[^>]*>/g, " ")
        .replace(/\b(?:img|image)\s+width\s*["']?\d+["']?\s+height\s*["']?\d+["']?[^.?!|]*?(?=\s+[A-Z][a-z]|\s+Top reports:|$)/gi, " ")
        .replace(/\b(?:attachment|size|featured|wp-post-image|fetchpriority|decoding|async|max-width|sizes)\b[^.?!|]*?(?=\s+[A-Z][a-z]|\s+Top reports:|$)/gi, " ")
        .replace(/\b(?:class|href|style|src|srcset|about|rel|target|data-[a-z0-9_-]+|aria-[a-z0-9_-]+|id)=["'][^"']*["']/gi, " ")
        .replace(/\b(?:class|href|style|src|srcset|about|rel|target|data-[a-z0-9_-]+|aria-[a-z0-9_-]+|id)=\S+/gi, " ")
        .replace(/https?:\/\/\S+/gi, " ");
    const leakedIndex = stripped.search(/\b(?:data-history-node-id|about=|href=|class=|src=|<article|<\/article|<p>|<\/p>)/i);
    return stripNonEnglishText(stripIntelWirePromotionNoise(
        (leakedIndex >= 0 ? stripped.slice(0, leakedIndex) : stripped)
            .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, " ")
            .replace(/\s+/g, " ")
            .trim()
    ));
}
function sanitizeIntelWireStructuredText(value = "") {
    const decoded = decodeBasicHtmlEntities(value)
        .replace(/\r\n?/g, "\n")
        .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
        .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
        .replace(/<br\s*\/?\s*>/gi, "\n")
        .replace(/<\/?(?:p|div|article|section|header|footer|aside|blockquote|h[1-6]|figure|figcaption|table|tr)\b[^>]*>/gi, "\n\n")
        .replace(/<li\b[^>]*>/gi, "\n- ")
        .replace(/<\/li>/gi, "\n")
        .replace(/<[^>]*>/g, " ")
        .replace(/\b(?:class|href|style|src|srcset|about|rel|target|data-[a-z0-9_-]+|aria-[a-z0-9_-]+|id)=["'][^"']*["']/gi, " ")
        .replace(/\b(?:class|href|style|src|srcset|about|rel|target|data-[a-z0-9_-]+|aria-[a-z0-9_-]+|id)=\S+/gi, " ")
        .replace(/https?:\/\/\S+/gi, " ")
        .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, " ");

    const cleanedLines = stripIntelWirePromotionNoise(decoded)
        .split("\n")
        .map((line) => stripNonEnglishText(line, ""))
        .map((line) => line.replace(/\s+/g, " ").trim())
        .filter(Boolean);

    const paragraphs = [];
    for (const line of cleanedLines) {
        if (/^-\s+/.test(line)) {
            paragraphs.push(line);
            continue;
        }
        const previous = paragraphs[paragraphs.length - 1] || "";
        if (previous && !/^-\s+/.test(previous) && previous.length < 120 && !/[.!?:;]$/.test(previous)) {
            paragraphs[paragraphs.length - 1] = `${previous} ${line}`.trim();
        } else {
            paragraphs.push(line);
        }
    }
    return paragraphs.join("\n\n").trim();
}
function isIntelWireMediaEnabled() {
    return window.__stratopsConfig?.enableIntelWireMedia !== false;
}
function isLocalNetworkMediaHost(hostname = "") {
    const host = String(hostname || "").trim().toLowerCase();
    if (!host) return false;
    if (host === "localhost" || host === "::1" || host === "[::1]") return true;
    if (host.startsWith("127.") || host.startsWith("10.") || host.startsWith("192.168.")) return true;
    return /^172\.(1[6-9]|2\d|3[0-1])\./.test(host);
}
function getIntelWireMediaBaseUrl() {
    const isLocalPage = typeof isLocalHostName === "function"
        ? isLocalHostName(window.location.hostname)
        : ["localhost", "127.0.0.1", "::1", "[::1]"].includes(String(window.location.hostname || "").toLowerCase());
    const configured = String(
        window.__stratopsConfig?.intelFeedMediaBase
        || window.__stratopsConfig?.intelFeedApiBase
        || window.__stratopsConfig?.apiBase
        || (isLocalPage ? "/api" : "https://api.battlespacex.com")
    ).trim();
    if (!configured) return window.location.origin;
    try {
        return new URL(configured, window.location.origin).href.replace(/\/+$/, "");
    } catch {
        return window.location.origin;
    }
}
function resolveIntelWireMediaUrl(value = "") {
    const raw = String(value || "").trim();
    if (!raw || /^(?:data|blob|javascript):/i.test(raw)) return "";
    try {
        if (/^\/\//.test(raw)) return `${window.location.protocol}${raw}`;
        if (/^https?:\/\//i.test(raw)) return new URL(raw).href;
        const base = `${getIntelWireMediaBaseUrl().replace(/\/+$/, "")}/`;
        return new URL(raw.replace(/^\/+/, ""), base).href;
    } catch {
        return "";
    }
}
function isPublicRenderableMediaUrl(value = "") {
    const resolved = resolveIntelWireMediaUrl(value);
    if (!resolved) return false;
    try {
        const url = new URL(resolved);
        if (!["http:", "https:"].includes(url.protocol)) return false;
        const isLocalPage = typeof isLocalHostName === "function" && isLocalHostName(window.location.hostname);
        if (!isLocalPage && isLocalNetworkMediaHost(url.hostname)) return false;
        if (window.location.protocol === "https:" && url.protocol !== "https:" && !isLocalPage) return false;
        return true;
    } catch {
        return false;
    }
}
function normalizeIntelWireImageEntry(entry = {}, fallbackTitle = "") {
    const value = typeof entry === "string" ? { fullUrl: entry } : entry;
    if (!value || typeof value !== "object") return null;
    const thumbUrl = resolveIntelWireMediaUrl(
        value.thumbUrl
        || value.thumb_url
        || value.thumbnail
        || value.thumbnailUrl
        || value.thumbnail_url
        || value.previewUrl
        || value.preview_url
        || value.fullUrl
        || value.full_url
        || value.url
        || value.src
        || ""
    );
    const fullUrl = resolveIntelWireMediaUrl(
        value.fullUrl
        || value.full_url
        || value.url
        || value.src
        || thumbUrl
        || ""
    );
    const renderUrl = isPublicRenderableMediaUrl(thumbUrl) ? thumbUrl : fullUrl;
    if (!isPublicRenderableMediaUrl(renderUrl)) return null;
    return {
        thumbUrl: renderUrl,
        fullUrl: isPublicRenderableMediaUrl(fullUrl) ? fullUrl : renderUrl,
        alt: sanitizeEventPopupText(value.alt || value.title || fallbackTitle || "Intel Wire image", "Intel Wire image") || "Intel Wire image",
        width: Number.isFinite(Number(value.width)) ? Number(value.width) : null,
        height: Number.isFinite(Number(value.height)) ? Number(value.height) : null,
    };
}
function normalizeIntelWireVideoEntry(entry = {}, fallbackTitle = "") {
    const value = typeof entry === "string" ? { videoUrl: entry } : entry;
    if (!value || typeof value !== "object") return null;
    const videoUrl = resolveIntelWireMediaUrl(
        value.videoUrl
        || value.video_url
        || value.mediaUrl
        || value.media_url
        || value.src
        || value.url
        || ""
    );
    const embedUrl = resolveIntelWireMediaUrl(value.embedUrl || value.embed_url || "");
    const thumbUrl = resolveIntelWireMediaUrl(
        value.thumbUrl
        || value.thumb_url
        || value.thumbnail
        || value.thumbnailUrl
        || value.thumbnail_url
        || value.previewUrl
        || value.preview_url
        || value.poster
        || ""
    );
    const safeVideoUrl = isPublicRenderableMediaUrl(videoUrl) ? videoUrl : "";
    const safeEmbedUrl = isPublicRenderableMediaUrl(embedUrl) ? embedUrl : "";
    if (!safeVideoUrl && !safeEmbedUrl) return null;
    return {
        videoUrl: safeVideoUrl,
        embedUrl: safeEmbedUrl,
        thumbUrl: isPublicRenderableMediaUrl(thumbUrl) ? thumbUrl : "",
        title: sanitizeEventPopupText(value.title || fallbackTitle || "Intel Wire video", "Intel Wire video") || "Intel Wire video",
        duration: sanitizeEventPopupText(value.duration || "", ""),
    };
}
function dedupeIntelWireMediaEntries(entries = [], keyResolver = () => "") {
    const seen = new Set();
    return entries.filter((entry) => {
        const key = String(keyResolver(entry) || "").trim().toLowerCase();
        if (!key || seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}
function getIntelWireItemMedia(event = {}) {
    if (!isIntelWireMediaEnabled()) return { images: [], videos: [] };
    const mediaCandidates = [
        event.media,
        event.metadata?.media,
        event.raw?.stratops_media,
        event.raw?.media,
        event.metadata?.raw?.stratops_media,
    ].filter((value) => value && typeof value === "object" && !Array.isArray(value));
    const mediaVersion = String(event.updated_at || event.occurred_at || "");
    if (event && typeof event === "object") {
        const cached = __intelWireMediaCache.get(event);
        if (
            cached?.version === mediaVersion &&
            cached.sources.length === mediaCandidates.length &&
            cached.sources.every((source, index) => source === mediaCandidates[index])
        ) {
            return cached.media;
        }
    }
    const fallbackTitle = event.display_title || event.title || "";
    const rawImages = mediaCandidates.flatMap((media) => Array.isArray(media.images) ? media.images : []);
    const rawVideos = mediaCandidates.flatMap((media) => Array.isArray(media.videos) ? media.videos : []);
    const images = dedupeIntelWireMediaEntries(
        rawImages.map((entry) => normalizeIntelWireImageEntry(entry, fallbackTitle)).filter(Boolean),
        (entry) => entry.fullUrl || entry.thumbUrl
    );
    const videos = dedupeIntelWireMediaEntries(
        rawVideos.map((entry) => normalizeIntelWireVideoEntry(entry, fallbackTitle)).filter(Boolean),
        (entry) => entry.embedUrl || entry.videoUrl
    );
    const media = { images, videos };
    if (event && typeof event === "object") {
        __intelWireMediaCache.set(event, { version: mediaVersion, sources: mediaCandidates, media });
    }
    return media;
}
function getIntelWireMediaState(itemId = "") {
    const key = String(itemId || "").trim();
    if (!key) {
        return {
            allOpen: false,
            imagesOpen: false,
            videosOpen: false,
            activeVideoIndex: -1,
        };
    }
    if (!__intelWireMediaState.has(key)) {
        __intelWireMediaState.set(key, {
            allOpen: false,
            imagesOpen: false,
            videosOpen: false,
            activeVideoIndex: -1,
        });
    }
    const state = __intelWireMediaState.get(key);
    if (typeof state.allOpen !== "boolean") state.allOpen = false;
    if (!Number.isInteger(state.activeVideoIndex)) state.activeVideoIndex = -1;
    return state;
}
function getIntelWireMediaPanelId(itemId = "", panel = "") {
    return `wz-feed-media-${panel}-${String(itemId || "").replace(/[^a-z0-9_-]+/gi, "-")}`;
}
function getIntelWireMediaGridClass(prefix = "", count = 0, layoutMode = "collapsed") {
    const clamped = Math.max(1, Math.min(4, Number(count) || 1));
    return `${prefix} ${prefix}--count-${clamped} ${prefix}--${layoutMode === "expanded" ? "expanded" : "collapsed"}`;
}
function isIntelWireCardExpanded(card) {
    return card?.closest?.(".warzone-widget--feed")?.classList?.contains?.("is-feed-expanded") === true;
}
function formatIntelWireMediaToggleLabel(hiddenCount = 0, isOpen = false) {
    if (isOpen) return "Show less";
    return `+${Math.max(1, Number(hiddenCount) || 1)} more`;
}
function buildIntelWireMediaIcon(kind = "image") {
    if (kind === "video") {
        return `
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path d="M4 6.5C4 5.672 4.672 5 5.5 5h8C14.328 5 15 5.672 15 6.5v11c0 .828-.672 1.5-1.5 1.5h-8A1.5 1.5 0 0 1 4 17.5z"></path>
                <path d="M16 10.1l3.615-2.41A.9.9 0 0 1 21 8.439v7.122a.9.9 0 0 1-1.385.75L16 13.9z"></path>
            </svg>
        `;
    }
    return `
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path d="M5.5 5h13A1.5 1.5 0 0 1 20 6.5v11a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5v-11A1.5 1.5 0 0 1 5.5 5z"></path>
            <circle cx="8.25" cy="9" r="1.45"></circle>
            <path d="M6.2 17l3.7-4.2 2.75 2.85 1.95-2.25L17.8 17z"></path>
        </svg>
    `;
}
function buildIntelWireImagePanelMarkup(event = {}, images = [], options = {}) {
    const visibleImages = Array.isArray(images) ? images : [];
    if (!visibleImages.length) return "";
    const layoutMode = options.expanded === true ? "expanded" : "collapsed";
    const gridClass = getIntelWireMediaGridClass("wz-feed-media-grid", visibleImages.length, layoutMode);
    return `
        <div class="${gridClass}">
            ${visibleImages.map((entry, index) => `
                <figure class="wz-feed-media-card wz-feed-media-card--image" data-media-kind="image" data-media-index="${index}">
                    <img
                        class="wz-feed-media-thumb"
                        src="${escapeHtml(entry.thumbUrl || entry.fullUrl || "")}"
                        ${entry.fullUrl ? `data-fallback-src="${escapeHtml(entry.fullUrl)}"` : ""}
                        ${entry.width ? `width="${Math.max(1, Number(entry.width) || 0)}"` : ""}
                        ${entry.height ? `height="${Math.max(1, Number(entry.height) || 0)}"` : ""}
                        alt="${escapeHtml(stripPresentationEmoji(entry.alt || event.title || "Intel Wire image") || "Intel Wire image")}"
                        loading="lazy"
                        decoding="async">
                </figure>
            `).join("")}
        </div>
    `;
}
function buildIntelWireVideoPanelMarkup(event = {}, videos = [], state = {}, options = {}) {
    const visibleVideos = Array.isArray(videos) ? videos : [];
    if (!visibleVideos.length) return "";
    const layoutMode = options.expanded === true ? "expanded" : "collapsed";
    const gridClass = getIntelWireMediaGridClass("wz-feed-video-grid", visibleVideos.length, layoutMode);
    const activeVideoIndex = Number.isInteger(state.activeVideoIndex) ? state.activeVideoIndex : -1;
    const forcePlayers = options.expanded === true;
    return `
        <div class="${gridClass}">
            ${visibleVideos.map((entry, index) => {
        const isActive = forcePlayers || activeVideoIndex === index;
        const title = stripPresentationEmoji(entry.title || event.title || `Video ${index + 1}`) || `Video ${index + 1}`;
        if (isActive) {
            if (entry.embedUrl) {
                return `
                            <div class="wz-feed-video-card wz-feed-video-card--active" data-media-kind="video" data-media-index="${index}">
                                <iframe
                                    class="wz-feed-video-embed"
                                    src="${escapeHtml(entry.embedUrl)}"
                                    title="${escapeHtml(title)}"
                                    loading="lazy"
                                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                                    referrerpolicy="strict-origin-when-cross-origin"
                                    allowfullscreen></iframe>
                            </div>
                        `;
            }
            return `
                        <div class="wz-feed-video-card wz-feed-video-card--active" data-media-kind="video" data-media-index="${index}">
                            <video
                                class="wz-feed-video-player"
                                src="${escapeHtml(entry.videoUrl || "")}"
                                ${entry.thumbUrl ? `poster="${escapeHtml(entry.thumbUrl)}"` : ""}
                                controls
                                playsinline
                                preload="metadata"></video>
                        </div>
                    `;
        }
        const thumbUrl = String(entry.thumbUrl || "").trim();
        const thumbMarkup = thumbUrl
            ? `<img class="wz-feed-video-thumb" src="${escapeHtml(thumbUrl)}" alt="${escapeHtml(title)}" loading="lazy" decoding="async">`
            : `<div class="wz-feed-video-thumb wz-feed-video-thumb--placeholder" aria-hidden="true"></div>`;
        return `
                    <button
                        type="button"
                        class="wz-feed-video-card"
                        data-feed-video-play="${index}"
                        aria-label="Play ${escapeHtml(title)}"
                        title="Play ${escapeHtml(title)}">
                        ${thumbMarkup}
                        <span class="wz-feed-video-play" aria-hidden="true"></span>
                        <span class="wz-feed-video-meta">
                            <strong>${escapeHtml(title)}</strong>
                            ${entry.duration ? `<small>${escapeHtml(entry.duration)}</small>` : ""}
                        </span>
                    </button>
                `;
    }).join("")}
        </div>
    `;
}
function stopIntelWireCardMedia(card) {
    if (!card) return;
    card.querySelectorAll("video").forEach((video) => {
        try {
            video.pause();
        } catch { }
        try {
            video.removeAttribute("src");
            video.load();
        } catch { }
    });
    card.querySelectorAll("iframe.wz-feed-video-embed").forEach((frame) => {
        try {
            frame.src = "about:blank";
        } catch { }
    });
}
function normalizeIntelWireComparisonText(value = "") {
    return sanitizeIntelWireSummary(value)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, " ")
        .replace(/\b(?:the|a|an|and|or|of|in|on|to|for|at|by|with|from)\b/g, " ")
        .replace(/\s+/g, " ")
        .trim();
}
function isMeaningfulIntelWireText(value = "") {
    const clean = sanitizeIntelWireSummary(value);
    if (!clean || /^[\s.,:;|/\\_-]+$/.test(clean)) return false;
    const words = clean.match(/[A-Za-z0-9][A-Za-z0-9'’-]*/g) || [];
    const letters = (clean.match(/[A-Za-z]/g) || []).length;
    return letters >= 8 && words.length >= 3;
}
function stripIntelWireMetadataEcho(value = "", metadataValues = []) {
    let clean = sanitizeIntelWireSummary(value);
    for (const metadataValue of metadataValues) {
        const meta = sanitizeIntelWireSummary(metadataValue);
        if (!meta) continue;
        const cleanKey = normalizeIntelWireComparisonText(clean);
        const metaKey = normalizeIntelWireComparisonText(meta);
        if (cleanKey && cleanKey === metaKey) return "";
        const escaped = meta.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        clean = clean
            .replace(new RegExp(`^${escaped}[\\s:;|,.-]*`, "i"), "")
            .replace(new RegExp(`[\\s:;|,.-]*${escaped}$`, "i"), "")
            .trim();
    }
    return clean;
}
function hasMeaningfulIntelWireAdditionalText(fullText = "", summaryText = "") {
    if (!isMeaningfulIntelWireText(fullText)) return false;
    const fullKey = normalizeIntelWireComparisonText(fullText);
    const summaryKey = normalizeIntelWireComparisonText(summaryText);
    if (!summaryKey) return fullKey.length >= 80;
    if (!fullKey || fullKey === summaryKey) return false;
    if (summaryKey.includes(fullKey)) return false;
    const summaryWords = new Set(summaryKey.split(" ").filter(Boolean));
    const additionalWords = fullKey.split(" ").filter((word) => word && !summaryWords.has(word));
    return fullText.length >= summaryText.length + 80 && additionalWords.length >= 8;
}
function getMeaningfulIntelWireLocation(event = {}) {
    const location = sanitizeEventPopupText(compactEventPlaceLabel(event), "");
    return isMeaningfulIntelWireText(location) ? location : "";
}
function getIntelWireFullText(event = {}, title = "") {
    const sourceName = getIntelWirePublicSourceDisplay(event);
    const location = getMeaningfulIntelWireLocation(event);
    const candidates = [
        event.full_content,
        event.fullContent,
        event.content,
        event.description,
        event.metadata?.full_content,
        event.metadata?.fullContent,
        event.raw?.stratops_full_content,
        event.raw?.full_content,
        event.raw?.contentEncoded,
        event.raw?.["content:encoded"],
        event.display_summary,
        event.summary,
    ]
        .map((value) => stripIntelWirePrivateSourceEcho(sanitizeIntelWireStructuredText(value), event))
        .filter(Boolean)
        .map((value) => stripRepeatedEventTitle(value, title))
        .map((value) => stripIntelWireMetadataEcho(value, [sourceName, location]))
        .filter(isMeaningfulIntelWireText)
        .sort((a, b) => b.length - a.length);
    return candidates[0] || "";
}
function formatIntelWireDisplayTime(value, now = Date.now()) {
    const timestamp = new Date(value || "").getTime();
    if (!Number.isFinite(timestamp)) return formatTime(value);
    const deltaMs = Math.max(0, Number(now) - timestamp);
    const maxRelativeMs = 24 * 60 * 60 * 1000;
    if (deltaMs <= maxRelativeMs) {
        const totalMinutes = Math.max(1, Math.floor(deltaMs / 60000));
        if (totalMinutes < 60) {
            return `${totalMinutes} ${totalMinutes === 1 ? "min" : "mins"} ago`;
        }
        const totalHours = Math.max(1, Math.min(24, Math.floor(deltaMs / 3600000)));
        return `${totalHours} ${totalHours === 1 ? "hr" : "hrs"} ago`;
    }
    return formatTime(value);
}
function refreshIntelWireRelativeTimes(root = document) {
    root?.querySelectorAll?.("[data-intel-wire-time]").forEach((timeEl) => {
        const value = String(timeEl.getAttribute("data-intel-wire-time") || timeEl.getAttribute("datetime") || "").trim();
        if (!value) return;
        const nextText = formatIntelWireDisplayTime(value);
        if (timeEl.textContent !== nextText) timeEl.textContent = nextText;
    });
}
function startIntelWireRelativeTimeLoop() {
    if (isIntelWirePanelActive()) {
        refreshIntelWireRelativeTimes(document.getElementById("live-feed-list"));
    }
    if (__intelWireRelativeTimeInterval) return;
    __intelWireRelativeTimeInterval = window.setInterval(() => {
        if (!isIntelWirePanelActive()) return;
        refreshIntelWireRelativeTimes(document.getElementById("live-feed-list"));
    }, INTEL_WIRE_RELATIVE_TIME_REFRESH_MS);
}
function getIntelWireCardRenderSignature(event = {}) {
    const media = getIntelWireItemMedia(event);
    const satelliteContext = getEventSatelliteContext(event);
    return JSON.stringify([
        event.updated_at || "",
        event.occurred_at || "",
        event.category || "",
        event.severity || "",
        getIntelWireVerificationState(event),
        event.source_name || "",
        event.source_url || "",
        event.title || "",
        event.summary || "",
        event.full_content || event.content || event.description || "",
        compactEventPlaceLabel(event),
        media.images,
        media.videos,
        satelliteContext?.status || "",
        satelliteContext?.imageUrl || "",
        satelliteContext?.updatedAt || "",
    ]);
}
function getIntelWireEventDomKey(event = {}, index = 0) {
    return String(
        event.id
        || event.source_url
        || `${event.source_name || "intel"}:${event.occurred_at || "unknown"}:${event.title || index}`
    );
}
function splitIntelWireLongParagraph(value = "") {
    const text = String(value || "").replace(/\s+/g, " ").trim();
    if (!text || text.length <= 760) return text ? [text] : [];
    const sentences = text.match(/[^.!?]+[.!?]+(?:["')\]]+)?|[^.!?]+$/g) || [text];
    const paragraphs = [];
    let current = "";
    for (const sentenceValue of sentences) {
        const sentence = String(sentenceValue || "").trim();
        if (!sentence) continue;
        if (current && (current.length + sentence.length > 620 || (current.match(/[.!?]/g) || []).length >= 3)) {
            paragraphs.push(current.trim());
            current = sentence;
        } else {
            current = `${current} ${sentence}`.trim();
        }
    }
    if (current) paragraphs.push(current.trim());
    return paragraphs;
}
function buildIntelWireDetailContentMarkup(value = "") {
    const structured = sanitizeIntelWireStructuredText(value);
    if (!structured) return "";
    const blocks = structured
        .split(/\n{2,}/)
        .map((block) => block.trim())
        .filter(Boolean);
    const markup = [];
    let bulletItems = [];
    const flushBullets = () => {
        if (!bulletItems.length) return;
        markup.push(`<ul>${bulletItems.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>`);
        bulletItems = [];
    };
    for (const block of blocks) {
        const lines = block.split("\n").map((line) => line.trim()).filter(Boolean);
        for (const line of lines) {
            if (/^-\s+/.test(line)) {
                bulletItems.push(line.replace(/^-\s+/, "").trim());
                continue;
            }
            flushBullets();
            const isHeading =
                line.length <= 92 &&
                !/[.!?]$/.test(line) &&
                (/^[A-Z0-9][A-Z0-9\s/&:–—-]{5,}$/.test(line) || /^(?:Background|Overview|Key points?|Capabilities|Assessment|Analysis|Impact|Details|Context|What this means)$/i.test(line));
            if (isHeading) {
                markup.push(`<h3>${escapeHtml(line)}</h3>`);
                continue;
            }
            splitIntelWireLongParagraph(line).forEach((paragraph) => {
                markup.push(`<p>${escapeHtml(paragraph)}</p>`);
            });
        }
    }
    flushBullets();
    return markup.join("");
}
function buildIntelWireDetailMediaMarkup(event = {}) {
    const media = getIntelWireItemMedia(event);
    const entries = [
        ...media.images.map((entry, index) => {
            const targetUrl = entry.fullUrl || entry.thumbUrl;
            return `
                <a
                    class="wz-intel-wire-detail__media-card wz-intel-wire-detail__media-card--image"
                    href="${escapeHtml(targetUrl)}"
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label="Open image ${index + 1} in a new tab">
                    <img
                        src="${escapeHtml(entry.thumbUrl || targetUrl)}"
                        ${entry.fullUrl ? `data-fallback-src="${escapeHtml(entry.fullUrl)}"` : ""}
                        alt="${escapeHtml(entry.alt || event.title || `Intel Wire image ${index + 1}`)}"
                        loading="lazy"
                        decoding="async">
                </a>
            `;
        }),
        ...media.videos.map((entry, index) => {
            const title = entry.title || event.title || `Intel Wire video ${index + 1}`;
            if (entry.embedUrl) {
                return `
                    <div class="wz-intel-wire-detail__media-card wz-intel-wire-detail__media-card--video">
                        <iframe
                            src="${escapeHtml(entry.embedUrl)}"
                            title="${escapeHtml(title)}"
                            loading="lazy"
                            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                            referrerpolicy="strict-origin-when-cross-origin"
                            allowfullscreen></iframe>
                    </div>
                `;
            }
            return `
                <div class="wz-intel-wire-detail__media-card wz-intel-wire-detail__media-card--video">
                    <video
                        src="${escapeHtml(entry.videoUrl || "")}"
                        ${entry.thumbUrl ? `poster="${escapeHtml(entry.thumbUrl)}"` : ""}
                        controls
                        playsinline
                        preload="metadata"></video>
                </div>
            `;
        }),
    ];
    if (!entries.length) return "";
    return `
        <section class="wz-intel-wire-detail__media" aria-labelledby="wz-intel-wire-detail-media-title">
            <h3 id="wz-intel-wire-detail-media-title">Media</h3>
            <div class="wz-intel-wire-detail__media-grid">
                ${entries.join("")}
            </div>
        </section>
    `;
}
function ensureIntelWireDetailModal() {
    let modal = document.getElementById("wz-intel-wire-detail-modal");
    if (!modal) {
        modal = document.createElement("div");
        modal.id = "wz-intel-wire-detail-modal";
        modal.className = "wz-modal wz-intel-wire-detail-modal";
        modal.hidden = true;
        modal.setAttribute("role", "dialog");
        modal.setAttribute("aria-modal", "true");
        modal.setAttribute("aria-hidden", "true");
        modal.setAttribute("aria-labelledby", "wz-intel-wire-detail-title");
        modal.setAttribute("aria-describedby", "wz-intel-wire-detail-content");
        document.body.appendChild(modal);
    }
    if (!__intelWireDetailModalBound) {
        __intelWireDetailModalBound = true;
        modal.addEventListener("click", (event) => {
            const closeTarget = event.target?.closest?.("[data-intel-wire-modal-close]");
            if (!closeTarget) return;
            event.preventDefault();
            event.stopPropagation();
            closeIntelWireDetailModal();
        });
        modal.addEventListener("error", (event) => {
            const target = event.target;
            if (!(target instanceof HTMLImageElement)) return;
            const fallbackSrc = String(target.dataset.fallbackSrc || "").trim();
            const currentSrc = String(target.currentSrc || target.src || "").trim();
            if (fallbackSrc && target.dataset.fallbackTried !== "1" && currentSrc !== fallbackSrc) {
                target.dataset.fallbackTried = "1";
                target.src = fallbackSrc;
                return;
            }
            target.closest(".wz-intel-wire-detail__media-card")?.classList.add("is-media-unavailable");
        }, true);
        document.addEventListener("keydown", (event) => {
            if (event.key !== "Escape") return;
            const activeModal = document.getElementById("wz-intel-wire-detail-modal");
            if (!activeModal || activeModal.hidden || !activeModal.classList.contains("is-visible")) return;
            event.preventDefault();
            closeIntelWireDetailModal();
        });
    }
    return modal;
}
function closeIntelWireDetailModal() {
    const modal = document.getElementById("wz-intel-wire-detail-modal");
    if (!modal || modal.hidden) return;
    modal.querySelectorAll("video").forEach((video) => {
        try {
            video.pause();
        } catch { }
    });
    modal.querySelectorAll("iframe").forEach((frame) => {
        try {
            frame.src = "about:blank";
        } catch { }
    });
    modal.classList.remove("is-visible");
    modal.setAttribute("aria-hidden", "true");
    document.body.classList.remove("wz-intel-wire-detail-open");
    const priorTimer = Number(modal.dataset.hideTimer || 0);
    if (priorTimer) window.clearTimeout(priorTimer);
    const timer = window.setTimeout(() => {
        modal.hidden = true;
        modal.innerHTML = "";
        modal.dataset.hideTimer = "";
    }, 220);
    modal.dataset.hideTimer = String(timer);
    const focusTarget = __intelWireDetailModalLastFocusedElement;
    __intelWireDetailModalLastFocusedElement = null;
    focusTarget?.focus?.({ preventScroll: true });
}
function openIntelWireDetailModal(event = {}, trigger = null) {
    const modal = ensureIntelWireDetailModal();
    const priorTimer = Number(modal.dataset.hideTimer || 0);
    if (priorTimer) {
        window.clearTimeout(priorTimer);
        modal.dataset.hideTimer = "";
    }
    const categoryLabel = getPlatformCategoryLabel(event, {
        surface: "intel-wire",
        uppercase: true,
        fallback: "INTEL",
    });
    const categoryClass = getPlatformCategoryClass(event, { surface: "intel-wire" });
    const severityClass = getPlatformSeverityClass(event.severity || "medium");
    const severityLabel = getPlatformSeverityLabel(event.severity || "", "Medium");
    const verificationState = getIntelWireVerificationState(event);
    const location = sanitizeEventPopupText(compactEventPlaceLabel(event), "");
    const fallbackTitle = location
        ? `${toUiLabel(categoryClass, "Activity")} report near ${location}`
        : `${toUiLabel(categoryClass, "Activity")} report`;
    const modalSummary = stripIntelWirePrivateSourceEcho(
        sanitizeIntelWireSummary(event.display_summary || event.summary || event.full_content || event.content || ""),
        event
    );
    const title = repairIntelWireTitle(event.display_title || event.title || "", modalSummary) || fallbackTitle;
    const fullText = getIntelWireFullText(event, title);
    const sourceName = getIntelWirePublicSourceDisplay(event);
    const sourceUrl = getIntelWireSafeSourceUrl(event);
    const occurredAt = String(event.occurred_at || event.published_at || "").trim();
    const confidenceValue = event.confidence_score ?? event.confidence ?? event.metadata?.confidence_score;
    const confidenceText = Number.isFinite(Number(confidenceValue))
        ? `Confidence ${Math.round(Number(confidenceValue))}`
        : "";
    const contentMarkup = buildIntelWireDetailContentMarkup(fullText);
    const mediaMarkup = buildIntelWireDetailMediaMarkup(event);
    const sourceMeta = sourceName
        ? `<span class="wz-intel-wire-detail__source">${escapeHtml(sourceName)}</span>`
        : "";
    modal.innerHTML = `
        <div class="wz-intel-wire-detail__backdrop" data-intel-wire-modal-close aria-hidden="true"></div>
        <div class="wz-modal-box wz-max-modal wz-intel-wire-detail__box" role="document">
            <div class="wz-modal-inner">
                <header class="wz-intel-wire-detail__header">
                    <div class="wz-intel-wire-detail__heading">
                        <p class="wz-intel-wire-detail__eyebrow">Intel Wire</p>
                        <h2 id="wz-intel-wire-detail-title">${escapeHtml(title)}</h2>
                        <div class="wz-intel-wire-detail__meta">
                            <span class="feed-pill feed-pill--${escapeHtml(categoryClass)}" data-category="${escapeHtml(categoryClass)}">${escapeHtml(categoryLabel)}</span>
                            <span class="feed-pill feed-pill--severity feed-pill--severity-${escapeHtml(severityClass)}" data-severity="${escapeHtml(severityClass)}">${escapeHtml(severityLabel)}</span>
                            <span class="feed-pill" data-verification-state="${escapeHtml(verificationState.toLowerCase())}">${escapeHtml(verificationState)}</span>
                            ${occurredAt ? `<time datetime="${escapeHtml(occurredAt)}" data-intel-wire-time="${escapeHtml(occurredAt)}">${escapeHtml(formatIntelWireDisplayTime(occurredAt))}</time>` : ""}
                            ${sourceMeta}
                            ${location && event.location_precision === "REGIONAL" ? `<span>Reported area: ${escapeHtml(location)}</span>` : ""}
                            ${confidenceText ? `<span>${escapeHtml(confidenceText)}</span>` : ""}
                        </div>
                    </div>
                    <div class="wz-close-modal">
                        <button
                            type="button"
                            class="static-icon stratops-ico-close-1 "
                            data-intel-wire-modal-close
                            aria-label="Close full Intel Wire report"
                            title="Close">
                        </button>
                    </div>
                </header>
                <div class="wz-modal-body wz-intel-wire-detail__body">
                    <div id="wz-intel-wire-detail-content" class="wz-intel-wire-detail__content">${contentMarkup}</div>
                    ${location ? `<p class="wz-intel-wire-detail__location"><strong>Location:</strong> ${escapeHtml(location)}</p>` : ""}
                    ${mediaMarkup}
                </div>
                ${sourceUrl ? `
                    <footer class="wz-intel-wire-detail__footer">
                        <span>${sourceName ? `Source: ${escapeHtml(sourceName)}` : "Original source available"}</span>
                        <a class="btn-primary" href="${escapeHtml(sourceUrl)}" target="_blank" rel="noopener noreferrer">
                            <span>Open source</span>
                        </a>
                    </footer>
                ` : ""}
            </div>
        </div>
    `;
    __intelWireDetailModalLastFocusedElement = trigger instanceof HTMLElement ? trigger : document.activeElement;
    mountEventReplayAction(modal.querySelector('.wz-intel-wire-detail__body'), event);
    modal.hidden = false;
    modal.setAttribute("aria-hidden", "false");
    document.body.classList.add("wz-intel-wire-detail-open");
    refreshIntelWireRelativeTimes(modal);
    requestAnimationFrame(() => {
        modal.classList.add("is-visible");
        modal.querySelector(".wz-intel-wire-detail__close")?.focus?.({ preventScroll: true });
    });
}
function syncIntelWireReadFullControl(card, event = {}) {
    if (!card) return;

    const summaryEl = card.querySelector(".wz-feed-summary");
    const button = card.querySelector("[data-intel-wire-read-full]");

    if (!summaryEl || !button) return;

    const summaryText = String(summaryEl.textContent || "").trim();
    const title = repairIntelWireTitle(event.display_title || event.title || "", summaryText);
    const fullText = getIntelWireFullText(event, title);
    const isExpanded = isIntelWireCardExpanded(card);

    const hasLayout = summaryEl.clientHeight > 0;

    const visuallyTrimmed = hasLayout
        ? summaryEl.scrollHeight > summaryEl.clientHeight + 3
        : summaryText.length > 280;

    const hasAdditionalText =
        hasMeaningfulIntelWireAdditionalText(fullText, summaryText);

    const canReadFullText =
        isMeaningfulIntelWireText(fullText) &&
        (
            hasAdditionalText ||
            (!isExpanded && visuallyTrimmed)
        );

    button.hidden = !canReadFullText;
}
function syncVisibleIntelWireReadFullControls() {
    const feed = document.getElementById("live-feed-list");
    if (!feed) return;
    feed.querySelectorAll(".wz-feed-item").forEach((card) => {
        const itemId = String(card.dataset.eventId || "");
        const event = __intelWireRenderedItems.get(itemId);
        if (event) syncIntelWireReadFullControl(card, event);
    });
}
function createIntelWireFeedCard(event = {}, eventId = "", renderSignature = "") {
    const card = document.createElement("article");
    card.className = "timeline-item wz-feed-item";
    card.dataset.eventId = eventId;
    card.dataset.renderSignature = renderSignature || getIntelWireCardRenderSignature(event);
    const categoryLabel = getPlatformCategoryLabel(event, {
        surface: "intel-wire",
        uppercase: true,
        fallback: "INTEL",
    });
    const categoryClass = getPlatformCategoryClass(event, { surface: "intel-wire" });
    const severityClass = getPlatformSeverityClass(event.severity || "medium");
    const severityLabel = getPlatformSeverityLabel(event.severity || "", "Medium");
    const verificationState = getIntelWireVerificationState(event);
    card.dataset.category = categoryClass;
    card.dataset.severity = severityClass;
    const safeUrl = getIntelWireSafeSourceUrl(event);
    const sourceName = getIntelWirePublicSourceDisplay(event);
    const rawSummary = stripIntelWirePrivateSourceEcho(
        sanitizeIntelWireSummary(event.display_summary || event.summary || ""),
        event
    );
    const locationCandidate = sanitizeEventPopupText(
        compactEventPlaceLabel(event),
        ""
    );

    const location = /[A-Za-z0-9]/.test(locationCandidate)
        ? locationCandidate
        : "";
    const fallbackTitle = location
        ? `${toUiLabel(categoryClass, "Activity")} report near ${location}`
        : `${toUiLabel(categoryClass, "Activity")} report`;
    const title = repairIntelWireTitle(event.display_title || event.title || "", rawSummary) || fallbackTitle;
    const summary = stripRepeatedEventTitle(rawSummary, title);
    const sourceMarkup = safeUrl
        ? `<a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(sourceName)}</a>`
        : `${escapeHtml(sourceName)}`;
    const satelliteMarkup = buildIntelWireSatelliteMarkup(event);
    const occurredAt = String(event.occurred_at || event.published_at || "").trim();
    if (satelliteMarkup) card.dataset.satelliteContext = "available";
    card.innerHTML = `
        <div class="timeline-time wz-feed-time">
            <div class="wz-feed-capsule">
                <span class="feed-pill feed-pill--${escapeHtml(categoryClass)}" data-category="${escapeHtml(categoryClass)}">${escapeHtml(categoryLabel)}</span>
                <span class="feed-pill feed-pill--severity feed-pill--severity-${escapeHtml(severityClass)}" data-severity="${escapeHtml(severityClass)}">${escapeHtml(severityLabel)}</span>
                <span class="feed-pill" data-verification-state="${escapeHtml(verificationState.toLowerCase())}">${escapeHtml(verificationState)}</span>
            </div>
            ${occurredAt ? `<time datetime="${escapeHtml(occurredAt)}" data-intel-wire-time="${escapeHtml(occurredAt)}">${escapeHtml(formatIntelWireDisplayTime(occurredAt))}</time>` : ""}
            ${sourceName ? `<small class="wz-feed-source">${sourceMarkup}</small>` : ""}
        </div>
        <div class="timeline-body">
            <strong class="wz-feed-title">${escapeHtml(title)}</strong>
            ${summary ? `
                <p class="wz-feed-summary">${escapeHtml(summary)}</p>
                <button
                    type="button"
                    class="wz-feed-read-full btn-secondary white"
                    data-intel-wire-read-full
                    hidden
                    aria-label="Read the complete Intel Wire report">
                    <span>Read full</span>
                </button>
            ` : ""}
            ${location ? `<small class="wz-feed-location">${escapeHtml(location)}</small>` : ""}
            ${satelliteMarkup}
            <div class="wz-feed-media-panel wz-feed-media-panel--images" data-feed-image-panel hidden></div>
            <div class="wz-feed-media-panel wz-feed-media-panel--videos" data-feed-video-panel hidden></div>
            <div class="wz-feed-actions" data-feed-media-actions hidden></div>
        </div>
    `;
    renderIntelWireMediaCard(card, event, eventId);
    mountEventReplayAction(card, event);
    return card;
}
function rerenderVisibleIntelWireMediaCards() {
    const feed = document.getElementById("live-feed-list");
    if (!feed) return;
    feed.querySelectorAll(".wz-feed-item").forEach((card) => {
        const itemId = String(card?.dataset?.eventId || "");
        const feedItem = __intelWireRenderedItems.get(itemId);
        if (!feedItem) return;
        renderIntelWireMediaCard(card, feedItem, itemId);
    });
}
function renderIntelWireMediaCard(card, event = {}, eventId = "") {
    if (!card) return;
    const actionHost = card.querySelector("[data-feed-media-actions]");
    const imageHost = card.querySelector("[data-feed-image-panel]");
    const videoHost = card.querySelector("[data-feed-video-panel]");
    if (!actionHost || !imageHost || !videoHost) return;
    const media = getIntelWireItemMedia(event);
    const imageCount = media.images.length;
    const videoCount = media.videos.length;
    const totalCount = imageCount + videoCount;
    const stableItemId = String(eventId || card.dataset.eventId || getIntelWireEventDomKey(event)).trim();
    const state = getIntelWireMediaState(stableItemId);
    const isExpanded = isIntelWireCardExpanded(card);
    if (!isIntelWireMediaEnabled() || totalCount <= 0) {
        stopIntelWireCardMedia(card);
        actionHost.hidden = true;
        actionHost.innerHTML = "";
        imageHost.hidden = true;
        imageHost.innerHTML = "";
        videoHost.hidden = true;
        videoHost.innerHTML = "";
        return;
    }

    const revealAll = isExpanded || state.allOpen;
    let renderImages = [];
    let renderVideos = [];
    if (revealAll) {
        renderImages = media.images;
        renderVideos = media.videos;
    } else {
        const imagePreviewCount = Math.min(imageCount, INTEL_WIRE_COLLAPSED_MEDIA_PREVIEW_COUNT);
        const remainingPreviewSlots = Math.max(0, INTEL_WIRE_COLLAPSED_MEDIA_PREVIEW_COUNT - imagePreviewCount);
        renderImages = media.images.slice(0, imagePreviewCount);
        renderVideos = media.videos.slice(0, remainingPreviewSlots);
    }

    const renderedCount = renderImages.length + renderVideos.length;
    const hiddenCount = Math.max(0, totalCount - renderedCount);
    const shouldShowToggle = !isExpanded && (hiddenCount > 0 || state.allOpen);
    actionHost.hidden = !shouldShowToggle;
    actionHost.innerHTML = shouldShowToggle
        ? `
            <button
                type="button"
                class="wz-feed-media-toggle btn-secondary white"
                data-feed-media-toggle="all"
                aria-expanded="${state.allOpen ? "true" : "false"}"
                aria-controls="${escapeHtml(getIntelWireMediaPanelId(stableItemId, "images"))} ${escapeHtml(getIntelWireMediaPanelId(stableItemId, "videos"))}"
                title="${escapeHtml(formatIntelWireMediaToggleLabel(hiddenCount, state.allOpen))}">
                <span>${escapeHtml(formatIntelWireMediaToggleLabel(hiddenCount, state.allOpen))}</span>
            </button>
        `
        : "";

    if (renderImages.length) {
        imageHost.hidden = false;
        imageHost.id = getIntelWireMediaPanelId(stableItemId, "images");
        imageHost.className = `wz-feed-media-panel wz-feed-media-panel--images${revealAll ? " is-open" : ""}`;
        imageHost.innerHTML = buildIntelWireImagePanelMarkup(event, renderImages, { expanded: isExpanded });
    } else {
        imageHost.hidden = true;
        imageHost.className = "wz-feed-media-panel wz-feed-media-panel--images";
        imageHost.innerHTML = "";
    }

    if (renderVideos.length) {
        videoHost.hidden = false;
        videoHost.id = getIntelWireMediaPanelId(stableItemId, "videos");
        videoHost.className = `wz-feed-media-panel wz-feed-media-panel--videos${revealAll ? " is-open" : ""}`;
        videoHost.innerHTML = buildIntelWireVideoPanelMarkup(event, renderVideos, state, { expanded: isExpanded });
    } else {
        stopIntelWireCardMedia(videoHost);
        videoHost.hidden = true;
        videoHost.className = "wz-feed-media-panel wz-feed-media-panel--videos";
        videoHost.innerHTML = "";
    }
}
function clampNumber(value, min, max) {
    return Math.max(min, Math.min(max, value));
}
function positionExpandedFeedPanel(feedPanel) {
    if (!feedPanel) return;
    if (!feedPanel.classList.contains("is-feed-expanded")) {
        feedPanel.style.removeProperty("width");
        return;
    }
    const parent = feedPanel.offsetParent || feedPanel.parentElement;
    const parentRect = parent?.getBoundingClientRect?.() || { left: 0, width: window.innerWidth || 0 };
    const parentWidth = parent?.clientWidth || parentRect.width || window.innerWidth || 0;
    const viewportWidth = document.documentElement?.clientWidth || window.innerWidth || parentWidth;
    const viewportPad = Math.min(FEED_EXPAND_VIEWPORT_PAD, Math.max(8, viewportWidth * 0.03));
    const availableWidth = Math.max(280, Math.min(parentWidth, viewportWidth) - (viewportPad * 2));
    const preferredWidth = Math.min(
        availableWidth,
        Math.max(feedPanel.offsetWidth || 0, Math.min(viewportWidth * 0.7, FEED_EXPAND_MAX_WIDTH))
    );
    const rect = feedPanel.getBoundingClientRect();
    const leftInParent = rect.left - parentRect.left;
    const rightInParent = rect.right - parentRect.left;
    const centerX = rect.left + (rect.width / 2);
    const minLeft = viewportPad;
    const maxLeft = Math.max(minLeft, parentWidth - preferredWidth - viewportPad);
    const preferredLeft = centerX > viewportWidth / 2
        ? rightInParent - preferredWidth
        : leftInParent;
    const nextLeft = clampNumber(preferredLeft, minLeft, maxLeft);
    feedPanel.style.left = `${nextLeft}px`;
    feedPanel.style.right = "auto";
    feedPanel.style.width = `${preferredWidth}px`;
}
function runFeedPanelAction(action) {
    requestAnimationFrame(() => {
        action?.();
    });
}
function bindIntelWirePanelLifecycle() {
    const feedPanel = document.querySelector('[data-widget-id="feed"]');
    if (!feedPanel || __intelWirePanelObserver) return;
    __intelWirePanelActive = isIntelWirePanelActive();
    __intelWirePanelObserver = new MutationObserver(() => {
        const isActive = isIntelWirePanelActive();
        if (isActive === __intelWirePanelActive) return;
        __intelWirePanelActive = isActive;
        if (!isActive) {
            feedPanel.querySelectorAll(".wz-feed-item").forEach((card) => stopIntelWireCardMedia(card));
            return;
        }
        refreshIntelWireRelativeTimes(document.getElementById("live-feed-list"));
        if (__intelWireRenderPending || !feedPanel.querySelector(".wz-feed-item")) {
            __lastFeedSignature = null;
            requestAnimationFrame(renderCurrentIntelWireView);
        }
    });
    __intelWirePanelObserver.observe(feedPanel, { attributes: true, attributeFilter: ["class"] });
}
function syncIntelWireFilterControls(viewModel = buildIntelWireViewModel()) {
    const countrySelect = document.getElementById("wz-feed-filter-country");
    const timeSelect = document.getElementById("wz-feed-filter-time");
    if (countrySelect) {
        const options = Array.isArray(viewModel.countryOptions) ? [...viewModel.countryOptions] : [];
        if (__intelWireCountryFilter !== "all" && !options.some(option => option.value === __intelWireCountryFilter)) {
            const current = [...countrySelect.options].find(option => option.value === __intelWireCountryFilter);
            options.push({ value: __intelWireCountryFilter, label: current?.textContent || __intelWireCountryFilter });
        }
        const optionKey = options.map((option) => `${option.value}:${option.label}`).join("|");
        if (countrySelect.dataset.optionKey !== optionKey) {
            countrySelect.innerHTML = "";
            const allOption = document.createElement("option");
            allOption.value = "all";
            allOption.textContent = "All Countries";
            countrySelect.appendChild(allOption);
            options.forEach((option) => {
                const node = document.createElement("option");
                node.value = option.value;
                node.textContent = option.label;
                countrySelect.appendChild(node);
            });
            countrySelect.dataset.optionKey = optionKey;
        }
        const allowedValues = new Set(["all", ...options.map((option) => option.value)]);
        if (!allowedValues.has(__intelWireCountryFilter)) {
            __intelWireCountryFilter = "all";
        }
        countrySelect.value = __intelWireCountryFilter;
    }
    if (timeSelect) {
        timeSelect.value = __intelWireTimeFilter || "all";
    }
}
function bindFeedControls() {
    if (__feedControlsBound) return;
    __feedControlsBound = true;
    bindIntelWirePanelLifecycle();
    startIntelWireRelativeTimeLoop();
    const loadMoreBtn = document.getElementById("live-feed-load-more");
    const expandBtn = document.getElementById("wz-feed-expand");
    const feedPanel = document.querySelector('[data-widget-id="feed"]');
    const feedList = document.getElementById("live-feed-list");
    loadMoreBtn?.addEventListener("click", () => {
        runFeedPanelAction(() => {
            __feedVisibleCount += FEED_LOAD_MORE_COUNT;
            renderFeed(__intelWireLastViewModel || buildIntelWireViewModel());
        });
    });
    expandBtn?.addEventListener("click", () => {
        const expanded = !feedPanel?.classList.contains("is-feed-expanded");
        feedPanel?.classList.toggle("is-feed-expanded", expanded);
        positionExpandedFeedPanel(feedPanel);
        expandBtn.setAttribute("aria-pressed", String(expanded));
        expandBtn.setAttribute("aria-label", expanded ? "Shrink intel wire widget" : "Expand intel wire widget");
        expandBtn.title = expanded ? "Shrink widget" : "Expand widget";
        requestAnimationFrame(() => {
            rerenderVisibleIntelWireMediaCards();
            syncVisibleIntelWireReadFullControls();
        });
    });
    window.addEventListener("resize", () => {
        if (feedPanel?.classList.contains("is-feed-expanded")) {
            requestAnimationFrame(() => positionExpandedFeedPanel(feedPanel));
        }
        requestAnimationFrame(() => syncVisibleIntelWireReadFullControls());
    }, { passive: true });
    if (!__intelWireFilterControlsBound) {
        __intelWireFilterControlsBound = true;
        const countrySelect = document.getElementById("wz-feed-filter-country");
        const timeSelect = document.getElementById("wz-feed-filter-time");
        countrySelect?.addEventListener("change", (event) => {
            const nextValue = String(event.target?.value || "all").toLowerCase();
            if (nextValue === __intelWireCountryFilter) return;
            runFeedPanelAction(() => {
                __intelWireCountryFilter = nextValue;
                __lastFeedSignature = null;
                __feedVisibleCount = FEED_INITIAL_VISIBLE_COUNT;
                renderFeed(buildIntelWireViewModel(__intelWireLastViewModel?.baseEvents));
            });
        });
        timeSelect?.addEventListener("change", (event) => {
            const nextValue = String(event.target?.value || "all").toLowerCase();
            if (nextValue === __intelWireTimeFilter) return;
            runFeedPanelAction(() => {
                __intelWireTimeFilter = nextValue;
                __lastFeedSignature = null;
                __feedVisibleCount = FEED_INITIAL_VISIBLE_COUNT;
                renderFeed(buildIntelWireViewModel(__intelWireLastViewModel?.baseEvents));
            });
        });
    }
    if (!__intelWireMediaControlsBound && feedList) {
        __intelWireMediaControlsBound = true;
        feedList.addEventListener("click", (event) => {
            const readFullBtn = event.target?.closest?.("[data-intel-wire-read-full]");
            if (readFullBtn) {
                event.preventDefault();
                event.stopPropagation();
                const card = readFullBtn.closest(".wz-feed-item");
                const itemId = String(card?.dataset?.eventId || "");
                const feedItem = __intelWireRenderedItems.get(itemId);
                if (!card || !feedItem) return;
                openIntelWireDetailModal(feedItem, readFullBtn);
                return;
            }
            const toggleBtn = event.target?.closest?.("[data-feed-media-toggle]");
            if (toggleBtn) {
                event.preventDefault();
                event.stopPropagation();
                const card = toggleBtn.closest(".wz-feed-item");
                const itemId = String(card?.dataset?.eventId || "");
                const feedItem = __intelWireRenderedItems.get(itemId);
                if (!card || !feedItem) return;
                const state = getIntelWireMediaState(itemId);
                state.allOpen = !state.allOpen;
                state.imagesOpen = state.allOpen;
                state.videosOpen = state.allOpen;
                if (!state.allOpen) state.activeVideoIndex = -1;
                renderIntelWireMediaCard(card, feedItem, itemId);
                return;
            }
            const playBtn = event.target?.closest?.("[data-feed-video-play]");
            if (playBtn) {
                event.preventDefault();
                event.stopPropagation();
                const card = playBtn.closest(".wz-feed-item");
                const itemId = String(card?.dataset?.eventId || "");
                const feedItem = __intelWireRenderedItems.get(itemId);
                if (!card || !feedItem) return;
                const state = getIntelWireMediaState(itemId);
                state.activeVideoIndex = Math.max(0, Number(playBtn.getAttribute("data-feed-video-play")) || 0);
                renderIntelWireMediaCard(card, feedItem, itemId);
                const player = card.querySelector(".wz-feed-video-player");
                if (player) {
                    player.play?.().catch?.(() => { });
                }
                return;
            }
        });
        feedList.addEventListener("error", (event) => {
            const target = event.target;
            if (target instanceof HTMLImageElement) {
                const fallbackSrc = String(target.dataset.fallbackSrc || "").trim();
                const currentSrc = String(target.currentSrc || target.src || "").trim();
                if (fallbackSrc && target.dataset.fallbackTried !== "1" && currentSrc !== fallbackSrc) {
                    target.dataset.fallbackTried = "1";
                    target.src = fallbackSrc;
                    return;
                }
                const card = target.closest(".wz-feed-media-card, .wz-feed-video-card");
                if (card) card.classList.add("is-media-unavailable");
            }
            if (target instanceof HTMLVideoElement) {
                const card = target.closest(".wz-feed-video-card");
                if (card) card.classList.add("is-media-unavailable");
            }
        }, true);
    }
}
function renderFeed(viewModelOrEvents) {
    const feed = document.getElementById("live-feed-list");
    if (!feed) return;
    bindFeedControls();
    const viewModel = Array.isArray(viewModelOrEvents)
        ? {
            baseEvents: viewModelOrEvents,
            filteredEvents: viewModelOrEvents,
            countryOptions: getIntelWireCountryFilterOptions(viewModelOrEvents),
            total: viewModelOrEvents.length,
            filteredTotal: viewModelOrEvents.length,
            hasActiveFilters: hasActiveIntelWireFilters(),
        }
        : (viewModelOrEvents || buildIntelWireViewModel());
    __intelWireLastViewModel = viewModel;
    syncIntelWireFilterControls(viewModel);
    const seenIds = new Set();
    const allRows = (Array.isArray(viewModel.filteredEvents) ? viewModel.filteredEvents : []).filter((event, index) => {
        const id = getIntelWireEventDomKey(event, index);
        if (seenIds.has(id)) return false;
        seenIds.add(id);
        return true;
    });
    const totalRows = Math.max(0, Number(viewModel.total) || 0);
    const filteredTotal = allRows.length;
    const dataSignature = `${makeEventSignature(allRows)}|country:${__intelWireCountryFilter}|time:${__intelWireTimeFilter}`;
    if (dataSignature !== __lastFeedDataSignature) {
        __lastFeedDataSignature = dataSignature;
    }
    const filterKey = `${__intelWireCountryFilter}|${__intelWireTimeFilter}`;
    if (feed.dataset.filterKey === filterKey) {
        // Keep already loaded articles beneath new arrivals, not just a fixed slice.
        const loaded = new Set(__intelWireRenderedItems.keys());
        allRows.forEach((event, index) => {
            if (loaded.has(getIntelWireEventDomKey(event, index))) __feedVisibleCount = Math.max(__feedVisibleCount, index + 1);
        });
    }
    feed.dataset.filterKey = filterKey;
    __intelWireRenderedItems = new Map();
    const rows = allRows.slice(0, __feedVisibleCount);
    const countEl = document.getElementById("live-feed-count");
    const loadMoreBtn = document.getElementById("live-feed-load-more");
    if (!allRows.length) {
        feed.querySelectorAll(".wz-feed-item").forEach((card) => {
            stopIntelWireCardMedia(card);
            card.remove();
        });
        let emptyState = feed.querySelector(".feed-empty");
        if (!emptyState) {
            emptyState = document.createElement("div");
            emptyState.className = "feed-empty";
            feed.appendChild(emptyState);
        }
        emptyState.textContent = viewModel.hasActiveFilters
            ? "No intel items match current filters."
            : "No news feed items available yet.";
        if (countEl) {
            countEl.textContent = viewModel.hasActiveFilters
                ? `0 / ${filteredTotal} filtered / ${totalRows} intel items`
                : "0 intel items";
        }
        if (loadMoreBtn) loadMoreBtn.hidden = true;
        return;
    }
    feed.querySelector(".feed-empty")?.remove();
    const existingCards = [...feed.querySelectorAll(":scope > .wz-feed-item")];
    const feedTop = feed.getBoundingClientRect().top;
    const anchor = feed.scrollTop > 0
        ? existingCards.find(card => card.getBoundingClientRect().bottom > feedTop) : null;
    const anchorTop = anchor?.getBoundingClientRect().top;
    const existingCardMap = new Map(existingCards.map((card) => [String(card.dataset.eventId || ""), card]));
    const visibleIds = new Set();
    const cardsInOrder = [];
    const cardsNeedingLayoutSync = [];
    rows.forEach((event, index) => {
        const eventId = getIntelWireEventDomKey(event, index);
        const nextSignature = getIntelWireCardRenderSignature(event);
        visibleIds.add(eventId);
        __intelWireRenderedItems.set(eventId, event);
        let card = existingCardMap.get(eventId) || null;
        if (!card || card.dataset.renderSignature !== nextSignature) {
            const replacement = createIntelWireFeedCard(event, eventId, nextSignature);
            if (card) {
                stopIntelWireCardMedia(card);
                card.replaceWith(replacement);
            }
            card = replacement;
            cardsNeedingLayoutSync.push(card);
        }
        cardsInOrder.push(card);
    });
    existingCards.forEach((card) => {
        const eventId = String(card.dataset.eventId || "");
        if (visibleIds.has(eventId)) return;
        stopIntelWireCardMedia(card);
        card.remove();
    });
    let previousCard = null;
    cardsInOrder.forEach((card) => {
        const expectedNode = previousCard
            ? previousCard.nextElementSibling
            : feed.querySelector(":scope > .wz-feed-item");
        if (card !== expectedNode) {
            feed.insertBefore(card, expectedNode || null);
        }
        previousCard = card;
    });
    const restoredAnchor = anchor && cardsInOrder.find(card => card.dataset.eventId === anchor.dataset.eventId);
    if (restoredAnchor) {
        const offset = restoredAnchor.getBoundingClientRect().top - anchorTop;
        feed.scrollTop += offset;
    }
    const shown = rows.length;
    const remaining = Math.max(0, filteredTotal - shown);
    if (countEl) {
        countEl.textContent = viewModel.hasActiveFilters
            ? `${shown} / ${filteredTotal} filtered / ${totalRows} intel items`
            : `${shown} / ${filteredTotal} intel items`;
    }
    if (loadMoreBtn) {
        loadMoreBtn.hidden = remaining <= 0;
        let icon = loadMoreBtn.querySelector(":scope > span");
        if (!icon) {
            icon = document.createElement("span");
            loadMoreBtn.prepend(icon);
        }
        let labelNode = icon.nextSibling;
        if (!labelNode || labelNode.nodeType !== Node.TEXT_NODE || labelNode !== loadMoreBtn.lastChild) {
            while (icon.nextSibling) icon.nextSibling.remove();
            labelNode = document.createTextNode("");
            icon.after(labelNode);
        }
        labelNode.textContent = remaining > 0
            ? `Load ${Math.min(FEED_LOAD_MORE_COUNT, remaining)} more`
            : "All loaded";
    }
    requestAnimationFrame(() => {
        refreshIntelWireRelativeTimes(feed);
        cardsNeedingLayoutSync.forEach((card) => {
            const itemId = String(card.dataset.eventId || "");
            const event = __intelWireRenderedItems.get(itemId);
            if (event) syncIntelWireReadFullControl(card, event);
        });
    });
}
function renderStrikeCounters(events) {
    const strikes = events.filter((event) => event.category === "strike");
    const mapped = strikes.filter((e) => Number.isFinite(e.lat) && Number.isFinite(e.lon)).length;
    const unknown = !events.length && __regionalEventFeed.state !== "ready";
    const topSides = countBy(events, (e) => e.actor_side || "unknown")
        .filter(([name]) => name !== "unknown")
        .slice(0, 2);
    const primaryActor = topSides[0] ? `${topSides[0][0]} (${topSides[0][1]})` : "--";
    const secondaryActor = topSides[1] ? `${topSides[1][0]} (${topSides[1][1]})` : "--";
    setText("stat-total", unknown ? "—" : strikes.length);
    setText("stat-mapped", unknown ? "—" : mapped);
    setText("analytics-total", events.length);
    setText("analytics-iran", primaryActor);
    setText("analytics-usisr", secondaryActor);
    const latest = events[0]?.occurred_at ? new Date(events[0].occurred_at) : null;
    const oldest = events[events.length - 1]?.occurred_at ? new Date(events[events.length - 1].occurred_at) : null;
    const range = latest && oldest
        ? `${String(oldest.getMonth() + 1).padStart(2, "0")}-${String(oldest.getDate()).padStart(2, "0")} → ${String(latest.getMonth() + 1).padStart(2, "0")}-${String(latest.getDate()).padStart(2, "0")}`
        : "--";
    setText("analytics-range", range);
}
function statusPriority(status) {
    switch (String(status || "").toLowerCase()) {
        case "closed":
        case "critical":
            return 4;
        case "restricted":
        case "high":
            return 3;
        case "elevated":
            return 2;
        case "normal":
            return 1;
        default:
            return 0;
    }
}
let __countryStatusClassifier=null;
let __statusAssessmentExpiryTimer=0, __statusAssessmentExpiryAt=Infinity;
function scheduleStatusAssessmentExpiry(at) {
    if (!Number.isFinite(at) || at <= Date.now() || at >= __statusAssessmentExpiryAt) return;
    if (__statusAssessmentExpiryTimer) clearTimeout(__statusAssessmentExpiryTimer);
    __statusAssessmentExpiryAt=at;
    __statusAssessmentExpiryTimer=setTimeout(()=>{
        __statusAssessmentExpiryTimer=0;__statusAssessmentExpiryAt=Infinity;
        __lastStatusWidgetSignature=null;
        if(isLayerEnabled('cyber')||isLayerEnabled('airspace'))debouncedRenderUI(__eventsCache);
    },Math.min(2147483647,Math.max(1,at-Date.now()+1)));
}
function classifyCountryIntelligence(country,domain) {
    __countryStatusClassifier ||= createCountryStatusClassifier(value=>normalizeCountryName(countryNameFromCode(value)||value));
    const assessment=__countryStatusClassifier(__statusFeedItemsCache,country,domain,Date.now());
    scheduleStatusAssessmentExpiry(assessment.nextEvaluationAt);
    return assessment;
}
function rankCountryRows(events, type, max = 10) {
    const scopedEvents = Array.isArray(events) ? events : [];
    const statusEvents = getStatusScopedEvents(scopedEvents, type);
    const regionId = getActiveRegion?.()?.id || "global";
    const regionalCountries = regionId === "global" ? [...new Set(Object.values(REGION_COUNTRY_HINTS).flat())] : (REGION_COUNTRY_HINTS[regionId] || []);
    const regionalCountrySet=new Set(regionalCountries.map(normalizeCountryName));
    const reportsByCountry = new Map();
    for (const item of __statusFeedItemsCache) {
        if (item.domain !== type || !item.country || item.kind === 'vulnerability' || !isCurrentStatusReport(item,type)) continue;
        const country = normalizeCountryName(countryNameFromCode(item.country) || item.country);
        if(regionalCountrySet.size&&!regionalCountrySet.has(country))continue;
        const stale = item.stale || Date.now() - Date.parse(item.fetched_at || '') >= (type === 'airspace' ? 3600000 : 86400000);
        if (!reportsByCountry.has(country) || !stale) reportsByCountry.set(country, stale ? 'Stale' : 'Reports');
    }
    const countryCandidates = [...new Set([
        ...regionalCountries,
        ...deriveFocusCountries(scopedEvents, Math.max(max, 24)),
        ...statusEvents.map((event) => getEventResolvedCountry(event)),
        ...reportsByCountry.keys(),
    ].map(normalizeCountryName).filter(Boolean))];
    const rows = countryCandidates
        .map((country) => {
            const canonical = normalizeCountryName(country);
            const assessment = classifyCountryIntelligence(canonical, type);
            const status = assessment.status;
            const relatedCount = getCountryMatchCount(statusEvents, canonical);
            return {
                label: canonical,
                status,
                relatedCount,
                priority: assessment.priority,
                assessment,
                reportCount: assessment.reportCount,
                evidenceLabel: reportsByCountry.get(canonical) || (__statusFeedLoading ? 'Loading' : __statusFeedUnavailable ? 'Unavailable' : ''),
            };
        })
        .filter((row) => regionalCountries.length > 0 || row.priority > 0 || row.relatedCount > 0 || reportsByCountry.has(row.label))
        .sort((a, b) => {
            if (b.priority !== a.priority) return b.priority - a.priority;
            if (b.relatedCount !== a.relatedCount) return b.relatedCount - a.relatedCount;
            return a.label.localeCompare(b.label);
        });
    return regionalCountries.length ? rows : rows.slice(0, max);
}
function isCurrentStatusReport(item,domain){
    if(item.kind==='published_notice')return ['active','upcoming','unknown'].includes(item.notice_status)&&Date.now()-Date.parse(item.fetched_at || '')<=86400000;
    if(domain==='airspace'&&item.kind==='aviation_advisory'&&item.evidence?.authoritative===true&&Date.parse(item.evidence.effective_until)>Date.now())return Number.isFinite(Date.parse(item.published_at))&&Date.parse(item.published_at)<=Date.now()+300000;
    const age=Date.now()-Date.parse(item.published_at || '');
    return Number.isFinite(age)&&age>=-300000&&age<=(item.kind==='vulnerability'?30:domain==='airspace'?1:7)*86400000;
}
function renderStatusFeedRows(container, domain, summaryMarkup = null) {
    const region = getActiveRegion?.();
    const whitelist = getRegionCountryWhitelist(region?.id);
    const items = __statusFeedItemsCache.filter(item => {
        if (item.domain !== domain) return false;
        if(!isCurrentStatusReport(item,domain))return false;
        // Global vulnerability guidance has no incident country; label it as such.
        if (!item.country) return domain === "cyber";
        return !region || region.id === "global" || whitelist.has(normalizeCountryName(countryNameFromCode(item.country) || item.country));
    }).slice(0, 6);
    // A country-only view must also replace reports that have expired/disappeared.
    const markup = items.map(item => {
        const stale = item.stale || Date.now() - Date.parse(item.fetched_at || "") >= (domain === "airspace" ? 3600000 : 86400000);
        const label = stale ? "Stale" : item.kind === "vulnerability" ? "Vulnerability advisory" : item.kind === 'threat_intelligence' ? 'Threat report' : item.status === "restricted" ? "Airport restriction" : item.status === "advisory" ? "Advisory" : "Reported";
        let link = "";
        try { const url = new URL(item.source_url); if (["https:", "http:"].includes(url.protocol)) link = url.href; } catch { /* Invalid public URL is not linked. */ }
        const attribution = `${item.source_name} | ${item.published_at} | ${item.coverage}${stale ? ` | Last retrieved ${item.fetched_at}` : ""}`;
        {
            const published = new Date(item.published_at || "");
            const formatter = renderStatusFeedRows.dateFormatter ||= new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" });
            const publishedText = Number.isFinite(published.getTime())
                ? formatter.format(published)
                : "Date unavailable";
            const summary = String(item.summary || "").trim();
            return `<article class="wz-status-report" title="${escapeHtml(attribution)}">
                <details>
                    <summary>
                        <span class="wz-status-report__head"><strong>${domain === "cyber" ? '<img class="wz-cyber-status-icon" src="/assets/images/markers/cyber-status.svg" alt="" /> ' : ""}${escapeHtml(item.title)}</strong><span class="status-pill status-pill--${stale ? "unknown" : "elevated"}">${escapeHtml(label)}</span></span>
                        ${domain === "cyber" ? `<span class="wz-cyber-status-caption">${escapeHtml(item.country ? countryNameFromCode(item.country) || item.country : "Global advisory")} · ${escapeHtml(label)}</span>` : ""}
                        ${summary ? `<span class="wz-status-report__preview">${escapeHtml(summary)}</span>` : ""}
                        <span class="wz-status-report__meta"><span>${escapeHtml(item.source_name || "Source unavailable")}</span><time datetime="${escapeHtml(item.published_at || "")}">${escapeHtml(publishedText)}</time></span>
                    </summary>
                    ${summary ? `<p class="wz-status-report__full">${escapeHtml(summary)}</p>` : ""}
                    ${link ? `<a class="wz-status-report__source" href="${escapeHtml(link)}" target="_blank" rel="noopener noreferrer">Open original source</a>` : ""}
                </details>
            </article>`;
        }
    }).join("");
    const reports = items.length ? `<div class="wz-status-details display-none" aria-label="Source reports">${markup}</div>` : "";
    if (summaryMarkup !== null) {
        const next = summaryMarkup + reports;
        // Keep expanded disclosures, scroll position and DOM when telemetry did not change these widgets.
        if (container.__wzStatusMarkup !== next || !container.firstElementChild) {
            container.innerHTML = next;
            container.__wzStatusMarkup = next;
        }
    } else if (reports) container.insertAdjacentHTML("beforeend", reports);
    return items.length > 0;
}
function renderCyberStatus(events) {
    const container = document.getElementById("cyber-status-list");
    if (!container) return;
    installCountryStatusTooltip(container);
    const enabled = isLayerEnabled("cyber");
    container.hidden = !enabled;
    container.setAttribute("aria-hidden", enabled ? "false" : "true");
    if (!enabled) {
        container.replaceChildren();
        return;
    }
    const rows = rankCountryRows(events, "cyber", 8);
    if (!rows.length) {
        container.replaceChildren();
        if (renderStatusFeedRows(container, "cyber")) return;
        container.innerHTML = '<div class="status-row"><span>Insufficient regional cyber monitoring coverage</span><strong class="status-pill status-pill--limited_data">LIMITED DATA</strong></div>';
        return;
    }
    const markup = rows.map((row) => {
        const status = String(row.status || "unknown").toLowerCase();
        const label = status.replace(/_/g,' ').toUpperCase();
        const explanation = countryStatusTooltip(row.assessment,__statusFeedUnavailable?'unavailable':__statusFeedLoading?'loading':'available')
            + (__statusFeedPartial ? " Status feed coverage is partial." : "");
        return `
            <div class="status-row">
                <span>${escapeHtml(row.label)}</span>
                <strong class="status-pill status-pill--${status}" tabindex="0" data-country-status-tooltip="${escapeHtml(explanation)}" data-report-count="${row.reportCount || 0}">${label}</strong>
            </div>
        `;
    }).join("");
    renderStatusFeedRows(container, "cyber", `<div class="wz-status-summary" aria-label="Country status">${markup}</div>`);
}
function renderAirspaceStatus(events) {
    const container = document.getElementById("airspace-status-list");
    if (!container) return;
    installCountryStatusTooltip(container);
    const enabled = isLayerEnabled("airspace");
    container.hidden = !enabled;
    container.setAttribute("aria-hidden", enabled ? "false" : "true");
    if (!enabled) {
        container.replaceChildren();
        return;
    }
    const rows = rankCountryRows(events, "airspace", 10);
    if (!rows.length) {
        container.replaceChildren();
        if (renderStatusFeedRows(container, "airspace")) return;
        container.innerHTML = '<div class="status-row"><span>Insufficient current regional aviation evidence</span><strong class="status-pill status-pill--limited_data">LIMITED DATA</strong></div>';
        return;
    }
    const markup = rows.map((row) => {
        const status = String(row.status || "unknown").toLowerCase();
        const label = status.replace(/_/g,' ').toUpperCase();
        const explanation = countryStatusTooltip(row.assessment,__statusFeedUnavailable?'unavailable':__statusFeedLoading?'loading':'available')
            + (__statusFeedPartial ? " Status feed coverage is partial." : "");
        return `
            <div class="status-row">
                <span>${escapeHtml(row.label)}</span>
                <strong class="status-pill status-pill--${status}" tabindex="0" data-country-status-tooltip="${escapeHtml(explanation)}" data-report-count="${row.reportCount || 0}">${label}</strong>
            </div>
        `;
    }).join("");
    renderStatusFeedRows(container, "airspace", `<div class="wz-status-summary" aria-label="Country status">${markup}</div>`);
}
function renderEscalation(events, region) {
    // Report history belongs to the map activity summary, not the live alert score.
    events = events.filter((event) => !isReportedConflictMapEvent(event));
    const critical = events.filter((e) => e.severity === "critical").length;
    const high = events.filter((e) => e.severity === "high").length;
    const alerts = events.filter((e) => e.category === "alert").length;
    const strikes = events.filter((e) => e.category === "strike").length;
    const military = events.filter((e) => e.category === "military").length;
    const recon = events.filter((e) => e.category === "recon").length;
    const closedAirspace = events.filter((e) => e.airspace_status === "closed").length;
    const rawScore =
        critical * 12 +
        high * 6 +
        alerts * 5 +
        strikes * 4 +
        military * 3 +
        recon * 2 +
        closedAirspace * 8;
    const score = Math.min(200, rawScore);
    const incomplete = __regionalEventFeed.state !== "ready";
    let label = score === 0 ? "No scored activity" : "Moderate";
    if (score >= 160) label = "Extreme";
    else if (score >= 120) label = "Critical";
    else if (score >= 80) label = "High";
    else if (score >= 45) label = "Elevated";
    const insufficient = score === 0 && (incomplete || !events.length);
    setText("escalation-score", insufficient ? "—" : score);
    setText("escalation-label", insufficient ? getRegionalEventFeedMessage() || "Limited intelligence coverage" : label);
    updateDefcon(insufficient ? null : score);
    const list = document.getElementById("escalation-breakdown");
    if (!list) return;
    const scope = region?.id === "global" ? "Global summary" : region?.label;
    if (insufficient && events.length === 0) {
        list.textContent = scope || "";
        return;
    }
    list.innerHTML = `
        <li>${critical} critical incidents</li>
        <li>${high} high severity incidents</li>
        <li>${alerts} active alerts / sirens</li>
        <li>${closedAirspace} airspace closures</li>
        <li>${events.length} total incidents in window</li>
    `;
    if (scope || incomplete) {
        const status = document.createElement("li");
        status.textContent = [scope, getRegionalEventFeedMessage()].filter(Boolean).join(" · ");
        list.prepend(status);
    }
}
function getLensLabel(lens) {
    switch (lens) {
        case "flashpoint": return "Global Flashpoints";
        case "standoff": return "Long-Standing Standoffs";
        case "all": return "All Events";
        default: return "Current Ongoing Conflicts";
    }
}
function renderSummary(events) {
    const p = document.getElementById("executive-summary");
    const meta = document.getElementById("intel-meta-line");
    if (!p || !meta) return;
    const region = getActiveRegion?.();
    const lens = getActiveLens?.() || "live";
    const lensLabel = lens === "flashpoint" && region?.id !== "global" ? "Flashpoints" : getLensLabel(lens);
    const regionLabel = region?.label || "Global View";
    const availability = getRegionalEventFeedMessage();
    meta.textContent = `Generated: ${new Date().toLocaleString()} | Lens: ${lensLabel} | Region: ${regionLabel} | Incidents analyzed: ${events.length || (availability ? "—" : 0)}`;
    if (!events.length) {
        p.textContent = availability || "No eligible mapped reports in the loaded data. Historical coverage may be incomplete.";
        return;
    }
    const topTheaters = deriveFocusTheaters(events, lens, 3)
        .map(t => t.label)
        .join(", ");
    const topWeapons = countBy(events, "weapon_type")
        .filter(([name]) => name && name !== "unknown")
        .slice(0, 3)
        .map(([name]) => name)
        .join(", ");
    const criticalCount = events.filter((e) => String(e.severity || "").toLowerCase() === "critical").length;
    const highCount = events.filter((e) => String(e.severity || "").toLowerCase() === "high").length;
    const alertCount = events.filter((e) => String(e.category || "").toLowerCase() === "alert").length;
    const strikeCount = events.filter((e) => String(e.category || "").toLowerCase() === "strike").length;
    p.textContent = [
        availability,
        `${events.length} mapped incidents in ${regionLabel}, including ${strikeCount} strike reports and ${alertCount} alerts. ${criticalCount} critical and ${highCount} high-severity records.`,
        topTheaters && `Theaters: ${topTheaters}.`,
        topWeapons && `Reported weapon categories: ${topWeapons}.`,
    ].filter(Boolean).join(" ");
}
function renderTimeline(events) {
    const wrap = document.getElementById("timeline-list");
    if (!wrap) return;
    const items = events.slice(0, 15).map((event) => {
        const summary = sanitizeEventPopupText(event.summary || "");
        const place = compactEventPlaceLabel(event);
        return `
        <div class="timeline-item">
            <div class="timeline-time">${formatTime(event.occurred_at)}</div>
            <div class="timeline-body">
                <strong>${escapeHtml(sanitizeEventPopupText(event.title || "", "Activity report") || "Activity report")}</strong>
                ${summary ? `<p>${escapeHtml(summary)}</p>` : ""}
                ${place ? `<small>[${escapeHtml(place)}]</small>` : ""}
            </div>
        </div>
    `;
    }).join("");
    wrap.innerHTML = items || '<div class="feed-empty">No timeline items.</div>';
}
function renderBars(targetId, rows) {
    const el = document.getElementById(targetId);
    if (!el) return;
    el.innerHTML = rows.map(([label, value]) => `
        <div class="bar-row">
            <span>${label}</span>
            <div class="bar-track"><i style="width:${Math.max(2, value)}%"></i></div>
            <strong>${value}</strong>
        </div>
    `).join("");
}
function renderAnalytics(events) {
    const side = countBy(events, "actor_side");
    const weapons = countBy(events, "weapon_type").slice(0, 12);
    const targets = countBy(events, "target_type").slice(0, 12);
    const sideWrap = document.getElementById("analytics-side-breakdown");
    if (sideWrap) {
        sideWrap.innerHTML = side.map(([label, value]) => `
            <div class="ring-stat-card">
                <strong>${value}</strong>
                <span>${label}</span>
            </div>
        `).join("");
    }
    renderBars("analytics-weapons", weapons);
    renderBars("analytics-targets", targets);
}
function renderRecon(events) {
    const regionGrid = document.getElementById("recon-region-grid");
    const alertList = document.getElementById("recon-alert-list");
    const correlationList = document.getElementById("recon-correlation-list");
    const banner = document.getElementById("recon-closure-banner");
    if (banner) {
        const closedCount = events.filter((e) => String(e.airspace_status || "").toLowerCase() === "closed").length;
        banner.textContent = `Regional Airspace Closure Detected — ${closedCount} alerts in dataset`;
    }
    const focusCountries = deriveFocusCountries(events, 12).map(normalizeCountryName).filter(Boolean);
    if (regionGrid) {
        regionGrid.innerHTML = focusCountries.map((name) => {
            const status = classifyCountryIntelligence(name, "airspace").status;
            const firHit = events.find((e) =>
                eventPlaceText(e).includes(String(name).toLowerCase()) &&
                e.fir_code
            );
            return `
                <div class="region-card">
                    <h4>${name}</h4>
                    <small>${firHit?.fir_code || "Regional FIR"}</small>
                    <strong class="status-pill status-pill--${String(status || "unknown").toLowerCase()}">${String(status || "unknown").toUpperCase()}</strong>
                </div>
            `;
        }).join("");
    }
    if (alertList) {
        alertList.innerHTML = events
            .filter((e) => String(e.airspace_status || "").toLowerCase() !== "unknown")
            .slice(0, 16)
            .map((e) => `
                <div class="recon-alert-row">
                    <strong>${escapeHtml([e.fir_code || "FIR", e.location_label || e.impact_label || e.country || "Regional airspace"].filter(Boolean).join(" | "))}</strong>
                    <span>${e.airspace_status}</span>
                    <small>${formatTime(e.occurred_at)}</small>
                </div>
            `)
            .join("");
    }
    if (correlationList) {
        correlationList.innerHTML = events
            .slice(0, 12)
            .map((e) => `
                <div class="correlation-row">
                    <span>${e.fir_code || "FIR"}</span>
                    <p>Airspace ${e.airspace_status} → ${e.title}</p>
                    <strong>${e.severity}</strong>
                </div>
            `)
            .join("");
    }
}
function renderWeapons(events) {
    const grid = document.getElementById("weapons-grid");
    if (!grid) return;
    const rows = countBy(events, "weapon_type").slice(0, 16);
    grid.innerHTML = rows.map(([name, count]) => {
        const related = events.filter((e) => String(e.weapon_type || "") === String(name));
        const topSide = countBy(related, (e) => e.actor_side || "unknown")
            .filter(([label]) => label !== "unknown")[0]?.[0] || "mixed";
        return `
            <article class="weapon-card">
                <div class="weapon-card__top">
                    <h3>${name}</h3>
                    <span>${topSide}</span>
                </div>
                <div class="weapon-badges">
                    <span class="weapon-tag">${name}</span>
                </div>
                <p>Observed in current stream ${count} times. Detailed range, CEP, speed, and warhead data can be filled from your curated database later.</p>
            </article>
        `;
    }).join("");
}
function renderKillChain(events) {
    const list = document.getElementById("killchain-list");
    if (!list) return;
    list.innerHTML = events.slice(0, 8).map((e) => `
        <article class="killchain-card killchain-card--${e.actor_side}">
            <div class="killchain-head">
                <strong>${e.actor_side}</strong>
                <span>${e.location_label}</span>
                <small>${new Date(e.occurred_at).toISOString().slice(0, 10)}</small>
            </div>
            <div class="killchain-flow">
                <div>Launch</div>
                <div>Impact</div>
                <div>Assessment</div>
            </div>
            <p>${e.weapon_type} → ${e.target_type} → ${e.impact_type}</p>
        </article>
    `).join("");
}
function isAircraftTrackSubtype(subtype = "") {
    return [
        "aircraft",
        "military",
        "vip",
        "fighter",
        "awacs",
        "recon",
        "isr",
        "tanker",
        "refueler",
        "transport",
        "logistics",
        "logistic",
        "bomber",
        "drone",
        "uav",
        "helicopter"
    ].includes(String(subtype || "").toLowerCase());
}
const FRONTEND_CIVILIAN_AIRLINER_CODES = new Set([
    "A220", "A318", "A319", "A320", "A20N", "A21N", "A321", "A330", "A332", "A333", "A338",
    "A339", "A340", "A342", "A343", "A345", "A346", "A350", "A359", "A35K", "A380", "A388",
    "B712", "B717", "B721", "B722", "B731", "B732", "B733", "B734", "B735", "B736", "B737",
    "B738", "B739", "B37M", "B38M", "B39M", "B3XM", "B741", "B742", "B743", "B744", "B748",
    "B752", "B753", "B762", "B763", "B764", "B772", "B77L", "B77W", "B778", "B779", "B787",
    "B788", "B789", "B78X", "E170", "E175", "E190", "E195", "CRJ2", "CRJ7", "CRJ9", "CRJX",
    "AT72", "AT75", "DH8A", "DH8B", "DH8C", "DH8D", "BCS1", "BCS3",
]);
const FRONTEND_CIVILIAN_UTILITY_PATTERNS = [
    /\bAIR TRACTOR\b/i,
    /\bAT-?802\b/i,
    /\bAT8T\b/i,
    /\bCROP DUSTER\b/i,
    /\bAGRICULT(URAL|URE)\b/i,
    /\bAERIAL APPLICAT(ION|OR)\b/i,
    /\bFIRE ?BOMBER\b/i,
    /\bWATER ?BOMBER\b/i,
    /\bFIREFIGHT(ING|ER)\b/i,
    /\bAIR SPRAY\b/i,
    /\bTHRUSH\b/i,
    /\bDROMADER\b/i,
];
const FRONTEND_MILITARY_AIRCRAFT_OVERRIDE_PATTERNS = [
    /AIR FORCE/i,
    /\bUSAF\b/i,
    /\bRAF\b/i,
    /\bRCAF\b/i,
    /\bIAF\b/i,
    /\bPAF\b/i,
    /NAVY/i,
    /NAVAL/i,
    /ARMY/i,
    /MARINES/i,
    /COAST GUARD/i,
    /MRTT/i,
    /VOYAGER/i,
    /STRATOTANKER/i,
    /EXTENDER/i,
    /PEGASUS/i,
    /AWACS/i,
    /\bAEW\b/i,
    /WEDGETAIL/i,
    /SENTRY/i,
    /PHALCON/i,
    /ERIEYE/i,
    /POSEIDON/i,
    /ORION/i,
    /RIVET JOINT/i,
    /COBRA BALL/i,
    /GLOBAL HAWK/i,
    /TRITON/i,
    /SPECIAL MISSION/i,
    /HERCULES/i,
    /GLOBEMASTER/i,
    /BLACK HAWK/i,
    /BLACKHAWK/i,
    /APACHE/i,
    /CHINOOK/i,
    /SEAHAWK/i,
    /OSPREY/i,
    /HAWKEYE/i,
    /STALLION/i,
    /\bC-17\b/i,
    /\bC17\b/i,
    /\bC-130\b/i,
    /\bC130\b/i,
    /\bKC-135\b/i,
    /\bKC135\b/i,
    /\bKC-46\b/i,
    /\bKC46\b/i,
    /\bKC-10\b/i,
    /\bKC10\b/i,
    /\bP-8\b/i,
    /\bP8\b/i,
    /\bE-3\b/i,
    /\bE3\b/i,
    /\bE-7\b/i,
    /\bE7\b/i,
    /\bRC-135\b/i,
    /\bRC135\b/i,
    /\bF-35[A-Z]?\b/i,
    /\bF35[A-Z]?\b/i,
    /\bF-16[A-Z]?\b/i,
    /\bF16[A-Z]?\b/i,
    /\bF-15[A-Z]?\b/i,
    /\bF15[A-Z]?\b/i,
    /\bF-18[A-Z]?\b/i,
    /\bF18[A-Z]?\b/i,
    /\bF\/A-18[A-Z]?\b/i,
    /\bFA-18[A-Z]?\b/i,
    /\bFA18[A-Z]?\b/i,
    /\bF-22[A-Z]?\b/i,
    /\bF22[A-Z]?\b/i,
    /\bA-10[A-Z]?\b/i,
    /\bA10[A-Z]?\b/i,
    /\bSU-27[A-Z]*\b/i,
    /\bSU27[A-Z]*\b/i,
    /\bSU-30[A-Z]*\b/i,
    /\bSU30[A-Z]*\b/i,
    /\bSU-35[A-Z]*\b/i,
    /\bSU35[A-Z]*\b/i,
    /\bMIG-29[A-Z]*\b/i,
    /\bMIG29[A-Z]*\b/i,
    /\bMIG-31[A-Z]*\b/i,
    /\bMIG31[A-Z]*\b/i,
    /\bRAFALE\b/i,
    /\bEUROFIGHTER\b/i,
    /\bTYPHOON\b/i,
    /\bGRIPEN\b/i,
    /\bMIRAGE\b/i,
];
const FRONTEND_SPECIAL_ISR_COMMAND_PATTERNS = [
    /DOOMSDAY/i,
    /NIGHTWATCH/i,
    /LOOKING GLASS/i,
    /TACAMO/i,
    /MERCURY/i,
    /\bE-?4B?\b/i,
    /\bE-?6B?\b/i,
    /\bIL-?80\b/i,
    /\bIL-?82\b/i,
];
const FRONTEND_SPECIAL_VIP_GOV_PATTERNS = [
    /AIR FORCE ONE/i,
    /AIR FORCE TWO/i,
    /AIR INDIA ONE/i,
    /\bSAM\d{2,6}\b/i,
    /\bVENUS\d+\b/i,
    /\bEXEC1[FVP]\b/i,
    /\bVC-?25A?\b/i,
    /\bVC-?32A?\b/i,
    /\bC-?32A?\b/i,
    /\bC-?40B?\b/i,
    /\bA319CJ\b/i,
    /\bA320CJ\b/i,
    /\bBBJ\b/i,
    /\bACJ\b/i,
    /\bVVIP\b/i,
    /VIP TRANSPORT/i,
    /PRESIDENTIAL/i,
    /HEAD OF STATE/i,
    /PRIME MINISTER/i,
    /STATE FLIGHT/i,
    /\bCOTAM\d+\b/i,
    /SLO ROSSIYA/i,
    /\bIL-?96-?300PU\b/i,
    /\bIL-?96PU\b/i,
    /\bTU-?214PU\b/i,
    /KONRAD ADENAUER/i,
];
const FRONTEND_CASA_HC144_PATROL_PATTERNS = [
    /\b(hc ?144b?|c ?144b?|casa 144b?|ocean sentry)\b/i,
    /\b(uscg|u s coast guard|united states coast guard|coast guard)\b.*\b(cn ?235|c ?295|casa)\b/i,
    /\b(cn ?235|c ?295|casa)\b.*\b(uscg|u s coast guard|united states coast guard|coast guard)\b/i,
];
const FRONTEND_FALCON_7X_PATTERNS = [
    /\b(dassault falcon 7x|falcon 7x|fa7x|f7x)\b/i,
];
function hasMilitaryAircraftOverride(track = {}) {
    const metadata = getAircraftMetadata(track);
    const rawSubtype = String(track.subtype || track.subcategory || metadata.role || "")
        .trim()
        .toLowerCase();
    if (["vip", "fighter", "bomber", "awacs", "isr", "recon", "tanker", "refueler", "transport", "logistics", "helicopter", "uav", "drone"].includes(rawSubtype)) {
        return true;
    }
    const haystack = [
        track.type_code,
        track.icao_type,
        metadata.type_code,
        track.model_name,
        track.model,
        track.variant,
        track.aircraft_type,
        track.description,
        metadata.model_name,
        track.operator,
        metadata.operator,
        track.title,
        track.callsign,
        track.flight,
        metadata.callsign,
    ]
        .filter(Boolean)
        .join(" ");
    return (
        FRONTEND_MILITARY_AIRCRAFT_OVERRIDE_PATTERNS.some((pattern) => pattern.test(haystack)) ||
        FRONTEND_SPECIAL_ISR_COMMAND_PATTERNS.some((pattern) => pattern.test(haystack)) ||
        FRONTEND_SPECIAL_VIP_GOV_PATTERNS.some((pattern) => pattern.test(haystack)) ||
        FRONTEND_FALCON_7X_PATTERNS.some((pattern) => pattern.test(haystack))
    );
}
function isCoastGuardCasaPatrolAircraftTrack(track = {}) {
    const metadata = getAircraftMetadata(track);
    const haystack = [
        track.type_code,
        track.icao_type,
        metadata.type_code,
        track.model_name,
        track.model,
        track.variant,
        track.aircraft_type,
        track.description,
        metadata.model_name,
        track.operator,
        metadata.operator,
        track.title,
        track.callsign,
        track.flight,
        metadata.callsign,
    ]
        .filter(Boolean)
        .join(" ");
    return FRONTEND_CASA_HC144_PATROL_PATTERNS.some((pattern) => pattern.test(haystack));
}
function isLikelyCivilianPassengerAircraftTrack(track = {}) {
    const metadata = getAircraftMetadata(track);
    const typeCode = String(track.type_code || track.icao_type || metadata.type_code || "")
        .trim()
        .toUpperCase();
    const haystack = [
        track.model_name,
        track.model,
        track.variant,
        track.aircraft_type,
        track.description,
        metadata.model_name,
        track.title,
        track.operator,
        metadata.operator,
    ]
        .filter(Boolean)
        .join(" ")
        .toUpperCase();
    if (hasMilitaryAircraftOverride(track)) return false;
    if (FRONTEND_CIVILIAN_AIRLINER_CODES.has(typeCode)) return true;
    return /(AIRBUS\s+A-?(220|318|319|320|321|330|340|350|380)\b|BOEING\s+7(17|27|37|47|57|67|77|87)\b|EMBRAER\s+E-?(170|175|190|195)\b|CRJ[- ]?(200|700|900|1000)\b|ATR[- ]?7(2|5)\b|DASH ?8\b)/.test(haystack);
}
function isLikelyCivilianUtilityAircraftTrack(track = {}) {
    const metadata = getAircraftMetadata(track);
    const typeCode = String(track.type_code || track.icao_type || metadata.type_code || "")
        .trim()
        .toUpperCase();
    const haystack = [
        track.model_name,
        track.model,
        track.variant,
        track.aircraft_type,
        track.description,
        metadata.model_name,
        track.title,
        track.operator,
        metadata.operator,
        track.callsign,
        track.flight,
        metadata.callsign,
    ]
        .filter(Boolean)
        .join(" ");
    if (hasMilitaryAircraftOverride(track)) return false;
    if (typeCode === "AT8T" || typeCode === "AT82") return true;
    return FRONTEND_CIVILIAN_UTILITY_PATTERNS.some((pattern) => pattern.test(haystack));
}
function shouldExcludeFromMilitaryAircraftTracker(track = {}) {
    return (
        isClearlyNavalContact(track) ||
        isCoastGuardCasaPatrolAircraftTrack(track) ||
        isLikelyCivilianPassengerAircraftTrack(track) ||
        isLikelyCivilianUtilityAircraftTrack(track) ||
        isLikelyTrainerAircraftTrack(track)
    );
}
function buildTrainerAircraftHaystack(source = {}, metadata = getAircraftMetadata(source)) {
    return [
        source.track_type,
        source.category,
        source.subcategory,
        source.subtype,
        source.role,
        source.aircraft_role,
        source.aircraft_type,
        source.type_code,
        source.icao_type,
        source.model_name,
        source.model,
        source.variant,
        source.description,
        source.title,
        source.summary,
        source.weapon_type,
        source.report_type,
        source.callsign,
        source.flight,
        source.operator,
        source.owner,
        metadata.role,
        metadata.subtype,
        metadata.aircraft_role,
        metadata.type_code,
        metadata.model_name,
        metadata.model,
        metadata.variant,
        metadata.callsign,
        metadata.operator,
    ]
        .filter(Boolean)
        .join(" ");
}

function isLikelyTrainerAircraftTrack(track = {}) {
    const metadata = getAircraftMetadata(track);
    const rawSubtype = String(track.subcategory || track.subtype || metadata.role || "").trim().toLowerCase();
    if (rawSubtype === "trainer") return true;
    return isExcludedTrainerAircraftText(buildTrainerAircraftHaystack(track, metadata));
}
function isTrainerAircraftSignalEvent(event = {}) {
    const category = String(event.category || "").toLowerCase();
    const maybeAircraft =
        isAircraftTelemetryEvent(event) ||
        isClearlyAircraftContact(event) ||
        ["air_activity", "military"].includes(category);
    if (!maybeAircraft) return false;
    return isExcludedTrainerAircraftText(buildTrainerAircraftHaystack(event, getEventMetadata(event)));
}
function formatAircraftAltitude(altitudeFt = 0) {
    const value = Number(altitudeFt || 0);
    if (!Number.isFinite(value) || value <= 0) return "ALT N/A";
    return `FL ${Math.round(value / 100)}`;
}
function formatAircraftSpeed(speedKts = 0) {
    const value = Number(speedKts || 0);
    if (!Number.isFinite(value) || value <= 0) return "SPD N/A";
    return `${Math.round(value)} kt`;
}
function formatAircraftLastSeen(lastSeenAt = 0) {
    const deltaMs = Date.now() - Number(lastSeenAt || 0);
    if (!Number.isFinite(deltaMs) || deltaMs < 0) return "Now";
    if (deltaMs < 15000) return "Now";
    if (deltaMs < 60000) return `${Math.max(1, Math.round(deltaMs / 1000))}s ago`;
    return `${Math.max(1, Math.round(deltaMs / 60000))}m ago`;
}
function formatAircraftEndedAt(endedAt = 0) {
    const deltaMs = Date.now() - Number(endedAt || 0);
    if (!Number.isFinite(deltaMs) || deltaMs <= 0) return "Ended";
    if (deltaMs < 60000) return `Ended ${Math.max(1, Math.round(deltaMs / 1000))}s ago`;
    if (deltaMs < 3600000) return `Ended ${Math.max(1, Math.round(deltaMs / 60000))}m ago`;
    if (deltaMs < 86400000) return `Ended ${Math.max(1, Math.round(deltaMs / 3600000))}h ago`;
    return `Ended ${Math.max(1, Math.round(deltaMs / 86400000))}d ago`;
}
function getAircraftSubtypeOptions(items = []) {
    return [...new Set(items.map(track => String(track.subcategory || "").toLowerCase()))]
        .filter(value => AIRCRAFT_WIDGET_SUBTYPES.includes(value)).sort();
}
function getAircraftWidgetStatusLabel(track = {}) {
    return track.active ? "Active" : "Ended";
}
function sanitizeAircraftText(value = "") {
    return String(value || "")
        .replace(/https?:\/\/\S+/gi, " ")
        .replace(/@[A-Za-z0-9_]+/g, " ")
        .replace(/[^\p{L}\p{N}\s.\-_/()]/gu, " ")
        .replace(/\s+/g, " ")
        .trim();
}
function isAircraftDisplayTextUsable(value = "") {
    const clean = sanitizeAircraftText(value);
    if (!clean) return false;
    if (clean.length < 2) return false;
    if (/^@+$/.test(clean)) return false;
    if (/^(unknown|empty|null|n\/a)$/i.test(clean)) return false;
    return /[A-Za-z0-9]/.test(clean);
}
function formatAircraftSubtypeLabel(subtype = "") {
    const key = String(subtype || "").trim().toLowerCase();
    if (key === "vip") return "VIP/GOV";
    if (key === "awacs") return "AWACS";
    if (key === "isr") return "ISR";
    if (key === "uav") return "UAV";
    if (key === "refueler") return "Refueler";
    if (key === "tanker") return "Tanker";
    if (key === "recon") return "Recon";
    if (key === "fighter") return "Fighter";
    if (key === "transport") return "Transport";
    if (key === "logistics" || key === "logistic") return "Logistics";
    if (key === "bomber") return "Bomber";
    if (key === "helicopter") return "Helicopter";
    if (key === "drone") return "Drone";
    if (key === "trainer") return "Trainer";
    if (!key) return "Aircraft";
    return key.charAt(0).toUpperCase() + key.slice(1);
}
function resolveAircraftSubtype(track = {}) {
    if (shouldExcludeFromMilitaryAircraftTracker(track)) {
        return "civilian";
    }
    const metadata = getAircraftMetadata(track);
    const raw = String(track.subtype || track.subcategory || metadata.role || "")
        .trim()
        .toLowerCase();
    if (raw && !["military", "aircraft", "unknown"].includes(raw)) {
        return raw;
    }
    const haystack = [
        track.type_code,
        track.icao_type,
        metadata.type_code,
        track.model_name,
        track.model,
        track.variant,
        track.aircraft_type,
        track.description,
        metadata.model_name,
        track.title,
        track.callsign,
        track.flight,
        track.operator,
        track.owner,
        metadata.callsign,
        metadata.operator,
    ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
    if (FRONTEND_SPECIAL_ISR_COMMAND_PATTERNS.some((pattern) => pattern.test(haystack))) return "isr";
    if (FRONTEND_FALCON_7X_PATTERNS.some((pattern) => pattern.test(haystack))) return "vip";
    if (FRONTEND_CASA_HC144_PATROL_PATTERNS.some((pattern) => pattern.test(haystack))) return "recon";
    if (FRONTEND_SPECIAL_VIP_GOV_PATTERNS.some((pattern) => pattern.test(haystack))) return "vip";
    if (/(awacs|aew|wedgetail|hawkeye|sentry|e-3\b|e3\b|e-7\b|e7\b|a-50\b|a50\b|phalcon|erieye|kj-200\b|kj200\b|kj-500\b|kj500\b|kj-2000\b|kj2000\b)/.test(haystack)) return "awacs";
    if (/(uav\b|drone\b|ucav\b|uas\b|reaper\b|predator\b|general atomic(?:s)?\b|ga-?asi\b|mq-9[ab]?\b|mq9[ab]?\b|skyguardian\b|sky guardian\b|seaguardian\b|sea guardian\b|protector(?:\s+rg-?1)?\b|rq-4\b|rq4\b|global hawk\b|mq-4c\b|mq4c\b|triton\b|tb2\b|bayraktar\b|heron\b|hermes\b)/.test(haystack)) return "uav";
    if (/(rivet joint|cobra ball|combat sent|recon|reconnaissance|surveillance|poseidon|orion|rc-135\b|rc135\b|ep-3\b|ep3\b|p-8\b|p8\b|p-3\b|p3\b)/.test(haystack)) return "recon";
    if (/(isr\b|global hawk|triton|jstars|e-8\b|e8\b|rq-4\b|rq4\b|special mission)/.test(haystack)) return "isr";
    if (/(tanker|refuel|refueller|pegasus|extender|stratotanker|kc-135\b|kc135\b|kc-46\b|kc46\b|kc-10\b|kc10\b|a330 mrtt\b|mrtt\b|voyager\b|il-78\b|il78\b|yy-20\b|yy20\b)/.test(haystack)) return "tanker";
    if (/(transport|airlift|cargo|logistics|globemaster|hercules|atlas\b|a-?400m\b|c-17\b|c17\b|c-5\b|c5\b|c-130\b|hc-130\b|mc-130\b|c130\b|c-40\b|c40\b|an-124\b|an124\b|an-12\b|an12\b|il-76\b|il76\b|y-20\b|y20\b|cn-235\b|cn235\b|c295\b)/.test(haystack)) return "transport";
    if (/(helicopter|rotary|rotorcraft|black hawk|blackhawk|apache|chinook|osprey|seahawk|super stallion|king stallion|lakota|agusta|sikorsky|leonardo|aw-139\b|aw139\b|aw-119\b|aw119\b|th-73\b|th73\b|uh-72\b|uh72\b|uh-60\b|uh60\b|hh-60\b|hh60\b|mh-60\b|mh60\b|h-60\b|h60\b|ch-47\b|ch47\b|ch-53\b|ch53\b|v-22\b|v22\b|mi-8\b|mi8\b|mi-17\b|mi17\b|mi-24\b|mi24\b|mi-28(?:nm|n)?\b|mi28(?:nm|n)?\b|mi-35\b|mi35\b|ka-27\b|ka27\b|ka-50\b|ka50\b|hokum\b|ka-52\b|ka52\b)/.test(haystack)) return "helicopter";
    if (/(bomber|b-1\b|b1\b|b-2\b|b2\b|b-52\b|b52\b|tu-95\b|tu95\b|tu-160\b|tu160\b|h-6\b|h6\b|ac-130\b|ac130\b|spectre|spooky)/.test(haystack)) return "bomber";
    if (/(uav\b|drone\b|ucav\b|reaper\b|predator\b|general atomic(?:s)?\b|ga-?asi\b|mq-9[ab]?\b|mq9[ab]?\b|rq-4\b|rq4\b|tb2\b|bayraktar\b|heron\b|hermes\b)/.test(haystack)) return "uav";
    if (isExcludedTrainerAircraftText(haystack)) return "trainer";
    if (/(fighter\b|interceptor\b|multirole\b|hornet\b|super hornet\b|strike eagle\b|raptor\b|lightning ii\b|warthog\b|typhoon\b|eurofighter\b|rafale\b|gripen\b|mirage\b|tomcat\b|f-15[a-z]?\b|f15[a-z]?\b|f-16[a-z]?\b|f16[a-z]?\b|f-18[a-z]?\b|f18[a-z]?\b|fa-18[a-z]?\b|fa18[a-z]?\b|f\/a-18[a-z]?\b|f-22[a-z]?\b|f22[a-z]?\b|f-35[a-z]?\b|f35[a-z]?\b|a-10[a-z]?\b|a10[a-z]?\b|su-27[a-z]*\b|su27[a-z]*\b|su-30[a-z]*\b|su30[a-z]*\b|su-35[a-z]*\b|su35[a-z]*\b|mig-29[a-z]*\b|mig29[a-z]*\b|mig-31[a-z]*\b|mig31[a-z]*\b|j-10[a-z]?\b|j10[a-z]?\b|j-16[a-z]?\b|j16[a-z]?\b|j-20[a-z]?\b|j20[a-z]?\b|tejas\b|jf-17[a-z]?\b|jf17[a-z]?\b)/.test(haystack)) return "fighter";
    if (raw && !["military", "aircraft", "unknown"].includes(raw)) return raw;
    return "aircraft";
}
function getAircraftMetadata(track = {}) {
    const raw = track?.metadata;
    if (!raw) return {};
    if (typeof raw === "string") {
        try {
            const parsed = JSON.parse(raw);
            return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
        } catch {
            return {};
        }
    }
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
}
function getAircraftRegistrationLabel(track = {}) {
    const metadata = getAircraftMetadata(track);
    const registration = sanitizeAircraftText(
        track.registration ||
        track.reg ||
        track.tail_number ||
        metadata.registration ||
        ""
    );
    return isAircraftDisplayTextUsable(registration) ? registration : "";
}
function getAircraftTypeCodeLabel(track = {}) {
    const metadata = getAircraftMetadata(track);
    const typeCode = sanitizeAircraftText(
        track.type_code ||
        track.icao_type ||
        metadata.type_code ||
        ""
    );
    return isAircraftDisplayTextUsable(typeCode) ? typeCode : "";
}
function getAircraftModelLabel(track = {}) {
    const metadata = getAircraftMetadata(track);
    const model = sanitizeAircraftText(
        track.model_name ||
        track.model ||
        track.variant ||
        track.aircraft_type ||
        track.description ||
        metadata.model_name ||
        ""
    );
    return isAircraftDisplayTextUsable(model) ? model : "";
}
function getAircraftOperatorLabel(track = {}) {
    const metadata = getAircraftMetadata(track);
    const operator = sanitizeAircraftText(
        track.operator ||
        track.owner ||
        metadata.operator ||
        ""
    );
    return isAircraftDisplayTextUsable(operator) ? operator : "";
}
function getAircraftIdentityLabel(track = {}) {
    const metadata = getAircraftMetadata(track);
    const callsign = sanitizeAircraftText(
        track.callsign ||
        track.flight ||
        metadata.callsign ||
        ""
    );
    if (isAircraftDisplayTextUsable(callsign)) {
        return callsign;
    }
    const registration = getAircraftRegistrationLabel(track);
    if (registration) {
        return registration;
    }
    return "";
}
function doesAircraftTitleLookRich(rawTitle = "", model = "", identity = "", affiliation = "") {
    const raw = sanitizeAircraftText(rawTitle);
    if (!isAircraftDisplayTextUsable(raw)) return false;
    const normalized = raw.toLowerCase();
    const modelLabel = sanitizeAircraftText(model).toLowerCase();
    const identityLabel = sanitizeAircraftText(identity).toLowerCase();
    const affiliationLabel = sanitizeAircraftText(affiliation).toLowerCase();
    if (modelLabel && normalized.includes(modelLabel)) return true;
    if (identityLabel && normalized !== identityLabel && raw.length >= Math.max(identityLabel.length + 8, 18)) return true;
    if (affiliationLabel && normalized.includes(affiliationLabel) && raw.length >= 18) return true;
    return raw.length >= 26 && raw.split(/\s+/).length >= 3;
}
function getAircraftDisplayTitle(track = {}) {
    const subtypeLabel = formatAircraftSubtypeLabel(resolveAircraftSubtype(track));
    const rawTitle = sanitizeAircraftText(track.title || "");
    const model = getAircraftModelLabel(track) || getAircraftTypeCodeLabel(track);
    const identity = getAircraftIdentityLabel(track);
    const operator = getAircraftOperatorLabel(track);
    const country = sanitizeAircraftText(track.country || getAircraftMetadata(track).country || "");
    const affiliation = operator || country;
    if (model) {
        if (doesAircraftTitleLookRich(rawTitle, model, identity, affiliation)) {
            return rawTitle;
        }
        if (identity && affiliation) {
            return `${model} — ${identity} (${affiliation})`;
        }
        if (identity) {
            return `${model} — ${identity}`;
        }
        if (affiliation) {
            return `${model} (${affiliation})`;
        }
        return model;
    }
    if (isAircraftDisplayTextUsable(rawTitle)) {
        return rawTitle;
    }
    if (identity && affiliation) {
        return `${identity} (${affiliation})`;
    }
    if (identity) {
        return identity;
    }
    const shortKey = String(track.track_key || "").slice(-6).toUpperCase();
    return shortKey ? `${subtypeLabel} ${shortKey}` : subtypeLabel;
}
function isUnknownAircraftCountryLabel(value = "") {
    const normalized = sanitizeAircraftText(value).toLowerCase();
    return !normalized || ["unknown", "n a", "na", "n/a", "none", "nil"].includes(normalized);
}
function inferAircraftCountryFromText(text = "") {
    const clean = sanitizeAircraftText(text);
    if (!isAircraftDisplayTextUsable(clean)) return "";
    const lowerPadded = ` ${clean.toLowerCase()} `;
    const explicitServiceHints = [
        { pattern: /\b(united states air force|us air force|u s air force|usaf|united states navy|us navy|u s navy|usn|us marine corps|u s marine corps|usmc)\b/i, country: "United States" },
        { pattern: /\b(royal air force|raf|royal navy)\b/i, country: "United Kingdom" },
        { pattern: /\b(pakistan air force|pakistan navy)\b/i, country: "Pakistan" },
        { pattern: /\b(indian air force|indian navy)\b/i, country: "India" },
        { pattern: /\b(israeli air force|israeli navy|israel air force)\b/i, country: "Israel" },
        { pattern: /\b(russian aerospace forces|russian air force|russian navy)\b/i, country: "Russia" },
        { pattern: /\b(pla air force|people s liberation army air force|plaf|pla navy)\b/i, country: "China" },
        { pattern: /\b(turkish air force|turkish navy)\b/i, country: "Turkey" },
        { pattern: /\b(france air force|french air force|french navy)\b/i, country: "France" },
        { pattern: /\b(german air force|german navy)\b/i, country: "Germany" },
    ];
    for (const hint of explicitServiceHints) {
        if (hint.pattern.test(clean)) return normalizeCountryName(hint.country);
    }
    const serviceMatch = clean.match(
        /\b([a-z][a-z\s.'-]{2,})\s+(air force|airforce|air arm|navy|marine corps|armed forces|defence force|defense force)\b/i
    );
    if (serviceMatch) {
        const candidate = normalizeCountryName(sanitizeAircraftText(serviceMatch[1]));
        if (candidate && !isUnknownAircraftCountryLabel(candidate)) {
            return candidate;
        }
    }
    for (const [alias, canonical] of Object.entries(COUNTRY_NAME_ALIASES)) {
        const aliasToken = sanitizeAircraftText(alias).toLowerCase();
        if (!aliasToken) continue;
        if (lowerPadded.includes(` ${aliasToken} `)) {
            return normalizeCountryName(canonical || alias);
        }
    }
    const regionCountries = Object.values(REGION_COUNTRY_HINTS).flat();
    for (const countryName of regionCountries) {
        const token = sanitizeAircraftText(countryName).toLowerCase();
        if (!token) continue;
        if (lowerPadded.includes(` ${token} `)) {
            return normalizeCountryName(countryName);
        }
    }
    return "";
}
function getAircraftCountryLabel(track = {}) {
    const metadata = getAircraftMetadata(track);
    const explicit = normalizeCountryName(
        sanitizeAircraftText(track.country || metadata.country || "")
    );
    if (explicit && !isUnknownAircraftCountryLabel(explicit)) {
        return explicit;
    }
    const inferred = [
        track.operator,
        track.owner,
        metadata.operator,
        track.title,
        track.description,
        track.model_name,
        track.aircraft_type,
        track.callsign,
        track.flight,
        track.region,
        metadata.region,
    ]
        .map((value) => inferAircraftCountryFromText(value))
        .find((value) => value && !isUnknownAircraftCountryLabel(value));
    if (inferred) return inferred;
    const fallbackRegion = normalizeCountryName(sanitizeAircraftText(track.region || metadata.region || ""));
    if (fallbackRegion && !isUnknownAircraftCountryLabel(fallbackRegion)) {
        return fallbackRegion;
    }
    return "Unknown";
}
function getAircraftAffiliationLabel(track = {}) {
    return getAircraftOperatorLabel(track) || getAircraftCountryLabel(track);
}
function getAircraftDetailLabel(track = {}) {
    const subtype = formatAircraftSubtypeLabel(resolveAircraftSubtype(track));
    const model = getAircraftModelLabel(track);
    const typeCode = getAircraftTypeCodeLabel(track);
    if (model && typeCode && !model.toLowerCase().includes(typeCode.toLowerCase())) {
        return `${model} • ${typeCode}`;
    }
    if (model) return model;
    if (typeCode) return `${subtype} • ${typeCode}`;
    return subtype;
}
function getAircraftWidgetDetailLabel(track = {}) {
    const subtype = formatAircraftSubtypeLabel(resolveAircraftSubtype(track));
    const detail = getAircraftDetailLabel(track);
    if (!detail) return subtype;
    if (detail.toLowerCase().includes(subtype.toLowerCase())) return detail;
    return `${subtype} • ${detail}`;
}
function getAircraftWidgetForceLabel(track = {}) {
    const operator = getAircraftOperatorLabel(track);
    if (operator) return operator;
    const country = getAircraftCountryLabel(track);
    if (!country || isUnknownAircraftCountryLabel(country)) return "Unknown Air Force";
    return `${country} Air Force`;
}
function setWidgetLoading(widgetId = "", isLoading = false) {
    const widget = document.querySelector(`[data-widget-id="${widgetId}"]`);
    if (!widget) return;
    const content = widget.querySelector(".panel-content");
    if (!content) return;
    let loader = content.querySelector(".wz-widget-loader");
    if (isLoading) {
        __widgetLoadingState.set(widgetId, true);
        content.classList.add("is-loading");
        if (!loader) {
            loader = document.createElement("div");
            loader.className = "wz-widget-loader";
            loader.setAttribute("aria-hidden", "true");
            loader.innerHTML = '<img src="/assets/images/web/bx_minloader.gif" alt="" loading="eager" decoding="async">';
            content.appendChild(loader);
        }
        return;
    }
    __widgetLoadingState.delete(widgetId);
    content.classList.remove("is-loading");
    if (loader) {
        loader.remove();
    }
}
function isWidgetLoading(widgetId = "") {
    return __widgetLoadingState.get(widgetId) === true;
}
function getLiveWidgetRenderDelay(delay = 0) {
    const baseDelay = Math.max(0, Number(delay || 0));
    if (baseDelay === 0) return 0;
    const viewer = window.__warzoneViewer;
    const aircraftSelection = getLiveTrackSelection?.();
    const focusActive = String(aircraftSelection?.mode || "") === "focus";
    const cameraMoving = viewer?.__warzoneCameraMoving === true;
    return (focusActive || cameraMoving) ? Math.max(baseDelay, 320) : baseDelay;
}
function requestAircraftMovementsWidgetRender(delay = AIRCRAFT_WIDGET_RENDER_THROTTLE_MS) {
    const requestedDelay = getLiveWidgetRenderDelay(delay);
    if (__aircraftWidgetRenderTimer) {
        if (requestedDelay !== 0) return;
        clearTimeout(__aircraftWidgetRenderTimer);
    }
    const elapsed = Math.max(0, performance.now() - __aircraftWidgetLastRenderedAt);
    const wait = Math.max(0, requestedDelay - elapsed);
    __aircraftWidgetRenderTimer = window.setTimeout(() => {
        __aircraftWidgetRenderTimer = 0;
        __aircraftWidgetLastRenderedAt = performance.now();
        measureRealtimeStage("widget.aircraft", renderAircraftMovementsWidget);
    }, wait);
}
function scheduleAircraftHistoryRefresh(force = false) {
    clearTimeout(__aircraftHistoryRefreshTimer);
    if (!isAircraftTrackingFeatureEnabled() || !isLayerEnabled("aircraft")) return;
    __aircraftHistoryRefreshTimer = window.setTimeout(() => {
        __aircraftHistoryRefreshTimer = 0;
        if (!isAircraftTrackingFeatureEnabled() || !isLayerEnabled("aircraft") || isDocumentHidden()) return;
        setWidgetLoading("aircraft", true);
        refreshAircraftHistoryCache(force)
            .finally(() => {
                setWidgetLoading("aircraft", false);
                requestAircraftMovementsWidgetRender(0);
            });
    }, force ? 0 : 350);
}
function syncLiveAircraftFromHistoryRows(rows = __aircraftHistoryCache) {
    if (!isAircraftTrackingFeatureEnabled() || !isLayerEnabled("aircraft")) return;
    if (__aircraftHistorySeedRaf) cancelAnimationFrame(__aircraftHistorySeedRaf);
    __aircraftHistorySeedRaf = 0;
    const generation = ++__aircraftHistorySeedGeneration;
    const historyRows = isDatabaseAircraftLiveSourceEnabled() && Array.isArray(rows)
        ? rows.filter((row) => row?.track_key && row.active &&
            isPointInsideRegion(Number(row.lat), Number(row.lon), getActiveRegion?.()))
        : [];
    __seededAircraftTrackKeys = new Set();
    __aircraftHistorySeeding = historyRows.length > 0;
    let index = 0;
    const processBatch = () => {
        __aircraftHistorySeedRaf = 0;
        if (generation !== __aircraftHistorySeedGeneration || !isLayerEnabled("aircraft")) return;
        const startedAt = performance.now();
        let processed = 0;
        while (index < historyRows.length && processed < 8 && (processed === 0 || performance.now() - startedAt < 4)) {
            const row = historyRows[index++];
            if (!isPointInsideRegion(Number(row.lat), Number(row.lon), getActiveRegion?.())) continue;
            markTrackerPerf("aircraft", "first valid military track");
            const entity = upsertLiveTrack({
                ...row,
                updated_at: row.updated_at || row.occurred_at || new Date(Number(row.last_seen_at || Date.now())).toISOString(),
            });
            if (entity) markTrackerPerf("aircraft", "first Cesium entity ready");
            __seededAircraftTrackKeys.add(String(row.track_key));
            processed += 1;
        }
        if (processed) requestAircraftMovementsWidgetRender(index === processed ? 0 : AIRCRAFT_WIDGET_RENDER_THROTTLE_MS);
        if (index < historyRows.length) {
            __aircraftHistorySeedRaf = requestAnimationFrame(processBatch);
        } else {
            // A limited response may omit a newer realtime track. Its stale
            // timeout, not this snapshot, decides when to remove it.
            __aircraftHistorySeeding = false;
            markTrackerPerf("aircraft", "initial population complete", { seeded: __seededAircraftTrackKeys.size });
            requestAircraftMovementsWidgetRender(0);
        }
    };
    processBatch();
}
function normalizeAircraftHistoryRow(row = {}) {
    const metadata = getAircraftMetadata(row);
    const subtype = resolveAircraftSubtype(row);
    const title = getAircraftDisplayTitle({
        ...row,
        subcategory: subtype,
    });
    const lastSeenAt = new Date(
        row.last_seen_at ||
        row.updated_at ||
        row.created_at ||
        row.occurred_at ||
        Date.now()
    ).getTime();
    const status = String(row.status || "active").toLowerCase();
    const active = status !== "ended" && (Date.now() - lastSeenAt) <= AIRCRAFT_HISTORY_ACTIVE_WINDOW_MS;
    const endedAt = row.ended_at
        ? new Date(row.ended_at).getTime()
        : (active ? 0 : lastSeenAt);
    return {
        track_key: String(row.track_key || ""),
        icao24: String(row.icao24 || row.icao || metadata.icao || "").trim().toLowerCase(),
        title,
        callsign: sanitizeAircraftText(row.callsign || metadata.callsign || ""),
        subcategory: subtype,
        country: String(row.country || metadata.country || row.region || "Unknown"),
        operator: getAircraftOperatorLabel(row),
        model_name: getAircraftModelLabel(row),
        type_code: getAircraftTypeCodeLabel(row),
        registration: getAircraftRegistrationLabel(row),
        region: String(row.region || ""),
        lat: Number(row.lat),
        lon: Number(row.lon),
        altitude_ft: aircraftTelemetryNumber(row.altitude_ft ?? metadata.altitude_ft),
        speed_kts: aircraftTelemetryNumber(row.speed_kts ?? metadata.speed_kts),
        heading_deg: aircraftTelemetryNumber(row.heading_deg ?? metadata.heading),
        active,
        ended_at: endedAt,
        last_seen_at: Number.isFinite(lastSeenAt) ? lastSeenAt : Date.now(),
        occurred_at: row.occurred_at || row.updated_at || row.created_at || row.last_seen_at || new Date().toISOString(),
        metadata,
        __source: "tracks-db",
        updated_at: row.updated_at || null,
    };
}
function normalizeAircraftHistoryRowsProgressively(rows = [], { signal } = {}) {
    if (signal?.aborted) return Promise.resolve([]);
    const sourceRows = Array.isArray(rows) ? rows : [];
    if (!sourceRows.length) return Promise.resolve([]);
    const activeRegion = getActiveRegion?.();
    const likelyLive = [];
    const remaining = [];
    sourceRows.forEach((row) => {
        const lastSeenAt = new Date(
            row?.last_seen_at || row?.updated_at || row?.created_at || row?.occurred_at || 0
        ).getTime();
        const active = String(row?.status || "active").toLowerCase() !== "ended" &&
            Number.isFinite(lastSeenAt) && (Date.now() - lastSeenAt) <= AIRCRAFT_HISTORY_ACTIVE_WINDOW_MS;
        const inRegion = isPointInsideRegion(Number(row?.lat), Number(row?.lon), activeRegion);
        (active && inRegion ? likelyLive : remaining).push(row);
    });
    const orderedRows = likelyLive.concat(remaining);
    const normalized = [];
    let index = 0;
    let previewSeeded = false;
    return new Promise((resolve) => {
        let frame = 0;
        let finished = false;
        const finish = (result) => {
            if (finished) return;
            finished = true;
            if (frame) cancelAnimationFrame(frame);
            signal?.removeEventListener("abort", onAbort);
            resolve(result);
        };
        const onAbort = () => finish([]);
        signal?.addEventListener("abort", onAbort, { once: true });
        const processBatch = () => {
            frame = 0;
            if (signal?.aborted) return finish([]);
            const startedAt = performance.now();
            let processed = 0;
            while (
                index < orderedRows.length &&
                processed < 12 &&
                (processed === 0 || performance.now() - startedAt < 4)
            ) {
                const row = normalizeAircraftHistoryRow(orderedRows[index++]);
                processed += 1;
                if (!row.track_key || !isAircraftTrackSubtype(row.subcategory) || shouldExcludeFromMilitaryAircraftTracker(row)) {
                    continue;
                }
                normalized.push(row);
                if (
                    !previewSeeded &&
                    row.active &&
                    isPointInsideRegion(Number(row.lat), Number(row.lon), activeRegion) &&
                    isAircraftTrackingFeatureEnabled() &&
                    isLayerEnabled("aircraft")
                ) {
                    previewSeeded = true;
                    markTrackerPerf("aircraft", "first valid military track");
                    const entity = upsertLiveTrack(row);
                    if (entity) markTrackerPerf("aircraft", "first Cesium entity ready");
                    requestAircraftMovementsWidgetRender(0);
                }
            }
            if (index < orderedRows.length) {
                frame = requestAnimationFrame(processBatch);
                return;
            }
            finish(normalized);
        };
        processBatch();
    });
}
async function refreshAircraftHistoryCache(force = false) {
    if (isDocumentHidden()) return __aircraftHistoryCache;
    if (!isAircraftTrackingFeatureEnabled() || !isLayerEnabled("aircraft")) return __aircraftHistoryCache;
    const now = Date.now();
    if (__aircraftHistoryLoadingPromise) return __aircraftHistoryLoadingPromise;
    if (!force && __aircraftHistoryLastLoadedAt && (now - __aircraftHistoryLastLoadedAt) < AIRCRAFT_HISTORY_REFRESH_MS) {
        return __aircraftHistoryCache;
    }
    markTrackerPerf("aircraft", "request started");
    const requestStartedAt = performance.now();
    const controller = new AbortController();
    __aircraftHistoryController = controller;
    __aircraftHistoryLoadingPromise = api.getAircraftTracks({ signal: controller.signal })
        .then(async ({ data, error }) => {
            if (controller.signal.aborted || __aircraftHistoryController !== controller || !isLayerEnabled("aircraft")) return __aircraftHistoryCache;
            markTrackerPerf("aircraft", "response received", {
                requestAndParseMs: Math.round(performance.now() - requestStartedAt),
                rows: Array.isArray(data) ? data.length : 0,
            });
            markTrackerPerf("aircraft", "first source payload");
            if (isDocumentHidden()) return __aircraftHistoryCache;
            if (error) {
                __aircraftHistoryFetchError = error;
                console.error("Aircraft history fetch error:", error);
                return __aircraftHistoryCache;
            }
            __aircraftHistoryFetchError = null;
            const normalizeStartedAt = performance.now();
            const normalized = await normalizeAircraftHistoryRowsProgressively(data, { signal: controller.signal });
            if (controller.signal.aborted || __aircraftHistoryController !== controller || !isLayerEnabled("aircraft")) return __aircraftHistoryCache;
            markTrackerPerf("aircraft", "normalization finished", {
                elapsedMs: Math.round(performance.now() - normalizeStartedAt), rows: normalized.length,
            });
            const filterStartedAt = performance.now();
            __aircraftHistoryCache = normalized
                .sort((a, b) => Number(b.last_seen_at || 0) - Number(a.last_seen_at || 0))
                .slice(0, AIRCRAFT_HISTORY_CACHE_MAX_ROWS);
            markTrackerPerf("aircraft", "military filter finished", {
                elapsedMs: Math.round(performance.now() - filterStartedAt), rows: __aircraftHistoryCache.length,
            });
            __aircraftHistoryLastLoadedAt = Date.now();
            syncLiveAircraftFromHistoryRows(__aircraftHistoryCache);
            return __aircraftHistoryCache;
        })
        .catch((error) => {
            if (!controller.signal.aborted && __aircraftHistoryController === controller) __aircraftHistoryFetchError = error;
            return __aircraftHistoryCache;
        })
        .finally(() => {
            if (__aircraftHistoryController === controller) {
                __aircraftHistoryController = null;
                __aircraftHistoryLoadingPromise = null;
                requestAircraftMovementsWidgetRender(0);
            }
        });
    return __aircraftHistoryLoadingPromise;
}
function startAircraftLiveSync() {
    if (isDocumentHidden()) return;
    if (!isAircraftTrackingFeatureEnabled() || !isLayerEnabled("aircraft")) return;
    if (__aircraftLiveSyncTimer) return;
    const useDatabaseAsLiveSource = isDatabaseAircraftLiveSourceEnabled();
    if (isAircraftTrackingFeatureEnabled() && isLayerEnabled("aircraft")) {
        refreshAircraftHistoryCache(useDatabaseAsLiveSource).catch(() => { });
    }
    __aircraftLiveSyncTimer = window.setInterval(() => {
        if (isDocumentHidden()) return;
        if (!isAircraftTrackingFeatureEnabled() || !isLayerEnabled("aircraft")) return;
        refreshAircraftHistoryCache(isDatabaseAircraftLiveSourceEnabled()).catch(() => { });
    }, getAircraftLiveSyncIntervalMs());
}
function stopAircraftLiveSync() {
    stopAircraftHistoryRefresh();
    if (!__aircraftLiveSyncTimer) return;
    window.clearInterval(__aircraftLiveSyncTimer);
    __aircraftLiveSyncTimer = 0;
}
function stopAircraftHistoryRefresh() {
    const controller = __aircraftHistoryController;
    __aircraftHistoryController = null;
    __aircraftHistoryLoadingPromise = null;
    controller?.abort();
}
function syncAircraftLivePipelines({ forceRefresh = false } = {}) {
    const aircraftTrackingEnabled = isAircraftTrackingFeatureEnabled();
    if (!aircraftTrackingEnabled) {
        ++__aircraftHistorySeedGeneration;
        if (__aircraftHistorySeedRaf) cancelAnimationFrame(__aircraftHistorySeedRaf);
        __aircraftHistorySeedRaf = 0;
        __aircraftHistorySeeding = false;
        if (__manualAircraftSearch.identifier) stopManualAircraftSearch({ clearSelection: true });
        stopPublicAirIngestion();
        stopAircraftLiveSync();
        stopTracksRealtimeChannel();
        clearAllLiveTracks();
        __seededAircraftTrackKeys = new Set();
        return;
    }
    if (!isLayerEnabled("aircraft")) {
        ++__aircraftHistorySeedGeneration;
        if (__aircraftHistorySeedRaf) cancelAnimationFrame(__aircraftHistorySeedRaf);
        __aircraftHistorySeedRaf = 0;
        __aircraftHistorySeeding = false;
        if (__manualAircraftSearch.identifier) stopManualAircraftSearch({ clearSelection: true });
        stopPublicAirIngestion();
        stopAircraftLiveSync();
        stopTracksRealtimeChannel();
        syncLiveTrackRenderPopulation();
        return;
    }
    if (isDocumentHidden()) {
        stopPublicAirIngestion();
        stopAircraftLiveSync();
        stopTracksRealtimeChannel();
        return;
    }
    markTrackerPerf("aircraft", "cached tracks available", { rows: __aircraftHistoryCache.length });
    if (isStratOpsFeatureEnabled("tracking.publicAircraftFallback")) {
        startPublicAirIngestion();
    }
    startAircraftLiveSync();
    if (isStratOpsFeatureEnabled("tracking.aircraftRealtime")) {
        startTracksRealtimeChannel();
    }
    if (forceRefresh) {
        refreshAircraftHistoryCache(isDatabaseAircraftLiveSourceEnabled()).catch(() => { });
        if (isStratOpsFeatureEnabled("tracking.publicAircraftFallback")) {
            refreshPublicAirTracksNow({ force: true }).catch(() => { });
        }
    }
}
function requestFastForegroundAircraftRecovery({
    forceRefresh = false,
    forcePublicRefresh = false,
} = {}) {
    if (isDocumentHidden()) return false;
    if (!isAircraftTrackingFeatureEnabled()) return false;
    if (!isLayerEnabled("aircraft")) return false;
    if (__foregroundPipelineResumeTimer) {
        window.clearTimeout(__foregroundPipelineResumeTimer);
        __foregroundPipelineResumeTimer = 0;
    }
    const shouldForceRefresh = forceRefresh === true;
    const shouldForcePublicRefresh = shouldForceRefresh || forcePublicRefresh === true;
    startAircraftLiveSync();
    if (isStratOpsFeatureEnabled("tracking.aircraftRealtime")) {
        startTracksRealtimeChannel();
    }
    syncLiveAircraftFromHistoryRows(__aircraftHistoryCache);
    if (shouldForceRefresh) {
        refreshAircraftHistoryCache(true).catch(() => { });
    }
    if (shouldForcePublicRefresh) {
        if (isStratOpsFeatureEnabled("tracking.publicAircraftFallback")) {
            refreshPublicAirTracksNow({ force: true }).catch(() => { });
        }
    }
    if (isStratOpsFeatureEnabled("tracking.publicAircraftFallback")) {
        startPublicAirIngestion();
    }
    requestAircraftMovementsWidgetRender(0);
    startForegroundRenderWakeBurst(550);
    window.__warzoneViewer?.scene?.requestRender?.();
    return true;
}
const __tracksRealtimeQueue = createTrackUpdateQueue({
    process: (payload, options) => handleTracksRealtimePayload(payload, options),
    reconcile: (track) => reconcileAcceptedRealtimeTrack(track),
    getSourceTimestamp: (payload) => getTrackSourceTimestamp(payload?.new || payload?.old || {}),
    priorityKey: () => getLiveTrackSelection()?.track_key || "",
    schedule: (callback) => requestAnimationFrame(callback),
    cancel: (id) => cancelAnimationFrame(id),
    onError: (error) => console.error("TRACK UPDATE ERROR:", error),
});
function enqueueTracksRealtimePayload(payload) {
    if (!isAircraftTrackingFeatureEnabled() || !isLayerEnabled("aircraft") || isDocumentHidden()) return;
    markTrackerPerf("aircraft", "first source payload");
    __tracksRealtimeQueue.enqueue(payload);
}
function handleTracksRealtimePayload(payload, { dataOnly = false } = {}) {
    const eventType = String(payload?.eventType || payload?.event || "").toUpperCase();
    const track = payload?.new || payload?.old;
    if (!track) return;
    if (!isAircraftTrackingFeatureEnabled()) return;
    if (!isLayerEnabled("aircraft")) return;
    if (isDocumentHidden()) return;
    const useDatabaseAsLiveSource = isDatabaseAircraftLiveSourceEnabled();
    if (!useDatabaseAsLiveSource) {
        refreshAircraftHistoryCache(false).catch(() => { });
        requestAircraftMovementsWidgetRender();
        return;
    }
    if (eventType === "DELETE") {
        if (track.track_key) clearLiveTrack(track.track_key);
        return { status: "deleted" };
    }
    if (shouldExcludeFromMilitaryAircraftTracker(track)) {
        if (track.track_key) clearLiveTrack(track.track_key);
        return { status: "deleted" };
    }
    if (!isPointInsideRegion(Number(track.lat), Number(track.lon), getActiveRegion?.())) {
        if (track.track_key) clearLiveTrack(track.track_key);
        return { status: "deleted" };
    }
    markTrackerPerf("aircraft", "first valid military track");
    let result;
    const entity = upsertLiveTrack(dataOnly ? { ...track, __realtimeDataOnly: true } : track, {
        onTelemetryResult: (outcome) => { result = outcome; },
    });
    if (entity && !dataOnly) markTrackerPerf("aircraft", "first Cesium entity ready");
    if (result?.status === "accepted") result.visuallyReconciled = !dataOnly;
    return result;
}
function reconcileAcceptedRealtimeTrack(track) {
    if (!isAircraftTrackingFeatureEnabled() || !isLayerEnabled("aircraft") || isDocumentHidden()) return false;
    if (!isDatabaseAircraftLiveSourceEnabled()) return false;
    if (shouldExcludeFromMilitaryAircraftTracker(track)) return false;
    if (!isPointInsideRegion(Number(track.lat), Number(track.lon), getActiveRegion?.())) return false;
    // This exact candidate already passed telemetry validation. Reconcile its
    // visuals without re-ingesting history or bypassing the interpolation path.
    const entity = upsertLiveTrack({ ...track, __realtimeDataOnly: false }, { validatedVisualState: true });
    if (entity) markTrackerPerf("aircraft", "first Cesium entity ready");
    return entity !== undefined;
}
function stopTracksRealtimeChannel() {
    __tracksRealtimeQueue.clear();
    const channel = __tracksRealtimeChannel;
    if (!channel) return;
    __tracksRealtimeChannel = null;
    try {
        channel.unsubscribe?.();
    } catch {
        // ignore
    }
    try {
        supabase.removeChannel?.(channel);
    } catch {
        // ignore
    }
}
function startTracksRealtimeChannel() {
    if (__tracksRealtimeChannel) return;
    if (!isAircraftTrackingFeatureEnabled()) return;
    if (!isLayerEnabled("aircraft")) return;
    if (isDocumentHidden()) return;
    installRealtimeSocketDiagnostics(supabase.realtime);
    const onTrackChange = instrumentRealtimeCallback("tracks-live", enqueueTracksRealtimePayload);
    const channel = supabase
        .channel("tracks-live")
        .on(
            "postgres_changes",
            { event: "INSERT", schema: "public", table: "tracks", filter: "track_type=eq.aircraft" },
            onTrackChange
        )
        .on(
            "postgres_changes",
            { event: "UPDATE", schema: "public", table: "tracks", filter: "track_type=eq.aircraft" },
            onTrackChange
        )
        .on(
            "postgres_changes",
            // DELETE payloads contain only the primary key; Supabase cannot filter them by track_type.
            { event: "DELETE", schema: "public", table: "tracks" },
            onTrackChange
        )
        .subscribe((status, err) => {
            if (status === "SUBSCRIBED") markTrackerPerf("aircraft", "realtime subscription ready");
            if (status === "CHANNEL_ERROR" && err) {
                recordRealtimeChannelError("tracks-live", err);
                console.error("TRACK ERROR:", err);
            }
        });
    __tracksRealtimeChannel = channel;
    markTrackerPerf("aircraft", "subscription started");
}
function syncTracksRealtimeChannel() {
    if (
        isAircraftTrackingFeatureEnabled() &&
        isLayerEnabled("aircraft") &&
        isStratOpsFeatureEnabled("tracking.aircraftRealtime") &&
        !isDocumentHidden()
    ) {
        startTracksRealtimeChannel();
    } else {
        stopTracksRealtimeChannel();
    }
}
function getAircraftLivePipelineDiagnostics() {
    const publicAir = getPublicAirIngestionDiagnostics();
    return Object.freeze({
        historySyncTimerActive: Boolean(__aircraftLiveSyncTimer),
        historySyncIntervalMs: __aircraftLiveSyncTimer ? getAircraftLiveSyncIntervalMs() : 0,
        realtimeSubscriptionActive: Boolean(__tracksRealtimeChannel),
        historyFetchInFlight: Boolean(__aircraftHistoryLoadingPromise),
        historyFetchState: __aircraftHistoryLoadingPromise ? "loading" : __aircraftHistoryFetchError ? "error" : __aircraftHistoryLastLoadedAt ? "settled" : "idle",
        historyHttpStatus: Number(__aircraftHistoryFetchError?.status) || null,
        historyLastLoadedAt: __aircraftHistoryLastLoadedAt || null,
        publicAir,
        activeTimerCount:
            Number(Boolean(__aircraftLiveSyncTimer)) +
            Number(Boolean(publicAir.pollTimerActive)),
        activeSubscriptionCount: Number(Boolean(__tracksRealtimeChannel)),
    });
}
const LAYER_RUNTIME_CLASS = Object.freeze({
    aircraft: "A-continuous-data",
    naval: "A-continuous-data",
    gnss: "B-periodic-data",
    "orbital-assets": "B-periodic-data",
    strikes: "A-continuous-data",
    missiles: "A-continuous-data",
    drones: "A-continuous-data",
    airstrikes: "A-continuous-data",
    alerts: "A-continuous-data",
    cyber: "A-continuous-data",
    thermal: "A-continuous-data",
    recon: "A-continuous-data",
    seismic: "A-continuous-data",
    "military-bases": "C-static-render",
    terrain: "C-static-render",
    "map-labels": "C-static-render",
    "country-borders": "C-static-render",
    "region-plate": "C-static-render",
    "satellite-imagery": "C-static-render",
    ranges: "C-static-render",
    sweepers: "D-continuous-animation",
    hotspots: "E-dom-overlay",
    aoi: "E-dom-overlay",
    airspace: "E-dom-overlay",
});

function getCollectionLength(collection) {
    const length = Number(collection?.length);
    return Number.isFinite(length) ? length : 0;
}

function getDataSourceEntityCount(viewer) {
    let count = 0;
    const dataSources = viewer?.dataSources;
    for (let index = 0; index < getCollectionLength(dataSources); index += 1) {
        try {
            count += Number(dataSources.get(index)?.entities?.values?.length || 0);
        } catch { }
    }
    return count;
}

function getLayerLifecycleDiagnostics() {
    return Object.freeze(Object.fromEntries(LAYER_DEFS.map((layer) => {
        const current = __layerLifecycleState.get(layer.id) || {};
        return [layer.id, Object.freeze({
            classification: LAYER_RUNTIME_CLASS[layer.id] || "C-static-render",
            enabled: isLayerEnabled(layer.id),
            lastChangedAt: Number(current.lastChangedAt || 0),
            lastActivatedAt: Number(current.lastActivatedAt || 0),
            lastDeactivatedAt: Number(current.lastDeactivatedAt || 0),
        })];
    })));
}

function getStratOpsPerformanceDiagnostics() {
    const viewer = window.__warzoneViewer;
    const aircraft = getLiveTrackDiagnostics();
    const naval = getNavalDiagnostics();
    const sweepers = getSweeperDiagnostics();
    const orbital = window.__getWarzoneMilSatsDiagnostics?.() || null;
    const militaryBases = window.__getWarzoneMilitaryBaseDiagnostics?.() || null;
    const militaryTracks = __militaryTracks?.getDiagnostics?.() || null;
    const viewerEntityCount = Number(viewer?.entities?.values?.length || 0);
    const dataSourceEntityCount = getDataSourceEntityCount(viewer);
    const activeTimers =
        Number(Boolean(__pollTimer)) +
        Number(Boolean(__intelWireRefreshInterval)) +
        Number(Boolean(__intelWireRelativeTimeInterval)) +
        Number(aircraft.activeAircraftTimers || 0) +
        Number(Boolean(sweepers.animationFrameActive)) +
        Number(orbital?.activeSatelliteTimers || 0) +
        Number(Boolean(militaryTracks?.cleanupTimerActive));
    return Object.freeze({
        capturedAt: new Date().toISOString(),
        documentHidden: isDocumentHidden(),
        cesium: Object.freeze({
            viewerEntities: viewerEntityCount,
            dataSourceEntities: dataSourceEntityCount,
            totalEntities: viewerEntityCount + dataSourceEntityCount,
            dataSources: getCollectionLength(viewer?.dataSources),
            primitives: getCollectionLength(viewer?.scene?.primitives),
            groundPrimitives: getCollectionLength(viewer?.scene?.groundPrimitives),
            eventRecords: Number(viewer?.__warzoneEventRenderState?.size || 0),
            requestRenderMode: viewer?.scene?.requestRenderMode === true,
        }),
        activeTimers,
        activeSubscriptions: Number(aircraft.activeAircraftSubscriptions || 0),
        sharedAnimationTasks: Number(window.__warzoneAnimationTaskCount || 0),
        eventPollingActive: Boolean(__pollTimer),
        aircraft,
        naval,
        ranges: getRangeDiagnostics(),
        sweepers,
        gnss: getGnssDiagnostics(),
        gnssRequestActive: Boolean(__gnssInterferenceController),
        orbital,
        militaryBases,
        militaryTracks,
        hotspots: __hotspotLayer?.getDiagnostics?.() || Object.freeze({ active: false }),
        layers: getLayerLifecycleDiagnostics(),
        frameTime: window.__stratopsLastFrameTimeSample || null,
        heap: performance?.memory ? Object.freeze({
            usedJSHeapSize: Number(performance.memory.usedJSHeapSize || 0),
            totalJSHeapSize: Number(performance.memory.totalJSHeapSize || 0),
            jsHeapSizeLimit: Number(performance.memory.jsHeapSizeLimit || 0),
        }) : null,
    });
}

function sampleStratOpsFrameTimes(durationMs = 2000) {
    const duration = Math.max(500, Math.min(10000, Number(durationMs) || 2000));
    return new Promise((resolve) => {
        const samples = [];
        const startedAt = performance.now();
        let previousAt = startedAt;
        const step = (now) => {
            samples.push(Math.max(0, now - previousAt));
            previousAt = now;
            if ((now - startedAt) < duration && !isDocumentHidden()) {
                requestAnimationFrame(step);
                return;
            }
            const sorted = samples.slice(1).sort((a, b) => a - b);
            const percentile = (ratio) => sorted.length
                ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * ratio))]
                : 0;
            const result = Object.freeze({
                durationMs: Math.round(now - startedAt),
                frameCount: sorted.length,
                averageMs: sorted.length ? sorted.reduce((sum, value) => sum + value, 0) / sorted.length : 0,
                p95Ms: percentile(0.95),
                worstMs: sorted[sorted.length - 1] || 0,
            });
            window.__stratopsLastFrameTimeSample = result;
            resolve(result);
        };
        requestAnimationFrame(step);
    });
}
if (typeof window !== "undefined") {
    window.__getWarzoneAircraftPipelineDiagnostics = getAircraftLivePipelineDiagnostics;
    if (isDevInspectionEnvironment()) {
        window.__sampleStratOpsFrameTimes = sampleStratOpsFrameTimes;
        window.__getStratOpsApplicationHealth = () => ({
            regionalEvents: {
                ...__regionalEventFeed,
                state: __regionalEventFeed.state === "ready" && !__eventsCache.length ? "empty" : __regionalEventFeed.state,
                cachedRows: __eventsCache.length,
            },
            statusFeed: {
                state: __statusFeedUnavailable ? "unavailable" : __statusFeedLoading ? "loading" : __statusFeedPartial ? "partial" : !__statusFeedNextRefreshAt ? "waiting" : __statusFeedItemsCache.length ? "available" : "empty",
                cachedRows: __statusFeedItemsCache.length,
            },
            aircraft: { ...getAircraftLivePipelineDiagnostics(), state: getPublicAirFeedStatus().state },
            naval: {
                enabled: isLayerEnabled("naval"),
                state: __navalInitialRequestPending ? "loading" : __navalRegionReadError ? "unavailable" : "idle",
                cachedRows: getAllNavalSnapshots().length,
            },
        });
    }
    if (isDevInspectionEnvironment() || window.__WZ_PERF_DIAGNOSTICS === true) {
        window.__getStratOpsPerformanceDiagnostics = getStratOpsPerformanceDiagnostics;
    }
}
function suspendBackgroundLivePipelines() {
    __visibilityPipelinesSuspended = true;
    if (__foregroundPipelineResumeTimer) {
        window.clearTimeout(__foregroundPipelineResumeTimer);
        __foregroundPipelineResumeTimer = 0;
    }
    if (__foregroundRenderWakeRaf) {
        cancelAnimationFrame(__foregroundRenderWakeRaf);
        __foregroundRenderWakeRaf = 0;
    }
    if (__foregroundAdaptiveRecoveryTimer) {
        clearTimeout(__foregroundAdaptiveRecoveryTimer);
        __foregroundAdaptiveRecoveryTimer = 0;
    }
    clearTimeout(__viewportFetchTimer);
    __viewportFetchTimer = null;
    __viewportFetchSeq += 1;
    __viewportFetchInFlight = false;
    clearTimeout(__aircraftHistoryRefreshTimer);
    __aircraftHistoryRefreshTimer = 0;
    clearTimeout(__aircraftWidgetRenderTimer);
    __aircraftWidgetRenderTimer = 0;
    clearTimeout(__navalWidgetRenderTimer);
    __navalWidgetRenderTimer = 0;
    __pollRequestSeq += 1;
    __pollInFlight = false;
    __pollInFlightSince = 0;
    api.abortPendingRequests?.("events:");
    stopPublicAirIngestion();
    stopAircraftLiveSync();
    stopTracksRealtimeChannel();
    stopEventPollingFallback();
    stopIntelWireRefreshLoop();
}
function resumeForegroundLivePipelines({ backgroundIdleMs = 0 } = {}) {
    const wasSuspended = __visibilityPipelinesSuspended;
    __visibilityPipelinesSuspended = false;
    if (!shouldSuspendMapWork()) startEventPollingFallback();
    startIntelWireRefreshLoop({ forceInitial: false });
    if (isAircraftTrackingFeatureEnabled() && isLayerEnabled("aircraft")) {
        requestFastForegroundAircraftRecovery({
            forceRefresh: wasSuspended || backgroundIdleMs > FOREGROUND_RECOVERY_WORK_THRESHOLD_MS,
            forcePublicRefresh: wasSuspended,
        });
    }
    if (__foregroundPipelineResumeTimer) {
        window.clearTimeout(__foregroundPipelineResumeTimer);
        __foregroundPipelineResumeTimer = 0;
    }
    __foregroundPipelineResumeTimer = window.setTimeout(() => {
        __foregroundPipelineResumeTimer = 0;
        if (isDocumentHidden()) return;
        if (isAircraftTrackingFeatureEnabled() && isLayerEnabled("aircraft")) {
            requestFastForegroundAircraftRecovery({
                forceRefresh: wasSuspended || backgroundIdleMs > FOREGROUND_RECOVERY_WORK_THRESHOLD_MS,
                forcePublicRefresh: wasSuspended,
            });
        }
        if (wasSuspended || backgroundIdleMs > FOREGROUND_RECOVERY_WORK_THRESHOLD_MS) {
            void refreshIntelWireItems({ force: false });
        }
    }, 700);
}
function getAircraftMergeKey(track = {}) {
    const metadata = getAircraftMetadata(track);
    const icao = String(track.icao24 || track.icao || metadata.icao || "")
        .trim()
        .toLowerCase();
    if (icao) return `icao:${icao}`;
    const registration = getAircraftRegistrationLabel(track).toLowerCase();
    if (registration) return `reg:${registration}`;
    const callsign = sanitizeAircraftText(track.callsign || track.flight || metadata.callsign || "")
        .trim()
        .toLowerCase();
    if (callsign) return `callsign:${callsign}`;
    return `track:${String(track.track_key || "")}`;
}
function mergeAircraftWidgetTrack(existing = {}, incoming = {}) {
    const existingMeta = getAircraftMetadata(existing);
    const incomingMeta = getAircraftMetadata(incoming);
    const merged = {
        ...existing,
        ...incoming,
        metadata: {
            ...existingMeta,
            ...incomingMeta,
        },
    };
    merged.track_key = String(incoming.track_key || existing.track_key || "");
    merged.icao24 = String(incoming.icao24 || existing.icao24 || incomingMeta.icao || existingMeta.icao || "").trim().toLowerCase();
    merged.callsign = sanitizeAircraftText(incoming.callsign || existing.callsign || incomingMeta.callsign || existingMeta.callsign || "");
    merged.registration = incoming.registration || existing.registration || incomingMeta.registration || existingMeta.registration || "";
    merged.type_code = incoming.type_code || existing.type_code || incomingMeta.type_code || existingMeta.type_code || "";
    merged.model_name = incoming.model_name || existing.model_name || incomingMeta.model_name || existingMeta.model_name || "";
    merged.operator = incoming.operator || existing.operator || incomingMeta.operator || existingMeta.operator || "";
    merged.country = incoming.country || existing.country || incomingMeta.country || existingMeta.country || "";
    merged.last_seen_at = Math.max(Number(existing.last_seen_at || 0), Number(incoming.last_seen_at || 0), 0);
    merged.active = existing.active === true || incoming.active === true;
    merged.ended_at = merged.active
        ? 0
        : Math.max(Number(existing.ended_at || 0), Number(incoming.ended_at || 0), merged.last_seen_at);
    merged.subcategory = resolveAircraftSubtype(merged);
    return merged;
}
function mergeAircraftWidgetSources(liveItems = [], historyItems = []) {
    const map = new Map();
    historyItems.forEach((track) => {
        if (!track?.track_key) return;
        const key = getAircraftMergeKey(track);
        map.set(key, map.has(key) ? mergeAircraftWidgetTrack(map.get(key), track) : track);
    });
    liveItems.forEach((track) => {
        if (!track?.track_key) return;
        const key = getAircraftMergeKey(track);
        map.set(key, map.has(key) ? mergeAircraftWidgetTrack(map.get(key), track) : track);
    });
    return [...map.values()];
}
function syncAircraftWidgetFilterControls() {
    const filterButtons = [...document.querySelectorAll("[data-aircraft-filter]")];
    if (!filterButtons.length) {
        __aircraftWidgetFilter = "active";
        return;
    }
    filterButtons.forEach((btn) => {
        const value = String(btn.dataset.aircraftFilter || "").toLowerCase();
        const isAll = value === "all";
        if (isAll) {
            btn.hidden = true;
            btn.setAttribute("aria-hidden", "true");
            btn.classList.remove("is-active");
            return;
        }
        btn.hidden = false;
        btn.removeAttribute("aria-hidden");
        btn.classList.toggle("is-active", value === __aircraftWidgetFilter);
    });
}
function normalizeAircraftCountryFilterValue(country = "") {
    return sanitizeAircraftText(country || "Unknown").trim().toLowerCase() || "unknown";
}
function getAircraftCountryFilterOptions(items = []) {
    const map = new Map();
    (Array.isArray(items) ? items : []).forEach((track) => {
        const label = getAircraftCountryLabel(track);
        const value = normalizeAircraftCountryFilterValue(label);
        if (value === "unknown") return;
        if (!map.has(value)) {
            map.set(value, label || "Unknown");
        }
    });
    return [...map.entries()]
        .map(([value, label]) => ({ value, label }))
        .sort((a, b) => a.label.localeCompare(b.label));
}
function updateAircraftWidgetTitleCount(total = 0) {
    const titleEl = document.getElementById("widget-aircraft-title");
    if (!titleEl) return;
    const count = Math.max(0, Math.floor(Number(total) || 0));
    const capped = Math.min(LIVE_AIRCRAFT_WIDGET_TITLE_MAX_COUNT, count);
    const highValueCount = Math.max(0, Math.floor(Number(titleEl.dataset.hvaCount || 0) || 0));
    titleEl.textContent = `Air Tracker (${capped})${highValueCount ? ` • ${highValueCount} HVA` : ""}`;
}
function updateAircraftWidgetHighValueCount(count = 0) {
    const titleEl = document.getElementById("widget-aircraft-title");
    if (!titleEl) return;
    titleEl.dataset.hvaCount = String(Math.max(0, Math.floor(Number(count) || 0)));
}
function updateNavalWidgetTitleCount(total = 0, highValueTotal = 0) {
    const titleEl = document.getElementById("widget-naval-title");
    if (!titleEl) return;
    const count = Math.max(0, Math.floor(Number(total) || 0));
    const highValueCount = Math.max(0, Math.floor(Number(highValueTotal) || 0));
    titleEl.textContent = `Naval Tracker (${count})${highValueCount ? ` • ${highValueCount} HVA` : ""}`;
}
function syncAircraftCountryFilterControls(countrySourceItems = []) {
    const countrySelect = document.getElementById("wz-aircraft-filter-country");
    if (!countrySelect) return;
    const options = getAircraftCountryFilterOptions(countrySourceItems);
    const optionKey = options
        .map((option) => `${option.value}:${option.label}`)
        .join("|");
    if (countrySelect.dataset.optionKey !== optionKey) {
        countrySelect.innerHTML = "";
        const allOption = document.createElement("option");
        allOption.value = "all";
        allOption.textContent = "All Countries";
        countrySelect.appendChild(allOption);
        options.forEach((option) => {
            const nextOption = document.createElement("option");
            nextOption.value = option.value;
            nextOption.textContent = option.label;
            countrySelect.appendChild(nextOption);
        });
        countrySelect.dataset.optionKey = optionKey;
    }
    const allowedValues = new Set(["all", ...options.map((option) => option.value)]);
    const selectedValue = normalizeAircraftCountryFilterValue(__aircraftWidgetCountryFilter || "all");
    if (!allowedValues.has(selectedValue)) {
        __aircraftWidgetCountryFilter = "all";
    }
    countrySelect.value = __aircraftWidgetCountryFilter || "all";
}
function syncAircraftGlobeVisibilityFilter() {
    const subtype = String(__aircraftWidgetSubtypeFilter || "all").toLowerCase();
    const country = normalizeAircraftCountryFilterValue(__aircraftWidgetCountryFilter || "all");
    const signature = `${subtype}|${country}|${getActiveRegion?.()?.id || "global"}`;
    if (__aircraftGlobeFilterSignature === signature) return;
    __aircraftGlobeFilterSignature = signature;
    setLiveTrackVisibilityFilter((track) => {
        if (isClearlyNavalContact(track)) return false;
        if (!isTrackerItemVisibleInScope(track, "region")) return false;
        const trackSubtype = String(resolveAircraftSubtype(track) || "").toLowerCase();
        if (subtype !== "all" && trackSubtype !== subtype) return false;
        return country === "all" ||
            normalizeAircraftCountryFilterValue(getAircraftCountryLabel(track)) === country;
    });
}
function syncNavalGlobeVisibilityFilter() {
    const subtype = normalizeNavalSubtype(String(__navalWidgetSubtypeFilter || "all")) || "all";
    const signature = `${subtype}|${__navalWidgetStatusFilter}|${getActiveRegion?.()?.id || "global"}|${Math.floor(Date.now() / 60_000)}`;
    if (__navalGlobeFilterSignature === signature) return;
    __navalGlobeFilterSignature = signature;
    setNavalVisibilityFilter((vessel) => (
        isTrackerItemVisibleInScope(vessel, "region") &&
        (subtype === "all" || normalizeNavalSubtype(vessel.subcategory) === subtype) &&
        matchesNavalContactStatus(getNavalContactStatus(vessel.last_seen_at), __navalWidgetStatusFilter)
    ));
}
function prioritizeSelectedAircraftWidgetItem(items = [], trackKey = "") {
    const selectedTrackKey = String(trackKey || "").trim();
    if (!selectedTrackKey || !Array.isArray(items) || !items.length) {
        return Array.isArray(items) ? items : [];
    }
    const selectedIndex = items.findIndex(
        (track) => String(track?.track_key || "").trim() === selectedTrackKey
    );
    if (selectedIndex <= 0) {
        return items;
    }
    const prioritizedItems = [...items];
    const [selectedTrack] = prioritizedItems.splice(selectedIndex, 1);
    prioritizedItems.unshift(selectedTrack);
    return prioritizedItems;
}
function getAircraftWidgetItems() {
    __aircraftWidgetScopeFilter = "region";
    if (!isLayerEnabled("aircraft")) {
        return {
            allItems: [],
            baseItems: [],
            categoryItems: [],
            items: [],
            highValueItems: [],
            filteredCount: 0,
            emptyMessage: "Aircraft layer is off",
        };
    }
    const categoryItems = [];
    const liveItems = getAllLiveTrackSnapshots({ includePathHistory: false })
        .map((track) => ({ ...track, subcategory: track.__manualAircraftOverride ? "transport" : resolveAircraftSubtype(track) }))
        .filter((track) => isAircraftTrackSubtype(track.subcategory))
        .filter((track) => (track.__manualAircraftOverride && track.track_key === __manualAircraftSearch.trackKey) || !shouldExcludeFromMilitaryAircraftTracker(track))
        .filter((track) => String(track.subcategory || "").toLowerCase() !== "trainer")
        .filter((track) => {
            const inRegion = isTrackerItemVisibleInScope(track, __aircraftWidgetScopeFilter);
            if (track.active && inRegion) categoryItems.push(track);
            return (track.__manualAircraftOverride && track.track_key === __manualAircraftSearch.trackKey) || inRegion;
        })
        .filter((track) => !track.__realtimeRenderPending ||
            window.__warzoneViewer?.entities?.getById?.(`track-${track.track_key}`));
    const recentCutoff = Date.now() - AIRCRAFT_RECENT_WINDOW_MS;
    const historySourceItems = (__aircraftHistoryCache || []).filter((track) => {
        if (__aircraftWidgetFilter === "active") return track.active;
        if (__aircraftWidgetFilter === "recent") {
            return track.active || Number(track.last_seen_at || 0) >= recentCutoff;
        }
        return true;
    });
    const historyItems = historySourceItems
        .map((track) => ({ ...track, subcategory: resolveAircraftSubtype(track) }))
        .filter((track) => !__aircraftHistorySeeding || !track.active || __seededAircraftTrackKeys.has(String(track.track_key)))
        .filter((track) => isAircraftTrackSubtype(track.subcategory))
        .filter((track) => !shouldExcludeFromMilitaryAircraftTracker(track))
        .filter((track) => String(track.subcategory || "").toLowerCase() !== "trainer")
        .filter((track) => isTrackerItemVisibleInScope(track, __aircraftWidgetScopeFilter));
    const allItems = mergeAircraftWidgetSources(liveItems, historyItems);
    const liveKeys = new Set(liveItems.map((track) => getAircraftMergeKey(track)));
    let baseItems = [];
    if (__aircraftWidgetFilter === "recent") {
        baseItems = allItems.filter((track) =>
            Number(track.last_seen_at || 0) >= recentCutoff
        );
    } else if (__aircraftWidgetFilter === "ended") {
        baseItems = allItems.filter((track) => !track.active);
    } else {
        baseItems = isDatabaseAircraftLiveSourceEnabled()
            ? allItems.filter((track) => track.active)
            : allItems.filter((track) => track.active && liveKeys.has(getAircraftMergeKey(track)));
    }
    let items = baseItems;
    if (__aircraftWidgetSubtypeFilter && __aircraftWidgetSubtypeFilter !== "all") {
        items = items.filter(
            (track) => String(track.subcategory || "").toLowerCase() === __aircraftWidgetSubtypeFilter
        );
    }
    let activeCountryItems = [];
    if (document.getElementById("wz-aircraft-filter-country") || __aircraftWidgetCountryFilter !== "all") {
        activeCountryItems = isDatabaseAircraftLiveSourceEnabled()
            ? allItems.filter((track) => track.active)
            : allItems.filter((track) => track.active && liveKeys.has(getAircraftMergeKey(track)));
        if (__aircraftWidgetSubtypeFilter && __aircraftWidgetSubtypeFilter !== "all") {
            activeCountryItems = activeCountryItems.filter(
                (track) => String(track.subcategory || "").toLowerCase() === __aircraftWidgetSubtypeFilter
            );
        }
        const countryOptions = getAircraftCountryFilterOptions(activeCountryItems);
        const allowedCountryValues = new Set(countryOptions.map((option) => option.value));
        const selectedCountryValue = normalizeAircraftCountryFilterValue(__aircraftWidgetCountryFilter || "all");
        if (selectedCountryValue !== "all" && !allowedCountryValues.has(selectedCountryValue)) {
            __aircraftWidgetCountryFilter = "all";
        }
        if (selectedCountryValue !== "all" && allowedCountryValues.has(selectedCountryValue)) {
            items = items.filter(
                (track) => normalizeAircraftCountryFilterValue(getAircraftCountryLabel(track)) === selectedCountryValue
            );
        }
    }
    const manualItem = liveItems.find((track) => track.__manualAircraftOverride && track.track_key === __manualAircraftSearch.trackKey);
    if (manualItem && !items.some((track) => track.track_key === manualItem.track_key)) {
        items = [manualItem, ...items];
    }
    const highValueItems = isHighValueAssetDetectionEnabled()
        ? allItems
            .filter((track) => track.active && !track.__manualAircraftOverride)
            .filter((track) => getHighValueAircraftMeta(track))
        : [];
    const selection = getLiveTrackSelection();
    const selectedTrack = baseItems.find(
        (track) => String(track?.track_key || "") === String(selection.track_key || "")
    );
    if (selectedTrack && !items.some(
        (track) => String(track?.track_key || "") === String(selection.track_key || "")
    )) {
        items = [selectedTrack, ...items];
    }
    const filteredCount = items.length;
    items = prioritizeSelectedAircraftWidgetItem(
        [...items].sort((a, b) => Number(b.last_seen_at || 0) - Number(a.last_seen_at || 0)),
        selection.track_key
    ).slice(0, LIVE_AIRCRAFT_WIDGET_MAX_ITEMS * __aircraftWidgetPage);
    const historicalAvailable = !items.length && (__aircraftHistoryCache || []).some((track) =>
        !track.active && isAircraftTrackSubtype(resolveAircraftSubtype(track)) &&
        !shouldExcludeFromMilitaryAircraftTracker(track) && resolveAircraftSubtype(track) !== "trainer" &&
        isTrackerItemVisibleInScope(track, __aircraftWidgetScopeFilter));
    const feed = aircraftFeedPresentation({
        loading: Boolean(__aircraftHistoryLoadingPromise || __aircraftHistorySeeding),
        error: __aircraftHistoryFetchError,
        backoff: !items.length && window.__stratopsConfig?.enablePublicAirFallback === true && getPublicAirFeedStatus().state === "backoff",
        count: items.length, historicalAvailable,
        delayed: items.length > 0 && items.every((track) => !track.active),
        emptyMessage: __aircraftWidgetSubtypeFilter !== "all"
            ? `No ${formatAircraftSubtypeLabel(__aircraftWidgetSubtypeFilter)} aircraft in selected region.` : null,
    });
    return {
        allItems,
        baseItems,
        categoryItems,
        activeCountryItems,
        items,
        highValueItems,
        filteredCount,
        emptyMessage: feed.message,
        feedState: feed.state,
        showFeedStatus: feed.showWithItems === true,
    };
}
function ensureAircraftWidgetEmptyState(container, hasItems, message = "No aircraft logs in the current filter") {
    let emptyEl = container.querySelector(".wz-aircraft-empty");
    if (!hasItems) {
        if (!emptyEl) {
            emptyEl = document.createElement("div");
            emptyEl.className = "wz-aircraft-empty";
            container.appendChild(emptyEl);
        }
        if (emptyEl.textContent !== message) emptyEl.textContent = message;
        return;
    }
    if (emptyEl) {
        emptyEl.remove();
    }
}
function getAircraftWidgetActionLabel(track, selection) {
    const isSelected = selection.track_key === track.track_key;
    return track.active
        ? (isSelected ? "Unfocus" : "Focus")
        : (isSelected ? "Hide" : "Replay");
}
function getAircraftWidgetTimeLabel(track) {
    return track.active
        ? formatAircraftLastSeen(track.last_seen_at)
        : formatAircraftEndedAt(track.ended_at || track.last_seen_at);
}
function updateAircraftWidgetCard(card, track, selection) {
    if (!card || !track) return;
    const detailLabel = getAircraftWidgetDetailLabel(track);
    const telemetry = getAircraftTelemetry(track);
    const affiliationLabel = [telemetry.operator, telemetry.country].filter(Boolean).join(" / ") || "Unavailable";
    const title = getAircraftDisplayTitle(track);
    const isSelected = selection.track_key === track.track_key;
    const isFocusDisabled = !getAssetFocusController().canEnterFocus({
        assetType: "aircraft",
        assetId: track.track_key,
    });
    const statusLabel = getAircraftWidgetStatusLabel(track);
    const timeLabel = getAircraftWidgetTimeLabel(track);
    const actionLabel = getAircraftWidgetActionLabel(track, selection);
    const altitudeLabel = telemetry.altitudeLabel;
    const speedLabel = telemetry.speedLabel;
    const headingLabel = telemetry.direction;
    const expanded = isSelected && selection.mode === "focus" && __aircraftCollapsedDetailsKey !== track.track_key;
    const action = track.active
        ? (isSelected ? "unlock" : "focus")
        : (isSelected ? "hide" : "replay");
    const renderSignature = [
        track.active ? "1" : "0",
        isSelected ? "1" : "0",
        isFocusDisabled ? "1" : "0",
        statusLabel,
        title,
        timeLabel,
        detailLabel,
        affiliationLabel,
        altitudeLabel,
        speedLabel,
        headingLabel,
        action,
        actionLabel,
        expanded, JSON.stringify(telemetry.fields),
    ].join("\u001f");
    if (
        card.dataset.renderSignature === renderSignature &&
        card.querySelector(".wz-aircraft-item__top") &&
        card.querySelector(".wz-aircraft-item__meta") &&
        card.querySelector(".wz-aircraft-item__stats") &&
        card.querySelector(".wz-aircraft-item__foot") &&
        card.querySelector(".wz-aircraft-technical-details")?.style.display === (expanded ? "grid" : "none")
    ) {
        return;
    }
    recordRealtimeWork("domUpdates");
    card.className = `wz-aircraft-item ${track.active ? "is-active" : "is-ended"} ${isSelected ? "is-selected" : ""} ${isFocusDisabled ? "is-focus-disabled" : ""}`;
    card.dataset.trackKey = String(track.track_key || "");
    let top = card.querySelector(".wz-aircraft-item__top");
    let titleEl = card.querySelector(".wz-aircraft-item__title");
    let timeEl = card.querySelector(".wz-aircraft-item__time");
    let meta = card.querySelector(".wz-aircraft-item__meta");
    let stats = card.querySelector(".wz-aircraft-item__stats");
    let foot = card.querySelector(".wz-aircraft-item__foot");
    let actionBtn = card.querySelector(".wz-aircraft-action");
    if (!top) {
        top = document.createElement("div");
        top.className = "wz-aircraft-item__top";
        titleEl = document.createElement("strong");
        titleEl.className = "wz-aircraft-item__title";
        timeEl = document.createElement("span");
        timeEl.className = "wz-aircraft-item__time";
        top.appendChild(titleEl);
        top.appendChild(timeEl);
        card.appendChild(top);
    }
    if (!meta) {
        meta = document.createElement("div");
        meta.className = "wz-aircraft-item__meta";
        meta.appendChild(document.createElement("span"));
        meta.appendChild(document.createElement("span"));
        card.appendChild(meta);
    }
    if (!stats) {
        stats = document.createElement("div");
        stats.className = "wz-aircraft-item__stats";
        stats.appendChild(document.createElement("span"));
        stats.appendChild(document.createElement("span"));
        stats.appendChild(document.createElement("span"));
        card.appendChild(stats);
    }
    if (!foot) {
        foot = document.createElement("div");
        foot.className = "wz-aircraft-item__foot";
        actionBtn = document.createElement("button");
        actionBtn.type = "button";
        actionBtn.className = "wz-aircraft-action btn-primary";
        actionBtn.appendChild(document.createElement("span"));
        actionBtn.appendChild(document.createTextNode(""));
        foot.appendChild(actionBtn);
        card.appendChild(foot);
    }
    titleEl = card.querySelector(".wz-aircraft-item__title");
    timeEl = card.querySelector(".wz-aircraft-item__time");
    actionBtn = card.querySelector(".wz-aircraft-action");
    let statusWrap = titleEl.querySelector(".wz-aircraft-title__status");
    let statusIcon = statusWrap?.querySelector(".static-icon.stratops-ico-assets-air-1") || null;
    let titleText = titleEl.querySelector(".wz-aircraft-title__text");
    if (!statusWrap) {
        statusWrap = document.createElement("span");
        statusWrap.className = "wz-aircraft-title__status";
        statusIcon = document.createElement("span");
        statusIcon.className = "static-icon stratops-ico-assets-air-1";
        statusIcon.setAttribute("aria-hidden", "true");
        statusWrap.appendChild(statusIcon);
        titleEl.appendChild(statusWrap);
    }
    if (!titleText) {
        titleText = document.createElement("span");
        titleText.className = "wz-aircraft-title__text";
        titleEl.appendChild(titleText);
    }
    statusWrap.className = `wz-aircraft-title__status ${track.active ? "is-active" : "is-ended"}`;
    statusWrap.setAttribute("aria-label", statusLabel);
    titleText.textContent = String(title || "").toUpperCase();
    timeEl.textContent = String(timeLabel || "").toUpperCase();
    const metaSpans = meta.querySelectorAll("span");
    if (metaSpans[0]) {
        metaSpans[0].dataset.label = "Type";
        metaSpans[0].textContent = String(detailLabel || "").toUpperCase();
    }
    if (metaSpans[1]) {
        metaSpans[1].dataset.label = "Operator";
        metaSpans[1].textContent = String(affiliationLabel || "").toUpperCase();
    }
    const statSpans = stats.querySelectorAll("span");
    if (statSpans[0]) {
        statSpans[0].dataset.label = "ALT";
        statSpans[0].textContent = String(altitudeLabel || "").toUpperCase();
    }
    if (statSpans[1]) {
        statSpans[1].dataset.label = "Speed";
        statSpans[1].textContent = String(speedLabel || "").toUpperCase();
    }
    if (statSpans[2]) {
        statSpans[2].dataset.label = "Direction";
        statSpans[2].textContent = String(headingLabel || "").toUpperCase();
    }
    actionBtn.dataset.trackAction = action;
    let details = card.querySelector(".wz-aircraft-technical-details");
    if (!details) {
        details = document.createElement("div");
        details.className = "wz-aircraft-item__stats wz-aircraft-technical-details";
        card.insertBefore(details, foot);
    }
    details.hidden = !expanded;
    details.style.display = expanded ? "grid" : "none";
    if (expanded) renderAircraftTelemetry(details, telemetry.fields, true);

    let collapse = foot.querySelector("[data-aircraft-details-toggle]");
    if (!collapse) {
        collapse = document.createElement("button");
        collapse.type = "button";
        collapse.className = "btn-secondary white";
        collapse.innerHTML = '<span aria-hidden="true"></span>';
        foot.appendChild(collapse);
    }
    collapse.dataset.aircraftDetailsToggle = track.track_key;
    const showDetailsToggle = isSelected && selection.mode === "focus";
    collapse.hidden = !showDetailsToggle;
    // Some StratOps button CSS overrides the browser's [hidden] rule.
    collapse.style.display = showDetailsToggle ? "" : "none";
    collapse.textContent = expanded ? "Collapse" : "Expand";
    collapse.setAttribute("aria-expanded", String(expanded));
    actionBtn.dataset.trackToggle = String(track.track_key || "");
    actionBtn.disabled = isFocusDisabled;
    actionBtn.setAttribute("aria-disabled", isFocusDisabled ? "true" : "false");
    actionBtn.classList.toggle("is-focus-disabled", isFocusDisabled);
    // Only the focused aircraft has an action while a global focus is active.
    actionBtn.hidden = isFocusDisabled && !isSelected;
    actionBtn.style.display = actionBtn.hidden ? "none" : "";
    const actionIcon = actionBtn.querySelector("span") || document.createElement("span");
    if (!actionIcon.parentNode) {
        actionBtn.appendChild(actionIcon);
        actionBtn.appendChild(document.createTextNode(""));
    }
    actionIcon.setAttribute("aria-hidden", "true");
    if (!actionIcon.nextSibling) {
        actionBtn.appendChild(document.createTextNode(actionLabel));
    } else {
        actionIcon.nextSibling.textContent = actionLabel;
    }
    card.dataset.renderSignature = renderSignature;
}

function renderAircraftMovementsWidget() {
    const container = document.getElementById("wz-aircraft-panel");
    const subtypeSelect = document.getElementById("wz-aircraft-filter-subtype");
    if (!container) return;
    recordRealtimeWork("widgetFullRefreshes");
    __aircraftWidgetScopeFilter = "region";
    syncAircraftWidgetFilterControls();
    const { items, categoryItems, activeCountryItems, highValueItems, filteredCount, emptyMessage, feedState, showFeedStatus } = getAircraftWidgetItems();
    updateAircraftWidgetHighValueCount(highValueItems.length);
    updateAircraftWidgetTitleCount(filteredCount);
    notifyHighValueAssets("aircraft", highValueItems);
    const selection = getLiveTrackSelection();
    syncTrackerSubtypeOptions(subtypeSelect, getAircraftSubtypeOptions(categoryItems), __aircraftWidgetSubtypeFilter, formatAircraftSubtypeLabel);
    syncAircraftCountryFilterControls(activeCountryItems);
    syncAircraftGlobeVisibilityFilter();
    const existingCards = [...container.querySelectorAll(".wz-aircraft-item")];
    const existingCardMap = new Map(
        existingCards.map((card) => [String(card.dataset.trackKey || ""), card])
    );
    const wantedKeys = new Set(items.map((track) => String(track.track_key || "")));
    existingCards.forEach((card) => {
        const key = String(card.dataset.trackKey || "");
        if (!wantedKeys.has(key)) {
            card.remove();
            existingCardMap.delete(key);
        }
    });
    container.dataset.feedState = feedState || "off";
    ensureAircraftWidgetEmptyState(container, items.length > 0 && !showFeedStatus, emptyMessage);
    if (!items.length) {
        container.querySelector(".wz-aircraft-load-more")?.remove();
        return;
    }
    const cardsInOrder = [];
    items.forEach((track) => {
        const trackKey = String(track.track_key || "");
        let card = existingCardMap.get(trackKey) || null;
        if (!card) {
            card = document.createElement("article");
            if (!card) return;
            card.className = "wz-aircraft-item";
            card.dataset.trackKey = trackKey;
        }
        updateAircraftWidgetCard(card, track, selection);
        cardsInOrder.push(card);
    });
    let previousCard = null;
    cardsInOrder.forEach((card) => {
        const expectedNode = previousCard
            ? previousCard.nextElementSibling
            : container.querySelector(".wz-aircraft-item");
        if (card !== expectedNode) {
            container.insertBefore(card, expectedNode || null);
        }
        previousCard = card;
    });
    markTrackerPerf("aircraft", "first tracker row rendered");

    // Load More button
    let nextLoadMoreBtn = container.querySelector(".wz-aircraft-load-more");
    const allForCount = Math.max(0, Number(filteredCount || 0));
    const shownCount = items.length;
    const hasMore = allForCount > shownCount;
    if (hasMore) {
        if (!nextLoadMoreBtn) {
            nextLoadMoreBtn = document.createElement("button");
            nextLoadMoreBtn.type = "button";
            nextLoadMoreBtn.className = "wz-aircraft-load-more btn-secondary white";
            nextLoadMoreBtn.dataset.aircraftLoadMore = "1";
            nextLoadMoreBtn.appendChild(document.createElement("span"));
            nextLoadMoreBtn.appendChild(document.createTextNode(""));
        }
        const remaining = Math.min(LIVE_AIRCRAFT_WIDGET_MAX_ITEMS, Math.max(0, allForCount - shownCount));
        const labelNode = nextLoadMoreBtn.querySelector("span")?.nextSibling;
        if (labelNode) {
            labelNode.textContent = `Load More (${remaining} more)`;
        }
        if (nextLoadMoreBtn.parentNode !== container || nextLoadMoreBtn !== container.lastElementChild) {
            container.appendChild(nextLoadMoreBtn);
        }
    } else {
        nextLoadMoreBtn?.remove();
    }
}
function normalizeManualAircraftIdentifier(value = "") {
    return normalizeAircraftIdentifier(value);
}
function logManualAircraftSearch(message = "", details = {}) {
    if (!isDevInspectionEnvironment()) return;
    console.info(`[AIR SEARCH] ${message}`, details);
}
function setManualAircraftSearchStatus(message = "", isError = false) {
    const status = document.getElementById("wz-aircraft-debug-search-status");
    if (status) {
        status.textContent = message;
        status.classList.toggle("is-error", Boolean(message && isError));
    }
}
function stopManualAircraftSearch({ clearSelection = false } = {}) {
    const state = __manualAircraftSearch;
    const trackKey = state.trackKey;
    const removeTemporaryTrack = Boolean(trackKey && !state.reused);
    state.generation += 1;
    if (state.timer) window.clearTimeout(state.timer);
    state.timer = 0;
    state.controller?.abort();
    state.controller = null;
    state.identifier = "";
    state.trackKey = "";
    state.reused = false;
    if (clearSelection && trackKey && getLiveTrackSelection().track_key === trackKey) {
        clearLiveTrackSelection({ resetCamera: false });
    }
    if (removeTemporaryTrack) removeManualLiveTrack(trackKey);
    const input = document.getElementById("wz-aircraft-debug-search");
    if (input) input.value = "";
    setManualAircraftSearchStatus("");
    requestAircraftMovementsWidgetRender(0);
}
export function stopDeveloperAircraftSearch() {
    if (isLocalDeveloperFeatureEnabled("aircraftTracker")) stopManualAircraftSearch();
}
function findExistingManualAircraftMatch(identifier, track = null) {
    const requestedIcao = normalizeManualAircraftIdentifier(track?.icao24);
    const requestedIdentifier = normalizeManualAircraftIdentifier(identifier);
    const requestedCandidates = new Set(getAircraftIdentifierCandidates(requestedIdentifier));
    return getAllLiveTrackSnapshots({ includePathHistory: false }).find((candidate) => {
        if (!candidate.active || candidate.__manualAircraftOverride ||
            !window.__warzoneViewer?.entities?.getById?.(`track-${candidate.track_key}`)) return false;
        const metadata = getAircraftMetadata(candidate);
        const candidateIcao = normalizeManualAircraftIdentifier(candidate.icao24 || metadata.icao);
        if (requestedIcao && candidateIcao) return requestedIcao === candidateIcao;
        return [candidate.icao24, candidate.callsign, candidate.flight, candidate.registration,
            candidate.track_key, metadata.icao, metadata.callsign, metadata.registration]
            .some((value) => requestedCandidates.has(normalizeManualAircraftIdentifier(value)));
    }) || null;
}
function scheduleManualAircraftUpdate(generation) {
    const state = __manualAircraftSearch;
    if (generation !== state.generation || state.reused || !state.trackKey) return;
    state.timer = window.setTimeout(async () => {
        state.timer = 0;
        if (generation !== state.generation) return;
        if (document.hidden) {
            scheduleManualAircraftUpdate(generation);
            return;
        }
        state.controller = new AbortController();
        try {
            const track = await api.lookupAircraft(state.identifier, { signal: state.controller.signal });
            if (generation !== state.generation || !track ||
                normalizeManualAircraftIdentifier(track.icao24) !== normalizeManualAircraftIdentifier(state.trackKey.replace(/^manual-aircraft-/, ""))) return;
            upsertLiveTrack({ ...track, track_key: state.trackKey, subcategory: "transport",
                asset_key: "Transport-C17", __manualAircraftOverride: true });
            requestAircraftMovementsWidgetRender(0);
        } catch (error) {
            if (generation === state.generation && error.name !== "AbortError") {
                setManualAircraftSearchStatus(error.message || "Aircraft update unavailable", true);
            }
        } finally {
            if (generation === state.generation) {
                state.controller = null;
                scheduleManualAircraftUpdate(generation);
            }
        }
    }, 20000);
}
async function searchManualAircraft(identifier) {
    const state = __manualAircraftSearch;
    if (!/^[A-Z0-9-]{2,24}$/.test(identifier)) {
        setManualAircraftSearchStatus("Enter a callsign, ICAO hex, or registration.", true);
        return;
    }
    if (!isAircraftTrackingFeatureEnabled() || !isLayerEnabled("aircraft")) {
        setManualAircraftSearchStatus("Enable the aircraft layer first.", true);
        return;
    }
    stopManualAircraftSearch({ clearSelection: true });
    const generation = state.generation;
    state.identifier = identifier;
    logManualAircraftSearch("original query", { originalQuery: identifier });
    logManualAircraftSearch("normalized query", { normalizedQuery: normalizeManualAircraftIdentifier(identifier) });
    logManualAircraftSearch("generated aliases", { aliases: getAircraftIdentifierAliases(identifier) });
    setManualAircraftSearchStatus("Searching live aircraft…");
    const existing = findExistingManualAircraftMatch(identifier);
    logManualAircraftSearch("existing military cache match", { matched: Boolean(existing), trackKey: existing?.track_key || "" });
    if (existing) {
        if (getLiveTrackSelection().track_key) clearLiveTrackSelection({ resetCamera: false });
        state.trackKey = existing.track_key;
        state.reused = true;
        if (focusLiveTrack(existing.track_key)) {
            setManualAircraftSearchStatus(`Focused ${existing.callsign || existing.icao24 || identifier}.`);
        } else {
            stopManualAircraftSearch();
            setManualAircraftSearchStatus("Aircraft focus unavailable.", true);
        }
        return;
    }
    state.controller = new AbortController();
    try {
        logManualAircraftSearch("live lookup started", { identifier, aliases: getAircraftIdentifierAliases(identifier) });
        const track = await api.lookupAircraft(identifier, { signal: state.controller.signal });
        if (generation !== state.generation) return;
        if (!track?.icao24) throw new Error("No live aircraft position found");
        logManualAircraftSearch("live lookup result", {
            sourceResponseCount: Number(track.__lookupMeta?.source_response_count || 0),
            matchedCallsign: track.callsign || "",
            matchedFlight: track.flight || "",
            matchedHex: track.icao24 || "",
            registration: track.registration || "",
            lat: track.lat,
            lon: track.lon,
            result: "matched",
        });
        const militaryTrack = findExistingManualAircraftMatch(identifier, track);
        if (getLiveTrackSelection().track_key) clearLiveTrackSelection({ resetCamera: false });
        if (militaryTrack) {
            state.trackKey = militaryTrack.track_key;
            state.reused = true;
            if (!focusLiveTrack(militaryTrack.track_key)) throw new Error("Aircraft focus unavailable");
        } else {
            state.trackKey = `manual-aircraft-${track.icao24}`;
            const entity = upsertLiveTrack({ ...track, track_key: state.trackKey, subcategory: "transport",
                asset_key: "Transport-C17", __manualAircraftOverride: true });
            if (!entity || !focusLiveTrack(state.trackKey)) throw new Error("Aircraft focus unavailable");
            scheduleManualAircraftUpdate(generation);
        }
        setManualAircraftSearchStatus(`Focused ${track.callsign || track.registration || track.icao24}.`);
        requestAircraftMovementsWidgetRender(0);
    } catch (error) {
        if (generation !== state.generation) return;
        logManualAircraftSearch("result", { result: "not_found", reason: error?.message || "lookup_failed" });
        stopManualAircraftSearch();
        if (error.name !== "AbortError") setManualAircraftSearchStatus(error.message || "Aircraft lookup unavailable", true);
    } finally {
        if (generation === state.generation) state.controller = null;
    }
}
function bindManualAircraftSearch() {
    if (!isLocalDeveloperFeatureEnabled("aircraftTracker")) return;
    const form = document.getElementById("wz-aircraft-debug-search-form");
    const slot = document.getElementById("wz-dev-aircraft-search-slot");
    if (!form || !slot || form.dataset.devBound === "1") return;
    slot.appendChild(form);
    form.hidden = false;
    form.dataset.devBound = "1";
    form.addEventListener("submit", (event) => {
        event.preventDefault();
        const input = document.getElementById("wz-aircraft-debug-search");
        void searchManualAircraft(normalizeManualAircraftIdentifier(input?.value));
    });
    document.addEventListener("wz:aircraft-track-selected", (event) => {
        const key = __manualAircraftSearch.trackKey;
        if (!key || event.detail?.trackKey === key) return;
        queueMicrotask(() => {
            if (__manualAircraftSearch.trackKey === key) stopManualAircraftSearch();
        });
    });
}
function logFocusedAircraftTrail(message = "", details = {}) {
    if (!isDevInspectionEnvironment()) return;
    console.info(`[AIR TRAIL] ${message}`, details);
}
function cancelFocusedAircraftTrailHistory() {
    __focusedAircraftTrailHistory.generation += 1;
    __focusedAircraftTrailHistory.controller?.abort();
    __focusedAircraftTrailHistory.controller = null;
    __focusedAircraftTrailHistory.trackKey = "";
}
async function loadFocusedAircraftTrailHistory(trackKey = "") {
    cancelFocusedAircraftTrailHistory();
    const state = __focusedAircraftTrailHistory;
    const generation = state.generation;
    state.trackKey = trackKey;
    const track = getAllLiveTrackSnapshots({ includePathHistory: true })
        .find((candidate) => String(candidate.track_key || "") === trackKey);
    if (!track) return;
    const identifier = String(track.icao24 || track.track_key || "").trim();
    const localPoints = Array.isArray(track.path_history) ? track.path_history.length : 0;
    logFocusedAircraftTrail("focus aircraft", { trackKey });
    logFocusedAircraftTrail("ICAO24", { icao24: track.icao24 || "" });
    logFocusedAircraftTrail("flight/session", { flight: track.flight || track.callsign || "", sessionRule: "45-minute-gap-or-takeoff" });
    logFocusedAircraftTrail("local points", { count: localPoints });
    if (!identifier) return;
    state.controller = new AbortController();
    logFocusedAircraftTrail("history lookup started", { identifier });
    try {
        const result = await api.getAircraftTrackHistory(identifier, { signal: state.controller.signal });
        const selection = getLiveTrackSelection();
        if (
            generation !== state.generation ||
            state.trackKey !== trackKey ||
            selection.mode !== "focus" ||
            selection.track_key !== trackKey
        ) return;
        const points = Array.isArray(result.points) ? result.points : [];
        logFocusedAircraftTrail("history points received", { count: points.length, source: result.meta?.source || "" });
        const merged = mergeLiveTrackHistory(trackKey, points);
        logFocusedAircraftTrail("earliest timestamp", { timestamp: merged.earliestTimestamp || null });
        logFocusedAircraftTrail("latest timestamp", { timestamp: merged.latestTimestamp || null });
        logFocusedAircraftTrail("points after dedupe", { count: merged.points || 0 });
        logFocusedAircraftTrail("points after simplification", { count: Math.min(320, merged.renderedPoints || 0) });
    } catch (error) {
        if (error?.name !== "AbortError") {
            logFocusedAircraftTrail("history lookup unavailable", { reason: error?.message || "lookup_failed" });
        }
    } finally {
        if (generation === state.generation) state.controller = null;
    }
}
function bindFocusedAircraftTrailHistory() {
    const state = __focusedAircraftTrailHistory;
    if (state.bound) return;
    state.bound = true;
    document.addEventListener("wz:aircraft-track-selected", (event) => {
        const trackKey = String(event.detail?.trackKey || "");
        const mode = String(event.detail?.mode || "");
        __aircraftCollapsedDetailsKey = "";
        if (mode !== "focus" || !trackKey) {
            cancelFocusedAircraftTrailHistory();
            return;
        }
        void loadFocusedAircraftTrailHistory(trackKey);
    });
}
function bindAircraftMovementsWidget() {
    const aircraftWidgetEnabled = isStratOpsFeatureEnabled("widgets.aircraftTracker");
    const navalWidgetEnabled = isStratOpsFeatureEnabled("widgets.navalTracker");
    if (!aircraftWidgetEnabled && !navalWidgetEnabled) return;
    if (__aircraftWidgetBound) return;
    __aircraftWidgetBound = true;
    syncTrackerSubtypeOptions(document.getElementById("wz-aircraft-filter-subtype"), getAircraftSubtypeOptions(), __aircraftWidgetSubtypeFilter, formatAircraftSubtypeLabel);
    syncTrackerSubtypeOptions(document.getElementById("wz-naval-filter-subtype"), getNavalSubtypeOptions(), __navalWidgetSubtypeFilter, formatNavalSubtypeLabel);
    const navalStatusSelect = document.getElementById("wz-naval-filter-status");
    if (navalStatusSelect) navalStatusSelect.value = __navalWidgetStatusFilter;
    bindFocusedAircraftTrailHistory();
    document.addEventListener("click", (event) => {
        const detailToggle = event.target.closest("[data-aircraft-details-toggle]");
        if (detailToggle && aircraftWidgetEnabled) {
            event.preventDefault(); event.stopPropagation();
            const key = String(detailToggle.dataset.aircraftDetailsToggle || "");
            const selection = getLiveTrackSelection();
            if (selection.mode !== "focus" || selection.track_key !== key) return;
            __aircraftCollapsedDetailsKey = __aircraftCollapsedDetailsKey === key ? "" : key;
            requestAircraftMovementsWidgetRender(0);
            return;
        }
        const loadMoreBtn = event.target.closest("[data-aircraft-load-more]");
        if (loadMoreBtn && aircraftWidgetEnabled) {
            event.preventDefault();
            event.stopPropagation();
            __aircraftWidgetPage += 1;
            requestAircraftMovementsWidgetRender(0);
            return;
        }
        const navalLoadMoreBtn = event.target.closest("[data-naval-load-more]");
        if (navalLoadMoreBtn && navalWidgetEnabled) {
            event.preventDefault();
            event.stopPropagation();
            __navalWidgetPage += 1;
            requestNavalWidgetRender(0);
            return;
        }
        const actionBtn = event.target.closest("[data-track-action]");
        if (actionBtn && aircraftWidgetEnabled) {
            if (actionBtn.disabled || actionBtn.getAttribute("aria-disabled") === "true") return;
            const trackKey = String(actionBtn.dataset.trackToggle || "").trim();
            if (!trackKey) return;
            const action = String(actionBtn.dataset.trackAction || "").trim().toLowerCase();
            if (action === "focus") {
                focusLiveTrack(trackKey);
            } else if (action === "unlock") {
                clearLiveTrackSelection();
            } else {
                toggleLiveTrackSelection(trackKey);
            }
            requestAircraftMovementsWidgetRender();
            return;
        }
        const filterBtn = event.target.closest("[data-aircraft-filter]");
        if (filterBtn && aircraftWidgetEnabled) {
            const nextFilter = String(filterBtn.dataset.aircraftFilter || "active").toLowerCase();
            if (nextFilter === "all") return;
            __aircraftWidgetFilter = nextFilter;
            __aircraftWidgetPage = 1;
            syncAircraftWidgetFilterControls();
            if (nextFilter !== "active") {
                scheduleAircraftHistoryRefresh(true);
                return;
            }
            requestAircraftMovementsWidgetRender(0);
            return;
        }
    });
    document.addEventListener("change", (event) => {
        const subtypeSelect = event.target.closest("#wz-aircraft-filter-subtype");
        if (subtypeSelect && aircraftWidgetEnabled) {
            __aircraftWidgetSubtypeFilter = String(subtypeSelect.value || "all");
            __aircraftWidgetPage = 1;
            syncAircraftGlobeVisibilityFilter();
            if (__aircraftWidgetFilter !== "active") {
                scheduleAircraftHistoryRefresh(true);
                return;
            }
            requestAircraftMovementsWidgetRender(0);
            return;
        }
        const countrySelect = event.target.closest("#wz-aircraft-filter-country");
        if (countrySelect && aircraftWidgetEnabled) {
            __aircraftWidgetCountryFilter = String(countrySelect.value || "all").trim().toLowerCase() || "all";
            __aircraftWidgetPage = 1;
            syncAircraftGlobeVisibilityFilter();
            if (__aircraftWidgetFilter !== "active") {
                scheduleAircraftHistoryRefresh(true);
                return;
            }
            requestAircraftMovementsWidgetRender(0);
            return;
        }
        const navalSubtypeSelect = event.target.closest("#wz-naval-filter-subtype");
        if (navalSubtypeSelect && navalWidgetEnabled) {
            __navalWidgetSubtypeFilter = normalizeNavalSubtype(String(navalSubtypeSelect.value || "all")) || "all";
            __navalWidgetPage = 1;
            syncNavalGlobeVisibilityFilter();
            requestNavalWidgetRender(0);
            return;
        }
        const navalStatusSelect = event.target.closest("#wz-naval-filter-status");
        if (navalStatusSelect && navalWidgetEnabled) {
            const status = String(navalStatusSelect.value || "recent");
            __navalWidgetStatusFilter = ["recent", "live", "delayed", "last_known"].includes(status) ? status : "recent";
            __navalWidgetPage = 1;
            syncNavalGlobeVisibilityFilter();
            requestNavalWidgetRender(0);
            void refreshPrivateNavalHistory();
            return;
        }
    });
    document.addEventListener("wz:aircraft-log-updated", () => {
        if (!aircraftWidgetEnabled) return;
        requestAircraftMovementsWidgetRender();
    });
    document.addEventListener("wz:aircraft-feed-state", (event) => {
        if (!aircraftWidgetEnabled) return;
        if (event?.detail?.state !== "active" && isAircraftTrackingFeatureEnabled()) {
            syncLiveAircraftFromHistoryRows(__aircraftHistoryCache);
            refreshAircraftHistoryCache(true).catch(() => { });
        }
        requestAircraftMovementsWidgetRender(0);
    });
    document.addEventListener("wz:aircraft-focus-lock-changed", () => {
        syncFocusAwareBackgroundLoops();
        if (aircraftWidgetEnabled) requestAircraftMovementsWidgetRender();
        if (navalWidgetEnabled) requestNavalWidgetRender();
    });
    document.addEventListener("wz:aircraft-track-selected", (event) => {
        syncFocusAwareBackgroundLoops();
        if (isAircraftFocusModeActive()) {
            window.__warzoneViewer?.__warzone?.clearAlertHighlight?.();
        }
        if (event.detail?.trackKey) window.__showWarzoneWidget?.("aircraft");
        if (aircraftWidgetEnabled) requestAircraftMovementsWidgetRender();
        if (navalWidgetEnabled) requestNavalWidgetRender();
    });
    document.addEventListener("wz:naval-track-selected", (event) => {
        if (event.detail?.trackKey) window.__showWarzoneWidget?.("naval");
        void showFocusedNavalHistoryPath(String(event.detail?.trackKey || ""));
        if (navalWidgetEnabled) requestNavalWidgetRender();
    });
    document.addEventListener("wz:asset-focus-changed", (event) => {
        const detail = event?.detail || {};
        const signature = `${detail.state || ""}:${detail.assetType || ""}:${detail.assetId || ""}`;
        if (signature === __assetFocusUiSignature) return;
        __assetFocusUiSignature = signature;
        if (aircraftWidgetEnabled) requestAircraftMovementsWidgetRender();
        if (navalWidgetEnabled) requestNavalWidgetRender();
    });
}
function ensureAlertAudio() {
    if (__alertAudio) return __alertAudio;
    __alertAudio = document.getElementById("warzone-alert-audio");
    return __alertAudio;
}
export function triggerWarzoneAlert({ title, location, level = "high", playSound = true } = {}) {
    const alertLevel = level === "critical" ? "red" : level === "high" ? "orange" : "yellow";
    showSirenAlert({
        title: String(title || "ALERT"),
        meta: String(location || ""),
        level: alertLevel,
        sound: playSound,
    });
}
function flashFeedCard(eventId, card = document.querySelector(`[data-event-id="${eventId}"]`)) {
    if (!card) return;
    card.classList.add("is-flash");
    setTimeout(() => card.classList.remove("is-flash"), 1200);
}
function renderAll(events, { replaceCache = true, replaceAllCache = replaceCache } = {}) {
    const normalizedEvents = trimSortedEventList(sortEvents(
        events.map((event) => {
            const normalized = normalizeEvent(event);
            return {
                ...normalized,
                theater: resolveEventTheater(normalized)
            };
        })
            .filter((event) => !isTrainerAircraftSignalEvent(event))
    ), EVENT_CACHE_MAX_ITEMS);
    if (replaceAllCache) {
        __allEventsCache = normalizedEvents;
    }
    const regionScopedEvents = filterEventsToActiveRegion(normalizedEvents).slice();
    if (replaceCache) {
        __eventsCache = regionScopedEvents;
    }
    __visibleEventsCache = trimSortedEventList(regionScopedEvents, EVENT_VISIBLE_CACHE_MAX_ITEMS);
    syncFilteredUi(regionScopedEvents);
}
function syncFilteredUi(events) {
    const scoped = applyOperationalScopeFilters(events);
    const filtered = scoped.filter((event) => isEventVisible(event));
    debouncedRenderFeed(filtered);
    debouncedRenderUI(scoped);
    debouncedRenderHeavy(filtered, getActiveRegion()?.id, getActiveLens());
    debouncedRenderRaw();
    return filtered;
}
function syncStrikeArcLayerEvents(events = []) {
    // Camera viewport fetches must not retire persistent region/lens arcs.
    const source = __eventsCache.length ? __eventsCache : events;
    syncStrikeEventArcs(window.__warzoneViewer, hasEnabledGlobeEventLayer()
        ? applyHotspotFilters(source, { respectRegion: true }).filter(event => isEventVisible(event))
        : []);
}
function syncHotspotLayerEvents(events = []) {
    if (!__hotspotLayer) return;
    if (!isLayerEnabled("hotspots")) {
        __hotspotLayer.setEvents([]);
        return;
    }
    const primary = getHotspotSourceEvents(events);
    if (primary.length) {
        __hotspotLayer.setEvents(primary);
        return;
    }
    // Fallback: viewport-scoped sources can occasionally be empty due bounds
    // edge cases while theater counters still have valid conflict events.
    const fallback = applyHotspotFilters(__eventsCache, { respectRegion: true });
    __hotspotLayer.setEvents(getHotspotSourceEvents(fallback));
}
function ensureHotspotLayer(viewer, hotspotRoot) {
    if (!viewer || !hotspotRoot || __hotspotLayer) return __hotspotLayer;
    __hotspotLayer = createWarzoneHotspotLayer(viewer, hotspotRoot, {
        maxCards: 92,
        maxEvents: 1800,
        clusterDistanceLat: 0.9,
        clusterDistanceLon: 1.1,
        stackDistancePx: 76,
        maxVisiblePerHotspot: 6,
        minItemsForCluster: 1,
        throttleMove: 90,
    });
    window.__hotspotLayer = __hotspotLayer;
    return __hotspotLayer;
}
const GLOBE_CLUSTER_RADIUS_DEG = 0.5;
const GLOBE_CLUSTER_THRESHOLD = 240;
function getGlobeClusterRadiusDeg() {
    const height = Number(window.__warzoneViewer?.camera?.positionCartographic?.height || 0);
    if (height > 7000000) return 0.5;
    if (height > 4500000) return 0.34;
    if (height > 2800000) return 0.24;
    if (height > 1600000) return 0.16;
    return 0.11;
}
const CAT_PRIORITY = {
    alert: 10,
    strike: 9,
    airspace: 8,
    military: 7,
    recon: 6,
    cyber: 5,
    thermal: 4,
    seismic: 3,
    signal: 2,
};
function catScore(e) {
    return (CAT_PRIORITY[String(e.category || "").toLowerCase()] || 1) +
        (e.severity === "critical" ? 4 : e.severity === "high" ? 2 : 0);
}
function isOverlayCircleEvent(event = {}) {
    const category = String(event.category || "").toLowerCase();
    const reportType = String(event.report_type || "").toLowerCase();
    const metadata = getEventMetadata(event);
    const trackType = String(event.track_type || metadata.track_type || "").toLowerCase();
    const sub = String(
        event.subcategory ||
        event.subtype ||
        event.type ||
        ""
    ).toLowerCase();
    const weapon = String(event.weapon_type || "").toLowerCase();
    const title = String(event.title || "").toLowerCase();
    const text = `${sub} ${weapon} ${title}`;
    const radarCapablePlatform = (
        text.includes("awacs") ||
        text.includes("fighter") ||
        text.includes("carrier") ||
        text.includes("destroyer") ||
        text.includes("frigate") ||
        text.includes("submarine") ||
        text.includes("sam") ||
        text.includes("air defense")
    );
    const airspaceControlSignal = (
        text.includes("airspace") ||
        text.includes("notam")
    );
    if (trackType === "aircraft" && radarCapablePlatform) return true;
    if (airspaceControlSignal || category === "airspace" || reportType === "airspace_status" || reportType === "notam") {
        return true;
    }
    if (["air_activity", "naval_activity"].includes(category) && radarCapablePlatform) {
        return true;
    }
    if (["military", "recon", "recon_intel"].includes(category) && radarCapablePlatform) {
        return true;
    }
    return false;
}
function getOverlayClusterRadiusDeg() {
    const height = Number(window.__warzoneViewer?.camera?.positionCartographic?.height || 0);
    if (height > 7000000) return 2.2;
    if (height > 4500000) return 1.6;
    if (height > 2800000) return 1.15;
    if (height > 1600000) return 0.85;
    return 0.65;
}
function getOverlayClusterRadiusBucket() {
    const height = Number(window.__warzoneViewer?.camera?.positionCartographic?.height || 0);
    if (height > 7000000) return "h4";
    if (height > 4500000) return "h3";
    if (height > 2800000) return "h2";
    if (height > 1600000) return "h1";
    return "h0";
}
function clusterEventsForGlobe(events) {
    if (!Array.isArray(events) || !events.length) return [];
    if (events.length < GLOBE_CLUSTER_THRESHOLD) {
        return events.map((event) => ({
            ...event,
            _clusterCount: Number(event._clusterCount || 1),
            _clusterEvents: Array.isArray(event._clusterEvents) ? event._clusterEvents : [event],
        }));
    }
    const clusterRadiusDeg = getGlobeClusterRadiusDeg();
    const toCluster = events.filter((e) => {
        const src = String(e.source_name || "").toLowerCase();
        return !src.includes("ads-b") && !src.includes("ais");
    });
    const clusters = [];
    for (const event of toCluster) {
        const lat = Number(event.lat);
        const lon = Number(event.lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
        let nearest = null;
        let nearestDist = Infinity;
        for (const cluster of clusters) {
            const dLat = cluster.rep.lat - lat;
            const dLon = cluster.rep.lon - lon;
            const dist = Math.sqrt(dLat * dLat + dLon * dLon);
            if (dist < nearestDist) {
                nearestDist = dist;
                nearest = cluster;
            }
        }
        if (nearest && nearestDist <= clusterRadiusDeg) {
            nearest.events.push(event);
            nearest.count++;
            if (catScore(event) > catScore(nearest.rep)) {
                nearest.rep = event;
            }
        } else {
            clusters.push({ rep: event, count: 1, events: [event] });
        }
    }
    return clusters.map((c) => ({
        ...c.rep,
        cluster_count: c.count,
        _clusterCount: c.count,
        _clusterEvents: c.events,
    }));
}
function clusterEventsForOverlays(events) {
    if (!Array.isArray(events) || !events.length) return [];
    const clusterRadiusDeg = getOverlayClusterRadiusDeg();
    const clusters = [];
    for (const event of events) {
        const lat = Number(event.lat);
        const lon = Number(event.lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
        let nearest = null;
        let nearestDist = Infinity;
        for (const cluster of clusters) {
            const dLat = cluster.rep.lat - lat;
            const dLon = cluster.rep.lon - lon;
            const dist = Math.sqrt(dLat * dLat + dLon * dLon);
            if (dist < nearestDist) {
                nearestDist = dist;
                nearest = cluster;
            }
        }
        if (nearest && nearestDist <= clusterRadiusDeg) {
            nearest.events.push(event);
            nearest.count++;
            if (catScore(event) > catScore(nearest.rep)) {
                nearest.rep = event;
            }
        } else {
            clusters.push({ rep: event, count: 1, events: [event] });
        }
    }
    return clusters.map((c) => ({
        ...c.rep,
        cluster_count: c.count,
        _clusterCount: c.count,
        _clusterEvents: c.events,
    }));
}
function makeOverlaySignature(events) {
    if (!Array.isArray(events) || !events.length) return "__empty__";
    return events
        .map((event) => {
            const lat = Number(event.lat || 0);
            const lon = Number(event.lon || 0);
            const id = String(event.id || event.track_key || event.title || event.weapon_type || "overlay");
            return `${id}:${Number(event._clusterCount || 1)}:${lat.toFixed(2)}:${lon.toFixed(2)}`;
        })
        .join("|");
}
function syncInitialEventsToGlobe(events, {
    animateTracks = false,
    updatePerformance = true,
    syncHotspots = true,
    syncNaval = true,
} = {}) {
    const globe = window.__warzoneViewer?.__warzone;
    if (!globe) return;
    syncStrikeArcLayerEvents(events);
    const hotspotsEnabled = isLayerEnabled("hotspots");
    const globeEventLayersEnabled = hasEnabledGlobeEventLayer();
    globe.setEventMarkersSuppressed?.(!globeEventLayersEnabled);
    // The tracker uses its regional cache even when all event layers are off.
    if (syncNaval && isNavalTrackingFeatureEnabled() && isLayerEnabled("naval")) {
        const scopedCacheVisible = applyAllFilters(__eventsCache);
        syncNavalSignals(scopedCacheVisible.filter(isNavalSignalEvent));
    }
    if (!globeEventLayersEnabled) {
        if (syncHotspots) {
            syncHotspotLayerEvents(hotspotsEnabled ? applyHotspotFilters(__eventsCache, { respectRegion: true }) : []);
        }
        globe.clearEventEntities?.();
        if (window.__warzoneViewer) {
            clearRanges(window.__warzoneViewer);
            clearSweepers(window.__warzoneViewer);
        }
        __lastGlobeSyncKey = "__empty__";
        __lastGlobeClusterBucket = "";
        __lastRangesSyncKey = "__off__";
        __lastSweepersSyncKey = "__off__";
        __lastOverlaySourceKey = "__empty__";
        __lastOverlayClusterRadiusBucket = "";
        __cachedOverlayClusters = [];
        window.__warzoneViewer?.scene?.requestRender?.();
        return;
    }
    const visible = applyAllFilters(events);
    const hotspotStableSource = hotspotsEnabled
        && syncHotspots
        ? applyHotspotFilters(__eventsCache, { respectRegion: true })
        : [];
    const globeVisible = visible.filter(
        (event) => !isNavalSignalEvent(event) && !isAircraftTelemetryEvent(event)
    );
    const renderVisible = globeVisible;
    const globeClusterBucket = String(globe.getEventClusterBucket?.() || "default");
    const visibleSignature = `${makeEventSignature(renderVisible)}|cluster:${globeClusterBucket}`;
    const rangesEnabled = isLayerEnabled("ranges");
    const sweepersEnabled = isLayerEnabled("sweepers");
    const overlaysEnabled = rangesEnabled || sweepersEnabled;
    let overlaySource = [];
    let overlayVisible = [];
    let overlaySignature = "__off__";
    let sweeperSignature = "__off__";
    if (overlaysEnabled) {
        overlaySource = globeVisible.filter(isOverlayCircleEvent);
        const overlaySourceKey = makeOverlaySignature(overlaySource);
        if (sweepersEnabled) {
            sweeperSignature = overlaySourceKey;
        }
        if (rangesEnabled) {
            const clusterRadiusBucket = getOverlayClusterRadiusBucket();
            const canReuseClusters =
                overlaySourceKey === __lastOverlaySourceKey &&
                clusterRadiusBucket === __lastOverlayClusterRadiusBucket;
            if (canReuseClusters) {
                overlayVisible = __cachedOverlayClusters;
            } else {
                overlayVisible = clusterEventsForOverlays(overlaySource);
                __cachedOverlayClusters = overlayVisible;
                __lastOverlaySourceKey = overlaySourceKey;
                __lastOverlayClusterRadiusBucket = clusterRadiusBucket;
            }
            overlaySignature = makeOverlaySignature(overlayVisible);
        }
    }
    if (updatePerformance) {
        globe.setPerformanceMode?.(renderVisible.length);
    }
    if (!renderVisible.length) {
        if (syncHotspots) {
            syncHotspotLayerEvents(hotspotsEnabled ? hotspotStableSource : []);
        }
        if (__lastGlobeSyncKey !== "__empty__") {
            globe.clearEventEntities?.();
            if (syncNaval) __militaryTracks?.setTracks([]);
            if (window.__warzoneViewer) {
                clearRanges(window.__warzoneViewer);
                clearSweepers(window.__warzoneViewer);
            }
            __lastGlobeSyncKey = "__empty__";
            __lastGlobeClusterBucket = "";
            __lastRangesSyncKey = "__off__";
            __lastSweepersSyncKey = "__off__";
            __lastOverlaySourceKey = "__empty__";
            __lastOverlayClusterRadiusBucket = "";
            __cachedOverlayClusters = [];
        }
        window.__warzoneViewer?.scene?.requestRender?.();
        return;
    }
    if (visibleSignature !== __lastGlobeSyncKey) {
        globe.addEvents?.(
            renderVisible.map((event) => ({
                ...event,
                _layerId: getEventLayerId(event),
            }))
        );
        if (syncNaval && __militaryTracks) {
            __militaryTracks.setTracks(
                globeVisible.filter((event) => isMilitaryTrackEvent(event) && isEventVisible(event))
            );
        }
        __lastGlobeSyncKey = visibleSignature;
        __lastGlobeClusterBucket = globeClusterBucket;
    }
    if (__hotspotLayer) {
        if (syncHotspots) {
            syncHotspotLayerEvents(hotspotsEnabled ? hotspotStableSource : []);
        }
    }
    if (window.__warzoneViewer) {
        const nextRangesKey = rangesEnabled ? overlaySignature : "__off__";
        if (nextRangesKey !== __lastRangesSyncKey) {
            clearRanges(window.__warzoneViewer);
            if (rangesEnabled) {
                renderRanges(window.__warzoneViewer, overlayVisible);
            }
            __lastRangesSyncKey = nextRangesKey;
        }
        const nextSweepersKey = sweepersEnabled ? sweeperSignature : "__off__";
        if (nextSweepersKey !== __lastSweepersSyncKey) {
            clearSweepers(window.__warzoneViewer);
            if (sweepersEnabled) {
                renderSweepers(window.__warzoneViewer, overlaySource);
            }
            __lastSweepersSyncKey = nextSweepersKey;
        }
    }
    if (animateTracks) {
        const recentTracks = renderVisible
            .filter((event) => isTrackLikeEvent(event))
            .sort((a, b) => new Date(b.occurred_at || 0) - new Date(a.occurred_at || 0))
            .slice(0, 3);
        for (const event of recentTracks) {
            globe.animateMissileTrack?.(event);
        }
    }
    window.__warzoneViewer?.scene?.requestRender?.();
}
function getCurrentMapSourceEvents() {
    return __viewportScoped ? __visibleEventsCache : __eventsCache;
}
function scheduleGlobeEventRecluster(delay = 120) {
    clearTimeout(__globeReclusterTimer);
    __globeReclusterTimer = window.setTimeout(() => {
        __globeReclusterTimer = 0;
        const globe = window.__warzoneViewer?.__warzone;
        if (!globe?.getEventClusterBucket) return;
        const nextBucket = String(globe.getEventClusterBucket() || "default");
        if (nextBucket === __lastGlobeClusterBucket) return;
        syncInitialEventsToGlobe(getCurrentMapSourceEvents(), {
            animateTracks: false,
            updatePerformance: false,
            syncHotspots: false,
            syncNaval: false,
        });
    }, Math.max(0, Number(delay || 0)));
}
function scheduleHotspotLayerRefresh(delay = 80) {
    clearTimeout(__hotspotDeferredSyncTimer);
    __hotspotDeferredSyncTimer = window.setTimeout(() => {
        __hotspotDeferredSyncTimer = 0;
        const hotspotEnabled = isLayerEnabled("hotspots");
        if (hotspotEnabled) {
            ensureHotspotLayer(window.__warzoneViewer, document.getElementById("warzone-hotspot-layer"));
        }
        syncHotspotRootVisibility(hotspotEnabled);
        syncStrikeArcLayerEvents(getCurrentMapSourceEvents());
        if (!__hotspotLayer) return;
        syncHotspotLayerEvents(
            hotspotEnabled
                ? applyHotspotFilters(__eventsCache, { respectRegion: true })
                : []
        );
    }, Math.max(0, Number(delay || 0)));
}
function scheduleLayerDeferredRefresh(delay = 90) {
    clearTimeout(__layerDeferredRefreshTimer);
    __layerDeferredRefreshTimer = window.setTimeout(() => {
        __layerDeferredRefreshTimer = 0;
        const globe = window.__warzoneViewer?.__warzone;
        const mapSourceEvents = getCurrentMapSourceEvents();
        scheduleHotspotLayerRefresh(0);
        syncFilteredUi(__eventsCache);
        const perfVisibleCount = applyAllFilters(mapSourceEvents).filter(
            (event) => !isNavalSignalEvent(event) && !isAircraftTelemetryEvent(event)
        ).length;
        globe?.setPerformanceMode?.(perfVisibleCount);
        const widgetScoped = applyOperationalScopeFilters(__eventsCache);
        const widgetStatusEvents = getWidgetStatusEvents(widgetScoped);
        renderAirspaceStatus(widgetStatusEvents);
        renderCyberStatus(widgetStatusEvents);
    }, Math.max(0, Number(delay || 0)));
}
function syncImmediateEventLayerVisibility(globe, id = "") {
    if (!globe?.setEventLayerVisible) return;
    const syncOne = (layer) => {
        if (!layer || layer.uiOnly) return;
        globe.setEventLayerVisible(layer.id, isLayerEnabled(layer.id));
    };
    if (id === "*") {
        LAYER_DEFS.forEach(syncOne);
        return;
    }
    syncOne(LAYER_DEFS.find((layer) => layer.id === id));
}
const __attachedOperationalViewers = new WeakSet();
const __noticeBootstraps = new WeakMap();
const __navalIntelBootstraps = new WeakSet();
function initDeferredNavalIntelligence(viewer){
    if(__navalIntelBootstraps.has(viewer))return;__navalIntelBootstraps.add(viewer);
    let pending=false,loaded=false;
    const start=()=>{if(loaded||pending||!isNavalTrackingFeatureEnabled()||!isLayerEnabled('naval')||!document.body.classList.contains('is-app-active')||isRegionTransitionInFlight())return;
        pending=true;import(/* webpackChunkName: "warzone-naval-intel" */ './warzone-naval-intel.js').then(module=>{loaded=true;module.initNavalIntelligence(viewer,{bindFloatingPanel});detach();}).catch(()=>{pending=false;console.warn('Naval intelligence unavailable');});};
    const off=onLayerChange(id=>{if(id==='naval'||id==='*')start();});
    const detach=()=>{off();document.removeEventListener('wz:app-entered',start);document.removeEventListener('wz:region-camera-settled',start);};
    document.addEventListener('wz:app-entered',start);document.addEventListener('wz:region-camera-settled',start);start();
}
export function initDeferredNoticeLayers(viewer, {
    load = () => import(/* webpackChunkName: "warzone-notices" */ './warzone-notices.js'),
    ready = () => document.body.classList.contains('is-app-active') && !isRegionTransitionInFlight(),
} = {}) {
    if (!viewer || __noticeBootstraps.has(viewer)) return;
    let pending=null,module=null,timer=0,failed=false,disposed=false,requestedOpen=false;
    const ids=['aviation-notam','airspace-tfr','naval-warnings','military-exercises'];
    let previousNoticeKey=ids.filter(isLayerEnabled).join(',');
    const active=()=>ids.some(isLayerEnabled);
    const detach=()=>{clearTimeout(timer);timer=0;unsubscribe();document.removeEventListener('wz:app-entered',schedule);document.removeEventListener('wz:region-camera-settled',schedule);removeMoveEnd?.();};
    const initialize=()=>{
        timer=0;if(disposed||failed||!active()||!ready())return;
        if(module){module.initNoticeLayers(viewer,{bindFloatingPanel,canRefresh:ready,showOnInit:requestedOpen});detach();return;}
        if(pending)return;
        pending=load().then(result=>{module=result;pending=null;initialize();}).catch(error=>{pending=null;failed=true;console.warn('Optional notices unavailable:',error?.name||'Error');});
    };
    function schedule(){if(disposed||failed||timer||!active()||!ready())return;timer=setTimeout(initialize,0);}
    const unsubscribe=onLayerChange(id=>{if(id==='*'||ids.includes(id)){const next=ids.filter(isLayerEnabled).join(',');const changed=next!==previousNoticeKey;previousNoticeKey=next;if(!active()){clearTimeout(timer);timer=0;}else{if(changed||(id!=='*'&&isLayerEnabled(id)))requestedOpen=true;failed=false;schedule();}}});
    document.addEventListener('wz:app-entered',schedule);
    document.addEventListener('wz:region-camera-settled',schedule);
    const removeMoveEnd=viewer.camera?.moveEnd?.addEventListener?.(schedule);
    __noticeBootstraps.set(viewer,()=>{disposed=true;detach();module?.disposeNoticeLayers?.();});
    schedule();
}

export function attachWarzoneAppViewer(viewer) {
    if (!viewer || __attachedOperationalViewers.has(viewer)) return;
    __attachedOperationalViewers.add(viewer);
    initDeferredNoticeLayers(viewer);
    initDeferredNavalIntelligence(viewer);
    document.addEventListener('wz:app-entered', scheduleStatusRefresh);
    document.addEventListener('wz:region-camera-settled', scheduleStatusRefresh);
    if (!__militaryTracks && isStratOpsFeatureEnabled("tracking.militaryTracks")) {
        __militaryTracks = initMilitaryTracks(viewer);
        __militaryTracks?.setEnabled?.(isNavalTrackingFeatureEnabled() && isLayerEnabled("naval"));
        window.__militaryTracks = __militaryTracks;
    }
    viewer.camera?.moveEnd?.addEventListener(() => {
        scheduleViewportFetch(500);
        scheduleGlobeEventRecluster(80);
    });
    observeWarzoneLifecycleViewer(viewer);
    initGlobeRotation(viewer);
    if (isStratOpsFeatureEnabled("system.adaptivePerformanceGuard") && isStratOpsFeatureEnabled("alerts.performanceWarning")) {
        scheduleAdaptivePerformanceGuard(viewer);
    }
    if (__warzoneMilSatsModulePromise) {
        void __warzoneMilSatsModulePromise.then((module) => {
            module?.initWarzoneMilSats?.(viewer);
            module?.setWarzoneMilSatsEnabled?.(shouldEnableMilSatsLayer());
        }).catch((error) => console.warn("Satellite data attachment failed:", error));
    }
}

export function initWarzoneApp() {
    if (!__warzoneAppInitPromise) {
        __warzoneAppInitPromise = initializeWarzoneAppOnce();
    }
    return __warzoneAppInitPromise;
}

async function readInitialRegionMapEvents() {
    for (;;) {
        const regionId = getActiveRegion()?.id;
        const controller = new AbortController();
        const unsubscribe = onRegionChange(({ region }) => {
            if (region.id !== regionId) controller.abort();
        });
        try {
            const result = await api.getMapEvents(getMapEventsRegionRequest(), {
                signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
            });
            if (!controller.signal.aborted && getActiveRegion()?.id === regionId) return result;
        } catch (error) {
            if (!controller.signal.aborted && getActiveRegion()?.id === regionId) throw error;
        } finally {
            unsubscribe();
        }
    }
}

async function initializeWarzoneAppOnce() {
    applyStratOpsFeatureVisibility();
    if (!__operationalGlobalUiInitialized) {
        __operationalGlobalUiInitialized = true;
        if (isStratOpsFeatureEnabled("widgets.aircraftTracker") || isStratOpsFeatureEnabled("widgets.navalTracker")) {
            bindAircraftMovementsWidget();
            renderAircraftMovementsWidget();
        }
    }
    bindGlobeEventPopup();
    hydrateLayerStateFromStorage();
    if (isStratOpsFeatureEnabled("widgets.layers") && isStratOpsFeatureEnabled("dock.layers")) {
        initLayerPanel();
    }
    bindWidgetLayerToggles();
    if (isAircraftTrackingFeatureEnabled() && isLayerEnabled("aircraft")) {
        markTrackerPerf("aircraft", "tracker enabled");
        syncAircraftLivePipelines();
        requestAircraftMovementsWidgetRender(0);
    }
    __navalInitialRequestPending = isNavalTrackingFeatureEnabled() && isLayerEnabled("naval");
    if (__navalInitialRequestPending) {
        markTrackerPerf("naval", "tracker enabled");
        requestNavalWidgetRender(0);
    }
    // GNSS is optional and begins independently of the map-events request.
    const gnssRefreshPromise = isLayerEnabled("gnss")
        ? refreshGnssInterferenceCells({ force: true }).catch((error) => {
            console.warn("Initial GNSS refresh failed:", error);
            return __gnssInterferenceCellsCache;
        })
        : Promise.resolve(__gnssInterferenceCellsCache);
    try {
        let events = [];
        markStartupPerformance("stratops-map-events-request-start");
        try {
            const { data, error, meta } = await readInitialRegionMapEvents();
            markStartupPerformance("stratops-map-events-request-end");
            if (error) {
                recordRegionalEventRead("unavailable");
                __navalRegionReadError = "Naval observations could not be loaded. The regional data service is unavailable.";
                logEventsApiError("Supabase events error:", error);
                if (isEventsApiRestrictedError(error)) {
                    __eventsApiRestrictedUntil = Date.now() + EVENTS_API_RESTRICTED_BACKOFF_MS;
                }
            } else {
                recordRegionalEventRead(meta?.partial ? "partial" : "ready", meta);
                __navalRegionReadError = "";
                events = Array.isArray(data) ? data.map((row) => normalizeEvent(row)).filter(Boolean) : [];
                __eventsApiRestrictedUntil = 0;
            }
            markStartupPerformance("stratops-map-events-parse-complete");
        } catch (err) {
            recordRegionalEventRead("failed");
            __navalRegionReadError = "Naval observations could not be loaded. Check the connection.";
            if (!isRequestAbortError(err)) {
                logEventsApiError("Initial events fetch failed:", err);
                __eventsApiRestrictedUntil = Date.now() + EVENTS_API_RESTRICTED_BACKOFF_MS;
            }
        }
        __navalInitialRequestPending = false;
        if (isNavalTrackingFeatureEnabled() && isLayerEnabled("naval")) {
            markTrackerPerf("naval", "first source payload");
            syncNavalSignals(events.filter(isNavalSignalEvent));
            requestNavalWidgetRender(0);
        }
        markStartupPerformance("stratops-map-events-request-end");
        markStartupPerformance("stratops-events-loaded");
        scheduleStatusRefresh();

        __viewportScoped = false;
        markStartupPerformance("stratops-map-events-render-start");
        markStartupPerformance("stratops-events-render-start");
        renderAll(events);
        if (isStratOpsFeatureEnabled("system.intelWireFeed") && isStratOpsFeatureEnabled("widgets.intelWire")) {
            startIntelWireRefreshLoop();
        }
        syncFocusAwareBackgroundLoops();
        syncNewsTickerForCurrentMode();
        setAuthModalRenderBudget(false);
        syncInitialEventsToGlobe(__eventsCache, { animateTracks: true, syncHotspots: false });
        markStartupPerformance("stratops-events-render-complete");
        markStartupPerformance("stratops-map-events-render-complete");
        measureStartupPerformance(
            "stratops-events-render",
            "stratops-events-render-start",
            "stratops-events-render-complete"
        );
        const viewer = window.__warzoneViewer;
        if (viewer) attachWarzoneAppViewer(viewer);
        // Let the browser present the basic event layer before preparing activity areas.
        requestAnimationFrame(() => requestAnimationFrame(() => {
            markStartupPerformance("stratops-hotspots-start");
            const hotspotRoot = document.getElementById("warzone-hotspot-layer");
            const hotspotEnabled = isLayerEnabled("hotspots");
            if (hotspotRoot && viewer && hotspotEnabled) ensureHotspotLayer(viewer, hotspotRoot);
            syncHotspotRootVisibility(hotspotEnabled);
            syncHotspotLayerEvents(hotspotEnabled
                ? applyHotspotFilters(__eventsCache, { respectRegion: true })
                : []);
            markStartupPerformance("stratops-hotspots-ready");
            measureStartupPerformance(
                "stratops-hotspots",
                "stratops-hotspots-start",
                "stratops-hotspots-ready"
            );
        }));
        syncGnssInterferenceLayer();
        if (viewer && !__militaryTracks && isStratOpsFeatureEnabled("tracking.militaryTracks")) {
            __militaryTracks = initMilitaryTracks(viewer);
            __militaryTracks?.setEnabled?.(
                isNavalTrackingFeatureEnabled() && isLayerEnabled("naval")
            );
            window.__militaryTracks = __militaryTracks;
        }
        {
            document.getElementById("wz-gnss-period")?.addEventListener("change", (event) => {
                selectGnssObservationPeriod(event.target.value);
            });
            document.getElementById("wz-gnss-latest")?.addEventListener("click", () => {
                const periodInput = document.getElementById("wz-gnss-period");
                selectGnssObservationPeriod(periodInput?.value || "72h");
            });
            onRegionChange(() => {
                const reloadSeq = ++__regionReloadSeq;
                __regionReloadController?.abort();
                __regionReloadController = null;
                __viewportFetchSeq += 1;
                __regionalEventFeed = { state: "loading", lastSuccessAt: null, lastFailureAt: null };
                window.__warzoneAoiLens?.invalidateRegionalResults?.();
                debouncedRenderRaw();
                __navalRegionReadError = "";
                __navalInitialRequestPending = isNavalTrackingFeatureEnabled() && isLayerEnabled("naval");
                window.__warzoneViewer?.__warzone?.setRaisedRegionVisible?.(
                    isLayerEnabled("region-plate"),
                    getActiveRegion?.()
                );
                __lastViewportKey = "";
                __viewportScoped = false;
                __eventsCache = trimSortedEventList(
                    sortEvents(filterEventsToActiveRegion(__eventsCache)),
                    EVENT_CACHE_MAX_ITEMS
                );
                __liveRecentEvents = trimSortedEventList(
                    sortEvents(filterEventsToActiveRegion(__liveRecentEvents)),
                    300
                );
                __visibleEventsCache = trimSortedEventList(__eventsCache, EVENT_VISIBLE_CACHE_MAX_ITEMS);
                clearAllLiveTracks();
                clearLiveTrackSelection();
                clearNavalSelection();
                __lastNavalSignalsSyncKey = "__empty__";
                __navalGlobeFilterSignature = "";
                syncNavalGlobeVisibilityFilter();
                __aircraftHistoryCache = [];
                __aircraftHistoryLastLoadedAt = 0;
                __aircraftSubtypeOptionsKey = "";
                __seededAircraftTrackKeys = new Set();
                stopPublicAirIngestion();
                window.__warzoneViewer?.__warzone?.clearEventEntities?.();
                __militaryTracks?.setTracks([]);
                if (window.__warzoneViewer) {
                    clearRanges(window.__warzoneViewer);
                    clearSweepers(window.__warzoneViewer);
                }
                if (isAircraftTrackingFeatureEnabled()) {
                    syncAircraftLivePipelines({ forceRefresh: true });
                    scheduleAircraftHistoryRefresh(true);
                }
                syncFilteredUi(__eventsCache);
                syncNewsTickerForCurrentMode();
                syncInitialEventsToGlobe(__eventsCache, { animateTracks: false, updatePerformance: false, syncHotspots: false });
                syncHotspotLayerEvents(
                    isLayerEnabled("hotspots")
                        ? applyHotspotFilters(__eventsCache, { respectRegion: true })
                        : []
                );
                stopGnssInterferenceRefresh();
                __gnssInterferenceLastLoadedAt = 0;
                syncGnssInterferenceLayer();
                if (isLayerEnabled("gnss")) void refreshGnssInterferenceCells({ force: true });
                syncFocusAwareBackgroundLoops();
                scheduleViewportFetch(60);
                requestAircraftMovementsWidgetRender(0);
                requestNavalWidgetRender(0);
                void refreshPrivateNavalHistory();
                const requestedRegion = getActiveRegion?.();
                const requestedRegionId = String(requestedRegion?.id || "");
                const regionController = new AbortController();
                __regionReloadController = regionController;
                const regionSignal = AbortSignal.any([regionController.signal, AbortSignal.timeout(15000)]);
                api.getMapEvents(getMapEventsRegionRequest(requestedRegion), { signal: regionSignal })
                    .then(async ({ data, error, meta }) => {
                        if (reloadSeq !== __regionReloadSeq) return;
                        if (String(getActiveRegion?.()?.id || "") !== requestedRegionId) return;
                        if (error) {
                            recordRegionalEventRead(__eventsCache.length ? "stale" : "unavailable");
                            __navalRegionReadError = "Naval observations could not be loaded. The regional data service is unavailable.";
                            logEventsApiError("Region refresh events error:", error);
                            return;
                        }
                        recordRegionalEventRead(meta?.partial ? "partial" : "ready", meta);
                        __navalRegionReadError = "";
                        const freshEvents = Array.isArray(data)
                            ? data.map((row) => normalizeEvent(row)).filter(Boolean)
                            : [];
                        __viewportFetchSeq += 1;
                        __viewportScoped = false;
                        scheduleStatusRefresh();
                        renderAll(mergeMapBootstrapWithRealtime(freshEvents, requestedRegion));
                        syncNewsTickerForCurrentMode();
                        syncInitialEventsToGlobe(__eventsCache, { animateTracks: false, updatePerformance: false, syncHotspots: false });
                        syncHotspotLayerEvents(
                            isLayerEnabled("hotspots")
                                ? applyHotspotFilters(__eventsCache, { respectRegion: true })
                                : []
                        );
                        if (__eventsCache[0]?.occurred_at) {
                            __lastSeenOccurredAt = __eventsCache[0].occurred_at;
                        }
                        __lastViewportKey = "";
                        scheduleViewportFetch(60);
                        requestAircraftMovementsWidgetRender(0);
                        requestNavalWidgetRender(0);
                        syncGnssInterferenceLayer();
                    })
                    .catch((err) => {
                        if (reloadSeq !== __regionReloadSeq) return;
                        if (String(getActiveRegion?.()?.id || "") !== requestedRegionId) return;
                        if (isRequestAbortError(err) && !regionSignal.aborted) return;
                        recordRegionalEventRead(__eventsCache.length ? "stale" : "failed");
                        __navalRegionReadError = "Naval observations could not be loaded. Check the connection.";
                        console.error("Region refresh events failed:", err);
                    })
                    .finally(() => {
                        if (reloadSeq !== __regionReloadSeq) return;
                        __regionReloadController = null;
                        __navalInitialRequestPending = false;
                        requestNavalWidgetRender(0);
                        if (String(getActiveRegion?.()?.id || "") === requestedRegionId) {
                            void window.__warzoneAoiLens?.scanCurrent?.()?.catch((error) => {
                                console.warn("Regional AOI refresh failed:", error?.name || "Error");
                            });
                        }
                    });
            });
        }
        syncIdleSceneState();
        syncAircraftLivePipelines();
        window.__warzoneRequestFastForegroundAircraftRecovery = requestFastForegroundAircraftRecovery;
        installWarzoneLifecycleApi();
        bindLiveTrackLifecycleRecovery();
        observeWarzoneLifecycleViewer(window.__warzoneViewer);
        if (!__visibilityRecoveryBound) {
            __visibilityRecoveryBound = true;
            const onForeground = () => {
                if (isDocumentHidden()) return;
                window.__warzoneLifecycle?.observeViewer?.(window.__warzoneViewer);
                const now = Date.now();
                const backgroundIdleMs = __lastBackgroundAt > 0
                    ? Math.max(0, now - __lastBackgroundAt)
                    : 0;
                const wasVisibilitySuspended = __visibilityPipelinesSuspended;
                const lifecycleWasPaused = window.__warzoneLifecycle?.getState?.()?.paused === true;
                const recoveryNow = performance.now();
                // Coalesce visibility/focus/pageshow before they reset every live
                // aircraft and restart feeds. A new suspension must still resume.
                if (!wasVisibilitySuspended && !lifecycleWasPaused && __lastForegroundRecoveryAt > 0 &&
                    (recoveryNow - __lastForegroundRecoveryAt) < FOREGROUND_RECOVERY_THROTTLE_MS) {
                    forceForegroundViewerWake({ reason: "foreground-throttle", backgroundIdleMs });
                    return;
                }
                __lastForegroundRecoveryAt = recoveryNow;
                const lifecycleResumed = window.__warzoneLifecycle?.resume?.("document-foreground") === true;
                resumeForegroundLivePipelines({ backgroundIdleMs });
                __lastBackgroundAt = now;
                ++__foregroundRecoverySeq;
                if (wasVisibilitySuspended && !lifecycleResumed) {
                    resumeLiveTrackMotionAfterVisibility({ reason: "foreground-fallback", backgroundIdleMs });
                }
                // Keep foreground resume smooth: no forced loader, no heavy forced refresh burst.
                endForegroundRecoveryLoader({ force: true });
                const pollLooksStale =
                    __pollInFlight &&
                    __pollInFlightSince > 0 &&
                    (Date.now() - __pollInFlightSince) > 12000;
                if (pollLooksStale) {
                    __pollInFlight = false;
                    __pollInFlightSince = 0;
                }
                syncFocusAwareBackgroundLoops();
                __lastViewportKey = "";
                scheduleViewportFetch(320);
                requestAircraftMovementsWidgetRender(0);
                requestNavalWidgetRender(0);
                syncStrikeArcLayerEvents(getCurrentMapSourceEvents());
                if (isLayerEnabled("hotspots")) {
                    syncHotspotLayerEvents(applyHotspotFilters(__eventsCache, { respectRegion: true }));
                } else {
                    syncHotspotLayerEvents([]);
                }
                if (isLayerEnabled("gnss")) {
                    void refreshGnssInterferenceCells();
                }
                forceForegroundViewerWake({ reason: "document-foreground", backgroundIdleMs });
                scheduleForegroundAdaptiveRecovery(window.__warzoneViewer, backgroundIdleMs);
                window.__warzoneViewer?.scene?.requestRender?.();
            };
            document.addEventListener("visibilitychange", () => {
                if (isDocumentHidden()) {
                    __lastBackgroundAt = Date.now();
                    __foregroundRecoverySeq += 1;
                    endForegroundRecoveryLoader({ force: true });
                    window.__warzoneLifecycle?.pause?.("document-hidden");
                    suspendBackgroundLivePipelines();
                    return;
                }
                onForeground();
            }, { passive: true });
            window.addEventListener("focus", onForeground, { passive: true });
            window.addEventListener("pageshow", onForeground, { passive: true });
            window.addEventListener("pagehide", () => {
                __lastBackgroundAt = Date.now();
                window.__warzoneLifecycle?.pause?.("pagehide");
                suspendBackgroundLivePipelines();
            }, { passive: true });
            window.addEventListener("resize", () => {
                window.__warzoneLifecycle?.observeViewer?.(window.__warzoneViewer);
                if (!isDocumentHidden()) {
                    window.__warzoneLifecycle?.requestRenderBurst?.("window-resize", 360);
                }
            }, { passive: true });
        }
        if (isAircraftTrackingFeatureEnabled() && isLayerEnabled("aircraft")) {
            const aircraftWidgetEnabled = isStratOpsFeatureEnabled("widgets.aircraftTracker");
            if (aircraftWidgetEnabled && !__aircraftHistoryCache.length &&
                !getAllLiveTrackSnapshots({ includePathHistory: false }).some((track) => track.active)) {
                setWidgetLoading("aircraft", true);
            }
            refreshAircraftHistoryCache(true)
                .catch((err) => {
                    console.error("Initial aircraft history load failed:", err);
                })
                .finally(() => {
                    if (aircraftWidgetEnabled) setWidgetLoading("aircraft", false);
                    requestAircraftMovementsWidgetRender(0);
                });
        } else {
            clearAllLiveTracks();
            setWidgetLoading("aircraft", false);
            requestAircraftMovementsWidgetRender(0);
        }
        onLayerChange((id, enabled, state, changedLayerIds) => {
            if (['aviation-notam','airspace-tfr','naval-warnings','military-exercises'].includes(id)) {
                window.__warzoneViewer?.scene?.requestRender?.();
                return;
            }
            const changedAt = Date.now();
            const changedIds = id === "*" ? changedLayerIds || LAYER_DEFS.map((layer) => layer.id) : [id];
            const layerChanged = (layerId) => changedIds.includes(layerId);
            const trackersOnly = changedIds.length > 0 && changedIds.every((layerId) => layerId === "aircraft" || layerId === "naval");
            if ((layerChanged("airspace") && isLayerEnabled("airspace")) ||
                (layerChanged("cyber") && isLayerEnabled("cyber"))) {
                __statusNextRefreshAt = 0;
                scheduleStatusRefresh();
            }
            changedIds.forEach((layerId) => {
                const enabled = isLayerEnabled(layerId);
                const previous = __layerLifecycleState.get(layerId) || {};
                __layerLifecycleState.set(layerId, {
                    ...previous,
                    enabled,
                    lastChangedAt: changedAt,
                    ...(enabled ? { lastActivatedAt: changedAt } : { lastDeactivatedAt: changedAt }),
                });
            });
            syncWidgetLayerToggleState(id);
            syncIdleSceneState({ syncOrbital: !trackersOnly });
            if (!trackersOnly) syncFocusAwareBackgroundLoops();
            const globe = window.__warzoneViewer?.__warzone;
            const mapSourceEvents = getCurrentMapSourceEvents();
            globe?.setEventMarkersSuppressed?.(!hasEnabledGlobeEventLayer());
            if (id === "terrain") {
                globe?.setTerrainVisible?.(isLayerEnabled("terrain"));
                window.__warzoneViewer?.scene?.requestRender?.();
                return;
            }
            if (id === "map-labels") {
                globe?.setMapLabelsLayerVisible?.(isLayerEnabled("map-labels"));
                window.__warzoneViewer?.scene?.requestRender?.();
                return;
            }
            if (id === "satellite-imagery") {
                const satelliteImageryEnabled = isLayerEnabled("satellite-imagery");
                globe?.setSatelliteImageryLayerVisible?.(satelliteImageryEnabled);
                if (!satelliteImageryEnabled) closeSatelliteImageryViewer();
                window.__warzoneViewer?.scene?.requestRender?.();
                return;
            }
            if (layerChanged("orbital-assets")) {
                syncOrbitalWidgetVisibilityForLayer();
                void setWarzoneMilSatsEnabledDeferred(shouldEnableMilSatsLayer());
                if (id === "orbital-assets") {
                    window.__warzoneViewer?.scene?.requestRender?.();
                    return;
                }
            }
            if (id === "region-plate") {
                globe?.setRaisedRegionVisible?.(isLayerEnabled("region-plate"), getActiveRegion?.());
                window.__warzoneViewer?.scene?.requestRender?.();
                return;
            }
            if (id === "country-borders") {
                globe?.setBorderLayersVisible?.(isLayerEnabled("country-borders"), { duration: 180 });
                window.__warzoneViewer?.scene?.requestRender?.();
                return;
            }
            if (layerChanged("aoi")) {
                window.__warzoneAoiLens?.setEnabled?.(isLayerEnabled("aoi"));
                if (id === "aoi") {
                    window.__warzoneViewer?.scene?.requestRender?.();
                    return;
                }
            }
            if (id === "gnss") {
                if (isLayerEnabled("gnss")) {
                    void refreshGnssInterferenceCells();
                } else {
                    syncGnssInterferenceLayer();
                }
                window.__warzoneViewer?.scene?.requestRender?.();
                return;
            }
            if (layerChanged("hotspots")) {
                const hotspotEnabled = isLayerEnabled("hotspots");
                if (hotspotEnabled) {
                    ensureHotspotLayer(window.__warzoneViewer, document.getElementById("warzone-hotspot-layer"));
                }
                syncHotspotRootVisibility(hotspotEnabled);
                if (!hotspotEnabled) {
                    destroyHotspotLayer();
                } else {
                    scheduleHotspotLayerRefresh(20);
                }
                if (id === "hotspots") {
                    scheduleLayerDeferredRefresh(60);
                    window.__warzoneViewer?.scene?.requestRender?.();
                    return;
                }
            }
            if (layerChanged("military-bases")) {
                window.__setWarzoneMilitaryBasesVisible?.(isLayerEnabled("military-bases"));
            }
            if (layerChanged("aircraft")) {
                const aircraftEnabled = isLayerEnabled("aircraft");
                if (aircraftEnabled) {
                    if (id === "aircraft") markTrackerPerf("aircraft", "tracker enabled");
                    syncAircraftLivePipelines({ forceRefresh: true });
                    requestAircraftMovementsWidgetRender(0);
                }
                if (aircraftEnabled) {
                    syncLiveAircraftFromHistoryRows(__aircraftHistoryCache);
                }
                syncLiveTrackRenderPopulation();
                if (!aircraftEnabled) syncAircraftLivePipelines();
                syncTracksRealtimeChannel();
                requestAircraftMovementsWidgetRender(0);
            }
            if (layerChanged("naval")) {
                const navalEnabled = isNavalTrackingFeatureEnabled() && isLayerEnabled("naval");
                if (navalEnabled && id === "naval") markTrackerPerf("naval", "tracker enabled");
                __militaryTracks?.setEnabled?.(navalEnabled);
                if (!navalEnabled) {
                    cancelNavalHistoryRequest({ clear: true });
                    setNavalLayerVisible(false);
                } else {
                    setNavalLayerVisible(true);
                    syncNavalSignals(applyAllFilters(__eventsCache).filter(isNavalSignalEvent));
                    void refreshPrivateNavalHistory();
                }
            }
            if (id === "*") {
                if (layerChanged("terrain")) globe?.setTerrainVisible?.(isLayerEnabled("terrain"));
                if (layerChanged("satellite-imagery")) {
                    const satelliteImageryEnabled = isLayerEnabled("satellite-imagery");
                    globe?.setSatelliteImageryLayerVisible?.(satelliteImageryEnabled);
                    if (!satelliteImageryEnabled) closeSatelliteImageryViewer();
                }
                if (layerChanged("map-labels")) globe?.setMapLabelsLayerVisible?.(isLayerEnabled("map-labels"));
                if (layerChanged("region-plate")) globe?.setRaisedRegionVisible?.(isLayerEnabled("region-plate"), getActiveRegion?.());
                if (layerChanged("country-borders")) globe?.setBorderLayersVisible?.(isLayerEnabled("country-borders"), { duration: 180 });
                if (layerChanged("gnss")) {
                    if (isLayerEnabled("gnss")) void refreshGnssInterferenceCells();
                    else syncGnssInterferenceLayer();
                }
            }
            if (id === "*" && changedLayerIds) {
                changedIds.forEach((layerId) => syncImmediateEventLayerVisibility(globe, layerId));
            } else {
                syncImmediateEventLayerVisibility(globe, id);
            }
            if (trackersOnly) {
                window.__warzoneViewer?.scene?.requestRender?.();
                return;
            }
            const shouldResyncGlobeEvents =
                id === "*"
                    ? !changedLayerIds || changedIds.some((layerId) => !GLOBE_EVENT_RESYNC_EXEMPT_LAYER_IDS.has(layerId))
                    : !GLOBE_EVENT_RESYNC_EXEMPT_LAYER_IDS.has(id);
            if (shouldResyncGlobeEvents) {
                syncInitialEventsToGlobe(mapSourceEvents, {
                    animateTracks: false,
                    updatePerformance: false,
                    syncHotspots: false,
                    syncNaval: false,
                });
            }
            scheduleLayerDeferredRefresh(90);
        });
        __aircraftLayerChangeReady = true;
        {
            const globe = window.__warzoneViewer?.__warzone;
            window.__warzoneAoiLens?.setEnabled?.(isLayerEnabled("aoi"));
            globe?.setTerrainVisible?.(isLayerEnabled("terrain"));
            globe?.setSatelliteImageryLayerVisible?.(isLayerEnabled("satellite-imagery"));
            globe?.setMapLabelsLayerVisible?.(isLayerEnabled("map-labels"));
            globe?.setRaisedRegionVisible?.(isLayerEnabled("region-plate"), getActiveRegion?.());
            globe?.setBorderLayersVisible?.(isLayerEnabled("country-borders"), { animate: false });
            window.__setWarzoneMilitaryBasesVisible?.(isLayerEnabled("military-bases"));
            syncGnssInterferenceLayer();
            syncFilteredUi(__eventsCache);
        }
        window.addEventListener("wz:recluster", () => {
            const sourceEvents = __viewportScoped ? __visibleEventsCache : __eventsCache;
            syncInitialEventsToGlobe(sourceEvents, { animateTracks: false });
        });
        if (__militaryTracks) {
            __militaryTracks.setTracks(applyAllFilters(__eventsCache).filter(isMilitaryTrackEvent));
        }
        const newestInitialEvent = sortEvents(events)[0];
        if (newestInitialEvent?.occurred_at) {
            __lastSeenOccurredAt = newestInitialEvent.occurred_at;
        }
        __lastViewportKey = "";
        __viewportScoped = false;
        scheduleViewportFetch(150);
        syncTracksRealtimeChannel();
        void Promise.allSettled([gnssRefreshPromise])
            .then(() => syncGnssInterferenceLayer())
            .catch((error) => console.warn("Optional interference layer refresh failed:", error));
        return events;
    } catch (err) {
        console.error("initWarzoneApp failed:", err);
        return [];
    }
}
function expireConflictEvents(now = Date.now()) {
    const keep = (event) => retainReportedConflictMapEvent(event, now);
    if (![__allEventsCache, __eventsCache, __visibleEventsCache, __liveRecentEvents].some((rows) => rows.some((event) => !keep(event)))) return;
    __allEventsCache = __allEventsCache.filter(keep);
    __eventsCache = __eventsCache.filter(keep);
    __visibleEventsCache = __visibleEventsCache.filter(keep);
    __liveRecentEvents = __liveRecentEvents.filter(keep);
    renderAll(__eventsCache, { replaceAllCache: false });
    const viewer = window.__warzoneViewer;
    if (Array.isArray(viewer?.__warzoneLastSourceEvents)) {
        // Reconcile event markers/clusters only; leave trackers, overlays and camera state alone.
        viewer.__warzone?.addEvents?.(viewer.__warzoneLastSourceEvents.filter(keep));
    }
    syncStrikeArcLayerEvents(getCurrentMapSourceEvents());
    syncHotspotLayerEvents(applyHotspotFilters(__eventsCache, { respectRegion: true }));
}
async function pollLatestEvents(options = {}) {
    const force = options?.force === true;
    if (__regionReloadController) return;
    if (shouldSuspendMapWork() && !force) return;
    if (isDocumentHidden() && !force) return;
    expireConflictEvents();
    if (!force && shouldDeferBackgroundMapWork()) {
        if (!shouldRunFocusModeTask(__focusModeLastEventPollAt, FOCUS_MODE_EVENT_POLL_MS)) return;
        __focusModeLastEventPollAt = Date.now();
    }
    if (!force && __eventsApiRestrictedUntil > Date.now()) return;
    if (__pollInFlight && !force) return;
    if (__pollInFlight && force) {
        const staleInFlight =
            __pollInFlightSince > 0 &&
            (Date.now() - __pollInFlightSince) > 12000;
        if (!staleInFlight) return;
        __pollInFlight = false;
        __pollInFlightSince = 0;
    }
    const requestSeq = ++__pollRequestSeq;
    const regionSeq = __regionReloadSeq;
    const signal = AbortSignal.timeout(15000);
    __pollInFlight = true;
    __pollInFlightSince = Date.now();
    try {
        const since = getSafePollSinceIso();
        __lastSeenOccurredAt = since;
        const { data, error } = await api.getEventsSince(since, { signal });
        if (requestSeq !== __pollRequestSeq || regionSeq !== __regionReloadSeq || isDocumentHidden()) return;
        if (error) {
            recordRegionalEventRead(__eventsCache.length ? "stale" : "unavailable");
            logEventsApiError("Polling latest events error:", error);
            if (isEventsApiRestrictedError(error)) {
                __eventsApiRestrictedUntil = Date.now() + EVENTS_API_RESTRICTED_BACKOFF_MS;
            }
            return;
        }
        __eventsApiRestrictedUntil = 0;
        const rows = Array.isArray(data) ? data.map((row) => normalizeEvent(row)).filter(Boolean) : [];
        if (!rows.length) {
            __pollEmptyStreak += 1;
            if (__pollEmptyStreak >= POLL_FULL_REFRESH_EMPTY_STREAK) {
                __pollEmptyStreak = 0;
                const refreshRegion = getActiveRegion?.();
                const refreshRegionId = String(refreshRegion?.id || "");
                const { data: fullData, error: fullError, meta } = await api.getMapEvents(
                    getMapEventsRegionRequest(refreshRegion),
                    { force: true, signal: AbortSignal.timeout(15000) }
                );
                if (requestSeq !== __pollRequestSeq || regionSeq !== __regionReloadSeq || isDocumentHidden()) return;
                if (String(getActiveRegion?.()?.id || "") !== refreshRegionId) return;
                if (!fullError) {
                    recordRegionalEventRead(meta?.partial ? "partial" : "ready", meta);
                    const fullEvents = Array.isArray(fullData)
                        ? fullData.map((row) => normalizeEvent(row)).filter(Boolean)
                        : [];
                    if (fullEvents.length) {
                        scheduleStatusRefresh();
                        renderAll(mergeMapBootstrapWithRealtime(fullEvents, refreshRegion));
                        syncInitialEventsToGlobe(__eventsCache, { animateTracks: false });
                        syncHotspotLayerEvents(applyHotspotFilters(__eventsCache, { respectRegion: true }));
                        const newestTs = Date.parse(sortEvents(fullEvents)[0]?.occurred_at || "");
                        if (Number.isFinite(newestTs)) {
                            __lastSeenOccurredAt = new Date(
                                Math.min(newestTs, Date.now())
                            ).toISOString();
                        }
                    }
                } else {
                    recordRegionalEventRead(__eventsCache.length ? "stale" : "unavailable");
                    logEventsApiError("Polling full refresh error:", fullError);
                    if (isEventsApiRestrictedError(fullError)) {
                        __eventsApiRestrictedUntil = Date.now() + EVENTS_API_RESTRICTED_BACKOFF_MS;
                    }
                }
            }
            return;
        }
        __pollEmptyStreak = 0;
        const regionRows = filterEventsToActiveRegion(rows);
        if (!regionRows.length) {
            const newestAny = rows[rows.length - 1];
            if (newestAny?.occurred_at) {
                __lastSeenOccurredAt = newestAny.occurred_at;
            }
            return;
        }
        if (["stale", "unavailable", "failed"].includes(__regionalEventFeed.state)) {
            recordRegionalEventRead("partial");
        }
        const incomingRegionId = String(getActiveRegion?.()?.id || "");
        await applyIncomingEventBatch(
            regionRows.sort((a, b) => new Date(a.occurred_at) - new Date(b.occurred_at)),
            () => requestSeq === __pollRequestSeq && regionSeq === __regionReloadSeq && !isDocumentHidden() &&
                String(getActiveRegion?.()?.id || "") === incomingRegionId
        );
        if (requestSeq !== __pollRequestSeq || regionSeq !== __regionReloadSeq || isDocumentHidden() ||
            String(getActiveRegion?.()?.id || "") !== incomingRegionId) return;
        const newest = regionRows[regionRows.length - 1];
        if (newest?.occurred_at) {
            __lastSeenOccurredAt = newest.occurred_at;
        }
    } catch (err) {
        if (requestSeq !== __pollRequestSeq || regionSeq !== __regionReloadSeq || isDocumentHidden()) return;
        if (isRequestAbortError(err) && !signal.aborted) return;
        recordRegionalEventRead(__eventsCache.length ? "stale" : "failed");
        logEventsApiError("Polling latest events failed:", err);
        __eventsApiRestrictedUntil = Date.now() + EVENTS_API_RESTRICTED_BACKOFF_MS;
    } finally {
        if (__pollRequestSeq === requestSeq) {
            __pollInFlight = false;
            __pollInFlightSince = 0;
        }
    }
}
export function startEventPollingFallback() {
    if (__pollTimer) return;
    if (isDocumentHidden() || shouldSuspendMapWork()) return;
    __pollTimer = setInterval(() => {
        if (isDocumentHidden()) return;
        if (shouldSuspendMapWork()) return;
        if ((isLayerEnabled("airspace") || isLayerEnabled("cyber")) && Date.now() >= __statusFeedNextRefreshAt) {
            scheduleStatusRefresh();
        }
        pollLatestEvents();
    }, EVENT_POLL_INTERVAL_MS);
}
function stopEventPollingFallback() {
    if (!__pollTimer) return;
    clearInterval(__pollTimer);
    __pollTimer = null;
}
// Global known aggressor origin points per theater
// These are the known or most likely launch zones per active conflict theater
const THEATER_ORIGIN_MAP = {
    // Levant — Gaza rockets, Hezbollah from Lebanon, Iran ballistic
    "levant": [
        {
            match: (t) => t.includes("ballistic") || t.includes("iran") || t.includes("unconventional"),
            origin: { lat: 32.42, lon: 53.69, label: "Iran" }
        },
        {
            match: (t) => t.includes("hezbollah") || t.includes("lebanon") || t.includes("northern"),
            origin: { lat: 33.55, lon: 35.55, label: "Southern Lebanon" }
        },
        {
            match: () => true, // default → Gaza
            origin: { lat: 31.40, lon: 34.32, label: "Gaza Strip" }
        }
    ],
    // Gulf — Yemen Houthis, Iran IRGC
    "gulf": [
        {
            match: (t) => t.includes("houthi") || t.includes("yemen") || t.includes("red sea"),
            origin: { lat: 15.55, lon: 44.20, label: "Yemen" }
        },
        {
            match: (t) => t.includes("iran") || t.includes("irgc") || t.includes("ballistic"),
            origin: { lat: 32.42, lon: 53.69, label: "Iran" }
        },
        {
            match: () => true,
            origin: { lat: 15.55, lon: 44.20, label: "Yemen" }
        }
    ],
    // Ukraine — Russia launches from multiple directions
    "ukraine-front": [
        {
            match: (t) => t.includes("shahed") || t.includes("drone") || t.includes("uav"),
            origin: { lat: 46.47, lon: 30.73, label: "Russian-occupied Territory" }
        },
        {
            match: (t) => t.includes("ballistic") || t.includes("iskander") || t.includes("kinzhal"),
            origin: { lat: 55.75, lon: 37.61, label: "Russia" }
        },
        {
            match: (t) => t.includes("kalibr") || t.includes("cruise") || t.includes("caspian"),
            origin: { lat: 42.50, lon: 50.50, label: "Caspian Sea" }
        },
        {
            match: () => true,
            origin: { lat: 51.67, lon: 39.20, label: "Russia" }
        }
    ],
    // Kashmir — Pakistan / India cross-border
    "kashmir-corridor": [
        {
            match: (t) => t.includes("pakistan") || t.includes("loc") || t.includes("cross-border"),
            origin: { lat: 33.72, lon: 73.04, label: "Pakistan" }
        },
        {
            match: (t) => t.includes("india") || t.includes("iaf"),
            origin: { lat: 28.61, lon: 77.20, label: "India" }
        },
        {
            match: () => true,
            origin: { lat: 33.72, lon: 73.04, label: "Pakistan" }
        }
    ],
    // Taiwan Strait — China PLA
    "taiwan-strait": [
        {
            match: () => true,
            origin: { lat: 26.07, lon: 119.30, label: "Fujian, China" }
        }
    ],
    // Korean Peninsula — North Korea
    "korean-peninsula": [
        {
            match: () => true,
            origin: { lat: 39.03, lon: 125.75, label: "North Korea" }
        }
    ],
    // Sahel / Horn of Africa — militant groups
    "sahel-horn": [
        {
            match: (t) => t.includes("somalia") || t.includes("al-shabaab"),
            origin: { lat: 2.04, lon: 45.34, label: "Somalia" }
        },
        {
            match: (t) => t.includes("sudan") || t.includes("rsf"),
            origin: { lat: 13.51, lon: 30.21, label: "Sudan" }
        },
        {
            match: () => true,
            origin: { lat: 12.36, lon: 1.53, label: "Sahel Region" }
        }
    ],
    // Western Pacific — China PLAN / PLA
    "western-pacific": [
        {
            match: () => true,
            origin: { lat: 22.30, lon: 114.16, label: "China" }
        }
    ],
};

function estimateSirenOrigin(event) {
    const lat = Number(event.lat || event.impact_lat || event.display_lat);
    const lon = Number(event.lon || event.impact_lon || event.display_lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;

    // Resolve which global theater this event belongs to
    const theater = resolveEventTheater(event);
    const theaterId = theater?.id || null;

    // Build searchable text from event
    const combined = [
        event.title,
        event.summary,
        event.weapon_type,
        event.location_label,
        event.country,
        event.actor_side,
    ].filter(Boolean).join(" ").toLowerCase();

    // Look up theater origin rules
    const rules = THEATER_ORIGIN_MAP[theaterId];
    if (rules) {
        for (const rule of rules) {
            if (rule.match(combined)) {
                return {
                    origin_lat: rule.origin.lat,
                    origin_lon: rule.origin.lon,
                    origin_label: rule.origin.label,
                };
            }
        }
    }

    // No theater matched — use geographic fallback
    // Estimate origin as offset from impact point based on known conflict direction
    // This covers any region not in the theater map
    const offsetKm = 400;
    const offsetDeg = offsetKm / 111;

    // Try to use actor_side or weapon clues for direction
    if (combined.includes("russia") || combined.includes("russian")) {
        return { origin_lat: lat + offsetDeg, origin_lon: lon + offsetDeg * 0.5, origin_label: "Russia" };
    }
    if (combined.includes("china") || combined.includes("pla")) {
        return { origin_lat: lat + offsetDeg * 0.3, origin_lon: lon - offsetDeg, origin_label: "China" };
    }
    if (combined.includes("iran") || combined.includes("irgc")) {
        return { origin_lat: lat - offsetDeg * 0.3, origin_lon: lon + offsetDeg, origin_label: "Iran" };
    }
    if (combined.includes("north korea") || combined.includes("dprk")) {
        return { origin_lat: lat + offsetDeg * 0.5, origin_lon: lon - offsetDeg * 0.3, origin_label: "North Korea" };
    }

    // Absolute last fallback — arc from roughly north-east
    // (most aggressor states are relatively east/north of their targets)
    return {
        origin_lat: lat + offsetDeg * 0.6,
        origin_lon: lon + offsetDeg * 0.8,
        origin_label: "Unknown Origin",
    };
}
function requestIncomingEventUiRefresh(eventId) {
    if (eventId != null) __incomingEventUiIds.add(eventId);
    if (__incomingEventUiBatchDepth || __incomingEventUiFrame || !__incomingEventUiIds.size) return;
    __incomingEventUiFrame = requestAnimationFrame(() => {
        __incomingEventUiFrame = 0;
        if (__incomingEventUiBatchDepth) return;
        const ids = [...__incomingEventUiIds];
        __incomingEventUiIds.clear();
        if (isDocumentHidden() || shouldSuspendMapWork()) return;
        renderAll(__eventsCache, { replaceAllCache: false });
        const cardsById = new Map();
        document.querySelectorAll("[data-event-id]").forEach((card) => {
            const id = String(card.dataset.eventId || "");
            if (!cardsById.has(id)) cardsById.set(id, card);
        });
        ids.forEach((id) => {
            const card = cardsById.get(String(id));
            if (card) flashFeedCard(id, card);
        });
        syncNewsTickerForCurrentMode();
        if (__viewportScoped) {
            __lastViewportKey = "";
            scheduleViewportFetch(180);
        }
    });
}
async function applyIncomingEventBatch(events, shouldContinue = () => true) {
    __incomingEventUiBatchDepth += 1;
    let sliceStartedAt = performance.now();
    try {
        for (const event of events) {
            if (!shouldContinue()) return;
            handleIncomingEvent(event);
            if (performance.now() - sliceStartedAt >= 4) {
                await new Promise(requestAnimationFrame);
                sliceStartedAt = performance.now();
            }
        }
    } finally {
        __incomingEventUiBatchDepth -= 1;
        if (!__incomingEventUiBatchDepth) {
            __allEventsCache = trimSortedEventList(__allEventsCache, EVENT_CACHE_MAX_ITEMS);
            __eventsCache = trimSortedEventList(__eventsCache, EVENT_CACHE_MAX_ITEMS);
            if (__viewportScoped) __visibleEventsCache = trimSortedEventList(__visibleEventsCache, EVENT_VISIBLE_CACHE_MAX_ITEMS);
            requestIncomingEventUiRefresh();
        }
    }
}
export function handleIncomingEvent(event) {
    let normalized = normalizeEvent(event);
    if (!retainReportedConflictMapEvent(normalized)) return;
    normalized = resolveStrikeGeometry(normalized);
    if (isAircraftTelemetryEvent(normalized)) return;
    if (isTrainerAircraftSignalEvent(normalized)) return;
    if (!isMilitaryRelevant(normalized)) return;
    api.mergeRealtimeMapEvent?.(normalized);
    const allEventsMatch = __allEventsCache.findIndex((e) => String(e.id) === String(normalized.id));
    if (allEventsMatch >= 0) {
        __allEventsCache.splice(allEventsMatch, 1);
    }
    __allEventsCache.unshift(normalized);
    if (!__incomingEventUiBatchDepth) __allEventsCache = trimSortedEventList(__allEventsCache, EVENT_CACHE_MAX_ITEMS);
    const inRegion = isEventInsideActiveRegion(normalized);
    if (!inRegion) {
        debouncedRenderFeed();
        return;
    }
    __liveRecentEvents.unshift(normalized);
    if (__liveRecentEvents.length > 300) {
        __liveRecentEvents.length = 300;
    }
    const exists = __eventsCache.findIndex((e) => String(e.id) === String(normalized.id));
    if (exists >= 0) {
        __eventsCache.splice(exists, 1);
        __eventsCache.unshift(normalized);
    } else {
        __eventsCache.unshift(normalized);
    }
    if (!__incomingEventUiBatchDepth) __eventsCache = trimSortedEventList(__eventsCache, EVENT_CACHE_MAX_ITEMS);
    if (__viewportScoped && !__incomingEventUiBatchDepth) {
        __visibleEventsCache = trimSortedEventList(__visibleEventsCache, EVENT_VISIBLE_CACHE_MAX_ITEMS);
    }
    if (shouldSuspendMapWork()) {
        return;
    }
    requestIncomingEventUiRefresh(normalized.id);
    const globe = window.__warzoneViewer?.__warzone;
    const layerOk = isOperationalMapEvent(normalized) && isEventVisible(normalized);
    if (isNavalSignalEvent(normalized)) {
        const trackKey = getNavalTrackKey(normalized);
        if (inRegion && layerOk && isNavalTrackingFeatureEnabled() && isLayerEnabled("naval")) {
            upsertNavalVessel(normalized);
        }
        // A region/layer/display exclusion is NOT a deletion instruction.
        // Existing observations must survive transient event or camera changes;
        // they remain subject to the normal widget region and freshness filters.
        requestNavalWidgetRender(0);
    } else if (isMilitaryTrackEvent(normalized) && __militaryTracks) {
        if (inRegion && layerOk) __militaryTracks.addTrack(normalized);
    } else if (inRegion && layerOk && !isAircraftTelemetryEvent(normalized)) {
        globe?.addEvent?.({ ...normalized, _layerId: getEventLayerId(normalized) });
    }
    if (isTrackLikeEvent(normalized) && inRegion && layerOk) {
        globe?.animateMissileTrack?.(normalized);
    }
    if (isLayerEnabled("hotspots") && isHotspotEventEligible(normalized, { respectRegion: true })) {
        __hotspotLayer?.addEvent?.(normalized);
    }
    if (isSirenEvent(normalized)) {
        sirenAlertFromEvent(normalized);
        if (inRegion && layerOk && !isAircraftFocusModeActive()) {
            globe?.highlightAlertRegion?.(normalized);
            // Fire missile arc with estimated origin if no real origin exists
            if (!isTrackLikeEvent(normalized)) {
                const estimated = estimateSirenOrigin(normalized);
                if (estimated) {
                    globe?.animateMissileTrack?.({
                        ...normalized,
                        origin_lat: estimated.origin_lat,
                        origin_lon: estimated.origin_lon,
                        origin_label: estimated.origin_label,
                        impact_lat: Number(normalized.lat),
                        impact_lon: Number(normalized.lon),
                        impact_label: normalized.location_label || normalized.impact_label || "",
                    });
                }
            }
        }
    }
}
function initFloatingPanels() {
    const panels = document.querySelectorAll(".warzone-panel--floating");
    panels.forEach((panel) => bindFloatingPanel(panel));
}
export function bindFloatingPanel(panel, options = {}) {
        const head = panel.querySelector(options.headerSelector || ".panel-head");
        if (!head || panel.__floatingDragBound) return () => {};
        panel.__floatingDragBound = true;
        let dragging = false;
        let activePointerId = null;
        let dragOffsetX = 0;
        let dragOffsetY = 0;
        let dragParentRect = null;
        let dragMaxLeft = 0;
        let dragMaxTop = 0;
        let pendingLeft = 0;
        let pendingTop = 0;
        let dragFrame = 0;
        function applyPanelPosition() {
            dragFrame = 0;
            panel.style.left = `${pendingLeft}px`;
            panel.style.top = `${pendingTop}px`;
            panel.style.right = "auto";
            panel.style.bottom = "auto";
            options.onPosition?.({left:pendingLeft,top:pendingTop});
        }
        function queuePanelPosition(left, top) {
            pendingLeft = left;
            pendingTop = top;
            if (dragFrame) return;
            dragFrame = requestAnimationFrame(applyPanelPosition);
        }
        function stopDrag() {
            dragging = false;
            if (dragFrame) {
                cancelAnimationFrame(dragFrame);
                dragFrame = 0;
                applyPanelPosition();
            }
            if (activePointerId !== null) {
                try { head.releasePointerCapture(activePointerId); } catch { }
            }
            activePointerId = null;
            dragParentRect = null;
            panel.classList.remove("is-dragging");
            document.removeEventListener("pointermove", onPointerMove);
            document.removeEventListener("pointerup", onPointerUp);
            document.removeEventListener("pointercancel", onPointerUp);
            window.removeEventListener("blur", stopDrag);
            if (panel.matches('[data-widget-id="feed"].is-feed-expanded')) {
                requestAnimationFrame(() => positionExpandedFeedPanel(panel));
            }
        }
        function onPointerMove(e) {
            if (!dragging) return;
            if (activePointerId !== null && e.pointerId !== activePointerId) return;
            if (!dragParentRect) return;
            let nextLeft = e.clientX - dragParentRect.left - dragOffsetX;
            let nextTop = e.clientY - dragParentRect.top - dragOffsetY;
            nextLeft = Math.max(0, Math.min(nextLeft, dragMaxLeft));
            nextTop = Math.max(0, Math.min(nextTop, dragMaxTop));
            queuePanelPosition(nextLeft, nextTop);
        }
        function onPointerUp(e) {
            if (activePointerId !== null && e.pointerId !== activePointerId) return;
            stopDrag();
        }
        const onPointerDown = (e) => {
            if (e.button !== 0) return;
            if (e.target.closest("button,a,input,select,textarea")) return;
            const parent = panel.offsetParent || panel.parentElement;
            if (!parent) return;
            const parentRect = options.fixed ? {left:0,top:0} : parent.getBoundingClientRect();
            const panelRect = panel.getBoundingClientRect();
            const currentLeft = panelRect.left - parentRect.left;
            const currentTop = panelRect.top - parentRect.top;
            dragParentRect = parentRect;
            dragMaxLeft = Math.max(0, (options.fixed ? window.innerWidth : parent.clientWidth) - panel.offsetWidth);
            dragMaxTop = Math.max(0, (options.fixed ? window.innerHeight : parent.clientHeight) - panel.offsetHeight);
            pendingLeft = currentLeft;
            pendingTop = currentTop;
            applyPanelPosition();
            dragOffsetX = e.clientX - panelRect.left;
            dragOffsetY = e.clientY - panelRect.top;
            dragging = true;
            activePointerId = e.pointerId;
            panel.classList.add("is-dragging");
            try { head.setPointerCapture(activePointerId); } catch { }
            document.addEventListener("pointermove", onPointerMove);
            document.addEventListener("pointerup", onPointerUp);
            document.addEventListener("pointercancel", onPointerUp);
            window.addEventListener("blur", stopDrag);
            e.preventDefault();
            if (options.fixed) { e.stopPropagation(); panel.focus?.({preventScroll:true}); }
        };
        head.addEventListener("pointerdown", onPointerDown);
        const onResize = () => {
            if (!options.fixed) return;
            const rect=panel.getBoundingClientRect();
            pendingLeft=Math.max(0,Math.min(rect.left,window.innerWidth-panel.offsetWidth));
            pendingTop=Math.max(0,Math.min(rect.top,window.innerHeight-panel.offsetHeight));
            applyPanelPosition();
        };
        if(options.fixed) window.addEventListener('resize',onResize);
        return () => { stopDrag();head.removeEventListener('pointerdown',onPointerDown);window.removeEventListener('resize',onResize);panel.__floatingDragBound=false; };
}
export function initGlobal() {
    applyStratOpsFeatureVisibility();
    bindScrollClassToggles();
    bindScrollToTargets();
    initSmoothHomeAnchors();
    initNav();
    initFloatingPanels();
}
export function initBoot() {
    document.addEventListener("DOMContentLoaded", () => {
        initGlobal();

        document.addEventListener("keydown", (event) => {
            if (event.key === "Tab") {
                document.body.classList.add("using-keyboard");
            }
        });

        document.addEventListener("pointerdown", () => {
            document.body.classList.remove("using-keyboard");
        });

        window.SiteLoader?.forceHide?.();
    });
}
export function initAudio() {
    const audio = document.getElementById("bg-audio");
    const toggle = document.getElementById("audio-toggle");
    const playIcon = toggle?.querySelector(".stratops-ico-next-1");
    const pauseIcon = toggle?.querySelector(".stratops-ico-pause-1");

    if (!audio || !toggle || !playIcon || !pauseIcon) return;

    if (window.__stratopsAudioLocked === true) {
        stopStratOpsAudio({
            lock: false,
            duration: 0
        });
        return;
    }

    if (toggle.dataset.audioBound === "true") return;
    toggle.dataset.audioBound = "true";

    audio.loop = true;
    audio.volume = 0.95;
    audio.src =
        audio.getAttribute("src") ||
        "/assets/audio/stratops-radio-soundtrack.mp3";

    let isPlaying = false;

    function syncUi(playing) {
        isPlaying = playing;

        toggle.classList.toggle("is-on", playing);
        toggle.setAttribute("aria-pressed", String(playing));
        toggle.setAttribute(
            "aria-label",
            playing
                ? "Pause background soundtrack"
                : "Play background soundtrack"
        );

        playIcon.classList.toggle("is-active", !playing);
        pauseIcon.classList.toggle("is-active", playing);
    }

    async function playAudio() {
        if (window.__stratopsAudioLocked === true) return;

        try {
            await audio.play();
            syncUi(true);
        } catch { }
    }

    function pauseAudio() {
        audio.pause();
        syncUi(false);
    }

    toggle.addEventListener("click", async () => {
        if (window.__stratopsAudioLocked === true) return;

        if (isPlaying) {
            pauseAudio();
        } else {
            await playAudio();
        }
    });

    syncUi(false);
    playAudio();

    const unlock = async () => {
        if (window.__stratopsAudioLocked === true) {
            document.removeEventListener("click", unlock);
            document.removeEventListener("keydown", unlock);
            return;
        }

        if (!isPlaying) {
            await playAudio();
        }

        document.removeEventListener("click", unlock);
        document.removeEventListener("keydown", unlock);
    };

    document.addEventListener("click", unlock);
    document.addEventListener("keydown", unlock);
}

export function stopStratOpsAudio({
    lock = true,
    duration = 700
} = {}) {
    if (lock) {
        window.__stratopsAudioLocked = true;
    }

    const audio = document.getElementById("bg-audio");
    const toggle = document.getElementById("audio-toggle");
    const playIcon = toggle?.querySelector(".stratops-ico-next-1");
    const pauseIcon = toggle?.querySelector(".stratops-ico-pause-1");

    const fadeDuration = Math.max(
        0,
        Number(duration) || 0
    );

    if (toggle) {
        toggle.classList.remove("is-on");
        toggle.classList.add("is-audio-exiting");

        toggle.setAttribute("aria-pressed", "false");
        toggle.setAttribute(
            "aria-label",
            "Background soundtrack disabled"
        );
        toggle.setAttribute("aria-hidden", "true");

        toggle.style.pointerEvents = "none";
    }

    playIcon?.classList.add("is-active");
    pauseIcon?.classList.remove("is-active");

    const hideToggle = () => {
        if (!toggle) return;

        toggle.hidden = true;
        toggle.style.display = "none";
    };

    if (!audio) {
        window.setTimeout(
            hideToggle,
            fadeDuration
        );
        return;
    }

    const startingVolume = Math.max(
        0,
        Math.min(
            1,
            Number(audio.volume) || 0
        )
    );

    const startedAt = performance.now();

    function finishAudioStop() {
        try {
            audio.pause();
            audio.currentTime = 0;
            audio.volume = startingVolume || 0.95;
        } catch { }

        hideToggle();
    }

    if (fadeDuration === 0 || audio.paused) {
        audio.volume = 0;
        finishAudioStop();
        return;
    }

    function fadeAudio(now) {
        const elapsed = now - startedAt;
        const progress = Math.min(
            1,
            elapsed / fadeDuration
        );

        const easedProgress =
            1 - Math.pow(1 - progress, 2);

        audio.volume =
            startingVolume * (1 - easedProgress);

        if (progress < 1) {
            requestAnimationFrame(fadeAudio);
            return;
        }

        finishAudioStop();
    }

    requestAnimationFrame(fadeAudio);
}

window.stopStratOpsAudio = stopStratOpsAudio;

const LOCAL_AUTH_BASES = [
    "http://localhost:55147/api/auth",
];

const PROD_AUTH_BASES = [
    "https://www.battlespacex.com/api/auth",
];

const AUTH_BASE_STORAGE_KEY = "wz_auth_base";

function isLocalHostName(hostname) {
    const host = String(hostname || "").toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
}

function isLocalAuthBypassEnabled() {
    return isLocalHostName(window.location.hostname);
}

function getLocalDevAuthUser() {
    return {
        username: "Local Developer",
        email: "local@stratops.dev",
        role: "developer",
        localDevBypass: true,
    };
}

function getAuthBypassState() {
    if (isLocalAuthBypassEnabled()) {
        return { user: getLocalDevAuthUser(), base: "local-dev" };
    }
    return null;
}

function getStoredAuthBase() {
    try {
        const stored = String(localStorage.getItem(AUTH_BASE_STORAGE_KEY) || "").trim();
        return [...LOCAL_AUTH_BASES, ...PROD_AUTH_BASES].includes(stored) ? stored : "";
    } catch {
        return "";
    }
}

function rememberResolvedAuthBase(baseUrl = "") {
    if (!baseUrl) return;
    try {
        localStorage.setItem(AUTH_BASE_STORAGE_KEY, baseUrl);
    } catch { }
}

function uniqueAuthBases(bases = []) {
    return [...new Set(
        bases
            .map((base) => String(base || "").trim())
            .filter(Boolean)
    )];
}

function getAuthBases() {
    return uniqueAuthBases(isLocalHostName(window.location.hostname)
        ? [...LOCAL_AUTH_BASES, ...PROD_AUTH_BASES]
        : [...PROD_AUTH_BASES]);
}

function getBackgroundAuthBases() {
    const resolvedBase = window.__stratopsResolvedAuthBase;
    const storedBase = getStoredAuthBase();
    const preferredBases = [resolvedBase, storedBase];
    if (isLocalHostName(window.location.hostname)) {
        return uniqueAuthBases([
            ...preferredBases,
            ...(window.__stratopsEnableLocalAuthProbe === true ? LOCAL_AUTH_BASES : []),
            ...PROD_AUTH_BASES,
        ]);
    }
    return uniqueAuthBases([...preferredBases, ...PROD_AUTH_BASES]);
}

function applyResolvedAuthState(isAuthenticated, user = null, resolvedBase = null) {
    if (!isAuthenticated && window.__stratopsAuthState?.isAuthenticated) {
        cancelNavalHistoryRequest({ clear: true });
        requestNavalWidgetRender(0);
    }
    window.__stratopsResolvedAuthBase = resolvedBase || null;
    window.__stratopsAuthState = {
        isAuthenticated: !!isAuthenticated,
        user: !!isAuthenticated ? (user || null) : null,
    };

    document.body.classList.toggle("is-authenticated", !!isAuthenticated);
    if (isAuthenticated && resolvedBase) {
        rememberResolvedAuthBase(resolvedBase);
    }

    syncNavLoginButton();

    return !!isAuthenticated;
}

async function fetchAuthJson(url, options = {}) {
    const response = await fetch(url, {
        credentials: "include",
        cache: "no-store",
        ...options,
        headers: {
            "X-Requested-With": "XMLHttpRequest",
            ...(options.headers || {}),
        },
    });

    let data = null;
    try {
        data = await response.json();
    } catch {
        data = null;
    }

    return { response, data };
}

async function validateAgainstBase(baseUrl) {
    try {
        const { response, data } = await fetchAuthJson(`${baseUrl}/validate`, {
            method: "GET",
        });

        if (!response.ok) {
            return { ok: false, isAuthenticated: false, user: null, baseUrl };
        }

        return {
            ok: true,
            isAuthenticated: !!data?.isAuthenticated,
            user: data || null,
            baseUrl,
        };
    } catch (err) {
        void err;
        return { ok: false, isAuthenticated: false, user: null, baseUrl };
    }
}

async function confirmAuthSession(maxPasses = 2, options = {}) {
    const bypassState = getAuthBypassState();
    if (bypassState) {
        return applyResolvedAuthState(true, bypassState.user, bypassState.base);
    }

    const bases = options.background === true
        ? getBackgroundAuthBases()
        : getAuthBases();

    if (!bases.length) {
        return applyResolvedAuthState(false, null, null);
    }

    for (let pass = 0; pass < maxPasses; pass += 1) {
        for (const baseUrl of bases) {
            const result = await validateAgainstBase(baseUrl);
            if (result.isAuthenticated) {
                return applyResolvedAuthState(true, result.user, baseUrl);
            }
        }

        if (pass < maxPasses - 1) {
            await new Promise((resolve) => setTimeout(resolve, 200));
        }
    }

    return applyResolvedAuthState(false, null, null);
}

function getAuthModalElements() {
    return {
        modal: document.getElementById("wz-login-modal"),
        guestCopy: document.getElementById("auth-guest-copy"),
        authedCopy: document.getElementById("auth-authed-copy"),
        authedUser: document.getElementById("auth-authed-user"),
        loginFields: document.getElementById("auth-login-fields"),
        createAccount: document.getElementById("auth-create-account"),
        email: document.getElementById("auth-email"),
        password: document.getElementById("auth-password"),
        remember: document.getElementById("auth-remember"),
        consent: document.getElementById("auth-disclaimer-check"),
        loginBtn: document.getElementById("auth-login-btn"),
        loginBtnText: document.getElementById("auth-login-btn-text"),
        error: document.getElementById("auth-error"),
    };
}

function setAuthError(message) {
    const { error } = getAuthModalElements();
    if (!error) return;
    if (!message) { error.hidden = true; error.textContent = ""; return; }
    error.hidden = false; error.textContent = message;
}

function syncAuthButtonState() {
    const { loginBtn, consent } = getAuthModalElements();
    if (!loginBtn) return;
    const allowed = consent ? !!consent.checked : true;
    loginBtn.disabled = !allowed;
    loginBtn.setAttribute("aria-disabled", String(!allowed));
    if (allowed) { loginBtn.classList.remove("is-locked"); loginBtn.style.pointerEvents = ""; }
    else { loginBtn.classList.add("is-locked"); loginBtn.style.pointerEvents = "none"; }
}

function setAuthLoading(isLoading) {
    const { loginBtn, loginBtnText } = getAuthModalElements();
    if (!loginBtn) return;
    loginBtn.classList.toggle("is-loading", isLoading);
    if (loginBtnText) loginBtnText.textContent = isLoading ? "Verifying..."
        : loginBtn.dataset.mode === "authenticated" ? "Enter StratOps" : "Log In";
}

function setAuthMode(isAuthenticated, user = null) {
    const { guestCopy, authedCopy, authedUser, loginFields, createAccount,
        email, password, remember, loginBtn, loginBtnText } = getAuthModalElements();
    if (guestCopy) guestCopy.hidden = !!isAuthenticated;
    if (authedCopy) authedCopy.hidden = !isAuthenticated;
    if (loginFields) loginFields.hidden = !!isAuthenticated;
    if (createAccount) createAccount.hidden = !!isAuthenticated;
    if (authedUser) {
        const n = user?.username || user?.email || "";
        authedUser.textContent = n ? `Logged in as: ${n}` : "";
        authedUser.hidden = !n;
    }
    if (email) { email.disabled = !!isAuthenticated; if (isAuthenticated) email.value = ""; }
    if (password) { password.disabled = !!isAuthenticated; if (isAuthenticated) password.value = ""; }
    if (remember) { remember.disabled = !!isAuthenticated; if (isAuthenticated) remember.checked = false; }
    if (loginBtn) {
        const label = isAuthenticated ? "Enter StratOps" : "Log In";
        loginBtn.dataset.mode = isAuthenticated ? "authenticated" : "guest";
        if (loginBtnText) loginBtnText.textContent = label; else loginBtn.textContent = label;
    }
}

export function showLoginModal(mode = "guest", user = null) {
    if (isStratOpsPublicAccessEnabled()) return;
    const { modal, email, consent, loginBtn } = getAuthModalElements();
    const isAuthenticated = mode === "authenticated";
    setAuthError("");
    setAuthMode(isAuthenticated, user);
    syncAuthButtonState();
    if (!modal) return;
    const afterOpen = () => {
        onAuthModalVisibilityChanged();
        requestAnimationFrame(() => {
            if (isAuthenticated) (consent || loginBtn)?.focus();
            else email?.focus();
        });
    };
    if (typeof window.__warzoneOpenSharedModal === "function") {
        window.__warzoneOpenSharedModal(modal, afterOpen);
        return;
    }
    modal.hidden = false;
    requestAnimationFrame(() => {
        modal.classList.add("is-visible");
        afterOpen();
    });
}

export function hideLoginModal() {
    const { modal, password } = getAuthModalElements();
    if (!modal) return;
    const afterClose = () => {
        if (password) password.value = "";
        setAuthError("");
        onAuthModalVisibilityChanged();
    };
    if (typeof window.__warzoneCloseSharedModal === "function") {
        window.__warzoneCloseSharedModal(modal, afterClose);
        return;
    }
    modal.classList.remove("is-visible");
    setTimeout(() => {
        modal.hidden = true;
        afterClose();
    }, 220);
}

function isLoginModalOpen() {
    const m = document.getElementById("wz-login-modal");
    return m && !m.hidden;
}

function getSupportReturnStateFromUrl() {
    const url = new URL(window.location.href);
    const supportState = String(url.searchParams.get("support") || "").trim().toLowerCase();
    if (!supportState) return null;
    if (supportState !== "success" && supportState !== "cancel" && supportState !== "error") {
        return null;
    }
    return {
        status: supportState,
        sessionId: String(url.searchParams.get("session_id") || "").trim(),
    };
}

function clearSupportReturnUrlState() {
    const url = new URL(window.location.href);
    ["support", "session_id", "success", "canceled", "cancelled", "error"].forEach((key) => {
        url.searchParams.delete(key);
    });
    const nextUrl = `${url.pathname}${url.search}${url.hash}`;
    window.history.replaceState({}, document.title, nextUrl);
}

function setButtonTextOutsideSpan(button, label = "") {
    if (!button) return;
    const iconSpan = button.querySelector("span[aria-hidden='true']") || button.querySelector("span");
    if (!iconSpan) {
        button.textContent = label;
        return;
    }
    Array.from(button.childNodes).forEach((node) => {
        if (node !== iconSpan) {
            button.removeChild(node);
        }
    });
    button.append(document.createTextNode(` ${label}`));
}

export function initStratopsIntro(options = {}) {
    const skipPreEntryShowcase = options?.skipPreEntryShowcase === true;
    const openImmediately = options?.openImmediately !== false;
    // ── Elements ────────────────────────────────────────────────────────────
    const introModal = document.getElementById("wz-intro-modal");
    const acceptBtn = document.getElementById("wz-intro-accept");
    const acceptLabel = document.getElementById("wz-intro-accept-label");
    const checkbox = document.getElementById("intro-disclaimer-check");
    const termsLink = document.getElementById("wz-intro-terms-link");
    const openLoginBtn = document.getElementById("wz-intro-open-login");
    const backBtn = document.getElementById("wz-intro-back");
    const loginHint = document.getElementById("wz-hint");
    const contentView = document.getElementById("wz-intro-capabilities");
    const loginView = document.getElementById("wz-intro-login-view");
    const termsView = document.getElementById("wz-intro-terms");
    const termsTab = document.getElementById("wz-intro-tab-terms");
    const introTabs = introModal ? [...introModal.querySelectorAll(".wz-modal__tab")] : [];
    const introBox = introModal?.querySelector(".wz-modal-box");
    const INTRO_VIEW_FADE_MS = 220;
    const supportReturnModal = document.getElementById("wz-support-return-modal");
    const supportReturnEyebrow = document.getElementById("wz-support-return-eyebrow");
    const supportReturnTitle = document.getElementById("wz-support-return-title");
    const supportReturnSummary = document.getElementById("wz-support-return-summary");
    const supportReturnNote = document.getElementById("wz-support-return-note");
    const supportReturnPrimary = document.getElementById("wz-support-return-primary");
    const supportReturnSecondary = document.getElementById("wz-support-return-secondary");
    const mobileWarningModal = document.getElementById("wz-mobile-warning-modal");
    const mobileWarningContinue = document.getElementById("wz-mobile-warning-continue");

    // Inline login fields (live inside the intro modal — separate from #wz-login-modal)
    const introEmail = document.getElementById("intro-auth-email");
    const introPassword = document.getElementById("intro-auth-password");
    const introRemember = document.getElementById("intro-auth-remember");
    const introError = document.getElementById("intro-auth-error");
    const introForm = document.getElementById("intro-auth-form");

    let isLoginMode = false;
    let isTermsMode = false;
    let introHeightFrame = 0;
    let introHeightCommitFrame = 0;
    let mobileWarningShown = false;
    const introViewAnimations = new WeakMap();
    const introViewFrames = new WeakMap();

    function openIntroModal() {
        if (!introModal) return;
        introModal.hidden = false;
        introModal.classList.add("is-visible");
        onAuthModalVisibilityChanged();
    }

    function isMobileStratopsViewport() {
        const ua = String(window.navigator?.userAgent || "");
        const uaMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua);
        const coarsePointer = window.matchMedia?.("(pointer: coarse)")?.matches === true;
        const narrowViewport = window.matchMedia?.("(max-width: 900px)")?.matches === true;
        return uaMobile || (coarsePointer && narrowViewport);
    }

    function closeMobileWarningModal(afterClose) {
        if (!mobileWarningModal) {
            if (typeof afterClose === "function") afterClose();
            return;
        }
        if (typeof window.__warzoneCloseSharedModal === "function") {
            window.__warzoneCloseSharedModal(mobileWarningModal, afterClose);
            return;
        }
        mobileWarningModal.classList.remove("is-visible");
        window.setTimeout(() => {
            mobileWarningModal.hidden = true;
            mobileWarningModal.setAttribute("aria-hidden", "true");
            if (typeof afterClose === "function") afterClose();
        }, 220);
    }

    function openMobileWarningModal() {
        if (!mobileWarningModal) return false;
        mobileWarningModal.hidden = false;
        mobileWarningModal.setAttribute("aria-hidden", "false");
        if (typeof window.__warzoneOpenSharedModal === "function") {
            window.__warzoneOpenSharedModal(mobileWarningModal);
        } else {
            requestAnimationFrame(() => {
                mobileWarningModal.classList.add("is-visible");
            });
        }
        onAuthModalVisibilityChanged();

        if (mobileWarningContinue) {
            mobileWarningContinue.hidden = true;
            mobileWarningContinue.disabled = true;
            mobileWarningContinue.setAttribute("aria-hidden", "true");
        }
        return true;
    }

    function openEntryIntroModal() {
        if (isStratOpsFeatureEnabled("system.mobileWarning", false) && isMobileStratopsViewport()) {
            mobileWarningShown = true;
            openMobileWarningModal();
            return;
        }

        openIntroModal();
    }
    window.__warzoneOpenEntryIntroModal = openEntryIntroModal;

    function closeSupportReturnModal(afterClose) {
        if (!supportReturnModal) {
            if (typeof afterClose === "function") afterClose();
            return;
        }
        if (typeof window.__warzoneCloseSharedModal === "function") {
            window.__warzoneCloseSharedModal(supportReturnModal, afterClose);
            return;
        }
        supportReturnModal.classList.remove("is-visible");
        window.setTimeout(() => {
            supportReturnModal.hidden = true;
            supportReturnModal.setAttribute("aria-hidden", "true");
            if (typeof afterClose === "function") afterClose();
        }, 220);
    }

    function showSupportReturnModal(state) {
        if (!supportReturnModal || !state) return false;
        const config = state.status === "success"
            ? {
                eyebrow: "Support Confirmed",
                title: "Payment Successful",
                summary: "Thank you for supporting StratOps. Your contribution helps fund continued development, infrastructure, and platform improvements.",
                note: "Continue into StratOps or return to the startup flow.",
                primaryLabel: "Continue",
                primaryAction: "continue",
                secondaryLabel: "Back",
                secondaryAction: "continue",
            }
            : {
                eyebrow: "Checkout Canceled",
                title: "Payment Not Completed",
                summary: "Your payment was not completed. You can return to StratOps or reopen the support checkout at any time.",
                note: "Return to the startup flow or reopen the support popup.",
                primaryLabel: "Try Again",
                primaryAction: "retry",
                secondaryLabel: "Back",
                secondaryAction: "continue",
            };

        if (supportReturnEyebrow) supportReturnEyebrow.textContent = config.eyebrow;
        if (supportReturnTitle) supportReturnTitle.textContent = config.title;
        if (supportReturnSummary) supportReturnSummary.textContent = config.summary;
        if (supportReturnNote) {
            const noteLabel = supportReturnNote.querySelector("span:last-child");
            if (noteLabel) noteLabel.textContent = config.note;
        }
        if (supportReturnPrimary) {
            supportReturnPrimary.dataset.returnAction = config.primaryAction;
            setButtonTextOutsideSpan(supportReturnPrimary, config.primaryLabel);
        }
        if (supportReturnSecondary) {
            supportReturnSecondary.dataset.returnAction = config.secondaryAction;
            setButtonTextOutsideSpan(supportReturnSecondary, config.secondaryLabel);
        }

        const handleAction = (action = "continue") => {
            clearSupportReturnUrlState();
            closeSupportReturnModal(() => {
                if (action === "retry") {
                    openEntryIntroModal();
                    window.setTimeout(() => {
                        showSupportModal();
                    }, 120);
                    return;
                }
                openEntryIntroModal();
            });
        };

        [supportReturnPrimary, supportReturnSecondary].forEach((button) => {
            if (!button || button.dataset.supportReturnBound === "true") return;
            button.dataset.supportReturnBound = "true";
            button.addEventListener("click", () => {
                handleAction(button.dataset.returnAction || "continue");
            });
        });

        supportReturnModal.hidden = false;
        supportReturnModal.setAttribute("aria-hidden", "false");
        if (typeof window.__warzoneOpenSharedModal === "function") {
            window.__warzoneOpenSharedModal(supportReturnModal);
        } else {
            requestAnimationFrame(() => {
                supportReturnModal.classList.add("is-visible");
            });
        }
        onAuthModalVisibilityChanged();
        return true;
    }

    const supportReturnState = getSupportReturnStateFromUrl();
    if (supportReturnState) {
        showSupportReturnModal(supportReturnState);
        return;
    }

    const authBypassState = isStratOpsPublicAccessEnabled() ? null : getAuthBypassState();
    if (authBypassState) {
        applyResolvedAuthState(true, authBypassState.user, authBypassState.base);
        requestAnimationFrame(() => {
            document.dispatchEvent(new CustomEvent("wz:auth-success", { detail: { source: authBypassState.base } }));
        });
    }

    // ── Helper: show/hide inline error ──────────────────────────────────────
    function setIntroError(msg) {
        if (!introError) return;
        introError.hidden = !msg;
        introError.textContent = msg || "";
    }

    // ── Helper: enable/disable accept button ────────────────────────────────
    function hasIntroConsent() {
        return !!checkbox?.checked;
    }
    function syncIntroBtn() {
        if (!acceptBtn) return;
        const allowed = hasIntroConsent();
        acceptBtn.disabled = !allowed;
        acceptBtn.setAttribute("aria-disabled", String(!allowed));
        if (allowed) { acceptBtn.classList.remove("is-locked"); acceptBtn.style.pointerEvents = ""; }
        else { acceptBtn.classList.add("is-locked"); acceptBtn.style.pointerEvents = "none"; }
    }

    function clearIntroViewAnimation(view) {
        if (!view) return;
        const activeAnimation = introViewAnimations.get(view);
        if (activeAnimation) {
            activeAnimation.cancel();
            introViewAnimations.delete(view);
        }
        const activeFrame = introViewFrames.get(view);
        if (activeFrame) {
            cancelAnimationFrame(activeFrame);
            introViewFrames.delete(view);
        }
        view.style.opacity = "";
        view.classList.remove("is-leaving");
    }
    function fadeInIntroView(view) {
        if (!view) return;
        clearIntroViewAnimation(view);
        view.classList.add("is-active");
        view.removeAttribute("aria-hidden");
        view.style.opacity = "0";
        const frame = requestAnimationFrame(() => {
            introViewFrames.delete(view);
            const animation = view.animate(
                [{ opacity: 0 }, { opacity: 1 }],
                { duration: INTRO_VIEW_FADE_MS, easing: "ease", fill: "both" },
            );
            introViewAnimations.set(view, animation);
            animation.onfinish = animation.oncancel = () => {
                if (introViewAnimations.get(view) === animation) {
                    introViewAnimations.delete(view);
                }
                view.style.opacity = "";
            };
        });
        introViewFrames.set(view, frame);
    }
    function fadeOutIntroView(view) {
        if (!view) return;
        clearIntroViewAnimation(view);
        view.classList.remove("is-active");
        view.classList.add("is-leaving");
        view.setAttribute("aria-hidden", "true");
        view.style.opacity = "1";
        const animation = view.animate(
            [{ opacity: 1 }, { opacity: 0 }],
            { duration: INTRO_VIEW_FADE_MS, easing: "ease", fill: "both" },
        );
        introViewAnimations.set(view, animation);
        animation.onfinish = animation.oncancel = () => {
            if (introViewAnimations.get(view) === animation) {
                introViewAnimations.delete(view);
            }
            view.classList.remove("is-leaving");
            view.style.opacity = "";
        };
    }
    function crossfadeIntroViews(hideView, showView) {
        if (!hideView || !showView || hideView === showView) return;
        fadeInIntroView(showView);
        fadeOutIntroView(hideView);
    }
    function getActiveIntroView() {
        if (isLoginMode) return loginView;
        if (isTermsMode) return termsView;
        return introModal?.querySelector(".wz-content.is-active") || contentView;
    }
    function resetIntroInlineMode() {
        isLoginMode = false;
        isTermsMode = false;
        setIntroError("");
        loginHint?.classList.remove("is-hidden-hint");
        if (backBtn) { backBtn.hidden = true; backBtn.style.display = "none"; }
        if (acceptLabel) acceptLabel.textContent = "Enter";
    }
    function setIntroTabSelection(activeTab = "") {
        introTabs.forEach((tab) => {
            const active = !!activeTab && String(tab.dataset.tab || "") === activeTab;
            tab.classList.toggle("is-active", active);
            tab.setAttribute("aria-selected", String(active));
            tab.tabIndex = active ? 0 : -1;
        });
    }
    function lockIntroModalHeight() {
        window.__warzoneLockModalBoxHeight?.(introBox);
    }
    function animateIntroModalHeight() {
        if (!introBox) return;
        if (introHeightFrame) cancelAnimationFrame(introHeightFrame);
        if (introHeightCommitFrame) cancelAnimationFrame(introHeightCommitFrame);
        introHeightFrame = requestAnimationFrame(() => {
            introHeightFrame = 0;
            introHeightCommitFrame = requestAnimationFrame(() => {
                introHeightCommitFrame = 0;
                window.__warzoneScheduleModalBoxHeight?.(introBox);
            });
        });
    }

    // ── Switch to login view ─────────────────────────────────────────────────
    function showLoginView() {
        if (isStratOpsPublicAccessEnabled()) return;
        if (isLoginMode) return;
        const previousView = getActiveIntroView();
        isLoginMode = true;
        isTermsMode = false;
        setIntroError("");
        lockIntroModalHeight();

        // Fade out login hint, show Back button, swap accept label
        loginHint?.classList.add("is-hidden-hint");
        if (backBtn) { backBtn.hidden = false; backBtn.style.display = ""; }
        if (acceptLabel) acceptLabel.textContent = "Login";
        setIntroTabSelection("");

        // Cross-fade panels after footer state is settled
        crossfadeIntroViews(previousView, loginView);
        animateIntroModalHeight();

        // Focus first field
        setTimeout(() => introEmail?.focus(), 320);
    }

    // ── Switch to terms view ─────────────────────────────────────────────────
    function showTermsView() {
        if (isTermsMode) return;
        const previousView = getActiveIntroView();
        isLoginMode = false;
        isTermsMode = true;
        setIntroError("");
        lockIntroModalHeight();

        loginHint?.classList.add("is-hidden-hint");
        if (backBtn) { backBtn.hidden = false; backBtn.style.display = ""; }
        if (acceptLabel) acceptLabel.textContent = "Enter";

        crossfadeIntroViews(previousView, termsView);
        animateIntroModalHeight();
    }

    // ── Switch back to content view ──────────────────────────────────────────
    function showContentView() {
        if (!isLoginMode && !isTermsMode) return;
        const previousView = getActiveIntroView();
        const wasLoginMode = isLoginMode;
        isLoginMode = false;
        isTermsMode = false;
        setIntroError("");
        lockIntroModalHeight();

        // Restore login hint, hide Back button, restore accept label
        loginHint?.classList.remove("is-hidden-hint");
        if (backBtn) { backBtn.hidden = true; backBtn.style.display = "none"; }
        if (acceptLabel) acceptLabel.textContent = "Enter";
        setIntroTabSelection("capabilities");

        // Cross-fade panels after footer state is settled
        crossfadeIntroViews(previousView, contentView);
        animateIntroModalHeight();

        // Clear fields on back
        if (wasLoginMode) {
            if (introEmail) introEmail.value = "";
            if (introPassword) introPassword.value = "";
        }
    }

    // ── Accept and Enter (content mode) ─────────────────────────────────────
    async function handleEnter() {
        if (!hasIntroConsent()) return;
        try { localStorage.setItem("wz_intro_accepted", "1"); } catch { }
        if (introModal) {
            introModal.classList.remove("is-visible");
            introModal.hidden = true;
            onAuthModalVisibilityChanged();
        }
        window.__warzoneShowRegionModal?.();
    }

    // ── Accept and Login (login mode) ────────────────────────────────────────
    async function handleLogin() {
        if (!hasIntroConsent()) return;
        setIntroError("");

        const emailVal = String(introEmail?.value || "").trim();
        const passwordVal = String(introPassword?.value || "");
        const rememberVal = !!introRemember?.checked;

        if (!emailVal || !passwordVal) {
            setIntroError("Please enter your email and password.");
            return;
        }

        acceptBtn.disabled = true;
        acceptBtn.style.pointerEvents = "none";
        if (acceptLabel) acceptLabel.textContent = "Signing in…";

        try {
            const body = new URLSearchParams();
            body.append("email", emailVal);
            body.append("password", passwordVal);
            body.append("rememberMe", String(rememberVal));

            const data = await postAuthFormWithFallback("/login", body);
            if (!data?.success) {
                setIntroError(data?.message || "Invalid email or password.");
                return;
            }

            const confirmed = await confirmAuthSession(3);
            if (!confirmed) {
                setIntroError("Login succeeded but your BattleSpaceX session could not be confirmed yet. Please try again.");
                return;
            }

            document.dispatchEvent(new CustomEvent("wz:auth-success", { detail: { source: "intro-login" } }));

            try { localStorage.setItem("wz_intro_accepted", "1"); } catch { }

            if (introModal) {
                introModal.classList.remove("is-visible");
                introModal.hidden = true;
                onAuthModalVisibilityChanged();
            }

            window.__warzoneShowRegionModal?.();
        } catch (err) {
            setIntroError(err?.message || "Unable to sign in right now. Please try again.");
        } finally {
            syncIntroBtn();
            if (acceptLabel && isLoginMode) acceptLabel.textContent = "Login";
        }
    }

    // ── Wire events ──────────────────────────────────────────────────────────
    checkbox?.addEventListener("change", syncIntroBtn);
    syncIntroBtn();

    openLoginBtn?.addEventListener("click", showLoginView);
    termsLink?.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (termsTab) {
            termsTab.click();
            termsTab.focus();
            return;
        }
        showTermsView();
    });
    introModal?.addEventListener("wz:modal-tab-activated", (event) => {
        const tab = String(event.detail?.tab || "");
        if (tab === "capabilities" || tab === "terms") {
            resetIntroInlineMode();
        }
    });
    backBtn?.addEventListener("click", showContentView);
    mobileWarningContinue?.addEventListener("click", () => {
        closeMobileWarningModal(openIntroModal);
    });

    acceptBtn?.addEventListener("click", async () => {
        if (!hasIntroConsent()) return;
        if (isLoginMode) {
            await handleLogin();
        } else {
            await handleEnter();
        }
    });

    // Allow Enter key in login fields to submit
    [introEmail, introPassword].forEach(input => {
        input?.addEventListener("keydown", async (e) => {
            if (e.key === "Enter" && isLoginMode && hasIntroConsent()) {
                e.preventDefault();
                await handleLogin();
            }
        });
    });
    introForm?.addEventListener("submit", async (e) => {
        e.preventDefault();
        if (isLoginMode && hasIntroConsent()) {
            await handleLogin();
        }
    });

    // ── Auth state check — hide sign-in hint if already logged in ────────────
    function applyAuthToIntro(isAuth) {
        if (!loginHint) return;
        if (isAuth) {
            loginHint.innerHTML = `<span class="static-icon stratops-ico-checked-1 color-teal-glow"></span><span>Active session detected via BattlespaceX. Continue to StratOps.</span>`;
        }
    }

    if (window.__stratopsAuthState?.isAuthenticated) {
        applyAuthToIntro(true);
    } else {
        stratopsCheckAuth().then(applyAuthToIntro).catch(() => { });
    }

    // ── Show modal ───────────────────────────────────────────────────────────
    if (!skipPreEntryShowcase && isStratOpsFeatureEnabled("system.preEntryShowcase")) {
        initPreEntryShowcase({ onEnter: openEntryIntroModal });
    } else if (openImmediately) {
        document.body.classList.add("wz-pre-entry-complete");
        openEntryIntroModal();
    }
}

export function initStratopsAuth() {
    const { loginBtn, email, password, remember, consent } = getAuthModalElements();
    const loginForm = document.getElementById("auth-login-form");
    if (!loginBtn || loginBtn.dataset.authBound === "true") return;

    document.getElementById("wz-login-close")?.addEventListener("click", hideLoginModal);
    document.getElementById("wz-login-modal")?.addEventListener("click", (e) => {
        if (e.target === e.currentTarget) hideLoginModal();
    });

    const submit = async () => {
        const isAuthenticated = loginBtn.dataset.mode === "authenticated";
        setAuthError("");
        if (consent && !consent.checked) { setAuthError("Please acknowledge the disclaimer before continuing."); syncAuthButtonState(); return; }
        if (isAuthenticated) { hideLoginModal(); return; }

        const emailValue = String(email?.value || "").trim();
        const passwordValue = String(password?.value || "");
        const rememberValue = !!remember?.checked;

        if (!emailValue || !passwordValue) { setAuthError("Enter your email and password."); return; }

        loginBtn.disabled = true;
        loginBtn.setAttribute("aria-disabled", "true");
        loginBtn.style.pointerEvents = "none";
        setAuthLoading(true);

        try {
            const body = new URLSearchParams();
            body.append("email", emailValue);
            body.append("password", passwordValue);
            body.append("rememberMe", String(rememberValue));
            const data = await postAuthFormWithFallback("/login", body);
            if (!data?.success) { setAuthError(data?.message || "Invalid email or password."); return; }

            const confirmed = await confirmAuthSession(3);
            if (!confirmed) {
                setAuthError("Login succeeded but your BattleSpaceX session could not be confirmed yet. Please try again.");
                return;
            }

            hideLoginModal();
            // Notify all gated features (military bases, layer locks, etc.)
            document.dispatchEvent(new CustomEvent("wz:auth-success", { detail: { source: "login" } }));
        } catch (err) {
            console.error("Login failed:", err);
            setAuthError(err?.message || "Unable to log in right now. Please try again.");
        } finally {
            setAuthLoading(false);
            syncAuthButtonState();
        }
    };

    loginBtn.dataset.authBound = "true";
    consent?.addEventListener("change", () => { setAuthError(""); syncAuthButtonState(); });
    loginBtn.addEventListener("click", submit);
    const onEnter = (e) => { if (e.key === "Enter") { e.preventDefault(); submit(); } };
    email?.addEventListener("keydown", onEnter);
    password?.addEventListener("keydown", onEnter);
    loginForm?.addEventListener("submit", (e) => {
        e.preventDefault();
        submit();
    });
    syncAuthButtonState();
}

export async function stratopsCheckAuth() {
    if (isStratOpsPublicAccessEnabled()) return !!window.__stratopsAuthState?.isAuthenticated;
    const bypassState = getAuthBypassState();
    if (bypassState) {
        return applyResolvedAuthState(true, bypassState.user, bypassState.base);
    }

    try {
        return await confirmAuthSession(1, { background: true });
    } catch (err) {
        console.error("[auth] Check failed:", err);
        return applyResolvedAuthState(false, null, null);
    }
}

async function postAuthForm(url, body) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 30000); // 30 second timeout

    try {
        const res = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8", "X-Requested-With": "XMLHttpRequest" },
            credentials: "include",
            body: body.toString(),
            signal: controller.signal,
        });
        let data = null;
        try { data = await res.json(); } catch { data = null; }
        if (!res.ok) throw new Error(data?.message || "Authentication request failed.");
        return data;
    } catch (err) {
        if (err.name === "AbortError") {
            throw new Error("Login request timed out. Please check your connection and try again.");
        }
        throw err;
    } finally {
        clearTimeout(timeoutId);
    }
}

async function postAuthFormWithFallback(path, body) {
    const bases = getAuthBases();
    let lastError = null;

    for (const baseUrl of bases) {
        try {
            const data = await postAuthForm(`${baseUrl}${path}`, body);
            window.__stratopsResolvedAuthBase = baseUrl;
            return data;
        } catch (err) {
            lastError = err;
            void err;
        }
    }

    throw lastError || new Error("Authentication request failed.");
}

function syncNavLoginButton() {
    const isAuthenticated = !!window.__stratopsAuthState?.isAuthenticated;
    document.querySelectorAll("#wz-nav-login-btn, .wz-nav-login-btn, [data-mobile-action=\"login\"]").forEach((btn) => {
        btn.hidden = isAuthenticated;
        btn.setAttribute("aria-hidden", String(isAuthenticated));
        btn.toggleAttribute("disabled", isAuthenticated);
        btn.setAttribute("aria-disabled", String(isAuthenticated));
        btn.tabIndex = isAuthenticated ? -1 : 0;
        btn.style.display = isAuthenticated ? "none" : "";
    });
}

function injectNavLoginButton() {
    let created = false;
    let btn = document.getElementById("wz-nav-login-btn");
    if (!btn) {
        const target = document.querySelector(".wz-header__right, .wz-nav__right, .warzone-header, [class*='header__right']");
        if (!target) return;
        btn = document.createElement("button");
        btn.id = "wz-nav-login-btn";
        btn.type = "button";
        btn.className = "btn-primary wz-nav-login-btn";
        btn.textContent = "Sign In";
        target.appendChild(btn);
        created = true;
    }
    if (created && btn.dataset.authBound !== "true") {
        btn.dataset.authBound = "true";
        btn.addEventListener("click", () => {
            if (isLoginModalOpen()) return;
            const s = window.__stratopsAuthState;
            showLoginModal(s?.isAuthenticated ? "authenticated" : "guest", s?.user || null);
        });
    }
    syncNavLoginButton();
}

export function initGlobeRotation(viewer) {
    if (!viewer) return;
    const SPEED_DEG = 0.2;
    window.__globeRotation ||= { enabled: true, paused: true, speed: SPEED_DEG };
    let lastTime = null, interacting = false;
    const onStart = () => { interacting = true; lastTime = null; };
    const onEnd = () => { interacting = false; };
    const syncRotationButtonUi = () => {
        const cfg = window.__globeRotation;
        const icon = document.getElementById("wz-rotate-icon");
        const button = document.getElementById("wz-globe-rotate-btn");
        if (!cfg || !icon || !button) return;
        const isPaused = cfg.paused !== false;
        icon.innerHTML = isPaused ? "<span class='stratops-ico-next-1'></span>" : "<span class='stratops-ico-close-1'></span>";
        const label = isPaused ? "Start globe rotation" : "Pause globe rotation";
        button.title = label;
        button.setAttribute("aria-label", label);
        button.setAttribute("aria-pressed", String(!isPaused));
    };
    if (viewer && !viewer.__wzRotationBound) {
        viewer.__wzRotationBound = true;
        viewer.scene.canvas.addEventListener("mousedown", onStart);
        viewer.scene.canvas.addEventListener("mouseup", onEnd);
        viewer.scene.canvas.addEventListener("touchstart", onStart, { passive: true });
        viewer.scene.canvas.addEventListener("touchend", onEnd, { passive: true });
        viewer.scene.postRender.addEventListener(() => {
            const cfg = window.__globeRotation;
            if (!cfg?.enabled || cfg.paused || interacting) { lastTime = null; return; }
            const focus = window.__warzoneFocusDiagnostics;
            if (focus?.state !== "inactive" && (focus?.assetType === "aircraft" || focus?.assetType === "naval")) {
                // The focus flight and lock own the camera until unlock.
                lastTime = null;
                return;
            }
            const now = Date.now();
            if (lastTime === null) { lastTime = now; return; }
            const dt = Math.min((now - lastTime) / 1000, 0.1);
            lastTime = now;
            const rad = (cfg.speed * Math.PI / 180) * dt;
            viewer.scene.camera.rotate({ x: 0, y: 0, z: 1 }, -rad);
            viewer.scene.requestRender();
        });
    }
    // Inject pause/play button
    setTimeout(() => {
        if (document.getElementById("wz-globe-rotate-btn")) return;
        const t = document.querySelector(".wz-header__right, [class*='utc'], .warzone-header");
        if (!t) return;
        const b = document.createElement("button");
        b.id = "wz-globe-rotate-btn";
        b.type = "button";
        b.className = "wz-globe-rotate-btn static-icon";
        b.innerHTML = "<span id='wz-rotate-icon'><span class='stratops-ico-next-1'></span></span>";
        b.addEventListener("click", () => {
            const cfg = window.__globeRotation;
            if (!cfg) return;
            cfg.paused = !cfg.paused;
            syncRotationButtonUi();
            window.__warzoneViewer?.scene?.requestRender?.();
        });
        t.appendChild(b);
        syncRotationButtonUi();
    }, 500);
}

const DELAYED_LOGIN_PROMPT_MS = 15000;
const DONATE_POPUP_DELAY_MS = 75000;
const SUPPORT_CHECKOUT_PATH = "/stratops/create-checkout-session";
const SUPPORT_PORTAL_SESSION_PATH = "/stratops/create-portal-session";
const SUPPORT_CHECKOUT_ERROR = "Unable to open Stripe Checkout. Please try again.";
const SUPPORT_PORTAL_ERROR = "Unable to open the billing portal. Please try again.";

function isAnyAutoPromptBlockingModalOpen() {
    return Boolean(document.querySelector(
        ".wz-modal.is-visible:not([hidden]), .wz-donate-modal.is-visible:not([hidden])"
    ));
}

function initDonatePopup() {
    const modal = document.getElementById("wz-donate-modal");
    if (!modal) return;
    document.getElementById("wz-donate-close")?.addEventListener("click", () => {
        closeSupportModal({ rememberDismissed: true });
    });
    bindSupportCheckoutButtons(modal);
    const supportOpenBtn = document.getElementById("wz-support-open");
    if (supportOpenBtn && supportOpenBtn.dataset.supportBound !== "true") {
        supportOpenBtn.dataset.supportBound = "true";
        supportOpenBtn.addEventListener("click", showSupportModal);
    }
    setTimeout(() => {
        try { if (sessionStorage.getItem("wz_donate_dismissed") === "1") return; } catch { }
        if (isAnyAutoPromptBlockingModalOpen()) return;
        openSupportModal({ resetDismissal: false });
    }, DONATE_POPUP_DELAY_MS);
}

let __supportModalCloseTimer = 0;

function setSupportCheckoutStatus(message = "") {
    const status = document.getElementById("wz-donate-checkout-status");
    if (!status) return;
    status.textContent = message;
    status.hidden = !message;
}

function getSupportCheckoutLabel(button) {
    return button?.querySelector("span:last-child") || button;
}

function isSupportCheckoutLocalHost() {
    const host = String(window.location.hostname || "").toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
}

function joinSupportCheckoutUrl(base = "", path = "") {
    const resolvedBase = String(base || "").replace(/\/+$/, "");
    const resolvedPath = String(path || "").startsWith("/") ? String(path || "") : `/${path || ""}`;
    return `${resolvedBase}${resolvedPath}`;
}

function getSupportCheckoutEndpoint() {
    const configuredBase =
        window.__stratopsConfig?.supportApiBase ||
        window.__stratopsConfig?.apiBase ||
        (isSupportCheckoutLocalHost() ? "/api" : "https://api.battlespacex.com");
    return joinSupportCheckoutUrl(configuredBase, SUPPORT_CHECKOUT_PATH);
}

function getSupportPortalEndpoint() {
    const configuredBase =
        window.__stratopsConfig?.supportApiBase ||
        window.__stratopsConfig?.apiBase ||
        (isSupportCheckoutLocalHost() ? "/api" : "https://api.battlespacex.com");
    return joinSupportCheckoutUrl(configuredBase, SUPPORT_PORTAL_SESSION_PATH);
}

function getSupportCheckoutErrorMessage(response, payload) {
    if (response?.status === 404) {
        return isSupportCheckoutLocalHost()
            ? "Checkout endpoint not found. Restart the local API service."
            : "Checkout endpoint not found. Update the production API service.";
    }
    if (payload?.needsConfig) {
        return "Stripe Checkout is not configured yet.";
    }
    const message = String(payload?.error || "").trim();
    return message || SUPPORT_CHECKOUT_ERROR;
}

function getSupportPortalErrorMessage(response, payload) {
    const message = String(payload?.error || "").trim();
    if (message) return message;
    if (response?.status === 404) {
        return isSupportCheckoutLocalHost()
            ? "Billing portal endpoint not found. Restart the local API service."
            : "Billing portal endpoint not found. Update the production API service.";
    }
    return SUPPORT_PORTAL_ERROR;
}

function getSupportPortalModalElements(modal = document) {
    return {
        panel: modal.querySelector("#wz-donate-portal-panel"),
        form: modal.querySelector("#wz-donate-portal-form"),
        emailInput: modal.querySelector("#wz-donate-portal-email"),
        submitButton: modal.querySelector("[data-support-portal-submit]"),
    };
}

function showSupportPortalPanel(modal) {
    const { panel } = getSupportPortalModalElements(modal);
    if (panel) {
        panel.hidden = false;
    }
}

function resetSupportPortalPanel(modal) {
    const { emailInput, submitButton } = getSupportPortalModalElements(modal);
    showSupportPortalPanel(modal);
    if (emailInput) emailInput.value = "";
    if (submitButton) {
        submitButton.disabled = false;
        submitButton.removeAttribute("aria-busy");
        const label = getSupportCheckoutLabel(submitButton);
        if (label) label.textContent = "Open Billing Portal";
    }
}

async function startSupportPortal(modal, button) {
    const { emailInput } = getSupportPortalModalElements(modal);
    const email = String(emailInput?.value || "").trim();
    if (!email) {
        setSupportCheckoutStatus("Please enter your email address.");
        emailInput?.focus();
        return;
    }

    const label = getSupportCheckoutLabel(button);
    const originalLabel = label?.textContent || "";
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    setSupportCheckoutStatus("");
    if (label) {
        label.textContent = "Opening portal...";
    }

    try {
        const response = await fetch(getSupportPortalEndpoint(), {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Accept": "application/json",
            },
            body: JSON.stringify({ email }),
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || !payload?.url) {
            throw new Error(getSupportPortalErrorMessage(response, payload));
        }
        window.open(String(payload.url), "_blank", "noopener,noreferrer");
    } catch (error) {
        console.warn("[support] Portal launch failed:", error);
        setSupportCheckoutStatus(String(error?.message || SUPPORT_PORTAL_ERROR));
    } finally {
        button.disabled = false;
        button.removeAttribute("aria-busy");
        if (label) {
            label.textContent = originalLabel;
        }
    }
}

async function startSupportCheckout(button) {
    const supportType = button?.dataset?.supportType || "";
    if (!supportType) return;

    const label = getSupportCheckoutLabel(button);
    const originalLabel = label?.textContent || "";
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    setSupportCheckoutStatus("");
    if (label) {
        label.textContent = "Opening Stripe...";
    }

    try {
        const response = await fetch(getSupportCheckoutEndpoint(), {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Accept": "application/json",
            },
            body: JSON.stringify({ supportType }),
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || !payload?.url) {
            throw new Error(getSupportCheckoutErrorMessage(response, payload));
        }
        window.open(String(payload.url), "_blank", "noopener,noreferrer");
    } catch (error) {
        console.warn("[support] Checkout launch failed:", error);
        setSupportCheckoutStatus(String(error?.message || SUPPORT_CHECKOUT_ERROR));
    } finally {
        button.disabled = false;
        button.removeAttribute("aria-busy");
        if (label) {
            label.textContent = originalLabel;
        }
    }
}

function bindSupportCheckoutButtons(modal) {
    if (!modal || modal.dataset.supportCheckoutBound === "true") return;
    modal.dataset.supportCheckoutBound = "true";
    modal.querySelectorAll("[data-support-checkout]").forEach((button) => {
        button.addEventListener("click", (event) => {
            event.preventDefault();
            startSupportCheckout(button);
        });
    });
    const { form, submitButton } = getSupportPortalModalElements(modal);
    form?.addEventListener("submit", (event) => {
        event.preventDefault();
        if (!submitButton) return;
        startSupportPortal(modal, submitButton);
    });
}

function openSupportModal({ resetDismissal = true } = {}) {
    const modal = document.getElementById("wz-donate-modal");
    if (!modal) return;
    clearTimeout(__supportModalCloseTimer);
    if (resetDismissal) {
        try { sessionStorage.removeItem("wz_donate_dismissed"); } catch { }
    }
    setSupportCheckoutStatus("");
    resetSupportPortalPanel(modal);
    modal.scrollTop = 0;
    if (typeof window.__warzoneOpenSharedModal === "function") {
        window.__warzoneOpenSharedModal(modal);
        return;
    }
    modal.style.setProperty("display", "flex", "important");
    modal.hidden = false;
    modal.setAttribute("aria-hidden", "false");
    modal.classList.remove("is-visible");
    requestAnimationFrame(() => modal.classList.add("is-visible"));
}

function closeSupportModal({ rememberDismissed = false } = {}) {
    const modal = document.getElementById("wz-donate-modal");
    if (!modal) return;
    clearTimeout(__supportModalCloseTimer);
    modal.classList.remove("is-visible");
    resetSupportPortalPanel(modal);
    if (rememberDismissed) {
        try { sessionStorage.setItem("wz_donate_dismissed", "1"); } catch { }
    }
    if (typeof window.__warzoneCloseSharedModal === "function") {
        window.__warzoneCloseSharedModal(modal, () => {
            modal.style.removeProperty("display");
        });
        return;
    }
    __supportModalCloseTimer = setTimeout(() => {
        modal.hidden = true;
        modal.setAttribute("aria-hidden", "true");
        modal.style.removeProperty("display");
    }, 300);
}

function showSupportModal() {
    openSupportModal({ resetDismissal: true });
}

let __reportsModalBound = false;
let __reportsModalCloseTimer = 0;
const __operationalReportsState = {
    isOpen: false,
    availableReports: [],
    selectedReport: null,
    selectedReportId: "",
    loadSequence: 0,
    historySequence: 0,
    loadTimer: 0,
    previousFocus: null,
    inertEntries: [],
    cameraInputsEnabled: null,
    previewResizeObserver: null,
    previewReportType: "",
};
const OPERATIONAL_REPORT_MOBILE_BREAKPOINT = 768;
const OPERATIONAL_REPORT_DESKTOP_VIEWPORT_WIDTH = 1024;

function isOperationalReportHtmlPreviewEnabled(report = null) {
    const reportType = report?.report_type ?? __operationalReportsState.previewReportType;
    return reportType === "72hour"
        || isStratOpsFeatureEnabled("reports.htmlPreview", false);
}

function getOperationalReportPreviewUrl(report = {}) {
    return isOperationalReportHtmlPreviewEnabled(report)
        ? api.getOperationalReportHtmlUrl(report)
        : api.getOperationalReportViewerUrl(report);
}

function getOperationalReportFrameUrl(report = {}, previewUrl = "") {
    if (isOperationalReportHtmlPreviewEnabled(report)) return previewUrl;
    const viewerUrl = new URL("/pages/report-pdf-viewer.html", window.location.origin);
    viewerUrl.searchParams.set("file", previewUrl);
    const downloadUrl = api.getOperationalReportDownloadUrl(report);
    if (downloadUrl) viewerUrl.searchParams.set("download", downloadUrl);
    viewerUrl.searchParams.set("filename", getOperationalReportFilename(report));
    return viewerUrl.href;
}

function setReportsStatus(message = "", isError = false) {
    const status = document.getElementById("wz-operational-reports-status");
    if (!status) return;
    status.textContent = message;
    status.hidden = !message;
    status.classList.toggle("is-error", Boolean(isError));
    // Status is inside the loader: hiding its parent also hid every failure/empty state.
    const loader = document.getElementById("wz-operational-report-loader");
    if (message && loader) loader.hidden = false;
    const spinner = loader?.querySelector(".wz-operational-report-loader__gif");
    if (spinner) {
        spinner.hidden = Boolean(message);
        spinner.style.display = message ? "none" : "";
    }
}

function resetOperationalReportViewer() {
    const frame = document.getElementById("wz-operational-report-viewer-frame");
    const loader = document.getElementById("wz-operational-report-loader");
    const loaderLabel = document.getElementById("wz-operational-report-loader-label");
    if (frame) {
        frame.onload = null;
        frame.onerror = null;
        frame.hidden = true;
        frame.removeAttribute("src");
        delete frame.dataset.reportUrl;
        delete frame.dataset.reportId;
    }
    clearTimeout(__operationalReportsState.loadTimer);
    __operationalReportsState.loadTimer = 0;
    if (loader) loader.hidden = false;
    if (loaderLabel) loaderLabel.textContent = "Loading operational report...";
    setReportsStatus("");
}

function formatOperationalReportDate(value = "") {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    return new Intl.DateTimeFormat(undefined, {
        year: "numeric",
        month: "short",
        day: "2-digit",
        timeZone: "UTC",
    }).format(date);
}

function formatOperationalReportPeriod(report = {}) {
    if (report.report_type === "72hour" && report.period_start && report.period_end) {
        return `${report.period_start} through ${report.period_end}`;
    }
    const start = formatOperationalReportDate(report.period_start);
    const end = formatOperationalReportDate(report.period_end);
    return [start, end].filter(Boolean).join(" - ");
}

function getOperationalReportFilename(report = {}) {
    const reportDate = String(report.report_date || report.period_start || "").match(/\d{4}-\d{2}-\d{2}/)?.[0];
    return `StratOps-${report.report_type === "72hour" ? "72-Hour-Operational-Report" : "Operational-Intelligence-Briefing"}-${reportDate || "latest"}.pdf`;
}

function setOperationalReportDownloadState(report = null, htmlReady = false) {
    const button = document.getElementById("wz-operational-reports-download");
    const label = button?.querySelector("span:last-child") || button;
    const pdfUrl = report ? api.getOperationalReportDownloadUrl(report) : "";
    const pdfAvailable = Boolean(htmlReady && report?.pdf_available !== false && pdfUrl);
    if (button) {
        button.disabled = !pdfAvailable;
        button.setAttribute("aria-busy", htmlReady ? "false" : "true");
        button.dataset.downloadUrl = pdfAvailable ? pdfUrl : "";
    }
    if (label) {
        label.textContent = htmlReady && report && !pdfAvailable
            ? "PDF Unavailable"
            : "Download PDF";
    }
}

function setOperationalReportPeriod(report = null, loading = false) {
    const period = document.getElementById("wz-operational-reports-period");
    if (!period) return;
    period.textContent = loading ? "Loading selected briefing..." : formatOperationalReportPeriod(report || {});
}

function syncOperationalReportPreviewLayout() {
    const viewer = document.getElementById("wz-operational-report-viewer");
    const frame = document.getElementById("wz-operational-report-viewer-frame");
    if (!viewer || !frame) return;
    if (!isOperationalReportHtmlPreviewEnabled()) {
        viewer.dataset.previewLayout = "pdf";
        frame.style.removeProperty("width");
        frame.style.removeProperty("height");
        frame.style.removeProperty("transform");
        return;
    }
    const isDesktop = window.innerWidth > OPERATIONAL_REPORT_MOBILE_BREAKPOINT;
    viewer.dataset.previewLayout = isDesktop ? "desktop" : "mobile";
    if (!isDesktop) {
        frame.style.removeProperty("width");
        frame.style.removeProperty("height");
        frame.style.removeProperty("transform");
        return;
    }
    const bounds = viewer.getBoundingClientRect();
    if (bounds.width <= 0 || bounds.height <= 0) return;
    const scale = bounds.width / OPERATIONAL_REPORT_DESKTOP_VIEWPORT_WIDTH;
    frame.style.width = `${OPERATIONAL_REPORT_DESKTOP_VIEWPORT_WIDTH}px`;
    frame.style.height = `${Math.max(1, bounds.height / scale)}px`;
    frame.style.transform = `scale(${scale})`;
}

function observeOperationalReportPreviewLayout() {
    const viewer = document.getElementById("wz-operational-report-viewer");
    __operationalReportsState.previewResizeObserver?.disconnect();
    __operationalReportsState.previewResizeObserver = null;
    if (!viewer || typeof ResizeObserver !== "function") {
        syncOperationalReportPreviewLayout();
        return;
    }
    __operationalReportsState.previewResizeObserver = new ResizeObserver(syncOperationalReportPreviewLayout);
    __operationalReportsState.previewResizeObserver.observe(viewer);
    syncOperationalReportPreviewLayout();
}

function stopOperationalReportPreviewLayout() {
    __operationalReportsState.previewResizeObserver?.disconnect();
    __operationalReportsState.previewResizeObserver = null;
    const viewer = document.getElementById("wz-operational-report-viewer");
    const frame = document.getElementById("wz-operational-report-viewer-frame");
    if (viewer) delete viewer.dataset.previewLayout;
    if (frame) {
        frame.style.removeProperty("width");
        frame.style.removeProperty("height");
        frame.style.removeProperty("transform");
    }
}

async function canLoadOperationalReportPreview(previewUrl, sequence, report = {}) {
    let parsed;
    try {
        parsed = new URL(previewUrl, window.location.href);
    } catch {
        return false;
    }
    if (parsed.origin !== window.location.origin) return true;
    const expectedContentType = isOperationalReportHtmlPreviewEnabled(report) ? "text/html" : "application/pdf";
    try {
        const response = await fetch(parsed.href, {
            method: "HEAD",
            cache: "no-store",
            credentials: "same-origin",
            headers: { Accept: expectedContentType },
        });
        if (sequence !== __operationalReportsState.loadSequence) return false;
        const contentType = String(response.headers.get("content-type") || "").toLowerCase();
        return response.ok && contentType.startsWith(expectedContentType);
    } catch {
        return false;
    }
}

async function openOperationalReportViewer(report = {}) {
    if (!isStratOpsFeatureEnabled("reports.reportViewer")) return;
    const frame = document.getElementById("wz-operational-report-viewer-frame");
    const loader = document.getElementById("wz-operational-report-loader");
    const loaderLabel = document.getElementById("wz-operational-report-loader-label");
    const previewUrl = getOperationalReportPreviewUrl(report);
    const frameUrl = previewUrl ? getOperationalReportFrameUrl(report, previewUrl) : "";
    const sequence = ++__operationalReportsState.loadSequence;
    __operationalReportsState.previewReportType = report.report_type || "";
    __operationalReportsState.selectedReport = null;
    __operationalReportsState.selectedReportId = String(report.id || "");
    setOperationalReportDownloadState(null, false);
    setOperationalReportPeriod(report, true);
    resetOperationalReportViewer();
    if (!frame || !previewUrl || !frameUrl) {
        if (loader) loader.hidden = true;
        setOperationalReportPeriod(report, false);
        setReportsStatus("REPORT UNAVAILABLE\nUnable to load this briefing.", true);
        return;
    }

    if (!(await canLoadOperationalReportPreview(previewUrl, sequence, report))) {
        if (sequence !== __operationalReportsState.loadSequence) return;
        if (loader) loader.hidden = true;
        setOperationalReportPeriod(report, false);
        setReportsStatus("REPORT UNAVAILABLE\nThe selected operational briefing could not be loaded.", true);
        return;
    }

    if (loader) loader.hidden = false;
    if (loaderLabel) loaderLabel.textContent = "Loading operational report...";
    frame.hidden = true;
    frame.dataset.reportUrl = previewUrl;
    frame.dataset.reportId = String(report.id || "");
    frame.onload = () => {
        if (!__operationalReportsState.isOpen || sequence !== __operationalReportsState.loadSequence) return;
        if (frame.dataset.reportUrl !== previewUrl || frame.dataset.reportId !== String(report.id || "")) return;
        clearTimeout(__operationalReportsState.loadTimer);
        __operationalReportsState.loadTimer = 0;
        __operationalReportsState.selectedReport = report;
        if (loader) loader.hidden = true;
        frame.hidden = false;
        syncOperationalReportPreviewLayout();
        setOperationalReportDownloadState(report, true);
        setOperationalReportPeriod(report, false);
        setReportsStatus("");
    };
    frame.onerror = () => {
        if (sequence !== __operationalReportsState.loadSequence) return;
        clearTimeout(__operationalReportsState.loadTimer);
        __operationalReportsState.loadTimer = 0;
        if (loader) loader.hidden = true;
        setOperationalReportPeriod(report, false);
        setReportsStatus("REPORT UNAVAILABLE\nUnable to load this briefing.", true);
    };
    frame.src = frameUrl;
    __operationalReportsState.loadTimer = window.setTimeout(() => {
        if (sequence !== __operationalReportsState.loadSequence || !frame.hidden) return;
        if (loader) loader.hidden = true;
        setOperationalReportPeriod(report, false);
        setReportsStatus("REPORT UNAVAILABLE\nUnable to load this briefing.", true);
    }, 15000);
    setReportsStatus("");
}

function populateOperationalReportSelector(reports = []) {
    const select = document.getElementById("wz-operational-reports-select");
    if (!select) return [];
    const available = reports.filter((report) => report.report_type === "daily" && Boolean(getOperationalReportPreviewUrl(report))).sort((a,b)=>String(b.period_start).localeCompare(String(a.period_start)));
    select.replaceChildren();
    available.forEach((report, index) => {
        const option = document.createElement("option");
        option.value = String(report.id || "");
        const label = report.report_type === "72hour"
            ? formatOperationalReportPeriod(report)
            : String(formatOperationalReportDate(report.period_start) || "Daily Intelligence Briefing");
        option.textContent = index === 0 ? `Latest · ${label}` : label;
        select.appendChild(option);
    });
    select.disabled = available.length === 0;
    if (!available.length) select.appendChild(new Option("No reports available", ""));
    return available;
}

async function loadOperationalReportHistory() {
    const requestSequence = ++__operationalReportsState.historySequence;
    __operationalReportsState.loadSequence += 1;
    __operationalReportsState.selectedReport = null;
    __operationalReportsState.selectedReportId = "";
    __operationalReportsState.availableReports = [];
    resetOperationalReportViewer();
    setOperationalReportDownloadState(null, false);
    const select = document.getElementById("wz-operational-reports-select");
    if (select) {
        select.disabled = true;
        select.replaceChildren(new Option("Loading reports...", ""));
    }
    try {
        const type = "daily";
        const { data, error } = await api.getOperationalReports(type, "global");
        if (error) throw error;
        if (!__operationalReportsState.isOpen || requestSequence !== __operationalReportsState.historySequence) return;
        const reports = populateOperationalReportSelector(Array.isArray(data) ? data : []);
        __operationalReportsState.availableReports = reports;
        if (!reports.length) {
            const loader = document.getElementById("wz-operational-report-loader");
            if (loader) loader.hidden = true;
            setReportsStatus(`REPORT UNAVAILABLE\nNo completed ${type === "72hour" ? "72-hour operational report" : `${type} briefing`} is available.`, true);
            return;
        }
        const select = document.getElementById("wz-operational-reports-select");
        if (select) select.value = String(reports[0].id || "");
        openOperationalReportViewer(reports[0]);
    } catch (error) {
        if (!__operationalReportsState.isOpen || requestSequence !== __operationalReportsState.historySequence) return;
        console.warn("[reports] report history lookup failed:", error);
        const loader = document.getElementById("wz-operational-report-loader");
        if (loader) loader.hidden = true;
        if (select) {
            select.disabled = true;
            select.replaceChildren(new Option("Unable to load reports", ""));
        }
        const unauthorized = error?.status === 401 || /\(401\)/.test(String(error?.message || ""));
        const forbidden = error?.status === 403 || /\(403\)/.test(String(error?.message || ""));
        setReportsStatus(unauthorized
            ? "SIGN IN REQUIRED\nSign in to access operational reports."
            : forbidden ? "ACCESS REQUIRED\nYour account cannot access these operational reports."
                : "REPORT UNAVAILABLE\nUnable to load recent briefings. Try opening the report again.", true);
    }
}

function downloadSelectedOperationalReport() {
    const report = __operationalReportsState.selectedReport;
    const readyUrl = report ? api.getOperationalReportDownloadUrl(report) : "";
    if (!readyUrl) {
        setReportsStatus("PDF UNAVAILABLE", true);
        return;
    }

    // Use a real link activation from the user's click. Browsers may return null
    // from window.open when noopener is used even though the tab opened successfully.
    const reportLink = document.createElement("a");
    reportLink.href = readyUrl;
    reportLink.target = "_blank";
    reportLink.rel = "noopener noreferrer";
    reportLink.download = getOperationalReportFilename(report);
    reportLink.hidden = true;
    document.body.appendChild(reportLink);
    reportLink.click();
    reportLink.remove();
}

function getOperationalReportBackgroundTargets() {
    return [
        ...document.querySelectorAll("#warzone-app > :not(#warzone-gate-layer)"),
        document.querySelector("#warzone-gate-layer > .secondary-content"),
        ...document.querySelectorAll("#warzone-gate-layer > .primary-content > :not(#wz-operational-reports-modal)"),
    ].filter(Boolean);
}

function setOperationalReportBackgroundBlocked(blocked) {
    if (blocked) {
        if (__operationalReportsState.inertEntries.length) return;
        __operationalReportsState.inertEntries = getOperationalReportBackgroundTargets().map((node) => ({
            node,
            inert: Boolean(node.inert),
            ariaHidden: node.getAttribute("aria-hidden"),
        }));
        __operationalReportsState.inertEntries.forEach(({ node }) => {
            node.inert = true;
            node.setAttribute("aria-hidden", "true");
        });
        const controller = window.__warzoneViewer?.scene?.screenSpaceCameraController;
        __operationalReportsState.cameraInputsEnabled = controller ? controller.enableInputs : null;
        if (controller) controller.enableInputs = false;
        document.body.classList.add("is-operational-report-open");
        window.__stratopsReportModalOpen = true;
        return;
    }
    __operationalReportsState.inertEntries.forEach(({ node, inert, ariaHidden }) => {
        node.inert = inert;
        if (ariaHidden === null) node.removeAttribute("aria-hidden");
        else node.setAttribute("aria-hidden", ariaHidden);
    });
    __operationalReportsState.inertEntries = [];
    const controller = window.__warzoneViewer?.scene?.screenSpaceCameraController;
    if (controller && __operationalReportsState.cameraInputsEnabled !== null) {
        controller.enableInputs = __operationalReportsState.cameraInputsEnabled;
    }
    __operationalReportsState.cameraInputsEnabled = null;
    document.body.classList.remove("is-operational-report-open");
    window.__stratopsReportModalOpen = false;
}

function handleOperationalReportKeydown(event) {
    if (!__operationalReportsState.isOpen) return;
    const modal = document.getElementById("wz-operational-reports-modal");
    if (!modal) return;
    if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeOperationalReportsModal();
        return;
    }
    if (event.key !== "Tab") {
        event.stopPropagation();
        return;
    }
    const focusable = Array.from(modal.querySelectorAll(
        'button:not([disabled]), select:not([disabled]), iframe:not([hidden]), [href], [tabindex]:not([tabindex="-1"])'
    )).filter((node) => !node.hidden);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
    }
    event.stopPropagation();
}

function closeMobileDockMenuAfterReportsOpen() {
    const menu = document.getElementById("wz-mobile-dock-menu");
    const backdrop = document.getElementById("wz-mobile-dock-backdrop");
    const opener = document.getElementById("wz-mobile-dock-menu-open");
    menu?.classList.remove("is-open", "is-visible");
    menu?.setAttribute("aria-hidden", "true");
    backdrop?.classList.remove("is-open", "is-visible");
    backdrop?.setAttribute("aria-hidden", "true");
    opener?.setAttribute("aria-expanded", "false");
}

function openOperationalReportsModal() {
    const modal = document.getElementById("wz-operational-reports-modal");
    if (!modal) return;
    clearTimeout(__reportsModalCloseTimer);
    __operationalReportsState.isOpen = true;
    __operationalReportsState.previousFocus = document.activeElement;
    setOperationalReportBackgroundBlocked(true);
    resetOperationalReportViewer();
    modal.scrollTop = 0;
    openSharedModal(modal);
    observeOperationalReportPreviewLayout();
    void loadOperationalReportHistory();
}

function closeOperationalReportsModal() {
    const modal = document.getElementById("wz-operational-reports-modal");
    if (!modal) return;
    clearTimeout(__reportsModalCloseTimer);
    __operationalReportsState.isOpen = false;
    __operationalReportsState.loadSequence += 1;
    closeSharedModal(modal, () => {
        resetOperationalReportViewer();
        stopOperationalReportPreviewLayout();
        setReportsStatus("");
        setOperationalReportBackgroundBlocked(false);
        __operationalReportsState.availableReports = [];
        __operationalReportsState.selectedReport = null;
        __operationalReportsState.selectedReportId = "";
        const select = document.getElementById("wz-operational-reports-select");
        if (select) {
            select.disabled = true;
            select.replaceChildren(new Option("Loading reports...", ""));
        }
        __operationalReportsState.previousFocus?.focus?.();
        __operationalReportsState.previousFocus = null;
    });
}

function initOperationalReportsModal() {
    const modal = document.getElementById("wz-operational-reports-modal");
    if (!modal || __reportsModalBound) return;
    __reportsModalBound = true;
    applyStratOpsFeatureVisibility();
    modal.addEventListener("keydown", handleOperationalReportKeydown);
    modal.addEventListener("wheel", (event) => event.stopPropagation(), { passive: true });
    document.getElementById("wz-operational-reports-close")?.addEventListener("click", closeOperationalReportsModal);
    document.getElementById("wz-operational-reports-download")?.addEventListener("click", downloadSelectedOperationalReport);
    document.getElementById("wz-operational-reports-select")?.addEventListener("change", (event) => {
        const reportId = String(event.currentTarget?.value || "");
        const report = __operationalReportsState.availableReports.find((item) => String(item.id || "") === reportId);
        if (report) openOperationalReportViewer(report);
    });
    document.getElementById("dock-reports")?.addEventListener("click", openOperationalReportsModal);
    document.getElementById("wz-mobile-reports")?.addEventListener("click", () => {
        closeMobileDockMenuAfterReportsOpen();
        openOperationalReportsModal();
    });
}

function scheduleDelayedLoginPopup() {
    if (isStratOpsPublicAccessEnabled()) return;
    setTimeout(async () => {
        if (window.__stratopsAuthState?.isAuthenticated) return;
        try { if (sessionStorage.getItem("wz_login_dismissed") === "1") return; } catch { }
        if (isLoginModalOpen() || isAnyAutoPromptBlockingModalOpen()) return;
        const isAuth = await stratopsCheckAuth();
        if (isAuth) return;
        try { if (sessionStorage.getItem("wz_login_dismissed") === "1") return; } catch { }
        if (isLoginModalOpen() || isAnyAutoPromptBlockingModalOpen()) return;
        showLoginModal("guest");

        document.getElementById("wz-login-close")?.addEventListener("click", () => {
            try { sessionStorage.setItem("wz_login_dismissed", "1"); } catch { }
        }, { once: true });
    }, DELAYED_LOGIN_PROMPT_MS);
}

function normalizeAdaptiveProfile(profile = "normal") {
    const value = String(profile || "").toLowerCase();
    return ADAPTIVE_PROFILE_ORDER.includes(value) ? value : "normal";
}

function increaseAdaptiveProfileSafety(profile = "normal", steps = 1) {
    const current = ADAPTIVE_PROFILE_ORDER.indexOf(normalizeAdaptiveProfile(profile));
    const nextIndex = Math.min(
        ADAPTIVE_PROFILE_ORDER.length - 1,
        Math.max(0, current) + Math.max(0, Math.round(Number(steps) || 0))
    );
    return ADAPTIVE_PROFILE_ORDER[nextIndex];
}

function readAdaptiveEnvironmentSnapshot() {
    const nav = window.navigator || {};
    const perfMemory = window.performance?.memory || null;
    const deviceMemoryGbRaw = Number(nav.deviceMemory);
    const hardwareThreadsRaw = Number(nav.hardwareConcurrency);
    const usedHeapMbRaw = Number(perfMemory?.usedJSHeapSize) / (1024 * 1024);
    const heapLimitMbRaw = Number(perfMemory?.jsHeapSizeLimit) / (1024 * 1024);
    const deviceMemoryGb = Number.isFinite(deviceMemoryGbRaw) && deviceMemoryGbRaw > 0
        ? deviceMemoryGbRaw
        : null;
    const hardwareThreads = Number.isFinite(hardwareThreadsRaw) && hardwareThreadsRaw > 0
        ? Math.round(hardwareThreadsRaw)
        : null;
    const usedHeapMb = Number.isFinite(usedHeapMbRaw) && usedHeapMbRaw > 0
        ? usedHeapMbRaw
        : null;
    const heapLimitMb = Number.isFinite(heapLimitMbRaw) && heapLimitMbRaw > 0
        ? heapLimitMbRaw
        : null;
    const heapUsageRatio = usedHeapMb && heapLimitMb
        ? usedHeapMb / heapLimitMb
        : null;
    return {
        deviceMemoryGb,
        hardwareThreads,
        usedHeapMb,
        heapLimitMb,
        heapUsageRatio,
        hasHeapTelemetry: !!perfMemory,
    };
}

async function sampleAdaptiveFramePressure(durationMs = 2400) {
    if (typeof requestAnimationFrame !== "function" || durationMs <= 0) {
        return {
            sampleCount: 0,
            avgFrameMs: null,
            maxFrameMs: null,
            longFrameRatio: 0,
            severeFrameRatio: 0,
        };
    }
    return new Promise((resolve) => {
        const deltas = [];
        const start = performance.now();
        const warmupMs = 500;
        let last = start;
        const tick = (now) => {
            const delta = now - last;
            last = now;
            if ((now - start) >= warmupMs && delta > 0 && Number.isFinite(delta)) {
                deltas.push(delta);
            }
            const elapsed = now - start;
            if (elapsed >= durationMs || document.visibilityState === "hidden") {
                const sampleCount = deltas.length;
                const avgFrameMs = sampleCount
                    ? deltas.reduce((sum, value) => sum + value, 0) / sampleCount
                    : null;
                const maxFrameMs = sampleCount
                    ? deltas.reduce((max, value) => Math.max(max, value), 0)
                    : null;
                const longFrames = deltas.filter((value) => value >= 28).length;
                const severeFrames = deltas.filter((value) => value >= 48).length;
                resolve({
                    sampleCount,
                    avgFrameMs,
                    maxFrameMs,
                    longFrameRatio: sampleCount ? longFrames / sampleCount : 0,
                    severeFrameRatio: sampleCount ? severeFrames / sampleCount : 0,
                });
                return;
            }
            requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
    });
}

function decideAdaptiveQualityProfile(snapshot, framePressure) {
    let profile = "normal";
    const reasons = [];
    const memoryGb = Number(snapshot?.deviceMemoryGb);
    const threads = Number(snapshot?.hardwareThreads);
    const heapRatio = Number(snapshot?.heapUsageRatio);
    const usedHeapMb = Number(snapshot?.usedHeapMb);
    const longFrameRatio = Number(framePressure?.longFrameRatio || 0);
    const severeFrameRatio = Number(framePressure?.severeFrameRatio || 0);
    const maxFrameMs = Number(framePressure?.maxFrameMs || 0);
    const hasHighMemoryHeadroom = Number.isFinite(memoryGb) && memoryGb >= 8;
    const hasGoodCpuHeadroom = Number.isFinite(threads) && threads >= 8;
    const hasLowSystemHeadroom =
        (Number.isFinite(memoryGb) && memoryGb <= 4) ||
        (Number.isFinite(threads) && threads <= 4) ||
        (Number.isFinite(heapRatio) && heapRatio >= 0.72) ||
        (Number.isFinite(usedHeapMb) && usedHeapMb >= 420);

    if (Number.isFinite(memoryGb)) {
        if (memoryGb <= 2) {
            profile = increaseAdaptiveProfileSafety(profile, 2);
            reasons.push("low system memory capacity detected");
        } else if (memoryGb <= 4) {
            profile = increaseAdaptiveProfileSafety(profile, 1);
            reasons.push("limited device memory headroom");
        }
    }

    if (Number.isFinite(threads)) {
        if (threads <= 2) {
            profile = increaseAdaptiveProfileSafety(profile, 2);
            reasons.push("low CPU thread availability");
        } else if (threads <= 4) {
            profile = increaseAdaptiveProfileSafety(profile, 1);
            reasons.push("moderate CPU thread availability");
        }
    }

    if (Number.isFinite(heapRatio) && Number.isFinite(usedHeapMb)) {
        if (heapRatio >= 0.84 || usedHeapMb >= 650) {
            profile = increaseAdaptiveProfileSafety(profile, 2);
            reasons.push("high JavaScript heap pressure");
        } else if (heapRatio >= 0.72 || usedHeapMb >= 420) {
            profile = increaseAdaptiveProfileSafety(profile, 1);
            reasons.push("elevated JavaScript heap usage");
        }
    }

    const severeFramePressure =
        (longFrameRatio >= 0.2 && maxFrameMs >= 180) ||
        (severeFrameRatio >= 0.12 && maxFrameMs >= 160);
    const moderateFramePressure =
        (longFrameRatio >= 0.3 && maxFrameMs >= 120) ||
        (severeFrameRatio >= 0.08 && maxFrameMs >= 120);

    if (severeFramePressure) {
        profile = increaseAdaptiveProfileSafety(profile, hasLowSystemHeadroom ? 2 : 1);
        reasons.push("sustained long-frame rendering pressure");
    } else if (moderateFramePressure) {
        profile = increaseAdaptiveProfileSafety(profile, 1);
        reasons.push("moderate frame-time pressure");
    }

    // High-end systems with low heap usage should not be pushed into
    // conservative/safe from transient startup spikes.
    if (
        hasHighMemoryHeadroom &&
        hasGoodCpuHeadroom &&
        Number.isFinite(heapRatio) &&
        heapRatio < 0.6 &&
        (profile === "conservative" || profile === "safe")
    ) {
        profile = "balanced";
    }

    return {
        profile: normalizeAdaptiveProfile(profile),
        reasons: reasons.slice(0, 3),
    };
}

function openSharedModal(modal) {
    if (!modal) return;
    if (typeof window.__warzoneOpenSharedModal === "function") {
        window.__warzoneOpenSharedModal(modal);
        return;
    }
    modal.hidden = false;
    requestAnimationFrame(() => modal.classList.add("is-visible"));
}

function closeSharedModal(modal, callback) {
    if (!modal) {
        callback?.();
        return;
    }
    if (typeof window.__warzoneCloseSharedModal === "function") {
        window.__warzoneCloseSharedModal(modal, callback);
        return;
    }
    modal.classList.remove("is-visible");
    setTimeout(() => {
        modal.hidden = true;
        callback?.();
    }, 220);
}

function isAnyOtherModalVisible(ignoreModalId = "") {
    const visibleModal = document.querySelector(".wz-modal.is-visible:not([hidden])");
    if (!visibleModal) return false;
    if (ignoreModalId && visibleModal.id === ignoreModalId) return false;
    return true;
}

function shouldShowAdaptiveAdvisory(profile = "normal", framePressure = {}) {
    // Emergency safety default: never block the UI with an auto advisory modal
    // unless explicitly re-enabled by config.
    if (window.__stratopsConfig?.enableAdaptivePerfModal !== true) return false;
    const normalized = normalizeAdaptiveProfile(profile);
    if (normalized === "normal" || normalized === "balanced") return false;
    if (normalized === "conservative") {
        const longFrameRatio = Number(framePressure?.longFrameRatio || 0);
        const severeFrameRatio = Number(framePressure?.severeFrameRatio || 0);
        const maxFrameMs = Number(framePressure?.maxFrameMs || 0);
        const sustainedConservativePressure =
            (longFrameRatio >= 0.2 && maxFrameMs >= 180) ||
            (severeFrameRatio >= 0.12 && maxFrameMs >= 160);
        if (!sustainedConservativePressure) return false;
    }
    try {
        if (localStorage.getItem(WZ_PERF_ADVISORY_OPTOUT_KEY) === "1") return false;
    } catch {
        // ignore storage errors
    }
    try {
        if (sessionStorage.getItem(WZ_PERF_ADVISORY_SESSION_KEY) === "1") return false;
    } catch {
        // ignore storage errors
    }
    return true;
}

function formatAdaptiveEnvRows(snapshot, framePressure) {
    const rows = [];
    if (Number.isFinite(snapshot?.deviceMemoryGb)) {
        rows.push(`Device memory: ${Number(snapshot.deviceMemoryGb).toFixed(1)} GB`);
    } else {
        rows.push("Device memory: unavailable (browser does not expose this metric)");
    }
    if (Number.isFinite(snapshot?.hardwareThreads)) {
        rows.push(`CPU threads: ${Math.round(Number(snapshot.hardwareThreads))}`);
    } else {
        rows.push("CPU threads: unavailable");
    }
    if (Number.isFinite(snapshot?.usedHeapMb) && Number.isFinite(snapshot?.heapLimitMb)) {
        const used = Number(snapshot.usedHeapMb).toFixed(0);
        const limit = Number(snapshot.heapLimitMb).toFixed(0);
        const ratio = Number(snapshot.heapUsageRatio || 0) * 100;
        rows.push(`JS heap: ${used} MB / ${limit} MB (${ratio.toFixed(0)}%)`);
    } else {
        rows.push("JS heap: unavailable (non-Chromium browsers may hide heap telemetry)");
    }
    if (Number(framePressure?.sampleCount || 0) > 0) {
        const avg = Number(framePressure?.avgFrameMs || 0).toFixed(1);
        const max = Number(framePressure?.maxFrameMs || 0).toFixed(1);
        const longRatio = (Number(framePressure?.longFrameRatio || 0) * 100).toFixed(0);
        rows.push(`Frame timing: avg ${avg} ms, peak ${max} ms, long-frame ${longRatio}%`);
    } else {
        rows.push("Frame timing: unavailable (sampling skipped)");
    }
    return rows;
}

function profileHeading(profile = "normal") {
    const normalized = normalizeAdaptiveProfile(profile);
    if (normalized === "balanced") return "Balanced Quality Mode Enabled";
    if (normalized === "conservative") return "Conservative Quality Mode Enabled";
    if (normalized === "safe") return "Safe Quality Mode Enabled";
    return "Adaptive Quality Mode Enabled";
}

function profileSummary(profile = "normal") {
    const normalized = normalizeAdaptiveProfile(profile);
    if (normalized === "balanced") {
        return "We detected moderate resource limits and reduced a few render budgets to keep map movement smooth.";
    }
    if (normalized === "conservative") {
        return "We detected elevated device/browser load and reduced render budgets to avoid freezing during interaction.";
    }
    if (normalized === "safe") {
        return "We detected high runtime pressure and applied a safety quality profile to prioritize responsiveness over visual fidelity.";
    }
    return "Runtime quality is adapting based on your browser and system telemetry.";
}

function showAdaptivePerformanceAdvisory({ profile = "normal", reasons = [], snapshot = {}, framePressure = {} } = {}) {
    const modal = document.getElementById("wz-performance-warning-modal");
    if (!modal) return;
    const titleEl = document.getElementById("wz-performance-warning-title");
    const summaryEl = document.getElementById("wz-performance-warning-summary");
    const detailEl = document.getElementById("wz-performance-warning-detail");
    const envEl = document.getElementById("wz-performance-warning-env");
    const closeBtn = document.getElementById("wz-performance-warning-close");
    const backBtn = document.getElementById("wz-performance-warning-back");
    const confirmBtn = document.getElementById("wz-performance-warning-confirm");
    const optoutEl = document.getElementById("wz-performance-warning-optout");
    if (titleEl) titleEl.textContent = profileHeading(profile);
    if (summaryEl) summaryEl.textContent = profileSummary(profile);
    if (detailEl) {
        detailEl.textContent = reasons.length
            ? `Signal check: ${reasons.join(", ")}.`
            : "Signal check: browser and device telemetry reported constrained runtime headroom.";
    }
    if (envEl) {
        envEl.innerHTML = "";
        formatAdaptiveEnvRows(snapshot, framePressure).forEach((row) => {
            const li = document.createElement("li");
            li.textContent = row;
            envEl.appendChild(li);
        });
    }
    if (optoutEl) {
        optoutEl.checked = false;
    }
    const finish = () => {
        try {
            sessionStorage.setItem(WZ_PERF_ADVISORY_SESSION_KEY, "1");
            localStorage.setItem(WZ_PERF_ADVISORY_LAST_PROFILE_KEY, normalizeAdaptiveProfile(profile));
            if (optoutEl?.checked) {
                localStorage.setItem(WZ_PERF_ADVISORY_OPTOUT_KEY, "1");
            }
        } catch {
            // ignore storage errors
        }
    };
    const handleClose = () => {
        closeBtn?.removeEventListener("click", handleClose);
        backBtn?.removeEventListener("click", handleClose);
        confirmBtn?.removeEventListener("click", handleClose);
        closeSharedModal(modal, finish);
    };
    closeBtn?.addEventListener("click", handleClose);
    backBtn?.addEventListener("click", handleClose);
    confirmBtn?.addEventListener("click", handleClose);
    openSharedModal(modal);
}

function scheduleAdaptivePerformanceAdvisory(payload, attempt = 0) {
    const maxAttempts = 8;
    const modalId = "wz-performance-warning-modal";
    if (attempt > maxAttempts) return;
    if (isAnyOtherModalVisible(modalId)) {
        setTimeout(() => {
            scheduleAdaptivePerformanceAdvisory(payload, attempt + 1);
        }, 1200);
        return;
    }
    showAdaptivePerformanceAdvisory(payload);
}

async function runAdaptivePerformanceGuard(viewer) {
    const globe = viewer?.__warzone;
    if (!viewer || !globe?.setAdaptiveQualityProfile) return;
    const snapshot = readAdaptiveEnvironmentSnapshot();
    const framePressure = await sampleAdaptiveFramePressure(1900);
    const decision = decideAdaptiveQualityProfile(snapshot, framePressure);
    const profile = normalizeAdaptiveProfile(decision.profile);
    globe.setAdaptiveQualityProfile(profile);
    const visibleCount = Math.max(0, Number(viewer.__warzonePerformanceState?.visibleCount || 0));
    globe.setPerformanceMode?.(visibleCount);
    if (shouldShowAdaptiveAdvisory(profile, framePressure)) {
        scheduleAdaptivePerformanceAdvisory({
            profile,
            reasons: decision.reasons,
            snapshot,
            framePressure,
        });
    }
}

function scheduleForegroundAdaptiveRecovery(viewer, idleMs = 0) {
    const globe = viewer?.__warzone;
    if (!viewer || !globe?.setAdaptiveQualityProfile) return;
    const elapsed = Math.max(0, Number(idleMs || 0));
    if (elapsed < FOREGROUND_ADAPTIVE_RECOVERY_THRESHOLD_MS) return;
    if (__foregroundAdaptiveRecoveryTimer) {
        clearTimeout(__foregroundAdaptiveRecoveryTimer);
        __foregroundAdaptiveRecoveryTimer = 0;
    }

    const currentProfile = globe.getAdaptiveQualityProfile?.() || "normal";
    const recoverySteps = elapsed >= FOREGROUND_ADAPTIVE_RECOVERY_DEEP_MS ? 2 : 1;
    const recoveryProfile = increaseAdaptiveProfileSafety(currentProfile, recoverySteps);
    globe.setAdaptiveQualityProfile(recoveryProfile);
    globe.setPerformanceMode?.(Math.max(0, Number(viewer.__warzonePerformanceState?.visibleCount || 0)));
    viewer.scene?.requestRender?.();

    __foregroundAdaptiveRecoveryTimer = window.setTimeout(() => {
        __foregroundAdaptiveRecoveryTimer = 0;
        void runAdaptivePerformanceGuard(viewer);
    }, 900);
}

function scheduleAdaptivePerformanceGuard(viewer) {
    if (!viewer || viewer.__wzAdaptiveGuardScheduled) return;
    viewer.__wzAdaptiveGuardScheduled = true;
    setTimeout(() => {
        void runAdaptivePerformanceGuard(viewer);
    }, 6200);
}

let __postEntryActionsScheduled = false;
export function schedulePostEntryActions(viewer) {
    if (__postEntryActionsScheduled) return;
    __postEntryActionsScheduled = true;
    applyStratOpsFeatureVisibility();
    if (__STRATOPS_DEV_TOOLS__ && isLocalDeveloperFeatureEnabled()) {
        import("./pre-entry-dev-panel.js")
            .then((module) => module.initLocalDevPanelOnly())
            .then(async (panel) => {
                if (!panel) return;
                if (isLocalDeveloperFeatureEnabled("aircraftTracker")) bindManualAircraftSearch();
                if (isLocalDeveloperFeatureEnabled("formationTuner")) {
                    const formation = await import("./warzone-formation-tuner.js");
                    formation.initFormationDevTuner?.(viewer, panel.querySelector("#wz-dev-formation-slot"));
                }
            })
            .catch((error) => console.warn("Local developer panel failed to initialize:", error));
    }
    if (isStratOpsFeatureEnabled("system.authentication") || isStratOpsFeatureEnabled("header.login")) {
        stratopsCheckAuth().then((isAuth) => {
            if (!isAuth) {
                if (isStratOpsFeatureEnabled("header.login")) scheduleDelayedLoginPopup();
            } else {
                document.body.classList.add("is-authenticated");
                // Silent auth check confirmed — unlock all gated features
                document.dispatchEvent(new CustomEvent("wz:auth-success", { detail: { source: "silent-check" } }));
            }
            syncNavLoginButton();
        });
        injectNavLoginButton();
    }
    if (viewer) attachWarzoneAppViewer(viewer);
    if (isStratOpsFeatureEnabled("header.support")) {
        initDonatePopup();
    }
    if (isStratOpsFeatureEnabled("reports.operationalReports") && isStratOpsFeatureEnabled("dock.reports")) {
        initOperationalReportsModal();
    }
    if (isStratOpsFeatureEnabled("system.adaptivePerformanceGuard") && isStratOpsFeatureEnabled("alerts.performanceWarning")) {
        scheduleAdaptivePerformanceGuard(viewer);
    }

    window.__openLoginModal = () => {
        if (!isStratOpsFeatureEnabled("header.login")) return;
        if (isLoginModalOpen()) return;
        const s = window.__stratopsAuthState;
        showLoginModal(s?.isAuthenticated ? "authenticated" : "guest", s?.user || null);
    };
    window.__openSupportModal = () => {
        if (isStratOpsFeatureEnabled("header.support")) showSupportModal();
    };
    window.__openOperationalReportsModal = () => {
        if (isStratOpsFeatureEnabled("reports.operationalReports") && isStratOpsFeatureEnabled("dock.reports")) {
            openOperationalReportsModal();
        }
    };
}
