// File Path: /assets/js/warzone-dev-panel.js
import "../css/warzone-dev-panel.css";
import * as Cesium from "cesium";
import { openStrikePreviewTuner } from "./warzone-strike-preview-tuner.js";
import { mountMapVisualizationTuner } from "./warzone-map-visualization-tuner.js";
import { openAircraftGallery } from "./warzone-aircraft-gallery.js";
import {
    openSatelliteImageryViewer,
    setDevEventPopupInspectionFrozen,
    stopDeveloperAircraftSearch,
    triggerWarzoneAlert
} from "./essential.js";
import { isLayerEnabled, setLayer } from "./warzone-layers.js";
import { clearSweepers, renderSweepers } from "./warzone-sweeper.js";
import {
    startDevTrackSimulation,
    stopDevTrackSimulation,
    setAircraftModelHeadingOffset,
    upsertLiveTrack,
    clearLiveTrack,
    focusLiveTrack,
    getLiveTrackSelection,
    refreshFocusedLiveTrackVisualStyles,
    refreshLiveTrackFocusCamera,
    refreshLiveTrackVisualStyles
} from "./warzone-live-airforce.js";
import { clearNavalVessel, refreshNavalVisualStyles, setNavalModelHeadingOffset, upsertNavalVessel } from "./warzone-live-naval.js";
import { setSirenAlertDevPreviewActive, showSirenAlert } from "./warzone-siren-alert.js";
import { setStickyAlertDevPreviewActive, showStickyAlert } from "./warzone-sticky-alert.js";
import { isLocalDeveloperFeatureEnabled } from "./stratops-feature-config.js";
const ENABLE_ALERT_UI_DEV_PREVIEW = true; // TEMPORARY: remove with the isolated alert-preview block and controls.
const DEV_ALERT_UI_PREVIEW_ID = "dev-alert-ui-preview";
const DEV_ALERT_UI_PREVIEW_TIME = "2026-08-14T13:20:00.000Z";
const DEV_ALERT_UI_PREVIEW_FIXTURES = Object.freeze([
    Object.freeze({ category: "SIREN ACTIVITY", title: "SIRENS GOING OFF IN: THE ARABIAN SEA", meta: "via OSINT Feed · 12:26", level: "red" }),
    Object.freeze({ category: "SIREN ACTIVITY", title: "SIRENS GOING OFF IN: ITS NUCLEAR WEAPONS", meta: "via OSINT Feed · 13:16", level: "orange" }),
    Object.freeze({ category: "CRITICAL ALERT", title: "MULTIPLE MISSILE ACTIVITY DETECTED", meta: "via OSINT Feed · 13:20", level: "red" }),
    Object.freeze({ category: "AIRSPACE WARNING", title: "REGIONAL AIRSPACE RESTRICTION REPORTED", meta: "via Open Source Monitor · 13:22", level: "yellow" }),
]);
let __devAlertUiPreviewActive = false;
/* ================= TEST EVENT TEMPLATES ================= */
const TEST_EVENTS = {
    missile_iran_israel: {
        id: "test-missile-1",
        title: "Ballistic Missile Launch Detected",
        summary: "MRBM launch detected from western Iran. Trajectory consistent with Israeli territory.",
        category: "strike",
        subcategory: "missile",
        weapon_type: "ballistic_missile",
        severity: "critical",
        lat: 32.08,
        lon: 34.78,
        impact_lat: 32.08,
        impact_lon: 34.78,
        origin_lat: 32.42,
        origin_lon: 53.69,
        origin_label: "Isfahan, Iran",
        impact_label: "Tel Aviv, Israel",
        location_label: "Israel",
        occurred_at: new Date().toISOString(),
        source_name: "DEV TEST",
    },
    missile_russia_ukraine: {
        id: "test-missile-2",
        title: "Cruise Missile Strike — Kyiv Oblast",
        summary: "Multiple cruise missiles detected inbound. Air defense activated.",
        category: "strike",
        subcategory: "cruise_missile",
        weapon_type: "cruise_missile",
        severity: "critical",
        lat: 50.45,
        lon: 30.52,
        impact_lat: 50.45,
        impact_lon: 30.52,
        origin_lat: 55.75,
        origin_lon: 37.61,
        origin_label: "Moscow region",
        impact_label: "Kyiv, Ukraine",
        location_label: "Ukraine",
        occurred_at: new Date().toISOString(),
        source_name: "DEV TEST",
    },
    drone_kamikaze: {
        id: "test-drone-1",
        title: "Shahed-136 Drone Strike",
        summary: "Multiple loitering munitions detected. Moving in formation toward target.",
        category: "strike",
        subcategory: "drone",
        weapon_type: "drone",
        severity: "high",
        lat: 49.84,
        lon: 24.02,
        impact_lat: 49.84,
        impact_lon: 24.02,
        origin_lat: 47.51,
        origin_lon: 34.25,
        origin_label: "Zaporizhzhia region",
        impact_label: "Lviv, Ukraine",
        location_label: "Ukraine",
        occurred_at: new Date().toISOString(),
        source_name: "DEV TEST",
    },
    airstrike: {
        id: "test-airstrike-1",
        title: "IAF Air Strike — Southern Lebanon",
        summary: "Israeli Air Force conducted precision strikes on infrastructure targets.",
        category: "strike",
        subcategory: "airstrike",
        weapon_type: "air_strike",
        severity: "high",
        lat: 33.27,
        lon: 35.2,
        impact_lat: 33.27,
        impact_lon: 35.2,
        origin_lat: 32.08,
        origin_lon: 34.78,
        origin_label: "Israel",
        impact_label: "Southern Lebanon",
        location_label: "Lebanon",
        occurred_at: new Date().toISOString(),
        source_name: "DEV TEST",
    },
    siren_israel: {
        id: "test-siren-1",
        title: "Red Alert — Air Raid Sirens Active",
        summary: "Sirens activated across Tel Aviv metropolitan area. Incoming threat detected.",
        category: "alert",
        subcategory: "siren",
        weapon_type: "unknown",
        severity: "critical",
        lat: 32.08,
        lon: 34.78,
        impact_lat: 32.08,
        impact_lon: 34.78,
        location_label: "Tel Aviv, Israel",
        occurred_at: new Date().toISOString(),
        source_name: "DEV TEST",
    },
    siren_ukraine: {
        id: "test-siren-2",
        title: "Air Raid Warning — Kyiv",
        summary: "Air raid sirens activated. Take shelter immediately.",
        category: "alert",
        subcategory: "siren",
        severity: "critical",
        lat: 50.45,
        lon: 30.52,
        impact_lat: 50.45,
        impact_lon: 30.52,
        location_label: "Kyiv, Ukraine",
        occurred_at: new Date().toISOString(),
        source_name: "DEV TEST",
    },
    aircraft_fighter: {
        id: "test-aircraft-fighter-1",
        title: "FIGHTER F-35I — IAF",
        summary: "Israeli Air Force F-35I Adir detected. Combat patrol.",
        category: "military",
        subcategory: "fighter",
        severity: "medium",
        lat: 31.5,
        lon: 34.9,
        location_label: "Israel",
        source_name: "ADS-B / OpenSky Network",
        occurred_at: new Date().toISOString(),
        metadata: { callsign: "IAF101", heading: 45, altitude_ft: 35000, speed_kts: 80, country: "Israel" },
        source_key: "adsb-test-fighter-1",
    },
    aircraft_awacs: {
        id: "test-aircraft-awacs-1",
        title: "AWACS E-3 Sentry — NATO",
        summary: "NATO Airborne Warning and Control System on patrol over Eastern Europe.",
        category: "military",
        subcategory: "awacs",
        severity: "medium",
        lat: 50.06,
        lon: 19.94,
        location_label: "Poland",
        source_name: "ADS-B / OpenSky Network",
        occurred_at: new Date().toISOString(),
        metadata: { callsign: "NAEW01", heading: 270, altitude_ft: 29000, speed_kts: 80, country: "NATO" },
        source_key: "adsb-test-awacs-1",
    },
    aircraft_recon: {
        id: "test-aircraft-recon-1",
        title: "RECON RC-135 Rivet Joint — USAF",
        summary: "USAF signals intelligence aircraft conducting ISR mission.",
        category: "military",
        subcategory: "recon",
        severity: "medium",
        lat: 37.06,
        lon: 36.16,
        location_label: "Turkey / Syria border",
        source_name: "ADS-B / OpenSky Network",
        occurred_at: new Date().toISOString(),
        metadata: { callsign: "JAKE21", heading: 180, altitude_ft: 40000, speed_kts: 420, country: "USA" },
        source_key: "adsb-test-recon-1",
    },
    aircraft_tanker: {
        id: "test-aircraft-tanker-1",
        title: "TANKER KC-135 — USAF AMC",
        summary: "Air Mobility Command tanker on refueling mission.",
        category: "military",
        subcategory: "tanker",
        severity: "low",
        lat: 48.2,
        lon: 16.37,
        location_label: "Austria / Germany region",
        source_name: "ADS-B / OpenSky Network",
        occurred_at: new Date().toISOString(),
        metadata: { callsign: "RCH456", heading: 90, altitude_ft: 31000, speed_kts: 440, country: "USA" },
        source_key: "adsb-test-tanker-1",
    },
    ship_carrier: {
        id: "test-ship-carrier-1",
        title: "CARRIER USS Gerald R. Ford — USN",
        summary: "US Navy carrier strike group operating in Eastern Mediterranean.",
        category: "military",
        subcategory: "carrier",
        severity: "high",
        lat: 35.2,
        lon: 28.5,
        location_label: "Eastern Mediterranean",
        source_name: "AIS / AISStream.io",
        occurred_at: new Date().toISOString(),
        metadata: { vessel_name: "USS GERALD R FORD", mmsi: "338123456", heading: 135, speed_kts: 18, country: "USA" },
        source_key: "ais-test-carrier-1",
    },
    ship_destroyer: {
        id: "test-ship-destroyer-1",
        title: "DESTROYER USS Arleigh Burke — USN",
        summary: "Guided missile destroyer on patrol. Part of carrier strike group.",
        category: "military",
        subcategory: "destroyer",
        severity: "medium",
        lat: 35.5,
        lon: 29.2,
        location_label: "Eastern Mediterranean",
        source_name: "AIS / AISStream.io",
        occurred_at: new Date().toISOString(),
        metadata: { vessel_name: "USS ARLEIGH BURKE", mmsi: "338789012", heading: 200, speed_kts: 22, country: "USA" },
        source_key: "ais-test-destroyer-1",
    },
    ship_russian: {
        id: "test-ship-russian-1",
        title: "FRIGATE Admiral Gorshkov — Russian Navy",
        summary: "Russian Navy frigate operating in Black Sea.",
        category: "military",
        subcategory: "frigate",
        severity: "high",
        lat: 44.6,
        lon: 33.52,
        location_label: "Black Sea",
        source_name: "AIS / AISStream.io",
        occurred_at: new Date().toISOString(),
        metadata: { vessel_name: "ADMIRAL GORSHKOV", mmsi: "273456789", heading: 90, speed_kts: 15, country: "Russia" },
        source_key: "ais-test-russian-1",
    },
    cyber: {
        id: "test-cyber-1",
        title: "Critical Infrastructure Attack — Iran",
        summary: "State-sponsored cyber operation targeting power grid SCADA systems.",
        category: "cyber",
        subcategory: "cyber",
        severity: "high",
        lat: 35.69,
        lon: 51.38,
        location_label: "Tehran, Iran",
        occurred_at: new Date().toISOString(),
        source_name: "DEV TEST",
    },
    thermal: {
        id: "test-thermal-1",
        title: "Thermal Anomaly — Possible Strike Signature",
        summary: "NASA FIRMS satellite detected high-intensity thermal event. Consistent with explosion or fire.",
        category: "thermal",
        subcategory: "thermal",
        severity: "medium",
        lat: 33.51,
        lon: 36.29,
        location_label: "Damascus, Syria",
        occurred_at: new Date().toISOString(),
        source_name: "DEV TEST",
    },
};
const TEST_TRACK_ROUTES = {
    fighter_gulf_run: {
        track_key: "dev-track-fighter-1",
        title: "F-22 Demo Patrol",
        source_name: "DEV PANEL",
        category: "military",
        subcategory: "fighter",
        country: "USA",
        region: "Middle East",
        from: {
            lat: 26.7854,
            lon: 51.5310,
            altitude_ft: 32000,
            heading_deg: 90,
        },
        to: {
            lat: 27.3854,
            lon: 52.4310,
            altitude_ft: 34000,
            heading_deg: 135,
        },
        steps: 80,
        intervalMs: 180,
        loop: false,
    },
    fighter_orbit_right: {
        track_key: "dev-track-circle-right",
        title: "F-22 101",
        source_name: "DEV PANEL",
        category: "military",
        subcategory: "fighter",
        country: "USA",
        region: "Middle East",
        mode: "orbit-right",
        center: {
            lat: 31.9,
            lon: 35.2,
        },
        radiusMeters: 25000,
        altitude_ft: 32000,
        startAngleDeg: 0,
        steps: 120,
        intervalMs: 140,
        loop: true,
    },
    fighter_orbit_left: {
        track_key: "dev-track-circle-left",
        title: "F-22 101",
        source_name: "DEV PANEL",
        category: "military",
        subcategory: "fighter",
        country: "USA",
        region: "Middle East",
        mode: "orbit-left",
        center: {
            lat: 31.9,
            lon: 35.2,
        },
        radiusMeters: 25000,
        altitude_ft: 32000,
        startAngleDeg: 0,
        steps: 120,
        intervalMs: 140,
        loop: true,
    },
    fighter_turn_test: {
        track_key: "dev-track-turns",
        title: "F-16 Sq Detected",
        source_name: "DEV PANEL",
        category: "military",
        subcategory: "fighter",
        country: "USA",
        region: "Middle East",
        mode: "route",
        waypoints: [
            { lat: 31.2, lon: 34.4, altitude_ft: 32000, heading_deg: 60 },
            { lat: 31.8, lon: 35.0, altitude_ft: 32000, heading_deg: 90 },
            { lat: 32.3, lon: 35.8, altitude_ft: 32000, heading_deg: 135 },
            { lat: 31.9, lon: 36.5, altitude_ft: 32000, heading_deg: 210 },
            { lat: 31.1, lon: 36.0, altitude_ft: 32000, heading_deg: 270 },
        ],
        steps: 140,
        intervalMs: 140,
        loop: true,
    },
};
const BOMBER_FORMATION_TRACK_KEYS = Object.freeze([
    "dev-bomber-nevada-b2-001",
    "dev-bomber-nevada-b1-002",
    "dev-bomber-nevada-b52-003",
]);
const BOMBER_FORMATION_STEPS = 1800;
const BOMBER_FORMATION_INTERVAL_MS = 450;
const BOMBER_FORMATION_ROUTES = Object.freeze([
    {
        track_key: "dev-bomber-nevada-b2-001",
        title: "USAF B-2A SPIRIT 82-1066",
        source_name: "DEV FORMATION",
        category: "military",
        subcategory: "bomber",
        country: "USA",
        region: "North America",
        asset_key: "Bomber-B2",
        model_code: "Bomber-B2",
        render_mode: "glb",
        from: { lat: 36.31, lon: -116.44, altitude_ft: 29500, heading_deg: 68 },
        to: { lat: 37.08, lon: -113.74, altitude_ft: 30000, heading_deg: 68 },
        steps: BOMBER_FORMATION_STEPS,
        intervalMs: BOMBER_FORMATION_INTERVAL_MS,
        loop: true,
    },
    {
        track_key: "dev-bomber-nevada-b1-002",
        title: "USAF B-1B LANCER 86-0104",
        source_name: "DEV FORMATION",
        category: "military",
        subcategory: "bomber",
        country: "USA",
        region: "North America",
        asset_key: "Bomber-B1",
        model_code: "Bomber-B1",
        render_mode: "glb",
        from: { lat: 36.309, lon: -116.487, altitude_ft: 31800, heading_deg: 68 },
        to: { lat: 37.079, lon: -113.787, altitude_ft: 32300, heading_deg: 68 },
        steps: BOMBER_FORMATION_STEPS,
        intervalMs: BOMBER_FORMATION_INTERVAL_MS,
        loop: true,
    },
    {
        track_key: "dev-bomber-nevada-b52-003",
        title: "USAF B-52H STRATOFORTRESS 60-0048",
        source_name: "DEV FORMATION",
        category: "military",
        subcategory: "bomber",
        country: "USA",
        region: "North America",
        asset_key: "Bomber-B52",
        model_code: "Bomber-B52",
        render_mode: "glb",
        from: { lat: 36.265, lon: -116.502, altitude_ft: 33000, heading_deg: 68 },
        to: { lat: 37.035, lon: -113.802, altitude_ft: 33500, heading_deg: 68 },
        steps: BOMBER_FORMATION_STEPS,
        intervalMs: BOMBER_FORMATION_INTERVAL_MS,
        loop: true,
    },
]);
const DEV_SIM_PRESETS = {
    fighter: {
        track_key: "dev-sim-fighter",
        title: "Live Fighter Test",
        country: "USA",
        lat: 31.5,
        lon: 34.9,
        toLat: 31.95,
        toLon: 35.45,
        altitudeFt: 35000,
        headingDeg: 45,
        radiusMeters: 25000,
        steps: 120,
        intervalMs: 140,
        loop: true,
        motion: "route",
    },
    awacs: {
        track_key: "dev-sim-awacs",
        title: "Live AWACS Test",
        country: "NATO",
        lat: 50.06,
        lon: 19.94,
        toLat: 50.4,
        toLon: 20.5,
        altitudeFt: 29000,
        headingDeg: 270,
        radiusMeters: 38000,
        steps: 140,
        intervalMs: 170,
        loop: true,
        motion: "orbit-right",
    },
    recon: {
        track_key: "dev-sim-recon",
        title: "Live Recon Test",
        country: "USA",
        lat: 37.06,
        lon: 36.16,
        toLat: 37.8,
        toLon: 37.2,
        altitudeFt: 40000,
        headingDeg: 180,
        radiusMeters: 22000,
        steps: 150,
        intervalMs: 170,
        loop: true,
        motion: "route",
    },
    tanker: {
        track_key: "dev-sim-tanker",
        title: "Live Tanker Test",
        country: "USA",
        lat: 48.2,
        lon: 16.37,
        toLat: 48.9,
        toLon: 17.2,
        altitudeFt: 31000,
        headingDeg: 90,
        radiusMeters: 28000,
        steps: 160,
        intervalMs: 180,
        loop: true,
        motion: "route",
    },
    drone: {
        track_key: "dev-sim-drone",
        title: "Live UAV Test",
        country: "Unknown",
        lat: 33.8,
        lon: 36.2,
        toLat: 34.1,
        toLon: 36.6,
        altitudeFt: 18000,
        headingDeg: 120,
        radiusMeters: 18000,
        steps: 150,
        intervalMs: 190,
        loop: true,
        motion: "orbit-left",
    },
    uav: {
        track_key: "dev-sim-uav",
        title: "Live UAV Test",
        country: "Unknown",
        lat: 33.8,
        lon: 36.2,
        toLat: 34.1,
        toLon: 36.6,
        altitudeFt: 18000,
        headingDeg: 120,
        radiusMeters: 18000,
        steps: 150,
        intervalMs: 190,
        loop: true,
        motion: "orbit-left",
    },
    helicopter: {
        track_key: "dev-sim-helicopter",
        title: "Live Helicopter Test",
        country: "Unknown",
        lat: 34.3,
        lon: 36.0,
        toLat: 34.6,
        toLon: 36.25,
        altitudeFt: 9000,
        headingDeg: 80,
        radiusMeters: 12000,
        steps: 140,
        intervalMs: 170,
        loop: true,
        motion: "route",
    },
    transport: {
        track_key: "dev-sim-transport",
        title: "Live Transport Test",
        country: "Unknown",
        lat: 25.2,
        lon: 55.3,
        toLat: 26.1,
        toLon: 56.1,
        altitudeFt: 28000,
        headingDeg: 60,
        radiusMeters: 26000,
        steps: 150,
        intervalMs: 180,
        loop: true,
        motion: "route",
    },
    logistics: {
        track_key: "dev-sim-logistics",
        title: "Live Logistics Test",
        country: "Unknown",
        lat: 25.2,
        lon: 55.3,
        toLat: 26.1,
        toLon: 56.1,
        altitudeFt: 28000,
        headingDeg: 60,
        radiusMeters: 26000,
        steps: 150,
        intervalMs: 180,
        loop: true,
        motion: "route",
    },
};
function devLog(msg) {
    const log = document.getElementById("wz-dev-log");
    if (!log) return;
    const line = document.createElement("div");
    line.textContent = `${new Date().toLocaleTimeString()} ${msg}`;
    log.prepend(line);
    while (log.children.length > 20) {
        log.removeChild(log.lastChild);
    }
}
function getDevSimElements() {
    return {
        subtype: document.getElementById("wz-dev-sim-subtype"),
        motion: document.getElementById("wz-dev-sim-motion"),
        trackKey: document.getElementById("wz-dev-sim-trackkey"),
        title: document.getElementById("wz-dev-sim-title"),
        country: document.getElementById("wz-dev-sim-country"),
        lat: document.getElementById("wz-dev-sim-lat"),
        lon: document.getElementById("wz-dev-sim-lon"),
        toLat: document.getElementById("wz-dev-sim-to-lat"),
        toLon: document.getElementById("wz-dev-sim-to-lon"),
        altitudeFt: document.getElementById("wz-dev-sim-altitude"),
        headingDeg: document.getElementById("wz-dev-sim-heading"),
        radiusMeters: document.getElementById("wz-dev-sim-radius"),
        steps: document.getElementById("wz-dev-sim-steps"),
        intervalMs: document.getElementById("wz-dev-sim-interval"),
        loop: document.getElementById("wz-dev-sim-loop"),
        startBtn: document.getElementById("wz-dev-sim-start"),
        stopBtn: document.getElementById("wz-dev-sim-stop"),
        focusBtn: document.getElementById("wz-dev-sim-focus"),
        resetBtn: document.getElementById("wz-dev-sim-reset"),
    };
}
function normalizeDevTrackKey(value = "") {
    return String(value || "")
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9-_]+/g, "-")
        .replace(/-+/g, "-")
        .replace(/^-|-$/g, "");
}
function getStableDevSimTrackKey(subtype = "fighter") {
    return `dev-sim-${normalizeDevTrackKey(subtype || "fighter")}`;
}
function getQuickAircraftTrackKey(event = {}) {
    const sourceKey = normalizeDevTrackKey(event.source_key || event.id || event.subcategory || "aircraft");
    return `dev-quick-${sourceKey}`;
}
const __devPanelSimulationKeys = new Set();
const __devPanelNavalKeys = new Set();
const __devPanelEventKeys = new Set();
const __devPanelPendingSimulationStarts = new Map();
let __devPanelOpen = false;
let __devPanelGeneration = 0;
function restartDevSimulation(config, logLabel = "") {
    if (!__devPanelOpen || !config?.track_key) return;
    __devPanelSimulationKeys.add(config.track_key);
    window.clearTimeout(__devPanelPendingSimulationStarts.get(config.track_key));
    stopDevTrackSimulation(config.track_key);
    const generation = __devPanelGeneration;
    const timer = window.setTimeout(() => {
        __devPanelPendingSimulationStarts.delete(config.track_key);
        if (__devPanelOpen && generation === __devPanelGeneration &&
            __devPanelSimulationKeys.has(config.track_key)) startDevTrackSimulation(config);
    }, 40);
    __devPanelPendingSimulationStarts.set(config.track_key, timer);
    if (logLabel) {
        devLog(logLabel);
    }
    document.dispatchEvent(new CustomEvent("wz:aircraft-log-updated"));
}
function showBomberFormationHighValueDemo() {
    const items = BOMBER_FORMATION_ROUTES.map((route) => ({
        track_key: route.track_key,
        title: route.title,
        category: route.category,
        subcategory: route.subcategory,
        country: route.country,
        region: route.region,
        operator: "US Air Force",
        model_name: route.title,
        lat: route.from.lat,
        lon: route.from.lon,
        altitude_ft: route.from.altitude_ft,
        heading_deg: route.from.heading_deg,
        active: true,
        last_seen_at: Date.now(),
    }));
    document.dispatchEvent(new CustomEvent("wz:dev-high-value-aircraft-demo", {
        detail: {
            items,
            force: true,
        },
    }));
}
function flyToBomberFormationArea() {
    const camera = window.__warzoneViewer?.camera;
    if (!camera) return;
    camera.cancelFlight?.();
    camera.flyTo({
        destination: Cesium.Cartesian3.fromDegrees(-115.55, 36.55, 520000),
        orientation: {
            heading: Cesium.Math.toRadians(68),
            pitch: Cesium.Math.toRadians(-58),
            roll: 0,
        },
        duration: 1.1,
    });
}
function startBomberFormationDemo() {
    const generation = __devPanelGeneration;
    BOMBER_FORMATION_ROUTES.forEach((route, index) => {
        window.setTimeout(() => {
            if (!__devPanelOpen || generation !== __devPanelGeneration) return;
            restartDevSimulation(route, index === 0 ? "Bomber formation started: Nevada range" : "");
        }, index * 80);
    });
    window.setTimeout(() => {
        if (!__devPanelOpen || generation !== __devPanelGeneration) return;
        showBomberFormationHighValueDemo();
        flyToBomberFormationArea();
    }, 350);
}
function clearBomberFormationDemo() {
    BOMBER_FORMATION_TRACK_KEYS.forEach((trackKey) => {
        window.clearTimeout(__devPanelPendingSimulationStarts.get(trackKey));
        __devPanelPendingSimulationStarts.delete(trackKey);
        stopDevTrackSimulation(trackKey);
        __devPanelSimulationKeys.delete(trackKey);
    });
    devLog("Bomber formation cleared");
}
function updateDevSimTrackKey(subtype) {
    const els = getDevSimElements();
    if (!els.trackKey) return;
    const current = String(els.trackKey.value || "").trim();
    if (!current || current.startsWith("dev-sim-")) {
        els.trackKey.value = getStableDevSimTrackKey(subtype);
    }
}
function applyDevSimPreset(subtype = "fighter") {
    const preset = DEV_SIM_PRESETS[subtype] || DEV_SIM_PRESETS.fighter;
    const els = getDevSimElements();
    if (!els.subtype) return;
    els.subtype.value = subtype;
    els.motion.value = preset.motion;
    els.trackKey.value = preset.track_key || getStableDevSimTrackKey(subtype);
    els.title.value = preset.title;
    els.country.value = preset.country;
    els.lat.value = preset.lat;
    els.lon.value = preset.lon;
    els.toLat.value = preset.toLat;
    els.toLon.value = preset.toLon;
    els.altitudeFt.value = preset.altitudeFt;
    els.headingDeg.value = preset.headingDeg;
    els.radiusMeters.value = preset.radiusMeters;
    els.steps.value = preset.steps;
    els.intervalMs.value = preset.intervalMs;
    els.loop.checked = Boolean(preset.loop);
    syncDevSimFieldState();
}
function syncDevSimFieldState() {
    const els = getDevSimElements();
    if (!els.motion) return;
    const motion = els.motion.value;
    const isOrbit = motion === "orbit-right" || motion === "orbit-left";
    const isTurn = motion === "turn-test";
    [els.toLat, els.toLon].forEach((input) => {
        if (!input) return;
        input.disabled = isOrbit || isTurn;
        input.closest(".wz-dev-field")?.classList.toggle("is-disabled", isOrbit || isTurn);
    });
    if (els.radiusMeters) {
        els.radiusMeters.disabled = !isOrbit;
        els.radiusMeters.closest(".wz-dev-field")?.classList.toggle("is-disabled", !isOrbit);
    }
}
function buildGeneratedTurnWaypoints(baseLat, baseLon, altitudeFt, headingDeg) {
    return [
        { lat: baseLat, lon: baseLon, altitude_ft: altitudeFt, heading_deg: headingDeg },
        { lat: baseLat + 0.45, lon: baseLon + 0.45, altitude_ft: altitudeFt, heading_deg: headingDeg + 35 },
        { lat: baseLat + 0.95, lon: baseLon + 1.0, altitude_ft: altitudeFt, heading_deg: headingDeg + 80 },
        { lat: baseLat + 0.35, lon: baseLon + 1.45, altitude_ft: altitudeFt, heading_deg: headingDeg + 155 },
        { lat: baseLat - 0.25, lon: baseLon + 0.9, altitude_ft: altitudeFt, heading_deg: headingDeg + 240 },
    ];
}
function buildDevSimConfigFromForm() {
    const els = getDevSimElements();
    if (!els.subtype) return null;
    const subtype = String(els.subtype.value || "fighter").toLowerCase();
    const motion = String(els.motion.value || "route").toLowerCase();
    const trackKey = normalizeDevTrackKey(els.trackKey.value) || getStableDevSimTrackKey(subtype);
    const title = String(els.title.value || `Live ${subtype} Test`).trim();
    const country = String(els.country.value || "Unknown").trim();
    const lat = Number(els.lat.value);
    const lon = Number(els.lon.value);
    const toLat = Number(els.toLat.value);
    const toLon = Number(els.toLon.value);
    const altitudeFt = Number(els.altitudeFt.value || 32000);
    const headingDeg = Number(els.headingDeg.value || 0);
    const radiusMeters = Number(els.radiusMeters.value || 25000);
    const steps = Number(els.steps.value || 120);
    const intervalMs = Number(els.intervalMs.value || 140);
    const loop = Boolean(els.loop.checked);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    const base = {
        track_key: trackKey,
        title,
        source_name: "DEV PANEL",
        category: "military",
        subcategory: subtype,
        country,
        region: "global",
        steps,
        intervalMs,
        loop,
    };
    if (motion === "orbit-right" || motion === "orbit-left") {
        return {
            ...base,
            mode: motion,
            center: { lat, lon },
            radiusMeters,
            altitude_ft: altitudeFt,
            startAngleDeg: headingDeg,
        };
    }
    if (motion === "turn-test") {
        return {
            ...base,
            mode: "route",
            waypoints: buildGeneratedTurnWaypoints(lat, lon, altitudeFt, headingDeg),
        };
    }
    return {
        ...base,
        mode: "route",
        from: {
            lat,
            lon,
            altitude_ft: altitudeFt,
            heading_deg: headingDeg,
        },
        to: {
            lat: Number.isFinite(toLat) ? toLat : lat + 0.5,
            lon: Number.isFinite(toLon) ? toLon : lon + 0.6,
            altitude_ft: altitudeFt,
            heading_deg: headingDeg + 35,
        },
    };
}
function focusDevSimFromForm() {
    const els = getDevSimElements();
    const lat = Number(els.lat?.value);
    const lon = Number(els.lon?.value);
    const viewer = window.__warzoneViewer;
    if (!viewer || !Number.isFinite(lat) || !Number.isFinite(lon)) return;
    viewer.camera.cancelFlight?.();
    viewer.camera.flyTo({
        destination: Cesium.Cartesian3.fromDegrees(lon, lat, 900000),
        duration: 1.2,
    });
}
function isStrikeLikeEvent(event) {
    const weaponType = String(event.weapon_type || "").toLowerCase();
    const subcategory = String(event.subcategory || "").toLowerCase();
    return (
        event.origin_lat != null &&
        event.origin_lon != null &&
        (
            weaponType.includes("missile") ||
            weaponType.includes("drone") ||
            weaponType.includes("air_strike") ||
            subcategory.includes("missile") ||
            subcategory.includes("drone")
        )
    );
}
function buildDevSirenMeta(event) {
    const weaponType = String(event.weapon_type || "").toLowerCase();
    const subcategory = String(event.subcategory || "").toLowerCase();
    if (weaponType.includes("drone") || subcategory.includes("drone")) {
        return "via DEV TEST · INCOMING UAV / DRONE THREAT";
    }
    if (weaponType.includes("air_strike")) {
        return "via DEV TEST · AIR STRIKE WARNING";
    }
    if (weaponType.includes("missile") || subcategory.includes("missile")) {
        return "via DEV TEST · TAKE SHELTER IMMEDIATELY";
    }
    return "via DEV TEST · INCOMING STRIKE";
}
function getSirenLevel(severity) {
    if (severity === "critical") return "red";
    if (severity === "high") return "orange";
    return "yellow";
}
function buildQuickAircraftSimulationConfig(event, trackKey) {
    const baseLat = Number(event.lat);
    const baseLon = Number(event.lon);
    const headingDeg = Number(event.metadata?.heading || 0);
    const altitudeFt = Number(event.metadata?.altitude_ft || 32000);
    const subtype = String(event.subcategory || "fighter").toLowerCase();
    if (!Number.isFinite(baseLat) || !Number.isFinite(baseLon)) return null;
    const base = {
        track_key: trackKey,
        title: event.title,
        source_name: "DEV PANEL",
        category: "military",
        subcategory: subtype,
        country: event.metadata?.country || "Unknown",
        region: "global",
    };
    if (subtype === "awacs") {
        return {
            ...base,
            mode: "orbit-right",
            center: { lat: baseLat, lon: baseLon },
            radiusMeters: 38000,
            altitude_ft: altitudeFt,
            startAngleDeg: headingDeg,
            steps: 140,
            intervalMs: 170,
            loop: true,
        };
    }
    if (subtype === "recon") {
        return {
            ...base,
            from: {
                lat: baseLat,
                lon: baseLon,
                altitude_ft: altitudeFt,
                heading_deg: headingDeg,
            },
            to: {
                lat: baseLat + 0.9,
                lon: baseLon + 1.1,
                altitude_ft: altitudeFt,
                heading_deg: headingDeg + 20,
            },
            steps: 150,
            intervalMs: 170,
            loop: true,
        };
    }
    if (subtype === "tanker") {
        return {
            ...base,
            from: {
                lat: baseLat,
                lon: baseLon,
                altitude_ft: altitudeFt,
                heading_deg: headingDeg,
            },
            to: {
                lat: baseLat + 0.7,
                lon: baseLon + 0.9,
                altitude_ft: altitudeFt,
                heading_deg: headingDeg + 12,
            },
            steps: 160,
            intervalMs: 180,
            loop: true,
        };
    }
    if (subtype === "drone" || subtype === "uav") {
        return {
            ...base,
            mode: "orbit-left",
            center: { lat: baseLat, lon: baseLon },
            radiusMeters: 18000,
            altitude_ft: altitudeFt,
            startAngleDeg: headingDeg,
            steps: 150,
            intervalMs: 190,
            loop: true,
        };
    }
    return {
        ...base,
        from: {
            lat: baseLat,
            lon: baseLon,
            altitude_ft: altitudeFt,
            heading_deg: headingDeg,
        },
        to: {
            lat: baseLat + 0.6,
            lon: baseLon + 0.8,
            altitude_ft: altitudeFt,
            heading_deg: headingDeg + 25,
        },
        steps: 120,
        intervalMs: 140,
        loop: true,
    };
}
function getDevTestEventFeature(key) {
    if (/^(missile_|drone_|airstrike$)/.test(key)) return "missileStrikes";
    if (key.startsWith("siren_")) return "fictionalAlerts";
    if (key.startsWith("aircraft_")) return "aircraftSimulation";
    if (key.startsWith("ship_")) return "navalSimulation";
    return "scenarioControls";
}
function fireTestEvent(key) {
    if (!__devPanelOpen || !isLocalDeveloperFeatureEnabled(getDevTestEventFeature(key))) return;
    const template = TEST_EVENTS[key];
    if (!template) return;
    const event = {
        ...template,
        id: `${template.id}-${Date.now()}`,
        occurred_at: new Date().toISOString(),
    };
    const globe = window.__warzoneViewer?.__warzone;
    if (isStrikeLikeEvent(event)) {
        event.title = `FICTIONAL DEV SIMULATION — ${event.title}`;
        event.summary = `Fictional client-side demonstration. ${event.summary || ""}`;
        event.source_name = "DEV PANEL SIMULATION";
        event.metadata = { ...event.metadata, simulation: "developer-panel", fictional: true };
        // addEvent only renders the marker. Keep the animation local rather than
        // sending fictional geometry through the intelligence/retention pipeline.
        globe?.animateMissileTrack?.(event);
    }
    if (!key.startsWith("aircraft_") && !key.startsWith("ship_")) {
        globe?.addEvent?.({ ...event, source_name: "DEV PANEL SIMULATION" });
        __devPanelEventKeys.add(event.id);
    }
    if (isStrikeLikeEvent(event) && isLocalDeveloperFeatureEnabled("fictionalAlerts")) {
        const impactLabel = String(
            event.impact_label || event.location_label || "IMPACT ZONE"
        ).toUpperCase();
        showSirenAlert({
            title: `SIRENS GOING OFF IN: ${impactLabel}`,
            meta: buildDevSirenMeta(event),
            level: getSirenLevel(event.severity),
            sound: true,
        });
        devLog(`Fired: ${event.title} -> Siren: ${impactLabel}`);
    }
    if (
        event.category === "alert" ||
        String(`${event.title} ${event.summary}`).toLowerCase().includes("siren")
    ) {
        triggerWarzoneAlert({
            title: event.title,
            location: event.location_label,
            level: "critical",
            playSound: true,
        });
        globe?.highlightAlertRegion?.(event);
        devLog(`Alert: ${event.title}`);
        return;
    }
    if (key.startsWith("ship_")) {
        const trackKey = getQuickAircraftTrackKey(event);
        upsertNavalVessel({
            ...event,
            id: trackKey,
            source_key: trackKey,
            dedupe_key: trackKey,
            source_name: "DEV PANEL SIMULATION",
            heading_deg: Number(event.metadata?.heading || 0),
            speed_kts: Number(event.metadata?.speed_kts || 0),
            updated_at: event.occurred_at,
            metadata: { ...event.metadata, track_key: trackKey, simulation: "developer-panel" },
        });
        __devPanelNavalKeys.add(trackKey);
        devLog(`NAVAL SIMULATION: ${event.title}`);
        return;
    }
    if (event.category === "military") {
        const trackKey = getQuickAircraftTrackKey(event);
        const config = buildQuickAircraftSimulationConfig(event, trackKey);
        if (!config) return;
        restartDevSimulation(
            config,
            `LIVE AIRCRAFT: ${event.title} [${config.subcategory}]`
        );
        return;
    }
    devLog(`Event: ${event.title}`);
}
function initDevSimulatorControls() {
    const els = getDevSimElements();
    if (!els.subtype) return;
    els.subtype.addEventListener("change", () => {
        const subtype = String(els.subtype.value || "fighter").toLowerCase();
        applyDevSimPreset(subtype);
        updateDevSimTrackKey(subtype);
        devLog(`Preset loaded: ${subtype}`);
    });
    els.motion.addEventListener("change", () => {
        syncDevSimFieldState();
    });
    els.resetBtn?.addEventListener("click", () => {
        const subtype = String(els.subtype.value || "fighter").toLowerCase();
        applyDevSimPreset(subtype);
        updateDevSimTrackKey(subtype);
        devLog(`Simulator reset: ${subtype}`);
    });
    els.focusBtn?.addEventListener("click", () => {
        focusDevSimFromForm();
        devLog("Simulator focus moved");
    });
    els.startBtn?.addEventListener("click", () => {
        const config = buildDevSimConfigFromForm();
        if (!config) {
            devLog("Invalid simulator coordinates");
            return;
        }
        els.trackKey.value = config.track_key;
        restartDevSimulation(
            config,
            `Simulator started: ${config.title} [${config.subcategory}]`
        );
    });
    els.stopBtn?.addEventListener("click", () => {
        const trackKey = normalizeDevTrackKey(els.trackKey?.value || "");
        if (!trackKey) {
            devLog("No track key to stop");
            return;
        }
        stopDevTrackSimulation(trackKey);
        window.clearTimeout(__devPanelPendingSimulationStarts.get(trackKey));
        __devPanelPendingSimulationStarts.delete(trackKey);
        __devPanelSimulationKeys.delete(trackKey);
        devLog(`Simulator stopped: ${trackKey}`);
    });
    applyDevSimPreset("fighter");
    updateDevSimTrackKey("fighter");
}

const DEV_MAP_TUNER_FIELDS = [
    { key: "saturation", cssVar: "--warzone-map-saturation", min: 0, max: 2, step: 0.01, fallback: 0.2 },
    { key: "brightness", cssVar: "--warzone-map-brightness", min: 0, max: 2, step: 0.01, fallback: 0.8 },
    { key: "contrast", cssVar: "--warzone-map-contrast", min: 0, max: 3, step: 0.01, fallback: 1.2 },
    { key: "gamma", cssVar: "--warzone-map-gamma", min: 0, max: 2, step: 0.01, fallback: 0.68 },
    { key: "hue", cssVar: "--warzone-map-hue", min: -360, max: 360, step: 1, fallback: 170 },
    { key: "tint", cssVar: "--warzone-map-tint", min: -1, max: 1, step: 0.01, fallback: 0 },
    { key: "warmth", cssVar: "--warzone-map-warmth", min: -1, max: 1, step: 0.01, fallback: 0 },
    { key: "red", cssVar: "--warzone-map-red-level", min: 0, max: 2, step: 0.01, fallback: 1 },
    { key: "green", cssVar: "--warzone-map-green-level", min: 0, max: 2, step: 0.01, fallback: 1 },
    { key: "blue", cssVar: "--warzone-map-blue-level", min: 0, max: 2, step: 0.01, fallback: 1 },
    { key: "cyan", cssVar: "--warzone-map-cyan-level", min: -1, max: 1, step: 0.01, fallback: 0 },
    { key: "magenta", cssVar: "--warzone-map-magenta-level", min: -1, max: 1, step: 0.01, fallback: 0 },
    { key: "yellow", cssVar: "--warzone-map-yellow-level", min: -1, max: 1, step: 0.01, fallback: 0 },
    { key: "alpha", cssVar: "--warzone-map-alpha", min: 0, max: 1, step: 0.01, fallback: 1 },
];

let __devMapRefreshRaf = 0;

let __devTunerBatchDepth = 0;
const __devTunerBatchCallbacks = new Set();
function queueDevTunerUpdate(callback) {
    if (!__devTunerBatchDepth) return false;
    __devTunerBatchCallbacks.add(callback);
    return true;
}
function batchDevTunerInitialization(initialize) {
    __devTunerBatchDepth++;
    try {
        return initialize();
    } finally {
        __devTunerBatchDepth--;
        if (!__devTunerBatchDepth) {
            const pending = [...__devTunerBatchCallbacks];
            __devTunerBatchCallbacks.clear();
            pending.forEach(update => update());
        }
    }
}

function getStepPrecision(step = 1) {
    const text = String(step);
    const dot = text.indexOf(".");
    return dot >= 0 ? text.length - dot - 1 : 0;
}
function clampDevMapValue(value, def) {
    const next = Number(value);
    if (!Number.isFinite(next)) return Number(def.fallback);
    return Math.max(def.min, Math.min(def.max, next));
}
function formatDevMapValue(value, def) {
    const precision = getStepPrecision(def.step);
    const rounded = Number(clampDevMapValue(value, def).toFixed(precision));
    const formatted = precision > 0 ? rounded.toFixed(precision) : String(Math.round(rounded));
    return def.unit ? `${formatted}${def.unit}` : formatted;
}
function getRootCssNumber(varName, fallback = 0) {
    const raw = getComputedStyle(document.documentElement).getPropertyValue(varName).trim();
    const parsed = Number(String(raw).replace(/px$/i, "").trim());
    return Number.isFinite(parsed) ? parsed : fallback;
}
function getRootCssText(varName, fallback = "") {
    const raw = getComputedStyle(document.documentElement).getPropertyValue(varName).trim();
    return raw || fallback;
}
function refreshMapOnlyNow() {
    const viewer = window.__warzoneViewer;
    viewer?.__warzone?.refreshMapTuning?.();
    viewer?.scene?.requestRender?.();
}
function requestMapOnlyRefresh() {
    if (__devMapRefreshRaf) return;
    __devMapRefreshRaf = requestAnimationFrame(() => {
        __devMapRefreshRaf = 0;
        refreshMapOnlyNow();
    });
}
function buildMapRootCssBlock(values = {}) {
    const lines = [":root {"];
    DEV_MAP_TUNER_FIELDS.forEach((def) => {
        const value = values[def.key] ?? getRootCssNumber(def.cssVar, def.fallback);
        lines.push(`    ${def.cssVar}: ${formatDevMapValue(value, def)};`);
    });
    lines.push("}");
    return lines.join("\n");
}
function initMapTunerControls() {
    const root = document.documentElement;
    const tunerRoot = document.getElementById("wz-dev-map-tuner");
    if (!tunerRoot || tunerRoot.dataset.bound === "1") return;
    tunerRoot.dataset.bound = "1";

    const output = document.getElementById("wz-map-css-output");
    const refreshBtn = document.getElementById("wz-map-refresh-only");
    const loadCurrentBtn = document.getElementById("wz-map-load-current");
    const copyBtn = document.getElementById("wz-map-copy-css");
    const controls = new Map();

    const updateOutput = () => {
        if (queueDevTunerUpdate(updateOutput)) return;
        if (!output) return;
        const values = {};
        DEV_MAP_TUNER_FIELDS.forEach((def) => {
            const entry = controls.get(def.key);
            if (!entry) return;
            values[def.key] = Number(entry.input.value);
        });
        output.value = buildMapRootCssBlock(values);
    };
    const applyControlValue = (def, nextValue, source = "") => {
        const entry = controls.get(def.key);
        if (!entry) return;
        const clamped = clampDevMapValue(nextValue, def);
        const formatted = formatDevMapValue(clamped, def);
        if (source !== "range") entry.range.value = formatted;
        if (source !== "input") entry.input.value = formatted;
        root.style.setProperty(def.cssVar, formatted);
        updateOutput();
        requestMapOnlyRefresh();
    };
    const loadCurrentValues = () => {
        DEV_MAP_TUNER_FIELDS.forEach((def) => {
            const current = getRootCssNumber(def.cssVar, def.fallback);
            applyControlValue(def, current);
        });
    };

    DEV_MAP_TUNER_FIELDS.forEach((def) => {
        const range = document.getElementById(`wz-map-${def.key}-range`);
        const input = document.getElementById(`wz-map-${def.key}-input`);
        if (!range || !input) return;
        range.min = String(def.min);
        range.max = String(def.max);
        range.step = String(def.step);
        input.min = String(def.min);
        input.max = String(def.max);
        input.step = String(def.step);
        controls.set(def.key, { range, input });
        const initial = getRootCssNumber(def.cssVar, def.fallback);
        applyControlValue(def, initial);
        range.addEventListener("input", () => applyControlValue(def, range.value, "range"));
        input.addEventListener("input", () => applyControlValue(def, input.value, "input"));
        input.addEventListener("change", () => applyControlValue(def, input.value, "input"));
    });

    refreshBtn?.addEventListener("click", () => {
        refreshMapOnlyNow();
        devLog("Map-only refresh triggered");
    });
    loadCurrentBtn?.addEventListener("click", () => {
        loadCurrentValues();
        devLog("Loaded current map CSS values");
    });
    copyBtn?.addEventListener("click", async () => {
        const text = output?.value || buildMapRootCssBlock();
        try {
            if (navigator?.clipboard?.writeText) {
                await navigator.clipboard.writeText(text);
            } else {
                output?.focus();
                output?.select();
                document.execCommand("copy");
            }
            devLog("Copied :root map block");
        } catch {
            devLog("Copy blocked - select and copy manually");
        }
    });

    updateOutput();
    refreshMapOnlyNow();
}

const DEV_EVENT_UI_PREVIEW_ID = "dev-event-ui-preview";
const DEV_EVENT_UI_COLOR_FIELDS = [
    { key: "recon-color", label: "Recon Marker Color", cssVar: "--warzone-event-marker-color-recon", fallback: "var(--warzone-recon-color)" },
    { key: "military-color", label: "Military Marker Color", cssVar: "--warzone-event-marker-color-military", fallback: "var(--warzone-military-color)" },
    { key: "air-color", label: "Air Marker Color", cssVar: "--warzone-event-marker-color-air-activity", fallback: "var(--warzone-air-activity-color)" },
    { key: "naval-color", label: "Naval Marker Color", cssVar: "--warzone-event-marker-color-naval-activity", fallback: "var(--warzone-naval-activity-color)" },
    { key: "alert-color", label: "Alert Marker Color", cssVar: "--warzone-event-marker-color-alert", fallback: "var(--warzone-alert-color)" },
    { key: "default-color", label: "Default Marker Color", cssVar: "--warzone-event-marker-color-default", fallback: "var(--warzone-default-color)" },
    { key: "marker-border-color", label: "Marker Border Color", cssVar: "--warzone-event-marker-border-color", fallback: "currentColor" },
    { key: "hotspot-color", label: "Hotspot Ring Color", cssVar: "--warzone-event-hotspot-line-color", fallback: "var(--warzone-strike-color)" },
];
const DEV_EVENT_UI_NUMERIC_FIELDS = [
    { key: "marker-scale", label: "Global Marker Scale", cssVar: "--warzone-marker-scale", min: 0.1, max: 2, step: 0.01, fallback: 1 },
    { key: "marker-size", label: "Event Circle Size", cssVar: "--warzone-event-marker-size", min: 18, max: 180, step: 1, fallback: 88 },
    { key: "marker-canvas-size", label: "Marker Canvas Quality", cssVar: "--warzone-event-marker-canvas-size", min: 512, max: 2048, step: 128, fallback: 1024 },
    { key: "marker-cluster-step", label: "Count Size Step", cssVar: "--warzone-event-marker-cluster-step", min: 0, max: 24, step: 1, fallback: 12 },
    { key: "marker-max-size", label: "Max Count Circle Size", cssVar: "--warzone-event-marker-max-size", min: 24, max: 240, step: 1, fallback: 156 },
    { key: "count-font-size", label: "Count Text Size 1 Digit", cssVar: "--warzone-event-count-font-size", min: 10, max: 52, step: 1, fallback: 26, unit: "px" },
    { key: "count-font-size-10plus", label: "Count Text Size 2 Digit", cssVar: "--warzone-event-count-font-size-10plus", min: 10, max: 52, step: 1, fallback: 24, unit: "px" },
    { key: "count-font-size-100plus", label: "Count Text Size 3 Digit", cssVar: "--warzone-event-count-font-size-100plus", min: 8, max: 44, step: 1, fallback: 20, unit: "px" },
    { key: "marker-disc-scale", label: "Solid Disc Scale", cssVar: "--warzone-event-marker-disc-scale", min: 0.25, max: 1, step: 0.01, fallback: 0.62 },
    { key: "marker-fill-alpha", label: "Solid Disc Alpha", cssVar: "--warzone-event-marker-fill-alpha", min: 0.05, max: 1, step: 0.01, fallback: 0.82 },
    { key: "marker-border-width", label: "Marker Border Width PX", cssVar: "--warzone-event-marker-border-width", min: 0, max: 28, step: 1, fallback: 9 },
    { key: "marker-border-alpha", label: "Marker Border Alpha", cssVar: "--warzone-event-marker-border-alpha", min: 0, max: 1, step: 0.01, fallback: 0.38 },
    { key: "ring-size", label: "Event Ring Size", cssVar: "--warzone-event-ring-size", min: 5000, max: 500000, step: 1000, fallback: 36000 },
    { key: "ring-fill-alpha", label: "Event Ring Fill Alpha", cssVar: "--warzone-event-ring-fill-alpha", min: 0, max: 1, step: 0.01, fallback: 0.6 },
    { key: "ring-outline-alpha", label: "Event Ring Outline Alpha", cssVar: "--warzone-event-ring-outline-alpha", min: 0, max: 1, step: 0.01, fallback: 0 },
    { key: "ring-outline-width", label: "Event Ring Outline Width", cssVar: "--warzone-event-ring-outline-width", min: 0, max: 16, step: 0.1, fallback: 0 },
    { key: "hotspot-line-width", label: "Hotspot Ring Width", cssVar: "--warzone-event-hotspot-line-width", min: 0.5, max: 12, step: 0.1, fallback: 3 },
    { key: "parent-ring-min-km", label: "Hotspot Min KM", cssVar: "--warzone-event-cluster-parent-ring-min-km", min: 20, max: 800, step: 5, fallback: 120 },
    { key: "parent-ring-padding-km", label: "Hotspot Padding KM", cssVar: "--warzone-event-cluster-parent-ring-padding-km", min: 0, max: 300, step: 5, fallback: 55 },
    { key: "parent-ring-max-km", label: "Hotspot Max KM", cssVar: "--warzone-event-cluster-parent-ring-max-km", min: 80, max: 1200, step: 10, fallback: 520 },
    { key: "real-split-min-km", label: "Real Split Min KM", cssVar: "--warzone-event-cluster-real-split-min-km", min: 1, max: 250, step: 1, fallback: 35 },
    { key: "synthetic-spread-km", label: "Fallback Split Spread KM", cssVar: "--warzone-event-cluster-synthetic-spread-km", min: 10, max: 300, step: 5, fallback: 60 },
    { key: "transition-ms", label: "Split / Merge Duration MS", cssVar: "--warzone-event-cluster-transition-ms", min: 0, max: 3000, step: 50, fallback: 1350 },
];
const DEV_EVENT_UI_TOGGLE_FIELDS = [
    { key: "markers-visible", label: "Show Center Dot", cssVar: "--warzone-event-markers-visible", fallback: 1 },
    { key: "rings-visible", label: "Show Circle Ring", cssVar: "--warzone-event-rings-visible", fallback: 1 },
    { key: "pulse-enabled", label: "Pulse Enabled", cssVar: "--warzone-event-ring-pulse-enabled", fallback: 0 },
];
let __devEventUiPreviewVisible = false;

function getResolvedColorHex(cssColor = "", fallback = "#ff0753") {
    const probe = document.createElement("span");
    probe.style.color = cssColor || fallback;
    probe.style.display = "none";
    document.body.appendChild(probe);
    const resolved = getComputedStyle(probe).color;
    probe.remove();
    const rgb = resolved.match(/rgba?\((\d+)[,\s]+(\d+)[,\s]+(\d+)/i);
    if (!rgb) return fallback;
    return `#${rgb.slice(1, 4).map((part) => Number(part).toString(16).padStart(2, "0")).join("")}`;
}

function getDevEventPreviewPlacement() {
    const viewer = window.__warzoneViewer;
    const canvas = viewer?.scene?.canvas;
    const screenPosition = new Cesium.Cartesian2(
        Math.round((canvas?.clientWidth || window.innerWidth) * 0.62),
        Math.round((canvas?.clientHeight || window.innerHeight) * 0.42)
    );
    if (viewer?.camera && viewer?.scene?.globe) {
        const cartesian = viewer.camera.pickEllipsoid(screenPosition, viewer.scene.globe.ellipsoid);
        if (cartesian) {
            const location = Cesium.Cartographic.fromCartesian(cartesian);
            return {
                lat: Cesium.Math.toDegrees(location.latitude),
                lon: Cesium.Math.toDegrees(location.longitude),
                screenPosition,
            };
        }
    }
    return { lat: 32.42, lon: 53.69, screenPosition };
}

function getDevEventPreviewEvent() {
    const placement = getDevEventPreviewPlacement();
    return {
        id: DEV_EVENT_UI_PREVIEW_ID,
        title: "DEV UAV Interception at Inspection Point",
        display_title: "DEV UAV Interception at Inspection Point",
        summary: "DEV PREVIEW ONLY. AIR DEFENCE / CORROBORATED activity at an EXACT named facility, retained as static representative content for popup CSS inspection.",
        display_summary: "DEV PREVIEW ONLY. AIR DEFENCE / CORROBORATED activity at an EXACT named facility, retained as static representative content for popup CSS inspection.",
        category: "strike",
        dominant_domain: "AIR_DEFENCE",
        severity: "critical",
        confidence: 92,
        verification_state: "CORROBORATED",
        weapon_type: "uav_interception",
        location_label: "Viewport Inspection Point (EXACT)",
        display_location_label: "Viewport Inspection Point (EXACT)",
        location_precision: "EXACT",
        location_confidence: 0.96,
        event_country: "DEV FIXTURE",
        event_city: "Viewport AOI",
        event_place: "Inspection Point",
        occurred_at: new Date().toISOString(),
        source_name: "DEV PANEL FIXTURE",
        display_source_name: "DEV PANEL FIXTURE",
        source_url: getDevFixtureSourceUrl("event-popup"),
        primary_image: {
            preview_url: getDevFixtureImageUrl(),
            full_url: getDevFixtureImageUrl(),
            alt: "DEV event media preview",
        },
        image_source: "DEV PANEL",
        image_caption: "Representative DEV-only event media area.",
        image_credit: "StratOps DEV Fixture",
        image_type: "DEV Preview",
        lat: placement.lat,
        lon: placement.lon,
        screenPosition: placement.screenPosition,
    };
}

function openDevEventPopupFixture(event) {
    const globe = window.__warzoneViewer?.__warzone;
    globe?.removeEvent?.(event.id);
    globe?.addEvent?.(event);
    document.dispatchEvent(new CustomEvent("wz:event-marker-selected", {
        detail: {
            id: event.id,
            title: event.title,
            displayTitle: event.display_title,
            summary: event.summary,
            displaySummary: event.display_summary,
            category: event.category,
            severity: event.severity,
            confidence: event.confidence,
            verificationState: event.verification_state,
            dominantDomain: event.dominant_domain,
            locationLabel: event.location_label,
            locationPrecision: event.location_precision,
            occurredAt: event.occurred_at,
            weaponType: event.weapon_type,
            sourceName: event.source_name,
            sourceUrl: event.source_url,
            lat: event.lat,
            lon: event.lon,
            primaryImage: event.primary_image,
            imageSource: event.image_source,
            imageCaption: event.image_caption,
            imageCredit: event.image_credit,
            imageType: event.image_type,
            screenPosition: event.screenPosition,
            devInspectionPreview: true,
        },
    }));
}

function openDevEventUiPreview(logAction = true) {
    if (__devAlertUiPreviewActive) return;
    const event = getDevEventPreviewEvent();
    openDevEventPopupFixture(event);
    __devEventUiPreviewVisible = true;
    if (logAction) devLog("Opened event marker and popup preview");
}

function closeDevEventUiPreview(logAction = true) {
    window.__warzoneViewer?.__warzone?.removeEvent?.(DEV_EVENT_UI_PREVIEW_ID);
    document.dispatchEvent(new CustomEvent("wz:event-marker-cleared", {
        detail: { source: "dev-event-preview" },
    }));
    __devEventUiPreviewVisible = false;
    if (logAction) devLog("Closed event marker and popup preview");
}

function getDevAlertUiPreviewEvent() {
    const placement = getDevEventPreviewPlacement();
    return {
        id: DEV_ALERT_UI_PREVIEW_ID,
        title: "MULTIPLE MISSILE ACTIVITY DETECTED",
        display_title: "MULTIPLE MISSILE ACTIVITY DETECTED",
        summary: "Static DEV preview of a critical alert with an intentionally unverified origin.",
        display_summary: "Static DEV preview of a critical alert with an intentionally unverified origin.",
        category: "alert",
        dominant_domain: "STRIKE",
        severity: "critical",
        confidence: 51,
        verification_state: "UNCONFIRMED",
        weapon_type: "missile_activity",
        location_label: "UNKNOWN ORIGIN",
        display_location_label: "UNKNOWN ORIGIN",
        location_precision: "UNKNOWN",
        location_confidence: 0,
        occurred_at: DEV_ALERT_UI_PREVIEW_TIME,
        source_name: "OSINT Feed",
        display_source_name: "OSINT Feed",
        source_url: getDevFixtureSourceUrl("alert-ui-preview"),
        lat: placement.lat,
        lon: placement.lon,
        screenPosition: placement.screenPosition,
    };
}

function syncDevAlertUiPreviewControls() {
    const root = document.getElementById("wz-dev-alert-preview-controls");
    const label = document.querySelector('.wz-dev-label[data-wz-dev-section~="alert-ui-preview"]');
    if (!ENABLE_ALERT_UI_DEV_PREVIEW) {
        root?.remove();
        label?.remove();
        return;
    }
    const status = document.getElementById("wz-dev-alert-preview-status");
    const openButton = document.getElementById("wz-dev-alert-preview-open");
    const closeButton = document.getElementById("wz-dev-alert-preview-close");
    if (status) status.textContent = __devAlertUiPreviewActive ? "ACTIVE" : "INACTIVE";
    if (openButton) {
        openButton.disabled = __devAlertUiPreviewActive;
        openButton.setAttribute("aria-pressed", __devAlertUiPreviewActive ? "true" : "false");
    }
    if (closeButton) closeButton.disabled = !__devAlertUiPreviewActive;
}

function openDevAlertUiPreview() {
    if (!ENABLE_ALERT_UI_DEV_PREVIEW || __devAlertUiPreviewActive) return false;
    __devAlertUiPreviewActive = true;
    document.body.classList.add("wz-dev-alert-preview");
    setSirenAlertDevPreviewActive(true);
    setStickyAlertDevPreviewActive(true);
    setDevEventPopupInspectionFrozen(true);

    DEV_ALERT_UI_PREVIEW_FIXTURES.forEach((fixture) => {
        showSirenAlert({
            ...fixture,
            sound: false,
            pulse: false,
            devPreview: true,
        });
    });
    showStickyAlert({
        alert_key: "dev-alert-ui-preview-global",
        version: "dev-alert-ui-preview-static",
        title: "CRITICAL WARNING: MULTIPLE MISSILE ACTIVITY DETECTED",
        meta: "UNKNOWN ORIGIN · via OSINT Feed · 13:20",
        severity: "critical",
        sticky: true,
        devPreview: true,
    });
    openDevEventPopupFixture(getDevAlertUiPreviewEvent());
    syncDevAlertUiPreviewControls();
    devLog("Alert UI preview active: static production components, audio disabled");
    return true;
}

function closeDevAlertUiPreview() {
    if (!__devAlertUiPreviewActive) return false;
    __devAlertUiPreviewActive = false;
    setSirenAlertDevPreviewActive(false);
    setStickyAlertDevPreviewActive(false);
    window.__warzoneViewer?.__warzone?.removeEvent?.(DEV_ALERT_UI_PREVIEW_ID);
    setDevEventPopupInspectionFrozen(false);
    document.dispatchEvent(new CustomEvent("wz:event-marker-cleared", {
        detail: { source: "dev-alert-ui-preview" },
    }));
    document.body.classList.remove("wz-dev-alert-preview");
    syncDevAlertUiPreviewControls();
    devLog("Alert UI preview closed; live alert rendering resumed");
    return true;
}

function initDevAlertUiPreviewControls() {
    const root = document.getElementById("wz-dev-alert-preview-controls");
    if (!root || root.dataset.bound === "true") return;
    root.dataset.bound = "true";
    document.getElementById("wz-dev-alert-preview-open")?.addEventListener("click", openDevAlertUiPreview);
    document.getElementById("wz-dev-alert-preview-close")?.addEventListener("click", closeDevAlertUiPreview);
    syncDevAlertUiPreviewControls();
}

function ensureDevEventUiTunerDynamicControls() {
    const tunerRoot = document.getElementById("wz-dev-event-ui-tuner");
    const actions = tunerRoot?.querySelector(".wz-dev-map-actions");
    if (!tunerRoot || !actions || tunerRoot.dataset.dynamicControls === "1") return;
    tunerRoot.dataset.dynamicControls = "1";

    const firstColorRow = document.getElementById("wz-event-marker-color-input")?.closest(".wz-dev-field");
    DEV_EVENT_UI_COLOR_FIELDS.forEach((def) => {
        if (document.getElementById(`wz-event-${def.key}-input`)) return;
        const row = document.createElement("label");
        row.className = "wz-dev-field wz-dev-field--full";
        row.innerHTML = `<span>${def.label}</span>
            <input id="wz-event-${def.key}-input" class="wz-dev-input" type="text">`;
        if (firstColorRow?.parentElement) firstColorRow.parentElement.appendChild(row);
    });

    const formGrid = tunerRoot.querySelector(".wz-dev-form-grid");
    DEV_EVENT_UI_TOGGLE_FIELDS.forEach((def) => {
        if (document.getElementById(`wz-event-${def.key}-input`)) return;
        const row = document.createElement("label");
        row.className = "wz-dev-field wz-dev-check";
        row.innerHTML = `<input id="wz-event-${def.key}-input" type="checkbox">
            <span>${def.label || def.key}</span>`;
        formGrid?.appendChild(row);
    });

    DEV_EVENT_UI_NUMERIC_FIELDS.forEach((def) => {
        if (document.getElementById(`wz-event-${def.key}-input`)) return;
        const row = document.createElement("label");
        row.className = "wz-dev-map-row";
        row.innerHTML = `<span>${def.label || def.key}</span>
            <input id="wz-event-${def.key}-range" type="range" min="${def.min}" max="${def.max}" step="${def.step}">
            <input id="wz-event-${def.key}-input" class="wz-dev-input wz-dev-map-value" type="number" min="${def.min}" max="${def.max}" step="${def.step}">`;
        tunerRoot.insertBefore(row, actions);
    });
}

function refreshEventMarkerTuning() {
    const viewer = window.__warzoneViewer;
    if (viewer?.__warzone?.refreshEventMarkerVisuals) {
        viewer.__warzone.refreshEventMarkerVisuals();
        return;
    }
    const sourceEvents = viewer?.__warzoneLastSourceEvents;
    if (viewer?.__warzone?.addEvents && Array.isArray(sourceEvents) && sourceEvents.length) {
        viewer.__warzone.addEvents(sourceEvents);
    } else {
        viewer?.scene?.requestRender?.();
    }
}

function buildDevEventUiCssBlock() {
    const colorValue = document.getElementById("wz-event-marker-color-input")?.value
        || getRootCssText("--warzone-strike-color", "#ff0753");
    const lines = [":root {", `    --warzone-strike-color: ${colorValue};`];
    DEV_EVENT_UI_COLOR_FIELDS.forEach((def) => {
        const value = document.getElementById(`wz-event-${def.key}-input`)?.value
            || (def.cssVar === "--warzone-strike-color"
                ? document.getElementById("wz-event-marker-color-input")?.value
                : getRootCssText(def.cssVar, def.fallback));
        lines.push(`    ${def.cssVar}: ${value || def.fallback};`);
    });
    DEV_EVENT_UI_TOGGLE_FIELDS.forEach((def) => {
        const enabled = document.getElementById(`wz-event-${def.key}-input`)?.checked;
        lines.push(`    ${def.cssVar}: ${enabled ? "1" : "0"};`);
    });
    DEV_EVENT_UI_NUMERIC_FIELDS.forEach((def) => {
        const value = document.getElementById(`wz-event-${def.key}-input`)?.value;
        lines.push(`    ${def.cssVar}: ${formatDevMapValue(value, def)};`);
    });
    lines.push("}");
    return lines.join("\n");
}

function initDevEventUiTunerControls() {
    const root = document.documentElement;
    const tunerRoot = document.getElementById("wz-dev-event-ui-tuner");
    if (!tunerRoot || tunerRoot.dataset.bound === "1") return;
    tunerRoot.dataset.bound = "1";
    ensureDevEventUiTunerDynamicControls();
    const output = document.getElementById("wz-event-css-output");
    const colorPicker = document.getElementById("wz-event-marker-color-picker");
    const colorInput = document.getElementById("wz-event-marker-color-input");
    const numericControls = new Map();

    const updateOutput = () => {
        if (queueDevTunerUpdate(updateOutput)) return;
        if (output) output.value = buildDevEventUiCssBlock();
    };
    const updatePreview = () => {
        if (queueDevTunerUpdate(updatePreview)) return;
        if (__devEventUiPreviewVisible) openDevEventUiPreview(false);
        refreshEventMarkerTuning();
        window.__warzoneViewer?.scene?.requestRender?.();
    };
    const applyColor = (nextValue, source = "") => {
        const value = String(nextValue || "").trim() || "#ff0753";
        root.style.setProperty("--warzone-strike-color", value);
        if (source !== "input" && colorInput) colorInput.value = value;
        if (source !== "picker" && colorPicker) colorPicker.value = getResolvedColorHex(value);
        updateOutput();
        updatePreview();
    };
    const applyNumericValue = (def, nextValue, source = "") => {
        const controls = numericControls.get(def.key);
        if (!controls) return;
        const formatted = formatDevMapValue(nextValue, def);
        if (source !== "range") controls.range.value = formatted;
        if (source !== "input") controls.input.value = formatted;
        root.style.setProperty(def.cssVar, formatted);
        updateOutput();
        updatePreview();
    };
    const loadCurrentValues = () => {
        const colorValue = getRootCssText("--warzone-strike-color", "#ff0753");
        if (colorInput) colorInput.value = colorValue;
        if (colorPicker) colorPicker.value = getResolvedColorHex(colorValue);
        DEV_EVENT_UI_TOGGLE_FIELDS.forEach((def) => {
            const input = document.getElementById(`wz-event-${def.key}-input`);
            if (!input) return;
            input.checked = getRootCssNumber(def.cssVar, def.fallback) >= 0.5;
        });
        DEV_EVENT_UI_COLOR_FIELDS.forEach((def) => {
            const input = document.getElementById(`wz-event-${def.key}-input`);
            const value = getRootCssText(def.cssVar, def.fallback);
            if (input) input.value = value;
        });
        const strikeColor = getRootCssText("--warzone-strike-color", "#ff0753");
        if (colorInput) colorInput.value = strikeColor;
        if (colorPicker) colorPicker.value = getResolvedColorHex(strikeColor);
        DEV_EVENT_UI_NUMERIC_FIELDS.forEach((def) => {
            applyNumericValue(def, getRootCssNumber(def.cssVar, def.fallback));
        });
        updateOutput();
    };

    DEV_EVENT_UI_NUMERIC_FIELDS.forEach((def) => {
        const range = document.getElementById(`wz-event-${def.key}-range`);
        const input = document.getElementById(`wz-event-${def.key}-input`);
        if (!range || !input) return;
        numericControls.set(def.key, { range, input });
        range.addEventListener("input", () => applyNumericValue(def, range.value, "range"));
        input.addEventListener("input", () => applyNumericValue(def, input.value, "input"));
        input.addEventListener("change", () => applyNumericValue(def, input.value, "input"));
    });
    DEV_EVENT_UI_TOGGLE_FIELDS.forEach((def) => {
        document.getElementById(`wz-event-${def.key}-input`)?.addEventListener("change", (event) => {
            root.style.setProperty(def.cssVar, event.currentTarget.checked ? "1" : "0");
            updateOutput();
            updatePreview();
        });
    });
    DEV_EVENT_UI_COLOR_FIELDS.forEach((def) => {
        const input = document.getElementById(`wz-event-${def.key}-input`);
        if (!input) return;
        input.addEventListener("change", () => {
            const value = input.value.trim() || def.fallback;
            root.style.setProperty(def.cssVar, value);
            if (def.cssVar === "--warzone-strike-color") {
                applyColor(value, "input");
            } else {
                updateOutput();
                updatePreview();
            }
        });
    });
    colorPicker?.addEventListener("input", () => applyColor(colorPicker.value, "picker"));
    colorInput?.addEventListener("change", () => applyColor(colorInput.value, "input"));
    document.getElementById("wz-event-preview-refresh")?.addEventListener("click", () => openDevEventUiPreview());
    document.getElementById("wz-event-preview-close")?.addEventListener("click", () => closeDevEventUiPreview());
    document.getElementById("wz-event-copy-css")?.addEventListener("click", async (event) => {
        const ok = await copyTextToClipboard(output?.value || buildDevEventUiCssBlock());
        showCopyButtonFeedback(event.currentTarget, ok);
        devLog(ok ? "Copied event marker :root block" : "Copy blocked; select and copy manually");
    });
    loadCurrentValues();
}

const DEV_ORBITAL_UI_NUMERIC_FIELDS = [
    { key: "footprint-outline-width", cssVar: "--warzone-orbital-footprint-outline-width", min: 0.5, max: 12, step: 0.1, fallback: 2 },
    { key: "footprint-outline-alpha", cssVar: "--warzone-orbital-footprint-outline-alpha", min: 0, max: 1, step: 0.01, fallback: 0.24 },
    { key: "footprint-fill-alpha", cssVar: "--warzone-orbital-footprint-fill-alpha", min: 0, max: 0.4, step: 0.01, fallback: 0.035 },
    { key: "path-width", cssVar: "--warzone-orbital-path-width", min: 0.5, max: 8, step: 0.1, fallback: 1.4 },
    { key: "path-alpha", cssVar: "--warzone-orbital-path-alpha", min: 0, max: 1, step: 0.01, fallback: 0.34 },
    { key: "ground-track-width", cssVar: "--warzone-orbital-ground-track-width", min: 0.5, max: 8, step: 0.1, fallback: 1 },
    { key: "nadir-width", cssVar: "--warzone-orbital-nadir-width", min: 0.5, max: 8, step: 0.1, fallback: 1 },
    { key: "model-min-px", cssVar: "--warzone-orbital-model-min-px", min: 6, max: 80, step: 1, fallback: 18 },
    { key: "selected-model-min-px", cssVar: "--warzone-orbital-selected-model-min-px", min: 6, max: 120, step: 1, fallback: 18 },
];

const DEV_STARTUP_SCENE_CSS_FIELDS = [
    { key: "lon", cssVar: "--warzone-start-lon", min: -180, max: 180, step: 0.1, fallback: 40 },
    { key: "lat", cssVar: "--warzone-start-lat", min: -85, max: 85, step: 0.1, fallback: 26 },
    { key: "height", cssVar: "--warzone-start-height", min: 2000000, max: 15000000, step: 50000, fallback: 9200000 },
    { key: "pitch", cssVar: "--warzone-start-pitch", min: -89, max: -20, step: 1, fallback: -90 },
    { key: "rotation-speed", cssVar: "--warzone-startup-rotation-speed", min: 0.05, max: 2, step: 0.01, fallback: 0.4 },
    { key: "sat-scale", cssVar: "--warzone-mil-sat-scale", min: 10000, max: 500000, step: 1000, fallback: 200000 },
    { key: "sat-min-px", cssVar: "--warzone-mil-sat-min-px", min: 1, max: 120, step: 1, fallback: 20 },
    { key: "sat-max-scale", cssVar: "--warzone-mil-sat-max-scale", min: 10000, max: 600000, step: 1000, fallback: 320000 },
];
const DEV_STARTUP_SCENE_CONFIG_FIELDS = [
    { key: "rotation-multiplier", path: "startupRotationMultiplier", min: 0.1, max: 4, step: 0.01, fallback: 1 },
    { key: "sat-rotation-speed", path: "milSatsRotationSpeed", min: 0, max: 20, step: 0.1, fallback: 5 },
];

function buildDevOrbitalUiCssBlock() {
    const lines = [":root {"];
    DEV_ORBITAL_UI_NUMERIC_FIELDS.forEach((def) => {
        const value = document.getElementById(`wz-orbital-${def.key}-input`)?.value;
        lines.push(`    ${def.cssVar}: ${formatDevMapValue(value, def)};`);
    });
    lines.push("}");
    return lines.join("\n");
}

function initDevOrbitalUiTunerControls() {
    const root = document.documentElement;
    const tunerRoot = document.getElementById("wz-dev-orbital-ui-tuner");
    if (!tunerRoot || tunerRoot.dataset.bound === "1") return;
    tunerRoot.dataset.bound = "1";
    const output = document.getElementById("wz-orbital-css-output");
    const controls = new Map();

    const updateOutput = () => {
        if (queueDevTunerUpdate(updateOutput)) return;
        if (output) output.value = buildDevOrbitalUiCssBlock();
    };
    const refreshOrbitalLayer = () => {
        if (queueDevTunerUpdate(refreshOrbitalLayer)) return;
        window.refreshWarzoneMilSatsScale?.();
        window.__warzoneViewer?.scene?.requestRender?.();
    };
    const applyNumericValue = (def, nextValue, source = "") => {
        const entry = controls.get(def.key);
        if (!entry) return;
        const formatted = formatDevMapValue(nextValue, def);
        if (source !== "range") entry.range.value = formatted;
        if (source !== "input") entry.input.value = formatted;
        root.style.setProperty(def.cssVar, formatted);
        updateOutput();
        refreshOrbitalLayer();
    };
    const loadCurrentValues = () => {
        DEV_ORBITAL_UI_NUMERIC_FIELDS.forEach((def) => {
            applyNumericValue(def, getRootCssNumber(def.cssVar, def.fallback));
        });
        updateOutput();
    };

    DEV_ORBITAL_UI_NUMERIC_FIELDS.forEach((def) => {
        const range = document.getElementById(`wz-orbital-${def.key}-range`);
        const input = document.getElementById(`wz-orbital-${def.key}-input`);
        if (!range || !input) return;
        controls.set(def.key, { range, input });
        range.addEventListener("input", () => applyNumericValue(def, range.value, "range"));
        input.addEventListener("input", () => applyNumericValue(def, input.value, "input"));
        input.addEventListener("change", () => applyNumericValue(def, input.value, "input"));
    });
    document.getElementById("wz-orbital-preview-refresh")?.addEventListener("click", () => {
        refreshOrbitalLayer();
        devLog("Orbital layer refresh triggered");
    });
    document.getElementById("wz-orbital-load-current")?.addEventListener("click", () => {
        loadCurrentValues();
        devLog("Loaded current orbital CSS values");
    });
    document.getElementById("wz-orbital-copy-css")?.addEventListener("click", async (event) => {
        const ok = await copyTextToClipboard(output?.value || buildDevOrbitalUiCssBlock());
        showCopyButtonFeedback(event.currentTarget, ok);
        devLog(ok ? "Copied orbital :root block" : "Copy blocked; select and copy manually");
    });
    loadCurrentValues();
}

function buildDevStartupSceneBlock(prefix = "wz-startup") {
    const lines = [":root {"];
    DEV_STARTUP_SCENE_CSS_FIELDS.forEach((def) => {
        const value = document.getElementById(`${prefix}-${def.key}-input`)?.value;
        lines.push(`    ${def.cssVar}: ${formatDevMapValue(value, def)};`);
    });
    lines.push("}");
    lines.push("");
    DEV_STARTUP_SCENE_CONFIG_FIELDS.forEach((def) => {
        const value = document.getElementById(`${prefix}-${def.key}-input`)?.value;
        lines.push(`${def.path}: ${formatDevMapValue(value, def)},`);
    });
    return lines.join("\n");
}

function applyStartupSceneCamera() {
    const viewer = window.__warzoneViewer;
    if (!viewer?.camera) return;
    const lon = getRootCssNumber("--warzone-start-lon", 40);
    const lat = getRootCssNumber("--warzone-start-lat", 26);
    const height = getRootCssNumber("--warzone-start-height", 9200000);
    const pitch = getRootCssNumber("--warzone-start-pitch", -90);
    const heading = getRootCssNumber("--warzone-start-heading", 0);
    const roll = getRootCssNumber("--warzone-start-roll", 0);
    viewer.camera.setView({
        destination: Cesium.Cartesian3.fromDegrees(lon, lat, height),
        orientation: {
            heading: Cesium.Math.toRadians(heading),
            pitch: Cesium.Math.toRadians(pitch),
            roll: Cesium.Math.toRadians(roll),
        },
    });
    viewer.scene?.requestRender?.();
}

function refreshStartupScenePreview() {
    const viewer = window.__warzoneViewer;
    if (viewer?.__warzoneStartupRotation) {
        const base = getRootCssNumber("--warzone-startup-rotation-speed", 0.4);
        const multiplier = Math.max(0.1, Math.min(Number(window.__stratopsConfig?.startupRotationMultiplier || 1), 4));
        viewer.__warzoneStartupRotation.speedDeg = Math.max(0.01, Math.min(base * multiplier, 0.5));
    }
    window.refreshWarzoneMilSatsScale?.();
    applyStartupSceneCamera();
}

function initStartupSceneTunerControls({
    tunerId,
    prefix = "wz-startup",
    outputId = "wz-startup-scene-output",
    applyButtonId = "wz-startup-scene-apply",
    loadButtonId = "wz-startup-scene-load-current",
    copyButtonId = "wz-startup-scene-copy",
    revealWhenBound = false,
} = {}) {
    const root = document.documentElement;
    const tunerRoot = document.getElementById(tunerId);
    if (!tunerRoot || tunerRoot.dataset.bound === "1") return;
    tunerRoot.dataset.bound = "1";
    const output = document.getElementById(outputId);
    const controls = new Map();

    const updateOutput = () => {
        if (queueDevTunerUpdate(updateOutput)) return;
        if (output) output.value = buildDevStartupSceneBlock(prefix);
    };
    const applyCssValue = (def, nextValue, source = "", preview = true) => {
        const entry = controls.get(def.key);
        if (!entry) return;
        const formatted = formatDevMapValue(nextValue, def);
        if (source !== "range") entry.range.value = formatted;
        if (source !== "input") entry.input.value = formatted;
        root.style.setProperty(def.cssVar, formatted);
        updateOutput();
        if (preview) refreshStartupScenePreview();
    };
    const applyConfigValue = (def, nextValue, source = "", preview = true) => {
        const entry = controls.get(def.key);
        if (!entry) return;
        const formatted = formatDevMapValue(nextValue, def);
        if (source !== "range") entry.range.value = formatted;
        if (source !== "input") entry.input.value = formatted;
        window.__stratopsConfig = window.__stratopsConfig || {};
        window.__stratopsConfig[def.path] = Number(formatted);
        updateOutput();
        if (preview) refreshStartupScenePreview();
    };
    const loadCurrentValues = (preview = true) => {
        DEV_STARTUP_SCENE_CSS_FIELDS.forEach((def) => {
            applyCssValue(def, getRootCssNumber(def.cssVar, def.fallback), "", preview);
        });
        DEV_STARTUP_SCENE_CONFIG_FIELDS.forEach((def) => {
            const current = Number(window.__stratopsConfig?.[def.path]);
            applyConfigValue(def, Number.isFinite(current) ? current : def.fallback, "", preview);
        });
        updateOutput();
    };

    DEV_STARTUP_SCENE_CSS_FIELDS.forEach((def) => {
        const range = document.getElementById(`${prefix}-${def.key}-range`);
        const input = document.getElementById(`${prefix}-${def.key}-input`);
        if (!range || !input) return;
        controls.set(def.key, { range, input });
        range.addEventListener("input", () => applyCssValue(def, range.value, "range"));
        input.addEventListener("input", () => applyCssValue(def, input.value, "input"));
        input.addEventListener("change", () => applyCssValue(def, input.value, "input"));
    });
    DEV_STARTUP_SCENE_CONFIG_FIELDS.forEach((def) => {
        const range = document.getElementById(`${prefix}-${def.key}-range`);
        const input = document.getElementById(`${prefix}-${def.key}-input`);
        if (!range || !input) return;
        controls.set(def.key, { range, input });
        range.addEventListener("input", () => applyConfigValue(def, range.value, "range"));
        input.addEventListener("input", () => applyConfigValue(def, input.value, "input"));
        input.addEventListener("change", () => applyConfigValue(def, input.value, "input"));
    });
    document.getElementById(applyButtonId)?.addEventListener("click", () => {
        refreshStartupScenePreview();
        devLog("Applied startup scene tuner values");
    });
    document.getElementById(loadButtonId)?.addEventListener("click", () => {
        loadCurrentValues();
        devLog("Loaded current startup scene values");
    });
    document.getElementById(copyButtonId)?.addEventListener("click", async (event) => {
        const ok = await copyTextToClipboard(output?.value || buildDevStartupSceneBlock(prefix));
        showCopyButtonFeedback(event.currentTarget, ok);
        devLog(ok ? "Copied startup scene values" : "Copy blocked; select and copy manually");
    });
    loadCurrentValues(false);
    if (revealWhenBound) {
        tunerRoot.closest("#wz-intro-startup-tuner-slot")?.removeAttribute("hidden");
    }
}

function initDevStartupSceneTunerControls() {
    initStartupSceneTunerControls({
        tunerId: "wz-dev-startup-scene-tuner",
        prefix: "wz-startup",
        outputId: "wz-startup-scene-output",
        applyButtonId: "wz-startup-scene-apply",
        loadButtonId: "wz-startup-scene-load-current",
        copyButtonId: "wz-startup-scene-copy",
    });
}

function initIntroStartupSceneTunerControls() {
    initStartupSceneTunerControls({
        tunerId: "wz-intro-startup-scene-tuner",
        prefix: "wz-intro-startup",
        outputId: "wz-intro-startup-scene-output",
        applyButtonId: "wz-intro-startup-scene-apply",
        loadButtonId: "wz-intro-startup-scene-load-current",
        copyButtonId: "wz-intro-startup-scene-copy",
        revealWhenBound: true,
    });
}

const DEV_LIVE_AIRCRAFT_LABEL_FIELDS = [
    { key: "label-max-chars", label: "Label max chars/line", cssVar: "--warzone-live-label-max-chars", min: 8, max: 80, step: 1, fallback: 24 },
    { key: "label-align", label: "Label align", cssVar: "--warzone-live-label-align", fallback: "left", type: "select", options: ["left", "center", "right"] },
    { key: "label-uppercase", label: "Uppercase label", cssVar: "--warzone-live-label-uppercase", min: 0, max: 1, step: 1, fallback: 1, type: "toggle" },
    { key: "focus-label-offset-x", label: "Focus label offset X", cssVar: "--warzone-live-focus-label-offset-x", min: -500, max: 500, step: 1, fallback: 0 },
    { key: "focus-label-offset-y", label: "Focus label offset Y", cssVar: "--warzone-live-focus-label-offset-y", min: -500, max: 500, step: 1, fallback: 0 },
    { key: "focus-label-offset-z", label: "Focus label offset Z", cssVar: "--warzone-live-focus-label-offset-z", min: -500, max: 500, step: 1, fallback: 0 },
    { key: "focus-label-screen-x", label: "Screen offset X", cssVar: "--warzone-live-focus-label-screen-offset-x", min: -240, max: 240, step: 1, fallback: 0 },
    { key: "focus-label-screen-y", label: "Screen offset Y", cssVar: "--warzone-live-focus-label-screen-offset-y", min: -240, max: 240, step: 1, fallback: 0 },
];
const DEV_LIVE_AIRCRAFT_SIZE_FIELDS = [
    { key: "aircraft-render-default", label: "Default render mode", cssVar: "--warzone-live-aircraft-render-mode-default", fallback: "img", type: "select", options: ["img", "glb", "char", "auto"] },
    { key: "aircraft-render-focused", label: "Focused render mode", cssVar: "--warzone-live-aircraft-render-mode-focused", fallback: "glb", type: "select", options: ["glb", "img", "char", "auto"] },
    { key: "aircraft-base-scale", label: "Base model scale", cssVar: "--warzone-live-aircraft-model-scale", min: 0.05, max: 20, step: 0.05, fallback: 1 },
    { key: "aircraft-airborne-scale", label: "Airborne scale", cssVar: "--warzone-live-aircraft-model-airborne-scale", min: 0.05, max: 20, step: 0.05, fallback: 1 },
    { key: "aircraft-ground-scale", label: "Ground/parked scale", cssVar: "--warzone-live-aircraft-model-ground-scale", min: 0.05, max: 20, step: 0.05, fallback: 0.8 },
    { key: "aircraft-zoom-in-scale", label: "Zoom-in scale", cssVar: "--warzone-live-aircraft-model-scale-zoom-in", min: 0.05, max: 20, step: 0.05, fallback: 1 },
    { key: "aircraft-zoom-out-scale", label: "Zoom-out scale", cssVar: "--warzone-live-aircraft-model-scale-zoom-out", min: 0.05, max: 20, step: 0.05, fallback: 1 },
    { key: "aircraft-focused-max-zoom-size", label: "Focused max zoom size", cssVar: "--warzone-live-aircraft-model-focused-size-max-zoom", min: 1, max: 600, step: 1, fallback: 170 },
    { key: "aircraft-focused-size", label: "Focused size", cssVar: "--warzone-live-aircraft-model-focused-size", min: 1, max: 600, step: 1, fallback: 155 },
    { key: "aircraft-focused-zoom-out-size", label: "Focused zoom-out size", cssVar: "--warzone-live-aircraft-model-focused-size-zoom-out", min: 1, max: 600, step: 1, fallback: 60 },
    { key: "aircraft-min-pixel", label: "Model min pixel size", cssVar: "--warzone-live-aircraft-model-min-pixel-size", min: 0, max: 600, step: 1, fallback: 110 },
    { key: "aircraft-max-scale", label: "Model max scale", cssVar: "--warzone-live-aircraft-model-max-scale", min: 1, max: 5000, step: 1, fallback: 2440 },
    { key: "aircraft-alpha", label: "Model alpha", cssVar: "--warzone-live-aircraft-model-alpha", min: 0, max: 1, step: 0.01, fallback: 1 },
    { key: "aircraft-whiteness", label: "Model whiteness", cssVar: "--warzone-live-aircraft-model-whiteness", min: 0, max: 1, step: 0.01, fallback: 0.18 },
    { key: "aircraft-focused-whiteness", label: "Focused whiteness", cssVar: "--warzone-live-aircraft-model-focused-whiteness", min: 0, max: 1, step: 0.01, fallback: 0.08 },
    { key: "aircraft-bank-factor", label: "Turn bank factor", cssVar: "--warzone-live-aircraft-model-bank-factor", min: -4, max: 4, step: 0.05, fallback: -1.2 },
    { key: "aircraft-bank-max", label: "Max bank degrees", cssVar: "--warzone-live-aircraft-model-bank-max-deg", min: 0, max: 75, step: 1, fallback: 18 },
    { key: "aircraft-preview-roll", label: "Preview tilt degrees", cssVar: "--warzone-live-aircraft-model-preview-roll", min: -75, max: 75, step: 1, fallback: 0 },
];
const DEV_LIVE_AIRCRAFT_FOCUS_FIELDS = [
    { key: "focus-camera-range", label: "Focus camera distance", cssVar: "--warzone-live-aircraft-focus-camera-range", min: 6000, max: 320000, step: 500, fallback: 18000, focusCamera: "range" },
    { key: "focus-camera-pitch", label: "Initial focus pitch (aircraft / naval)", cssVar: "--warzone-live-focus-entry-pitch", min: -89, max: -8, step: 1, fallback: -60 },
    { key: "focus-zoom-range", label: "Focus zoom range", cssVar: "--warzone-live-aircraft-focus-zoom-range", min: 0, max: 300000, step: 1000, fallback: 22000, focusCamera: "bounds" },
    { key: "focus-wheel-step", label: "Wheel zoom step", cssVar: "--warzone-live-aircraft-focus-wheel-zoom-step", min: 500, max: 50000, step: 500, fallback: 2500 },
    { key: "focus-anim-min", label: "Min animation ms", cssVar: "--warzone-live-aircraft-focus-anim-min-ms", min: 0, max: 10000, step: 100, fallback: 900 },
    { key: "focus-anim-max", label: "Max animation ms", cssVar: "--warzone-live-aircraft-focus-anim-max-ms", min: 0, max: 20000, step: 100, fallback: 15000 },
    { key: "focus-anim-cadence", label: "Animation cadence factor", cssVar: "--warzone-live-aircraft-focus-anim-cadence-factor", min: 0.2, max: 1.5, step: 0.01, fallback: 1.04 },
    { key: "focus-visible-radius", label: "Focus visible radius", cssVar: "--warzone-live-aircraft-focus-visible-radius", min: 0, max: 500000, step: 1000, fallback: 5000 },
];
const DEV_LIVE_NAVAL_MODEL_FIELDS = [
    { key: "naval-render-default", label: "Default render mode", cssVar: "--warzone-live-naval-render-mode-default", fallback: "img", type: "select", options: ["img", "glb", "char"] },
    { key: "naval-render-focused", label: "Focused render mode", cssVar: "--warzone-live-naval-render-mode-focused", fallback: "glb", type: "select", options: ["glb", "img", "char"] },
    { key: "naval-auto-enabled", label: "Auto GLB near camera", cssVar: "--warzone-live-naval-model-auto-enabled", min: 0, max: 1, step: 1, fallback: 1, type: "toggle" },
    { key: "naval-icon-width", label: "Naval icon width", cssVar: "--warzone-live-naval-icon-width-px", min: 24, max: 180, step: 1, fallback: 66 },
    { key: "naval-icon-height", label: "Naval icon height", cssVar: "--warzone-live-naval-icon-height-px", min: 12, max: 90, step: 1, fallback: 26 },
    { key: "naval-focus-range", label: "Naval focus distance", cssVar: "--warzone-live-naval-focus-camera-range", min: 200, max: 200000, step: 50, fallback: 650 },
    { key: "naval-scale", label: "Naval model scale", cssVar: "--warzone-live-naval-model-scale", min: 1, max: 1000, step: 1, fallback: 35 },
    { key: "naval-min-pixel", label: "Naval min pixel size", cssVar: "--warzone-live-naval-model-min-pixel-size", min: 0, max: 600, step: 1, fallback: 64 },
    { key: "naval-max-scale", label: "Naval max scale", cssVar: "--warzone-live-naval-model-max-scale", min: 1, max: 4000, step: 1, fallback: 160 },
    { key: "naval-max-active", label: "Max active GLBs", cssVar: "--warzone-live-naval-model-max-active", min: 1, max: 48, step: 1, fallback: 6 },
    { key: "naval-auto-radius", label: "Auto GLB radius meters", cssVar: "--warzone-live-naval-model-auto-radius", min: 0, max: 500000, step: 1000, fallback: 200000 },
    { key: "naval-max-zoom-height", label: "Auto GLB max camera height", cssVar: "--warzone-live-naval-model-max-zoom-height", min: 0, max: 1000000, step: 1000, fallback: 320000 },
    { key: "naval-heading-offset", label: "Heading offset degrees", cssVar: "--warzone-live-naval-model-heading-offset-default", min: -360, max: 360, step: 1, fallback: 180 },
];
const DEV_LIVE_NAVAL_LABEL_FIELDS = [
    { key: "naval-label-scale", label: "Naval label scale", cssVar: "--warzone-live-naval-label-scale", min: 0.1, max: 3, step: 0.05, fallback: 0.42 },
    { key: "naval-label-offset-y", label: "Naval label offset Y", cssVar: "--warzone-live-naval-label-offset-y", min: -200, max: 200, step: 1, fallback: -26 },
    { key: "naval-label-max-chars", label: "Naval max chars/line", cssVar: "--warzone-live-naval-label-max-chars", min: 8, max: 80, step: 1, fallback: 24 },
    { key: "naval-label-align", label: "Naval label align", cssVar: "--warzone-live-naval-label-align", fallback: "center", type: "select", options: ["left", "center", "right"] },
    { key: "naval-label-uppercase", label: "Uppercase naval label", cssVar: "--warzone-live-naval-label-uppercase", min: 0, max: 1, step: 1, fallback: 1, type: "toggle" },
];
const DEV_LIVE_RENDER_QUALITY_FIELDS = [
    {
        key: "renderer-pixel-ratio",
        label: "Renderer pixel ratio",
        cssVar: "--warzone-focus-resolution-scale",
        aliasVars: ["--warzone-resolution-scale", "--warzone-close-resolution-scale"],
        min: 0.5,
        max: 1.5,
        step: 0.01,
        fallback: 1
    },
    { key: "antialias", label: "Antialias", cssVar: "--warzone-fxaa-enabled", min: 0, max: 1, step: 1, fallback: 1, type: "toggle" },
];
const DEV_LIVE_SHARED_GLB_FIELDS = [
    { key: "shadow-enabled", label: "Shadow enable", cssVar: "--warzone-live-glb-shadow-enabled", min: 0, max: 1, step: 1, fallback: 0, type: "toggle" },
    { key: "shadow-quality", label: "Shadow quality", cssVar: "--warzone-live-glb-shadow-quality", min: 256, max: 4096, step: 256, fallback: 256 },
    { key: "ambient-light", label: "Ambient light intensity", cssVar: "--warzone-live-glb-ambient-light-intensity", min: 0, max: 1, step: 0.01, fallback: 0.85 },
    { key: "directional-light", label: "Directional light intensity", cssVar: "--warzone-live-glb-directional-light-intensity", min: 0, max: 4, step: 0.01, fallback: 2.2 },
    { key: "environment", label: "Environment intensity", cssVar: "--warzone-live-glb-environment-intensity", min: 0, max: 1, step: 0.01, fallback: 0.7 },
    { key: "roughness", label: "Material roughness", cssVar: "--warzone-live-glb-material-roughness", min: 0, max: 1, step: 0.01, fallback: 0.45 },
    { key: "metalness", label: "Material metalness", cssVar: "--warzone-live-glb-material-metalness", min: 0, max: 1, step: 0.01, fallback: 0.1 },
    { key: "anisotropy", label: "Texture anisotropy", cssVar: "--warzone-live-glb-texture-anisotropy", min: 1, max: 16, step: 1, fallback: 1 },
    { key: "exposure", label: "Tone mapping exposure", cssVar: "--warzone-live-glb-tone-mapping-exposure", min: 0.2, max: 2, step: 0.01, fallback: 1.05 },
    { key: "lod-distance", label: "LOD distance", cssVar: "--warzone-live-glb-lod-distance", min: 0, max: 64, step: 1, fallback: 1 },
];
const DEV_LIVE_ASSET_FIELDS = [
    ...DEV_LIVE_AIRCRAFT_SIZE_FIELDS,
    ...DEV_LIVE_AIRCRAFT_FOCUS_FIELDS,
    ...DEV_LIVE_AIRCRAFT_LABEL_FIELDS,
    ...DEV_LIVE_NAVAL_MODEL_FIELDS,
    ...DEV_LIVE_NAVAL_LABEL_FIELDS,
    ...DEV_LIVE_RENDER_QUALITY_FIELDS,
    ...DEV_LIVE_SHARED_GLB_FIELDS,
];
const DEV_LIVE_ASSET_FIELD_GROUPS = [
    { title: "Aircraft size / render", fields: DEV_LIVE_AIRCRAFT_SIZE_FIELDS },
    { title: "Aircraft focus camera", fields: DEV_LIVE_AIRCRAFT_FOCUS_FIELDS },
    { title: "Aircraft label", fields: DEV_LIVE_AIRCRAFT_LABEL_FIELDS },
    { title: "Naval model / focus", fields: DEV_LIVE_NAVAL_MODEL_FIELDS },
    { title: "Naval label", fields: DEV_LIVE_NAVAL_LABEL_FIELDS },
    { title: "Shared GLB lighting / material", fields: DEV_LIVE_SHARED_GLB_FIELDS },
    { title: "Scene quality", fields: DEV_LIVE_RENDER_QUALITY_FIELDS },
];
let __devLiveAssetRefreshRaf = 0;
const DEV_STATIC_TUNER_AIRCRAFT_KEY = "dev-live-tuner-aircraft";
const DEV_STATIC_TUNER_NAVAL_KEY = "dev-live-tuner-naval";
const DEV_STATIC_TUNER_CENTER = Object.freeze({ lat: 25.118, lon: 55.132 });
let __devStaticTunerEnabled = false;
let __devStaticTunerSelected = "aircraft";
let __devStaticTunerHandler = null;
let __devStaticTunerMarkerIds = [];

function getDevStaticTunerAircraftTrack() {
    return {
        track_key: DEV_STATIC_TUNER_AIRCRAFT_KEY,
        title: "USAF F-35 Lightning",
        name: "USAF F-35 Lightning",
        callsign: "USAF35",
        country: "United States",
        operator: "USAF",
        subcategory: "fighter",
        model_code: "ff-1",
        asset_suffix: "ff-1",
        lat: DEV_STATIC_TUNER_CENTER.lat + 0.018,
        lon: DEV_STATIC_TUNER_CENTER.lon - 0.018,
        altitude_ft: 12000,
        speed_kts: 0,
        heading_deg: 62,
        active: true,
        timestamp: Date.now(),
        metadata: {
            model_name: "F-35 Lightning",
            model_code: "ff-1",
            asset_suffix: "ff-1",
            type_code: "F35",
            country: "United States",
            operator: "USAF",
        },
    };
}
function getDevStaticTunerNavalEvent() {
    return {
        id: DEV_STATIC_TUNER_NAVAL_KEY,
        source_key: DEV_STATIC_TUNER_NAVAL_KEY,
        dedupe_key: DEV_STATIC_TUNER_NAVAL_KEY,
        source_name: "AIS DEV TUNER",
        category: "military",
        subcategory: "carrier",
        title: "USS CVN-78 Gerald Ford Carrier",
        lat: DEV_STATIC_TUNER_CENTER.lat - 0.018,
        lon: DEV_STATIC_TUNER_CENTER.lon + 0.018,
        heading_deg: 310,
        speed_kts: 0,
        metadata: {
            vessel_name: "USS CVN-78 Gerald Ford Carrier",
            vessel_class: "Gerald R. Ford",
            model_code: "ac-us-1",
            mmsi: "DEV-CVN78",
            country: "United States",
            operator: "US Navy",
            ship_type: "carrier",
        },
    };
}
function addDevStaticTunerMarker(viewer, id, lat, lon, alt = 0) {
    const marker = viewer.entities.add({
        id,
        position: Cesium.Cartesian3.fromDegrees(lon, lat, alt),
        point: {
            pixelSize: 12,
            color: Cesium.Color.RED.withAlpha(0.95),
            outlineColor: Cesium.Color.WHITE.withAlpha(0.85),
            outlineWidth: 2,
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        label: {
            text: "X",
            font: "700 28px sans-serif",
            fillColor: Cesium.Color.RED.withAlpha(0.95),
            outlineColor: Cesium.Color.BLACK.withAlpha(0.8),
            outlineWidth: 2,
            style: Cesium.LabelStyle.FILL_AND_OUTLINE,
            pixelOffset: new Cesium.Cartesian2(0, 42),
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
    });
    marker.__wzDevStaticTunerMarker = true;
    __devStaticTunerMarkerIds.push(id);
    return marker;
}
function hasDevStaticTunerAssets(viewer = window.__warzoneViewer) {
    if (!viewer) return false;
    return Boolean(
        viewer.entities.getById(`track-${DEV_STATIC_TUNER_AIRCRAFT_KEY}`) ||
        viewer.entities.getById(`naval-${DEV_STATIC_TUNER_NAVAL_KEY}`) ||
        viewer.entities.getById("wz-live-tuner-aircraft-x") ||
        viewer.entities.getById("wz-live-tuner-naval-x")
    );
}
function clearDevStaticTunerMarkers(viewer = window.__warzoneViewer) {
    if (!viewer) return;
    __devStaticTunerMarkerIds.forEach((id) => {
        const entity = viewer.entities.getById(id);
        if (entity) viewer.entities.remove(entity);
    });
    __devStaticTunerMarkerIds = [];
}
function focusDevStaticTunerCamera(target = __devStaticTunerSelected) {
    const viewer = window.__warzoneViewer;
    if (!viewer?.camera) return;
    if (!hasDevStaticTunerAssets(viewer)) {
        spawnDevStaticTunerAssets({ focus: false });
    }
    const aircraft = getDevStaticTunerAircraftTrack();
    const naval = getDevStaticTunerNavalEvent();
    const selected = target === "naval"
        ? { lat: naval.lat, lon: naval.lon, height: 42000 }
        : { lat: aircraft.lat, lon: aircraft.lon, height: 62000 };
    viewer.camera.flyTo({
        destination: Cesium.Cartesian3.fromDegrees(selected.lon, selected.lat, selected.height),
        orientation: {
            heading: Cesium.Math.toRadians(18),
            pitch: Cesium.Math.toRadians(getRootCssNumber("--warzone-live-aircraft-focus-camera-pitch", -58)),
            roll: 0,
        },
        duration: 0.8,
    });
}
function setDevStaticTunerSelection(next = "aircraft") {
    __devStaticTunerSelected = next === "naval" ? "naval" : "aircraft";
    document.querySelectorAll("[data-live-tuner-active]").forEach((el) => {
        el.classList.toggle("is-active", el.dataset.liveTunerActive === __devStaticTunerSelected);
    });
    const select = document.getElementById("wz-live-tuner-active-asset");
    if (select) select.value = __devStaticTunerSelected;
    syncDevStaticTunerSelectedControls();
    refreshLiveAssetVisualsNow();
}
function syncDevStaticTunerSelectedControls(section = document.getElementById("wz-dev-section-select")?.value || "") {
    const activeSection = section === "aircraft" ? "live-aircraft" :
        section === "naval" ? "live-naval" : section === "environment" ? "live-glb" : section;
    document.querySelectorAll("[data-live-tuner-selected]").forEach((el) => {
        if (!activeSection) {
            el.hidden = false;
            return;
        }
        const scope = el.getAttribute("data-live-tuner-selected");
        const sections = String(el.getAttribute("data-wz-dev-subsection") || "").split(/\s+/).filter(Boolean);
        const sectionHidden = !sections.includes(activeSection);
        const selectionHidden = activeSection === "live-asset-tuner" && scope !== __devStaticTunerSelected;
        el.hidden = sectionHidden || selectionHidden;
    });
}
function bindDevStaticTunerPicking(viewer) {
    if (!viewer?.scene?.canvas || __devStaticTunerHandler) return;
    __devStaticTunerHandler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
    __devStaticTunerHandler.setInputAction((movement) => {
        const picked = viewer.scene.pick(movement.position);
        const id = picked?.id?.id || picked?.id || picked?.primitive?.id?.id || "";
        const rawId = typeof id === "string" ? id : String(id?.id || "");
        if (rawId === `track-${DEV_STATIC_TUNER_AIRCRAFT_KEY}`) {
            setDevStaticTunerSelection("aircraft");
            focusDevStaticTunerCamera("aircraft");
        } else if (rawId === `naval-${DEV_STATIC_TUNER_NAVAL_KEY}`) {
            setDevStaticTunerSelection("naval");
            focusDevStaticTunerCamera("naval");
        }
    }, Cesium.ScreenSpaceEventType.LEFT_CLICK);
}
function spawnDevStaticTunerAssets(options = {}) {
    const viewer = window.__warzoneViewer;
    if (!viewer) {
        devLog("Live Asset Tuner waiting for Cesium viewer");
        return false;
    }
    ["dev-track-circle-right", "dev-track-circle-left", "dev-track-turns", "dev-track-fighter-1"].forEach((key) => {
        stopDevTrackSimulation(key);
    });
    clearDevStaticTunerMarkers(viewer);
    const aircraft = getDevStaticTunerAircraftTrack();
    const naval = getDevStaticTunerNavalEvent();
    upsertLiveTrack(aircraft);
    upsertNavalVessel(naval);
    addDevStaticTunerMarker(viewer, "wz-live-tuner-aircraft-x", aircraft.lat, aircraft.lon, 4200);
    addDevStaticTunerMarker(viewer, "wz-live-tuner-naval-x", naval.lat, naval.lon, 0);
    bindDevStaticTunerPicking(viewer);
    __devStaticTunerEnabled = true;
    document.documentElement.style.setProperty("--warzone-live-asset-tuner-preview-enabled", "1");
    setDevStaticTunerSelection(__devStaticTunerSelected);
    viewer.scene?.requestRender?.();
    if (options.focus !== false) {
        focusDevStaticTunerCamera(__devStaticTunerSelected);
    }
    devLog("Live Asset Tuner spawned static aircraft/naval previews");
    return true;
}
function clearDevStaticTunerAssets() {
    const viewer = window.__warzoneViewer;
    if (__devStaticTunerHandler) {
        __devStaticTunerHandler.destroy();
        __devStaticTunerHandler = null;
    }
    clearLiveTrack(DEV_STATIC_TUNER_AIRCRAFT_KEY);
    clearNavalVessel(DEV_STATIC_TUNER_NAVAL_KEY);
    clearDevStaticTunerMarkers(viewer);
    __devStaticTunerEnabled = false;
    document.documentElement.style.setProperty("--warzone-live-asset-tuner-preview-enabled", "0");
    devLog("Live Asset Tuner previews cleared");
}

function buildDevLiveAssetTunerMarkup() {
    const buildRow = (def) => {
        if (def.type === "select") {
            const options = (def.options || []).map((option) => `<option value="${option}">${option}</option>`).join("");
            return `<label class="wz-dev-map-row" data-live-asset-row="${def.key}">
                        <span>${def.label}</span>
                        <select id="wz-live-asset-${def.key}-range" class="wz-dev-select">${options}</select>
                        <select id="wz-live-asset-${def.key}-input" class="wz-dev-select">${options}</select>
                    </label>`;
        }
        const inputType = def.type === "toggle" ? "checkbox" : "number";
        const rangeType = def.type === "toggle" ? "checkbox" : "range";
        const rangeAttrs = def.type === "toggle"
            ? ""
            : ` min="${def.min}" max="${def.max}" step="${def.step}"`;
        const inputAttrs = def.type === "toggle"
            ? ""
            : ` min="${def.min}" max="${def.max}" step="${def.step}"`;
        return `<label class="wz-dev-map-row" data-live-asset-row="${def.key}">
                    <span>${def.label}</span>
                    <input id="wz-live-asset-${def.key}-range" type="${rangeType}"${rangeAttrs}>
                    <input id="wz-live-asset-${def.key}-input" class="wz-dev-input wz-dev-map-value" type="${inputType}"${inputAttrs}>
                </label>`;
    };
    return `<div class="wz-dev-label">LIVE ASSET TUNER</div>
            <div class="wz-dev-map-tuner" id="wz-dev-live-asset-tuner">
                <div class="wz-dev-live-tuner-static" data-wz-dev-subsection="live-asset-tuner">
                    <div class="wz-dev-map-actions">
                        <button id="wz-live-tuner-spawn" type="button" class="wz-dev-action wz-dev-action--fire">Spawn Static Assets</button>
                        <button id="wz-live-tuner-clear" type="button" class="wz-dev-action">Clear Static Assets</button>
                        <button id="wz-live-tuner-focus" type="button" class="wz-dev-action">Focus Selected</button>
                    </div>
                    <label class="wz-dev-field wz-dev-field--full">
                        <span>Preview asset when no live focus</span>
                        <select id="wz-live-tuner-active-asset" class="wz-dev-select">
                            <option value="aircraft">Aircraft preview - F-35</option>
                            <option value="naval">Naval - USS CVN-78 Gerald Ford Carrier</option>
                        </select>
                    </label>
                </div>
                <div data-wz-dev-subsection="live-aircraft live-asset-tuner" data-live-tuner-selected="aircraft">
                    <div class="wz-dev-label">Aircraft Size / Render</div>
                    ${DEV_LIVE_AIRCRAFT_SIZE_FIELDS.map(buildRow).join("")}
                </div>
                <div data-wz-dev-subsection="live-aircraft live-asset-tuner" data-live-tuner-selected="aircraft">
                    <div class="wz-dev-label">Aircraft Focus Camera</div>
                    ${DEV_LIVE_AIRCRAFT_FOCUS_FIELDS.map(buildRow).join("")}
                </div>
                <div data-wz-dev-subsection="live-aircraft live-asset-tuner" data-live-tuner-selected="aircraft">
                    <div class="wz-dev-label">Aircraft Label</div>
                    ${DEV_LIVE_AIRCRAFT_LABEL_FIELDS.map(buildRow).join("")}
                </div>
                <div data-wz-dev-subsection="live-naval live-asset-tuner" data-live-tuner-selected="naval">
                    <div class="wz-dev-label">Naval Model / Focus</div>
                    ${DEV_LIVE_NAVAL_MODEL_FIELDS.map(buildRow).join("")}
                </div>
                <div data-wz-dev-subsection="live-naval live-asset-tuner" data-live-tuner-selected="naval">
                    <div class="wz-dev-label">Naval Label</div>
                    ${DEV_LIVE_NAVAL_LABEL_FIELDS.map(buildRow).join("")}
                </div>
                <div data-wz-dev-subsection="live-glb live-asset-tuner">
                    <div class="wz-dev-label">Shared GLB / Lighting</div>
                    ${DEV_LIVE_SHARED_GLB_FIELDS.map(buildRow).join("")}
                </div>
                <div data-wz-dev-subsection="live-glb live-asset-tuner">
                    <div class="wz-dev-label">Scene Quality</div>
                    ${DEV_LIVE_RENDER_QUALITY_FIELDS.map(buildRow).join("")}
                </div>
                <div class="wz-dev-map-actions">
                    <button id="wz-live-asset-refresh" type="button" class="wz-dev-action">Refresh Models</button>
                    <button id="wz-live-asset-load-current" type="button" class="wz-dev-action">Load Current</button>
                    <button id="wz-live-asset-copy-css" type="button" class="wz-dev-action wz-dev-action--fire">Copy :root Block</button>
                </div>
                <label class="wz-dev-field wz-dev-field--full">
                    <span>Copy to <code>root.css</code></span>
                    <textarea id="wz-live-asset-css-output" class="wz-dev-input wz-dev-map-output" rows="10" readonly></textarea>
                </label>
            </div>`;
}
function ensureDevLiveAssetTunerRoot() {
    let tunerRoot = document.getElementById("wz-dev-live-asset-tuner");
    if (tunerRoot) return tunerRoot;
    const mapTuner = document.getElementById("wz-dev-map-tuner");
    if (!mapTuner) return null;
    const wrapper = document.createElement("div");
    wrapper.className = "wz-dev-live-asset-block";
    wrapper.dataset.wzDevSection = "live-aircraft live-naval live-glb live-asset-tuner";
    wrapper.innerHTML = buildDevLiveAssetTunerMarkup();
    mapTuner.insertAdjacentElement("afterend", wrapper);
    tunerRoot = document.getElementById("wz-dev-live-asset-tuner");
    return tunerRoot;
}
function formatDevLiveAssetValue(value, def) {
    if (def.type === "select") {
        const normalized = String(value || def.fallback || "").trim().toLowerCase();
        return (def.options || []).includes(normalized) ? normalized : String(def.fallback || "");
    }
    if (def.type === "toggle") return Number(value) >= 0.5 ? "1" : "0";
    return formatDevMapValue(value, def);
}
function getDevLiveAssetFieldValue(def) {
    if (def.type === "select") return getRootCssText(def.cssVar, def.fallback);
    return getRootCssNumber(def.cssVar, def.fallback);
}
function buildLiveAssetRootCssBlock(values = {}) {
    const lines = [":root {"];
    DEV_LIVE_ASSET_FIELD_GROUPS.forEach((group, groupIndex) => {
        if (groupIndex > 0) lines.push("");
        lines.push(`    /* ${group.title} */`);
        group.fields.forEach((def) => {
            const value = values[def.key] ?? getDevLiveAssetFieldValue(def);
            const formatted = formatDevLiveAssetValue(value, def);
            lines.push(`    ${def.cssVar}: ${formatted};`);
            (def.aliasVars || []).forEach((aliasVar) => {
                lines.push(`    ${aliasVar}: ${formatted};`);
            });
        });
    });
    lines.push("}");
    return lines.join("\n");
}
function applyLiveAssetRendererQuality() {
    const viewer = window.__warzoneViewer;
    const scene = viewer?.scene;
    if (!viewer || !scene) return;
    const pixelRatio = clampDevMapValue(
        getRootCssNumber("--warzone-focus-resolution-scale", getRootCssNumber("--warzone-resolution-scale", 1)),
        { min: 0.5, max: 1.5, fallback: 1.08 }
    );
    viewer.resolutionScale = pixelRatio;
    if (scene.postProcessStages?.fxaa) {
        scene.postProcessStages.fxaa.enabled = getRootCssNumber("--warzone-fxaa-enabled", 1) >= 0.5;
    }
    if (scene.shadowMap) {
        const shadowEnabled = getRootCssNumber("--warzone-live-glb-shadow-enabled", 0) >= 0.5;
        scene.shadowMap.enabled = shadowEnabled;
        const shadowSize = Math.round(clampDevMapValue(
            getRootCssNumber("--warzone-live-glb-shadow-quality", 1024),
            { min: 256, max: 4096, fallback: 1024 }
        ));
        if ("size" in scene.shadowMap) scene.shadowMap.size = shadowSize;
    }
    const exposure = clampDevMapValue(
        getRootCssNumber("--warzone-live-glb-tone-mapping-exposure", 1),
        { min: 0.2, max: 2, fallback: 1 }
    );
    if ("exposure" in scene) scene.exposure = exposure;
}
function refreshLiveAssetVisualsNow() {
    if (__devLiveAssetRefreshRaf) {
        cancelAnimationFrame(__devLiveAssetRefreshRaf);
        __devLiveAssetRefreshRaf = 0;
    }
    applyLiveAssetRendererQuality();
    const aircraftSelection = getLiveTrackSelection?.();
    if (String(aircraftSelection?.mode || "") === "focus" && aircraftSelection?.track_key) {
        refreshFocusedLiveTrackVisualStyles?.();
        window.__warzoneViewer?.scene?.requestRender?.();
        return;
    } else {
        refreshLiveTrackVisualStyles?.();
    }
    refreshNavalVisualStyles?.();
    window.__warzoneViewer?.scene?.requestRender?.();
}
function requestLiveAssetVisualRefresh() {
    if (__devLiveAssetRefreshRaf) return;
    __devLiveAssetRefreshRaf = requestAnimationFrame(() => {
        __devLiveAssetRefreshRaf = 0;
        refreshLiveAssetVisualsNow();
    });
}
function initLiveAssetTunerControls() {
    const root = document.documentElement;
    const tunerRoot = ensureDevLiveAssetTunerRoot();
    if (!tunerRoot || tunerRoot.dataset.bound === "1") return;
    tunerRoot.dataset.bound = "1";

    const output = document.getElementById("wz-live-asset-css-output");
    const refreshBtn = document.getElementById("wz-live-asset-refresh");
    const loadCurrentBtn = document.getElementById("wz-live-asset-load-current");
    const copyBtn = document.getElementById("wz-live-asset-copy-css");
    const spawnBtn = document.getElementById("wz-live-tuner-spawn");
    const clearBtn = document.getElementById("wz-live-tuner-clear");
    const focusBtn = document.getElementById("wz-live-tuner-focus");
    const activeSelect = document.getElementById("wz-live-tuner-active-asset");
    const controls = new Map();

    const updateOutput = () => {
        if (queueDevTunerUpdate(updateOutput)) return;
        if (!output) return;
        const values = {};
        DEV_LIVE_ASSET_FIELDS.forEach((def) => {
            const entry = controls.get(def.key);
            if (!entry) return;
            values[def.key] = def.type === "select"
                ? entry.input.value
                : def.type === "toggle"
                ? (entry.input.checked ? 1 : 0)
                : Number(entry.input.value);
        });
        output.value = buildLiveAssetRootCssBlock(values);
    };
    const applyControlValue = (def, nextValue, source = "") => {
        const entry = controls.get(def.key);
        if (!entry) return;
        if (def.type === "select") {
            const formattedSelect = formatDevLiveAssetValue(nextValue, def);
            if (source !== "range") entry.range.value = formattedSelect;
            if (source !== "input") entry.input.value = formattedSelect;
            root.style.setProperty(def.cssVar, formattedSelect);
            updateOutput();
            requestLiveAssetVisualRefresh();
            return;
        }
        const numericValue = def.type === "toggle"
            ? (nextValue === true || nextValue === "1" || Number(nextValue) >= 0.5 ? 1 : 0)
            : clampDevMapValue(nextValue, def);
        const formatted = formatDevLiveAssetValue(numericValue, def);
        if (def.type === "toggle") {
            if (source !== "range") entry.range.checked = numericValue >= 0.5;
            if (source !== "input") entry.input.checked = numericValue >= 0.5;
        } else {
            if (source !== "range") entry.range.value = formatted;
            if (source !== "input") entry.input.value = formatted;
        }
        root.style.setProperty(def.cssVar, formatted);
        (def.aliasVars || []).forEach((aliasVar) => {
            root.style.setProperty(aliasVar, formatted);
        });
        if (def.focusCamera) {
            refreshLiveTrackFocusCamera?.({
                resetRange: def.focusCamera === "range",
            });
        }
        updateOutput();
        requestLiveAssetVisualRefresh();
    };
    const loadCurrentValues = () => {
        DEV_LIVE_ASSET_FIELDS.forEach((def) => {
            applyControlValue(def, getDevLiveAssetFieldValue(def));
        });
    };

    DEV_LIVE_ASSET_FIELDS.forEach((def) => {
        const range = document.getElementById(`wz-live-asset-${def.key}-range`);
        const input = document.getElementById(`wz-live-asset-${def.key}-input`);
        if (!range || !input) return;
        controls.set(def.key, { range, input });
        applyControlValue(def, getDevLiveAssetFieldValue(def));
        if (def.type === "toggle") {
            range.addEventListener("change", () => applyControlValue(def, range.checked ? 1 : 0, "range"));
            input.addEventListener("change", () => applyControlValue(def, input.checked ? 1 : 0, "input"));
        } else if (def.type === "select") {
            range.addEventListener("change", () => applyControlValue(def, range.value, "range"));
            input.addEventListener("change", () => applyControlValue(def, input.value, "input"));
        } else {
            range.addEventListener("input", () => applyControlValue(def, range.value, "range"));
            input.addEventListener("input", () => applyControlValue(def, input.value, "input"));
            input.addEventListener("change", () => applyControlValue(def, input.value, "input"));
        }
    });

    refreshBtn?.addEventListener("click", () => {
        refreshLiveAssetVisualsNow();
        devLog("Live asset visuals refreshed");
    });
    loadCurrentBtn?.addEventListener("click", () => {
        loadCurrentValues();
        devLog("Loaded current live asset CSS values");
    });
    copyBtn?.addEventListener("click", async () => {
        const text = output?.value || buildLiveAssetRootCssBlock();
        const ok = await copyTextToClipboard(text);
        showCopyButtonFeedback(copyBtn, ok);
        devLog(ok ? "Copied live asset :root block" : "Copy blocked; select and copy manually");
    });
    spawnBtn?.addEventListener("click", () => {
        spawnDevStaticTunerAssets();
    });
    clearBtn?.addEventListener("click", () => {
        clearDevStaticTunerAssets();
    });
    focusBtn?.addEventListener("click", () => {
        focusDevStaticTunerCamera(__devStaticTunerSelected);
    });
    activeSelect?.addEventListener("change", () => {
        setDevStaticTunerSelection(activeSelect.value);
        focusDevStaticTunerCamera(__devStaticTunerSelected);
    });

    updateOutput();
    refreshLiveAssetVisualsNow();
    setDevStaticTunerSelection(__devStaticTunerSelected);
}

const DEV_SATELLITE_OBSERVATION_ID = "dev-satellite-observation-preview";
const DEV_RADAR_FIXTURE = Object.freeze({
    id: "dev-radar-sweeper-preview",
    title: "DEV Air Defense Radar Preview",
    summary: "Developer-only radar sweeper fixture for visual inspection.",
    category: "military",
    subcategory: "air_defense",
    weapon_type: "sam_radar",
    severity: "high",
    location_label: "Viewport DEV Radar Preview",
    occurred_at: "2026-08-08T12:00:00Z",
    source_name: "DEV PANEL",
});
let __devSatelliteTriggerHighlightTimer = 0;
let __devRadarForcedVisible = false;

function getDevRadarFixture() {
    const placement = getDevEventPreviewPlacement();
    return {
        ...DEV_RADAR_FIXTURE,
        lat: placement.lat,
        lon: placement.lon,
    };
}

function getDevFixtureImageUrl() {
    const origin = String(window.location.origin || "");
    const base = origin && origin !== "null" ? origin : "http://localhost";
    return new URL("/assets/images/web/StratOps-Briefing-Background-2.jpg", base).href;
}

function getDevFixtureSourceUrl(kind = "event") {
    const origin = String(window.location.origin || "");
    const base = origin && origin !== "null" ? origin : "http://localhost";
    return new URL(`/dev-fixtures/${kind}`, base).href;
}

function getDevSatelliteObservationDetail() {
    const imageUrl = getDevFixtureImageUrl();
    return {
        id: DEV_SATELLITE_OBSERVATION_ID,
        title: "DEV Satellite Observation - Beirut Port",
        displayTitle: "DEV Satellite Observation - Beirut Port",
        summary: "DEV PREVIEW ONLY. Representative contextual imagery for inspecting the real Satellite Imagery Viewer layout, metadata and controls.",
        displaySummary: "DEV PREVIEW ONLY. Representative contextual imagery for inspecting the real Satellite Imagery Viewer layout, metadata and controls.",
        lat: 33.9014,
        lon: 35.5196,
        locationLabel: "Beirut Port DEV AOI, Lebanon",
        occurredAt: new Date().toISOString(),
        sourceName: "DEV PANEL FIXTURE",
        sourceUrl: getDevFixtureSourceUrl("satellite-observation"),
        confidence: 87,
        status: "CORROBORATED",
        devInspectionPreview: true,
        satelliteContext: {
            status: "available",
            provider: "Copernicus DEV Fixture",
            collection: "sentinel-2-l2a",
            observationType: "Sentinel-2A MSI",
            acquisitionTime: new Date(Date.now() - 45 * 60 * 1000).toISOString(),
            eventTimeRelation: "after",
            cloudCover: 8,
            imageUrl,
            width: 1600,
            height: 900,
            imageryType: "Optical RGB DEV Preview",
            approximateResolution: "10 m / pixel",
            disclaimer: "DEV PREVIEW ONLY. No Supabase record is created and this image is not operational evidence.",
        },
    };
}

function getDevSatelliteObservationEvent() {
    const detail = getDevSatelliteObservationDetail();
    return {
        id: detail.id,
        title: detail.title,
        display_title: detail.displayTitle,
        summary: detail.summary,
        display_summary: detail.displaySummary,
        category: "recon_intel",
        subcategory: "satellite_observation",
        severity: "high",
        confidence: detail.confidence,
        verification_state: detail.status,
        lat: detail.lat,
        lon: detail.lon,
        event_country: "Lebanon",
        event_city: "Beirut",
        event_place: "Beirut Port DEV AOI",
        location_label: detail.locationLabel,
        display_location_label: detail.locationLabel,
        location_precision: "EXACT",
        location_confidence: 0.92,
        occurred_at: detail.occurredAt,
        source_name: detail.sourceName,
        display_source_name: detail.sourceName,
        source_url: detail.sourceUrl,
        satellite_context: detail.satelliteContext,
    };
}

function ensureDevSatelliteObservationMarker() {
    const globe = window.__warzoneViewer?.__warzone;
    if (!globe) return null;
    setLayer("satellite-imagery", true);
    if (!isLayerEnabled("satellite-imagery")) return null;
    globe.setSatelliteImageryLayerVisible?.(true);
    globe.removeEvent?.(DEV_SATELLITE_OBSERVATION_ID);
    globe.addEvent?.(getDevSatelliteObservationEvent());
    window.__warzoneViewer?.scene?.requestRender?.();
    return window.__warzoneViewer?.entities?.getById?.(`${DEV_SATELLITE_OBSERVATION_ID}-satellite-imagery`) || null;
}

function highlightDevSatelliteTrigger(entity) {
    const billboard = entity?.billboard;
    if (!billboard) return false;
    window.clearTimeout(__devSatelliteTriggerHighlightTimer);
    const now = Cesium.JulianDate.now();
    const originalWidth = Number(billboard.width?.getValue?.(now) || 42);
    const originalHeight = Number(billboard.height?.getValue?.(now) || originalWidth);
    const originalColor = billboard.color?.getValue?.(now)?.clone?.() || Cesium.Color.WHITE;
    const highlightSize = Math.max(originalWidth, getRootCssNumber("--warzone-dev-satellite-trigger-highlight-size-px", 64));
    const highlightColor = Cesium.Color.fromCssColorString(
        getRootCssText("--warzone-dev-satellite-trigger-highlight-color", "#ffd24d")
    ) || Cesium.Color.YELLOW;
    billboard.show = true;
    billboard.width = highlightSize;
    billboard.height = highlightSize;
    billboard.color = highlightColor;
    window.__warzoneViewer?.scene?.requestRender?.();
    __devSatelliteTriggerHighlightTimer = window.setTimeout(() => {
        billboard.width = originalWidth;
        billboard.height = originalHeight;
        billboard.color = originalColor;
        window.__warzoneViewer?.scene?.requestRender?.();
    }, Math.max(500, getRootCssNumber("--warzone-dev-satellite-trigger-highlight-ms", 4200)));
    return true;
}

function locateDevSatelliteTrigger() {
    const viewer = window.__warzoneViewer;
    const entity = ensureDevSatelliteObservationMarker();
    if (!viewer || !entity) {
        devLog("Satellite observation trigger is not available");
        return false;
    }
    let highlighted = false;
    const highlightOnce = () => {
        if (highlighted) return;
        highlighted = true;
        highlightDevSatelliteTrigger(entity);
    };
    viewer.camera.cancelFlight?.();
    viewer.camera.flyTo({
        destination: Cesium.Cartesian3.fromDegrees(35.5196, 33.9014, 280000),
        duration: 0.9,
        complete: highlightOnce,
        cancel: highlightOnce,
    });
    window.setTimeout(highlightOnce, 1050);
    devLog("Located and highlighted the existing Satellite Observation trigger");
    return true;
}

function buildDevHotspotPreviewEvents() {
    const now = Date.now();
    const localities = [
        { city: "Beirut", country: "Lebanon", lat: 33.8938, lon: 35.5018, domain: "strike", weapon: "airstrike" },
        { city: "Haifa", country: "Israel", lat: 32.7940, lon: 34.9896, domain: "air_activity", weapon: "uav" },
        { city: "Damascus", country: "Syria", lat: 33.5138, lon: 36.2765, domain: "strike", weapon: "missile" },
        { city: "Amman", country: "Jordan", lat: 31.9539, lon: 35.9106, domain: "military", weapon: "air_defense" },
    ];
    return localities.flatMap((locality, localityIndex) => Array.from({ length: 3 }, (_, itemIndex) => ({
        id: `dev-hotspot-${locality.city.toLowerCase()}-${itemIndex + 1}`,
        title: `DEV ${locality.city} ${locality.weapon.replace(/_/g, " ")} activity ${itemIndex + 1}`,
        summary: "Developer-only hotspot fixture rendered through the production hotspot UX.",
        category: locality.domain,
        weapon_type: locality.weapon,
        severity: itemIndex === 0 ? "critical" : (itemIndex === 1 ? "high" : "medium"),
        confidence: 82 + itemIndex,
        verification_state: itemIndex === 0 ? "CORROBORATED" : "REPORTED",
        lat: locality.lat + itemIndex * 0.012,
        lon: locality.lon + itemIndex * 0.014,
        event_country: locality.country,
        event_city: locality.city,
        event_place: `${locality.city} DEV AOI ${itemIndex + 1}`,
        location_label: `${locality.city}, ${locality.country}`,
        display_location_label: `${locality.city}, ${locality.country}`,
        location_precision: itemIndex === 0 ? "EXACT" : "LOCAL",
        location_confidence: 0.88,
        occurred_at: new Date(now - ((localityIndex * 3 + itemIndex + 1) * 32 * 60 * 1000)).toISOString(),
        source_name: "DEV PANEL",
        source_quality_score: 0.84,
        independent_source_family_count: itemIndex + 1,
    })));
}

function openDevHotspotUxPreview(zoomState) {
    const hotspotLayer = window.__hotspotLayer;
    if (!hotspotLayer?.setDevInspectionPreview) {
        devLog("Hotspot layer is not ready");
        return false;
    }
    setLayer("hotspots", true);
    hotspotLayer.setDevInspectionPreview({ events: buildDevHotspotPreviewEvents(), zoomState });
    const heightByState = { REGIONAL: 5900000, LOCAL_STACK: 3300000, LOCALITY: 1250000 };
    window.__warzoneViewer?.camera?.flyTo?.({
        destination: Cesium.Cartesian3.fromDegrees(35.55, 33.45, heightByState[zoomState] || 3300000),
        duration: 0.8,
    });
    devLog(`Opened ${zoomState} hotspot UX preview`);
    return true;
}

function clearDevHotspotUxPreview() {
    window.__hotspotLayer?.clearDevInspectionPreview?.();
    devLog("Resumed live hotspot UX");
}

function syncDevVisualInspectionControls() {
    const radarEnabled = isLayerEnabled("sweepers");
    const satelliteEnabled = isLayerEnabled("satellite-imagery");
    const setPressed = (id, pressed) => document.getElementById(id)?.setAttribute("aria-pressed", pressed ? "true" : "false");
    setPressed("wz-dev-radar-enable", radarEnabled);
    setPressed("wz-dev-radar-disable", !radarEnabled);
    setPressed("wz-dev-radar-force", __devRadarForcedVisible);
    setPressed("wz-dev-satellite-enable", satelliteEnabled);
    setPressed("wz-dev-satellite-disable", !satelliteEnabled);
    const status = document.getElementById("wz-dev-map-visuals-status");
    if (status) status.textContent = `Radar ${radarEnabled ? "ON" : "OFF"} / Satellite ${satelliteEnabled ? "ON" : "OFF"}`;
}

function initDevVisualInspectionControls() {
    const root = document.getElementById("wz-dev-visual-inspection");
    if (!root || root.dataset.bound === "1") return;
    root.dataset.bound = "1";
    setLayer("sweepers", true);
    setLayer("satellite-imagery", true);
    window.__warzoneViewer?.__warzone?.setSatelliteImageryLayerVisible?.(isLayerEnabled("satellite-imagery"));
    if (window.__warzoneViewer && isLayerEnabled("sweepers")) {
        __devRadarForcedVisible = true;
        renderSweepers(window.__warzoneViewer, [getDevRadarFixture()]);
    }

    document.getElementById("wz-dev-radar-enable")?.addEventListener("click", () => {
        __devRadarForcedVisible = false;
        setLayer("sweepers", true);
        syncDevVisualInspectionControls();
    });
    document.getElementById("wz-dev-radar-disable")?.addEventListener("click", () => {
        __devRadarForcedVisible = false;
        setLayer("sweepers", false);
        clearSweepers(window.__warzoneViewer);
        syncDevVisualInspectionControls();
    });
    document.getElementById("wz-dev-radar-force")?.addEventListener("click", () => {
        setLayer("sweepers", true);
        __devRadarForcedVisible = isLayerEnabled("sweepers");
        if (!__devRadarForcedVisible) {
            clearSweepers(window.__warzoneViewer);
            syncDevVisualInspectionControls();
            return;
        }
        renderSweepers(window.__warzoneViewer, [getDevRadarFixture()]);
        syncDevVisualInspectionControls();
        devLog("Forced the real radar sweeper renderer visible with a DEV fixture");
    });
    document.getElementById("wz-dev-satellite-enable")?.addEventListener("click", () => {
        setLayer("satellite-imagery", true);
        window.__warzoneViewer?.__warzone?.setSatelliteImageryLayerVisible?.(isLayerEnabled("satellite-imagery"));
        syncDevVisualInspectionControls();
    });
    document.getElementById("wz-dev-satellite-disable")?.addEventListener("click", () => {
        setLayer("satellite-imagery", false);
        syncDevVisualInspectionControls();
    });
    document.getElementById("wz-dev-satellite-refresh")?.addEventListener("click", () => {
        ensureDevSatelliteObservationMarker();
        syncDevVisualInspectionControls();
        devLog("Refreshed the Satellite Observation DEV fixture");
    });
    document.getElementById("wz-dev-satellite-viewer-open")?.addEventListener("click", () => {
        setLayer("satellite-imagery", true);
        if (!isLayerEnabled("satellite-imagery")) return;
        openSatelliteImageryViewer(getDevSatelliteObservationDetail());
        syncDevVisualInspectionControls();
        devLog("Opened the real Satellite Imagery Viewer with DEV content");
    });
    document.getElementById("wz-dev-satellite-trigger-locate")?.addEventListener("click", locateDevSatelliteTrigger);
    document.getElementById("wz-dev-popup-open")?.addEventListener("click", () => openDevEventUiPreview());
    document.getElementById("wz-dev-popup-freeze")?.addEventListener("click", () => {
        if (document.getElementById("wz-event-popup")?.hidden !== false) openDevEventUiPreview(false);
        setDevEventPopupInspectionFrozen(true);
        const status = document.getElementById("wz-dev-popup-freeze-status");
        if (status) status.textContent = "Popup frozen";
        devLog("Event popup frozen for DOM inspection");
    });
    document.getElementById("wz-dev-popup-resume")?.addEventListener("click", () => {
        setDevEventPopupInspectionFrozen(false);
        const status = document.getElementById("wz-dev-popup-freeze-status");
        if (status) status.textContent = "Popup live";
        devLog("Event popup resumed normal live behavior");
    });
    document.getElementById("wz-dev-popup-refresh")?.addEventListener("click", () => openDevEventUiPreview());
    document.getElementById("wz-dev-hotspot-regional")?.addEventListener("click", () => openDevHotspotUxPreview("REGIONAL"));
    document.getElementById("wz-dev-hotspot-stack")?.addEventListener("click", () => openDevHotspotUxPreview("LOCAL_STACK"));
    document.getElementById("wz-dev-hotspot-locality")?.addEventListener("click", () => openDevHotspotUxPreview("LOCALITY"));
    document.getElementById("wz-dev-hotspot-event")?.addEventListener("click", () => {
        clearDevHotspotUxPreview();
        openDevEventUiPreview();
    });
    document.getElementById("wz-dev-hotspot-resume-live")?.addEventListener("click", clearDevHotspotUxPreview);
    syncDevVisualInspectionControls();
}

const DEV_PANEL_SECTIONS = [
    { value: "aircraft", label: "Aircraft" },
    { value: "naval", label: "Naval" },
    { value: "satellites", label: "Satellites" },
    { value: "scenarios", label: "Scenarios" },
    { value: "strikes", label: "Strikes" },
    { value: "alerts", label: "Alerts" },
    { value: "environment", label: "Environment" },
    { value: "map-visualization", label: "Map Visualization" },
];
const DEV_SECTION_ALIASES = {
    aircraft: ["aircraft", "live-aircraft", "live-asset-tuner"],
    naval: ["naval", "live-naval", "live-asset-tuner"],
    satellites: ["satellites"],
    scenarios: ["scenarios", "event-hotspots", "general-debug"],
    strikes: ["strikes"],
    alerts: ["alerts", "alert-ui-preview"],
    environment: ["environment", "visual-inspection", "map-performance", "region-selector", "live-glb"],
};
const DEV_SECTION_FEATURES = {
    aircraft: ["aircraftTracker", "formationTuner", "aircraftSimulation", "environmentControls"],
    naval: ["navalSimulation", "formationTuner", "environmentControls"],
    satellites: ["satelliteControls"],
    scenarios: ["scenarioControls"],
    strikes: ["missileStrikes"],
    alerts: ["fictionalAlerts"],
    environment: ["environmentControls"],
    "map-visualization": ["environmentControls"],
};
function isDevSectionEnabled(section) {
    return (DEV_SECTION_FEATURES[section] || []).some(isLocalDeveloperFeatureEnabled);
}

function getDevPanelElementSections(element) {
    return String(element?.dataset?.wzDevSection || "general-debug").split(/\s+/).filter(Boolean);
}
function setDevPanelElementSection(element, section) {
    if (element && !element.dataset.wzDevSection) {
        element.dataset.wzDevSection = section;
    }
}
function annotateDevPanelSections() {
    const grid = document.querySelector("#wz-dev-body .wz-dev-grid");
    if (!grid) return;
    Array.from(grid.children).forEach((child) => setDevPanelElementSection(child, "general-debug"));
    const mapTuner = document.getElementById("wz-dev-map-tuner");
    if (mapTuner) {
        mapTuner.dataset.wzDevSection = "region-selector";
        const previous = mapTuner.previousElementSibling;
        if (previous?.classList?.contains("wz-dev-label")) {
            previous.dataset.wzDevSection = "region-selector";
        }
    }
    const liveBlock = document.querySelector(".wz-dev-live-asset-block");
    if (liveBlock) {
        liveBlock.dataset.wzDevSection = "aircraft naval environment live-aircraft live-naval live-glb live-asset-tuner";
    }
    const mapLayerControls = document.getElementById("wz-dev-map-layer-controls");
    if (mapLayerControls) {
        mapLayerControls.dataset.wzDevSection = "environment map-performance";
        const previous = mapLayerControls.previousElementSibling;
        if (previous?.classList?.contains("wz-dev-label")) {
            previous.dataset.wzDevSection = "environment map-performance";
        }
    }
    const eventUiTuner = document.getElementById("wz-dev-event-ui-tuner");
    if (eventUiTuner) {
        eventUiTuner.dataset.wzDevSection = "scenarios event-hotspots";
        const previous = eventUiTuner.previousElementSibling;
        if (previous?.classList?.contains("wz-dev-label")) {
            previous.dataset.wzDevSection = "scenarios event-hotspots";
        }
    }
}
function applyDevPanelSectionFilter(section = "aircraft") {
    const selected = DEV_PANEL_SECTIONS.some((item) => item.value === section && isDevSectionEnabled(section))
        ? section : DEV_PANEL_SECTIONS.find((item) => isDevSectionEnabled(item.value))?.value || "aircraft";
    const visibleSections = DEV_SECTION_ALIASES[selected] || [selected];
    annotateDevPanelSections();
    document.querySelectorAll("#wz-dev-body .wz-dev-grid > *").forEach((child) => {
        child.hidden = Boolean(child.dataset.wzDevFeature && !isLocalDeveloperFeatureEnabled(child.dataset.wzDevFeature)) ||
            !getDevPanelElementSections(child).some((name) => visibleSections.includes(name));
    });
    document.querySelectorAll("#wz-dev-body [data-wz-dev-feature]").forEach((child) => {
        if (child.classList.contains("wz-dev-accordion")) return;
        child.hidden = !isLocalDeveloperFeatureEnabled(child.dataset.wzDevFeature);
    });
    document.querySelectorAll("[data-wz-dev-subsection]").forEach((child) => {
        const sections = String(child.getAttribute("data-wz-dev-subsection") || "").split(/\s+/).filter(Boolean);
        child.hidden = !sections.some((name) => visibleSections.includes(name));
    });
    syncDevStaticTunerSelectedControls(selected === "aircraft" ? "live-aircraft" :
        selected === "naval" ? "live-naval" : selected === "environment" ? "live-glb" : selected);
    const select = document.getElementById("wz-dev-section-select");
    if (select && select.value !== selected) select.value = selected;
}
function initDevUiVisibilityControls() {
    const all = document.getElementById("wz-dev-hide-all");
    if (!all || all.dataset.devBound === "1") return;
    const controls = [
        ["wz-dev-hide-logo", ".warzone-brand"],
        ["wz-dev-hide-header", ".warzone-commandbar"],
        ["wz-dev-hide-dock", ".wz-dock"],
    ].map(([id, selector]) => ({ input: document.getElementById(id), selector }));
    if (controls.some(({ input }) => !input)) return;
    all.dataset.devBound = "1";
    const apply = () => {
        controls.forEach(({ input, selector }) => {
            document.querySelectorAll(selector).forEach(element => element.classList.toggle("dev-ui-hidden", input.checked));
        });
        all.checked = controls.every(({ input }) => input.checked);
    };
    controls.forEach(({ input }) => input.addEventListener("change", apply));
    all.addEventListener("change", () => {
        controls.forEach(({ input }) => { input.checked = all.checked; });
        apply();
    });
    document.getElementById("wz-dev-keep-focus-mouse-hint")?.addEventListener("change", (event) => {
        document.documentElement.classList.toggle("wz-dev-keep-focus-mouse-hint", event.currentTarget.checked);
    });
}
function initDevPanelSectionFilter() {
    const body = document.getElementById("wz-dev-body");
    const grid = body?.querySelector(".wz-dev-grid");
    if (!body || !grid || document.getElementById("wz-dev-section-select")) return;
    const selector = document.createElement("label");
    selector.className = "wz-dev-field wz-dev-field--full wz-dev-section-picker";
    selector.innerHTML = `<span>Dev Panel Section</span>
        <select id="wz-dev-section-select" class="wz-dev-select">
            ${DEV_PANEL_SECTIONS.map((item) => `<option value="${item.value}">${item.label}</option>`).join("")}
        </select>`;
    grid.insertAdjacentElement("beforebegin", selector);
    const select = document.getElementById("wz-dev-section-select");
    DEV_PANEL_SECTIONS.forEach((item) => {
        const option = select?.querySelector(`option[value="${item.value}"]`);
        if (option) option.disabled = !isDevSectionEnabled(item.value);
    });
    select?.addEventListener("change", () => {
        applyDevPanelSectionFilter(select.value);
    });
    applyDevPanelSectionFilter("aircraft");
}

function getDevMapApi() {
    return window.__warzoneViewer?.__warzone || null;
}
let __devContourTuningRefreshTimer = 0;
function setRootCssNumber(varName, value) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return false;
    document.documentElement.style.setProperty(varName, String(parsed));
    return true;
}
function setRootCssText(varName, value) {
    const clean = String(value || "").trim();
    if (!clean) return false;
    document.documentElement.style.setProperty(varName, clean);
    return true;
}
function scheduleDevContourTuningRefresh() {
    window.clearTimeout(__devContourTuningRefreshTimer);
    __devContourTuningRefreshTimer = window.setTimeout(() => {
        const api = getDevMapApi();
        api?.refreshMapTuning?.();
        if (api?.isContourLayerVisible?.() === true || api?.isContourGridVisible?.() === true) {
            api?.refreshContourFromViewport?.({ force: true, reason: "dev-contour-tuning" });
        }
    }, 80);
}
function ensureDevMapLayerControls() {
    const grid = document.querySelector("#wz-dev-body .wz-dev-grid");
    if (!grid || document.getElementById("wz-dev-map-layer-controls")) return;
    const label = document.createElement("div");
    label.className = "wz-dev-label";
    label.dataset.wzDevSection = "map-performance";
    label.textContent = "MAP PERFORMANCE LAYERS";
    const controls = document.createElement("div");
    controls.id = "wz-dev-map-layer-controls";
    controls.className = "wz-dev-map-tuner";
    controls.dataset.wzDevSection = "map-performance";
    controls.innerHTML = `
        <label class="wz-dev-field wz-dev-field--full wz-dev-check">
            <input id="wz-dev-layer-satellite" type="checkbox" checked>
            <span>Satellite map</span>
        </label>
        <label class="wz-dev-field wz-dev-field--full wz-dev-check">
            <input id="wz-dev-layer-terrain" type="checkbox">
            <span>3D terrain map</span>
        </label>
        <label class="wz-dev-field wz-dev-field--full wz-dev-check">
            <input id="wz-dev-layer-grey-satellite" type="checkbox">
            <span>Greyedout satellite map</span>
        </label>
        <label class="wz-dev-field wz-dev-field--full wz-dev-check">
            <input id="wz-dev-layer-contour" type="checkbox">
            <span>Contour line</span>
        </label>
        <label class="wz-dev-field wz-dev-field--full wz-dev-check">
            <input id="wz-dev-layer-grid" type="checkbox">
            <span>Grid line</span>
        </label>
        <label class="wz-dev-field">
            <span>Contour color</span>
            <input id="wz-dev-contour-color" type="color">
        </label>
        <label class="wz-dev-field">
            <span>Contour thickness</span>
            <input id="wz-dev-contour-width" type="number" min="0.5" max="8" step="0.1">
        </label>
        <label class="wz-dev-field">
            <span>Major contour</span>
            <input id="wz-dev-contour-major-width" type="number" min="1" max="4" step="0.05">
        </label>
        <label class="wz-dev-field">
            <span>Contour glow</span>
            <input id="wz-dev-contour-halo-width" type="number" min="0" max="12" step="0.1">
        </label>
        <label class="wz-dev-field">
            <span>Contour alpha</span>
            <input id="wz-dev-contour-alpha" type="number" min="0.05" max="1" step="0.01">
        </label>
        <label class="wz-dev-field">
            <span>CTR gamma</span>
            <input id="wz-dev-ctr-gamma" type="number" min="0" max="3" step="0.01">
        </label>
        <label class="wz-dev-field">
            <span>Contour smoothing</span>
            <input id="wz-dev-contour-smoothing" type="number" min="0" max="3" step="1">
        </label>
        <label class="wz-dev-field">
            <span>Grid color</span>
            <input id="wz-dev-grid-color" type="color">
        </label>
        <label class="wz-dev-field">
            <span>Grid thickness</span>
            <input id="wz-dev-grid-width" type="number" min="0.35" max="5" step="0.05">
        </label>
        <label class="wz-dev-field">
            <span>Grid alpha</span>
            <input id="wz-dev-grid-alpha" type="number" min="0.02" max="1" step="0.01">
        </label>
        <label class="wz-dev-field">
            <span>Grid major alpha</span>
            <input id="wz-dev-grid-major-alpha" type="number" min="0.02" max="1" step="0.01">
        </label>
        <label class="wz-dev-field">
            <span>CTR radius</span>
            <input id="wz-dev-grid-radius" type="number" min="5000" max="80000" step="1000">
        </label>
        <label class="wz-dev-field">
            <span>CTR fade start</span>
            <input id="wz-dev-grid-fade-start" type="number" min="0" max="79000" step="1000">
        </label>
        <label class="wz-dev-field wz-dev-check">
            <input id="wz-dev-grid-ring-enabled" type="checkbox">
            <span>CTR rings</span>
        </label>
        <label class="wz-dev-field">
            <span>Ring color</span>
            <input id="wz-dev-grid-ring-color" type="color">
        </label>
        <label class="wz-dev-field">
            <span>Ring thickness</span>
            <input id="wz-dev-grid-ring-width" type="number" min="0.35" max="5" step="0.05">
        </label>
        <label class="wz-dev-field">
            <span>Outer ring alpha</span>
            <input id="wz-dev-grid-ring-alpha" type="number" min="0.02" max="1" step="0.01">
        </label>
        <label class="wz-dev-field">
            <span>Inner ring alpha</span>
            <input id="wz-dev-grid-ring-inner-alpha" type="number" min="0.02" max="1" step="0.01">
        </label>
        <label class="wz-dev-field">
            <span>Inner ring scale</span>
            <input id="wz-dev-grid-ring-inner-scale" type="number" min="0.15" max="0.95" step="0.01">
        </label>
        <div class="wz-dev-map-actions">
            <button id="wz-dev-map-layer-sync" type="button" class="wz-dev-action">Sync From Map</button>
            <button id="wz-dev-map-layer-fast" type="button" class="wz-dev-action wz-dev-action--fire">Fast Focus Preset</button>
        </div>`;
    const firstChild = grid.firstElementChild;
    if (firstChild) {
        grid.insertBefore(controls, firstChild);
        grid.insertBefore(label, controls);
    } else {
        grid.append(label, controls);
    }
}
function syncDevMapLayerControls() {
    const api = getDevMapApi();
    const setChecked = (id, checked) => {
        const input = document.getElementById(id);
        if (input) input.checked = !!checked;
    };
    setChecked("wz-dev-layer-satellite", api?.isSatelliteVisible?.() !== false);
    setChecked("wz-dev-layer-terrain", api?.isFocusedTerrainActive?.() === true);
    setChecked("wz-dev-layer-grey-satellite", api?.isGreyedSatelliteVisible?.() === true);
    setChecked("wz-dev-layer-contour", api?.isContourLayerVisible?.() === true);
    setChecked("wz-dev-layer-grid", api?.isContourGridVisible?.() === true);
    const setValue = (id, varName, fallback) => {
        const input = document.getElementById(id);
        if (input && document.activeElement !== input) {
            input.value = String(getRootCssNumber(varName, fallback));
        }
    };
    setValue("wz-dev-contour-width", "--warzone-contour-line-width", 1.65);
    setValue("wz-dev-contour-major-width", "--warzone-live-contour-major-width-scale", 1.45);
    setValue("wz-dev-contour-halo-width", "--warzone-contour-halo-width", 2.15);
    setValue("wz-dev-contour-alpha", "--warzone-live-contour-alpha", 0.78);
    setValue("wz-dev-ctr-gamma", "--warzone-contour-imagery-gamma", 1.23);
    setValue("wz-dev-contour-smoothing", "--warzone-contour-smoothing-passes", 3);
    setValue("wz-dev-grid-width", "--warzone-contour-grid-width", 1.15);
    setValue("wz-dev-grid-alpha", "--warzone-contour-grid-alpha", 0.26);
    setValue("wz-dev-grid-major-alpha", "--warzone-contour-grid-major-alpha", 0.42);
    setValue("wz-dev-grid-radius", "--warzone-contour-grid-radius", 18000);
    setValue("wz-dev-grid-fade-start", "--warzone-contour-grid-fade-start", 14500);
    setValue("wz-dev-grid-ring-width", "--warzone-contour-grid-ring-width", 1.7);
    setValue("wz-dev-grid-ring-alpha", "--warzone-contour-grid-ring-alpha", 0.58);
    setValue("wz-dev-grid-ring-inner-alpha", "--warzone-contour-grid-ring-inner-alpha", 0.36);
    setValue("wz-dev-grid-ring-inner-scale", "--warzone-contour-grid-ring-inner-scale", 0.58);
    setChecked("wz-dev-grid-ring-enabled", getRootCssNumber("--warzone-contour-grid-ring-enabled", 1) >= 0.5);
    const setColor = (id, varName, fallback) => {
        const input = document.getElementById(id);
        if (input && document.activeElement !== input) {
            input.value = getResolvedColorHex(getRootCssText(varName, fallback), fallback);
        }
    };
    setColor("wz-dev-contour-color", "--warzone-live-contour-color", "#18f4ff");
    setColor("wz-dev-grid-color", "--warzone-contour-grid-color", "#ff2b62");
    setColor("wz-dev-grid-ring-color", "--warzone-contour-grid-ring-color", "#ff2b62");
}
function initDevMapLayerControls() {
    ensureDevMapLayerControls();
    const bindCheckbox = (id, handler) => {
        const input = document.getElementById(id);
        if (!input || input.dataset.bound === "true") return;
        input.dataset.bound = "true";
        input.addEventListener("change", () => {
            const api = getDevMapApi();
            if (!api) return;
            void Promise.resolve(handler(api, input.checked))
                .then(() => {
                    syncDevMapLayerControls();
                    devLog(`Map layer ${input.nextElementSibling?.textContent || id}: ${input.checked ? "ON" : "OFF"}`);
                })
                .catch((error) => {
                    console.warn("Map layer toggle failed:", error);
                    syncDevMapLayerControls();
                });
        });
    };
    bindCheckbox("wz-dev-layer-satellite", (api, checked) => api.setSatelliteVisible?.(checked));
    bindCheckbox("wz-dev-layer-terrain", (api, checked) => {
        if (!checked) return api.disableFocusedTerrain?.();
        api.setSatelliteVisible?.(true);
        return api.enableFocusedTerrain?.();
    });
    bindCheckbox("wz-dev-layer-grey-satellite", (api, checked) => api.setGreyedSatelliteVisible?.(checked));
    bindCheckbox("wz-dev-layer-contour", (api, checked) => api.setContourLayerVisible?.(checked));
    bindCheckbox("wz-dev-layer-grid", (api, checked) => api.setContourGridVisible?.(checked));
    const bindNumber = (id, varName) => {
        const input = document.getElementById(id);
        if (!input || input.dataset.bound === "true") return;
        input.dataset.bound = "true";
        input.addEventListener("input", () => {
            if (!setRootCssNumber(varName, input.value)) return;
            scheduleDevContourTuningRefresh();
        });
        input.addEventListener("change", () => {
            if (!setRootCssNumber(varName, input.value)) return;
            scheduleDevContourTuningRefresh();
            devLog(`${input.previousElementSibling?.textContent || id}: ${input.value}`);
        });
    };
    bindNumber("wz-dev-contour-width", "--warzone-contour-line-width");
    bindNumber("wz-dev-contour-major-width", "--warzone-live-contour-major-width-scale");
    bindNumber("wz-dev-contour-halo-width", "--warzone-contour-halo-width");
    bindNumber("wz-dev-contour-alpha", "--warzone-live-contour-alpha");
    bindNumber("wz-dev-ctr-gamma", "--warzone-contour-imagery-gamma");
    bindNumber("wz-dev-contour-smoothing", "--warzone-contour-smoothing-passes");
    bindNumber("wz-dev-grid-width", "--warzone-contour-grid-width");
    bindNumber("wz-dev-grid-alpha", "--warzone-contour-grid-alpha");
    bindNumber("wz-dev-grid-major-alpha", "--warzone-contour-grid-major-alpha");
    bindNumber("wz-dev-grid-radius", "--warzone-contour-grid-radius");
    bindNumber("wz-dev-grid-fade-start", "--warzone-contour-grid-fade-start");
    bindNumber("wz-dev-grid-ring-width", "--warzone-contour-grid-ring-width");
    bindNumber("wz-dev-grid-ring-alpha", "--warzone-contour-grid-ring-alpha");
    bindNumber("wz-dev-grid-ring-inner-alpha", "--warzone-contour-grid-ring-inner-alpha");
    bindNumber("wz-dev-grid-ring-inner-scale", "--warzone-contour-grid-ring-inner-scale");
    bindCheckbox("wz-dev-grid-ring-enabled", (api, checked) => {
        setRootCssNumber("--warzone-contour-grid-ring-enabled", checked ? 1 : 0);
        api.refreshMapTuning?.();
        return api.refreshContourFromViewport?.({ force: true, reason: "dev-ctr-ring-toggle" });
    });
    const bindColor = (id, varName) => {
        const input = document.getElementById(id);
        if (!input || input.dataset.bound === "true") return;
        input.dataset.bound = "true";
        input.addEventListener("input", () => {
            if (!setRootCssText(varName, input.value)) return;
            scheduleDevContourTuningRefresh();
        });
        input.addEventListener("change", () => {
            if (!setRootCssText(varName, input.value)) return;
            scheduleDevContourTuningRefresh();
            devLog(`${input.previousElementSibling?.textContent || id}: ${input.value}`);
        });
    };
    bindColor("wz-dev-contour-color", "--warzone-live-contour-color");
    bindColor("wz-dev-grid-color", "--warzone-contour-grid-color");
    bindColor("wz-dev-grid-ring-color", "--warzone-contour-grid-ring-color");
    document.getElementById("wz-dev-map-layer-sync")?.addEventListener("click", syncDevMapLayerControls);
    document.getElementById("wz-dev-map-layer-fast")?.addEventListener("click", () => {
        const api = getDevMapApi();
        if (!api) return;
        api.setSatelliteVisible?.(true);
        api.setGreyedSatelliteVisible?.(false);
        api.setContourGridVisible?.(true);
        setRootCssNumber("--warzone-contour-grid-ring-enabled", 1);
        void Promise.resolve(api.enableFocusedTerrain?.())
            .then(() => api.setContourLayerVisible?.(true))
            .finally(syncDevMapLayerControls);
        devLog("Map fast focus preset: satellite ON, terrain ON, grid ON, CTR rings ON, contour ON");
    });
    document.addEventListener("wz:contour-layer-changed", syncDevMapLayerControls);
    document.addEventListener("wz:focused-terrain-changed", syncDevMapLayerControls);
    window.setTimeout(syncDevMapLayerControls, 250);
}

function openDevSharedModal(modal) {
    if (!modal) return;
    if (typeof window.__warzoneOpenSharedModal === "function") {
        window.__warzoneOpenSharedModal(modal);
        return;
    }
    modal.hidden = false;
    requestAnimationFrame(() => modal.classList.add("is-visible"));
}

export function showStartupSceneDevPanelOnly() {
    document.body.classList.add("wz-dev-startup-visible");
    document.getElementById("wz-intro-startup-tuner-slot")?.removeAttribute("hidden");
}

export function showFullDevPanel() {
    const panel = document.getElementById("wz-dev-panel");
    const toggle = document.getElementById("wz-dev-toggle");
    const body = document.getElementById("wz-dev-body");
    const grid = document.querySelector("#wz-dev-body .wz-dev-grid");
    const introSlot = document.getElementById("wz-intro-startup-tuner-slot");
    const startupLabel = document.querySelector('.wz-dev-label[data-wz-dev-startup-only="1"]');
    const startupTuner = document.getElementById("wz-dev-startup-scene-tuner");
    if (!panel || !toggle || !body || !grid) return;
    document.body.classList.remove("wz-dev-startup-visible");
    delete panel.dataset.startupVisible;
    panel.hidden = false;
    toggle.hidden = false;
    body.hidden = false;
    panel.style.right = "";
    panel.style.top = "";
    panel.style.bottom = "";
    panel.style.width = "";
    body.style.position = "";
    body.style.right = "";
    body.style.bottom = "";
    body.style.maxHeight = "";
    if (introSlot) introSlot.hidden = true;
    if (startupLabel && startupLabel.parentElement !== grid) grid.appendChild(startupLabel);
    if (startupTuner && startupTuner.parentElement !== grid) grid.appendChild(startupTuner);
    grid.querySelectorAll(":scope > *").forEach((child) => {
        child.hidden = false;
    });
    initDevPanelSectionFilter();
    applyDevPanelSectionFilter(document.getElementById("wz-dev-section-select")?.value || "aircraft");
}

function closeDevSharedModal(modal, callback) {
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

function wireDevModalDismiss({ modal, closeBtn, backBtn, confirmBtn, onClose } = {}) {
    if (!modal) return;
    const handleClose = () => {
        closeBtn?.removeEventListener("click", handleClose);
        backBtn?.removeEventListener("click", handleClose);
        confirmBtn?.removeEventListener("click", handleClose);
        closeDevSharedModal(modal, onClose);
    };
    closeBtn?.addEventListener("click", handleClose);
    backBtn?.addEventListener("click", handleClose);
    confirmBtn?.addEventListener("click", handleClose);
    openDevSharedModal(modal);
}

function openDevLayerWarningModal() {
    const modal = document.getElementById("wz-layer-warning-modal");
    if (!modal) return false;
    const titleEl = document.getElementById("wz-layer-warning-title");
    const summaryEl = document.getElementById("wz-layer-warning-summary");
    const detailEl = document.getElementById("wz-layer-warning-detail");
    const closeBtn = document.getElementById("wz-layer-warning-close");
    const backBtn = document.getElementById("wz-layer-warning-back");
    const confirmBtn = document.getElementById("wz-layer-warning-confirm");

    if (titleEl) titleEl.textContent = "High-Load Layer Activation";
    if (summaryEl) {
        summaryEl.textContent = "This is the warning popup used before enabling a heavier live layer stack.";
    }
    if (detailEl) {
        detailEl.textContent = "Use this dev shortcut to preview spacing, copy, and modal behavior without changing live layer state.";
    }
    wireDevModalDismiss({ modal, closeBtn, backBtn, confirmBtn });
    return true;
}

function openDevPerformanceWarningModal() {
    const modal = document.getElementById("wz-performance-warning-modal");
    if (!modal) return false;
    const titleEl = document.getElementById("wz-performance-warning-title");
    const summaryEl = document.getElementById("wz-performance-warning-summary");
    const detailEl = document.getElementById("wz-performance-warning-detail");
    const envEl = document.getElementById("wz-performance-warning-env");
    const optoutEl = document.getElementById("wz-performance-warning-optout");
    const closeBtn = document.getElementById("wz-performance-warning-close");
    const backBtn = document.getElementById("wz-performance-warning-back");
    const confirmBtn = document.getElementById("wz-performance-warning-confirm");

    const cores = Number(navigator?.hardwareConcurrency || 0);
    const memory = Number(navigator?.deviceMemory || 0);
    const pixelRatio = Number(window.devicePixelRatio || 1).toFixed(2);

    if (titleEl) titleEl.textContent = "Adaptive Quality Mode Enabled";
    if (summaryEl) {
        summaryEl.textContent = "This is the performance advisory shown when runtime pressure is detected.";
    }
    if (detailEl) {
        detailEl.textContent = "Use this dev shortcut to review the popup layout and interaction without waiting for the adaptive guard to trigger.";
    }
    if (envEl) {
        envEl.innerHTML = "";
        [
            `Viewport: ${window.innerWidth} x ${window.innerHeight}`,
            `Device pixel ratio: ${pixelRatio}`,
            `CPU threads: ${cores > 0 ? cores : "unavailable"}`,
            `Device memory: ${memory > 0 ? `${memory} GB` : "unavailable"}`,
        ].forEach((row) => {
            const item = document.createElement("li");
            item.textContent = row;
            envEl.appendChild(item);
        });
    }
    if (optoutEl) optoutEl.checked = false;
    wireDevModalDismiss({
        modal,
        closeBtn,
        backBtn,
        confirmBtn,
        onClose: () => {
            if (optoutEl) optoutEl.checked = false;
        },
    });
    return true;
}
function openDevGlobalAlertPreview() {
    showStickyAlert({
        alert_key: `dev-global-alert-${Date.now()}`,
        title: "THEATER ALERT: HIGH-VALUE SIGNAL",
        meta: "Priority intelligence update detected in the selected region. Review active trackers and intelligence layers.",
        severity: "critical",
        durationMs: 9000,
    });
    return true;
}
function initDevPanelAccordions() {
    const grid = document.querySelector("#wz-dev-body .wz-dev-grid");
    if (!grid || grid.dataset.accordionsBound === "true") return;
    grid.dataset.accordionsBound = "true";
    const children = Array.from(grid.children);
    let currentDetails = null;
    let currentContent = null;
    let sectionIndex = 0;
    const mergeCurrentSection = (section) => {
        if (!currentDetails || !section) return;
        const existing = new Set(String(currentDetails.dataset.wzDevSection || "").split(/\s+/).filter(Boolean));
        String(section).split(/\s+/).filter(Boolean).forEach((item) => existing.add(item));
        currentDetails.dataset.wzDevSection = Array.from(existing).join(" ");
    };
    const startSection = (title = "Dev Section", open = false, section = "general-debug", feature = "") => {
        const details = document.createElement("details");
        details.className = "wz-dev-accordion";
        details.dataset.wzDevSection = section;
        if (feature) details.dataset.wzDevFeature = feature;
        if (open) details.open = true;
        const summary = document.createElement("summary");
        summary.className = "wz-dev-accordion__summary";
        summary.textContent = title;
        const content = document.createElement("div");
        content.className = "wz-dev-accordion__content";
        details.append(summary, content);
        grid.appendChild(details);
        currentDetails = details;
        currentContent = content;
        sectionIndex += 1;
        return details;
    };
    grid.innerHTML = "";
    children.forEach((child) => {
        if (child.classList?.contains("wz-dev-label")) {
            startSection(child.textContent.trim() || "Dev Section", sectionIndex === 0,
                child.dataset.wzDevSection || "general-debug", child.dataset.wzDevFeature || "");
            return;
        }
        if (child.classList?.contains("wz-dev-live-asset-block")) {
            const details = startSection("LIVE ASSET TUNER", false, "aircraft naval environment", "environmentControls");
            details.dataset.wzDevSection = child.dataset.wzDevSection || "";
            currentContent.appendChild(child);
            return;
        }
        if (!currentContent) startSection("DEV CONTROLS", true);
        mergeCurrentSection(child.dataset?.wzDevSection);
        currentContent.appendChild(child);
    });
}
export function initDevPanel() {
    if (!isLocalDeveloperFeatureEnabled() || !window.__warzoneViewer ||
        document.body.classList.contains("wz-pre-entry-active")) return;
    const panel = document.getElementById("wz-dev-panel");
    if (!panel || panel.dataset.devBound === "1") return;
    panel.dataset.devBound = "1";
    const body = document.getElementById("wz-dev-body");
    const toggle = document.getElementById("wz-dev-toggle");
    // Visibility is independent of developer-operation lifetime. Async work
    // continues while the mounted controls are visually collapsed.
    __devPanelOpen = true;
    const setOpen = (open) => {
        panel.classList.toggle("dev-panel-collapsed", !open);
        if (body) {
            body.hidden = false;
            body.inert = !open;
            body.setAttribute("aria-hidden", String(!open));
        }
        toggle?.setAttribute("aria-expanded", String(open));
    };
    document.addEventListener("keydown", (e) => {
        if (e.ctrlKey && e.shiftKey && (e.key === "`" || e.key === "~" || e.code === "Backquote")) {
            e.preventDefault();
            setOpen(panel.classList.contains("dev-panel-collapsed"));
        }
    });
    panel.hidden = false;
    if (isLocalDeveloperFeatureEnabled("environmentControls")) initDevMapLayerControls();
    toggle?.addEventListener("click", () => setOpen(panel.classList.contains("dev-panel-collapsed")));
    document.getElementById("wz-dev-close")?.addEventListener("click", () => {
        setOpen(false);
        toggle?.focus();
    });
    document.querySelectorAll(".wz-dev-btn[data-event]").forEach((btn) => {
        if (!isLocalDeveloperFeatureEnabled(getDevTestEventFeature(btn.dataset.event))) return;
        btn.addEventListener("click", () => {
            fireTestEvent(btn.dataset.event);
        });
    });
    if (isLocalDeveloperFeatureEnabled("fictionalAlerts")) document.querySelectorAll(".wz-dev-btn[data-siren]").forEach((btn) => {
        btn.addEventListener("click", () => {
            const level = btn.dataset.siren;
            const titles = {
                red: "TEL AVIV, HAIFA, CENTRAL ISRAEL",
                orange: "BEIRUT, SOUTHERN LEBANON, SIDON",
                yellow: "NORTHERN ISRAEL, HAMIFRATZ, HAMAKIM",
            };
            const metas = {
                red: "via Alert Feed",
                orange: "via Telegram OSINT",
                yellow: "via Alert Feed",
            };
            showSirenAlert({
                title: titles[level],
                meta: metas[level],
                level,
                sound: true,
            });
            devLog(`Siren [${level.toUpperCase()}]: ${titles[level]}`);
        });
    });
    const HIGHLIGHT_LOCATIONS = {
        israel: { lat: 31.5, lon: 34.8, severity: "critical", label: "Israel" },
        uae: { lat: 24.2, lon: 54.4, severity: "high", label: "UAE" },
        iran: { lat: 32.4, lon: 53.7, severity: "critical", label: "Iran" },
        ukraine: { lat: 49.0, lon: 32.0, severity: "high", label: "Ukraine" },
    };
    if (isLocalDeveloperFeatureEnabled("scenarioControls")) document.querySelectorAll(".wz-dev-btn[data-highlight]").forEach((btn) => {
        btn.addEventListener("click", () => {
            const key = btn.dataset.highlight;
            const globe = window.__warzoneViewer?.__warzone;
            if (key === "clear") {
                globe?.clearAlertHighlight?.();
                devLog("Highlight cleared");
                return;
            }
            const loc = HIGHLIGHT_LOCATIONS[key];
            if (!loc || !globe) return;
            globe.highlightAlertRegion({
                lat: loc.lat,
                lon: loc.lon,
                severity: loc.severity,
            });
            window.__warzoneViewer?.camera.cancelFlight?.();
            window.__warzoneViewer?.camera.flyTo({
                destination: Cesium.Cartesian3.fromDegrees(loc.lon, loc.lat, 900000),
                duration: 1.2,
            });
            devLog(`Pulse highlight: ${loc.label} [${loc.severity}]`);
        });
    });
    if (isLocalDeveloperFeatureEnabled("aircraftSimulation")) document.querySelectorAll(".wz-dev-btn[data-track-route]").forEach((btn) => {
        btn.addEventListener("click", () => {
            const key = btn.dataset.trackRoute;
            const route = TEST_TRACK_ROUTES[key];
            if (!route) return;
            restartDevSimulation(route, `Route sim started: ${route.title}`);
        });
    });
    if (isLocalDeveloperFeatureEnabled("aircraftSimulation")) document.querySelectorAll(".wz-dev-btn[data-track-stop]").forEach((btn) => {
        btn.addEventListener("click", () => {
            const key = btn.dataset.trackStop || "dev-track-fighter-1";
            stopDevTrackSimulation(key);
            window.clearTimeout(__devPanelPendingSimulationStarts.get(key));
            __devPanelPendingSimulationStarts.delete(key);
            __devPanelSimulationKeys.delete(key);
            devLog(`Route sim stopped: ${key}`);
        });
    });
    if (isLocalDeveloperFeatureEnabled("aircraftSimulation")) document.querySelectorAll(".wz-dev-btn[data-bomber-formation]").forEach((btn) => {
        btn.addEventListener("click", () => {
            const action = btn.dataset.bomberFormation;
            if (action === "clear") {
                clearBomberFormationDemo();
                return;
            }
            startBomberFormationDemo();
        });
    });
    if (isLocalDeveloperFeatureEnabled("scenarioControls")) document.getElementById("wz-dev-fire-all")?.addEventListener("click", () => {
        let delay = 0;
        const keys = Object.keys(TEST_EVENTS).filter((key) => isLocalDeveloperFeatureEnabled(getDevTestEventFeature(key)));
        const generation = __devPanelGeneration;
        keys.forEach((key) => {
            setTimeout(() => {
                if (generation === __devPanelGeneration) fireTestEvent(key);
            }, delay);
            delay += 800;
        });
        devLog(`Firing all ${keys.length} enabled test events...`);
    });
    document.getElementById("wz-dev-clear")?.addEventListener("click", () => {
        const log = document.getElementById("wz-dev-log");
        if (log) log.innerHTML = "";
    });
    if (isLocalDeveloperFeatureEnabled("environmentControls")) document.getElementById("wz-dev-open-performance-warning")?.addEventListener("click", () => {
        if (openDevPerformanceWarningModal()) {
            devLog("Opened performance popup");
        }
    });
    if (isLocalDeveloperFeatureEnabled("environmentControls")) document.getElementById("wz-dev-open-layer-warning")?.addEventListener("click", () => {
        if (openDevLayerWarningModal()) {
            devLog("Opened warning popup");
        }
    });
    if (isLocalDeveloperFeatureEnabled("fictionalAlerts")) document.getElementById("wz-dev-open-global-alert")?.addEventListener("click", () => {
        if (openDevGlobalAlertPreview()) {
            devLog("Opened global alert preview");
        }
    });
    if (isLocalDeveloperFeatureEnabled("scenarioControls")) document.getElementById("wz-dev-open-event-popup")?.addEventListener("click", () => {
        openDevEventUiPreview();
    });
    if (isLocalDeveloperFeatureEnabled("aircraftSimulation")) initDevSimulatorControls();
    if (isLocalDeveloperFeatureEnabled("fictionalAlerts")) initDevAlertUiPreviewControls();
    const tunerStart = performance.now();
    batchDevTunerInitialization(() => {
        if (isLocalDeveloperFeatureEnabled("environmentControls")) initMapTunerControls();
        if (isLocalDeveloperFeatureEnabled("scenarioControls")) initDevEventUiTunerControls();
        if (isLocalDeveloperFeatureEnabled("environmentControls")) initDevVisualInspectionControls();
        if (isLocalDeveloperFeatureEnabled("satelliteControls")) initDevOrbitalUiTunerControls();
        if (isLocalDeveloperFeatureEnabled("environmentControls")) {
            initDevStartupSceneTunerControls();
            initIntroStartupSceneTunerControls();
            initLiveAssetTunerControls();
        }
    });
    performance.measure?.("stratops-dev-tuners", { start: tunerStart, end: performance.now() });
    annotateDevPanelSections();
    initDevPanelAccordions();
    if (isLocalDeveloperFeatureEnabled("environmentControls")) mountMapVisualizationTuner(body?.querySelector(".wz-dev-grid"));
    initDevPanelSectionFilter();
    showFullDevPanel();
    initDevUiVisibilityControls();
    setOpen(true);
    devLog("Dev panel ready");
}


/* ================= AIRCRAFT CALIBRATION MODE (INLAND + LIVE TUNER) ================= */

const DEV_AIRCRAFT_CALIBRATION_CODES = [
    "aw-1", "aw-2", "aw-3",
    "bb-1", "bb-2",
    "dd-1",
    "ff-1", "ff-2", "ff-3", "ff-4", "ff-5",
    "hh-1", "hh-2",
    "rr-1",
    "tn-1", "tn-2",
    "tp-1", "tp-2",
];
const DEV_AIRCRAFT_CALIBRATION_LABELS = Object.freeze({
    "aw-1": "AW-1",
    "aw-2": "AW-2",
    "aw-3": "AW-3",
    "bb-1": "BB-1",
    "bb-2": "BB-2",
    "dd-1": "DD-1",
    "ff-1": "FF-1",
    "ff-2": "FF-2",
    "ff-3": "FF-3",
    "ff-4": "FF-4",
    "ff-5": "FF-5",
    "hh-1": "HH-1",
    "hh-2": "HH-2",
    "rr-1": "RR-1",
    "tn-1": "TN-1",
    "tn-2": "TN-2",
    "tp-1": "TP-1",
    "tp-2": "TP-2",
});
const DEV_CALIBRATION_GRID_COLUMNS = 10;
const DEV_CALIBRATION_GRID_BASE_LAT = 23.8;
const DEV_CALIBRATION_GRID_BASE_LON = 43.4;
const DEV_CALIBRATION_GRID_LAT_STEP = 0.32;
const DEV_CALIBRATION_GRID_LON_STEP = 0.55;

function getCalibrationGridSlot(index = 0) {
    const safeIndex = Math.max(0, Number(index) || 0);
    const row = Math.floor(safeIndex / DEV_CALIBRATION_GRID_COLUMNS);
    const col = safeIndex % DEV_CALIBRATION_GRID_COLUMNS;
    return {
        lat: DEV_CALIBRATION_GRID_BASE_LAT + (row * DEV_CALIBRATION_GRID_LAT_STEP),
        lon: DEV_CALIBRATION_GRID_BASE_LON + (col * DEV_CALIBRATION_GRID_LON_STEP),
    };
}
function buildAircraftCalibrationDefaults(code = "ff-1") {
    void code;
    return {
        headingOffset: -90,
        pitch: 0,
        roll: 0,
        scale: 1,
        minimumPixelSize: 90,
        maximumScale: 1200,
        tailOffset: 600,
    };
}
const DEV_AIRCRAFT_CALIBRATION = Object.fromEntries(
    DEV_AIRCRAFT_CALIBRATION_CODES.map((code) => [code, buildAircraftCalibrationDefaults(code)])
);
function getSharedAircraftCalibrationConfig() {
    const primaryCode = DEV_AIRCRAFT_CALIBRATION_CODES[0] || "ff-1";
    if (!DEV_AIRCRAFT_CALIBRATION[primaryCode]) {
        DEV_AIRCRAFT_CALIBRATION[primaryCode] = buildAircraftCalibrationDefaults(primaryCode);
    }
    return DEV_AIRCRAFT_CALIBRATION[primaryCode];
}
function applySharedAircraftCalibrationToAll(patch = {}) {
    Object.values(DEV_AIRCRAFT_CALIBRATION).forEach((cfg) => {
        if (!cfg || typeof cfg !== "object") return;
        Object.assign(cfg, patch);
    });
}
function resetAircraftCalibrationValues() {
    DEV_AIRCRAFT_CALIBRATION_CODES.forEach((code) => {
        DEV_AIRCRAFT_CALIBRATION[code] = buildAircraftCalibrationDefaults(code);
    });
}

let __devCalibrationEntities = [];
const DEV_AIRCRAFT_CALIBRATION_FOCUS_RANGE_METERS = 95000;
const DEV_AIRCRAFT_CALIBRATION_FOCUS_PITCH_DEG = -89;
const DEV_AIRCRAFT_CALIBRATION_FOCUS_HEADING_DEG = 0;

function getCalibrationModelWhiteningConfig() {
    const styles = getComputedStyle(document.documentElement);
    const whiteness = Number.parseFloat(styles.getPropertyValue("--warzone-live-aircraft-model-whiteness"));
    const alpha = Number.parseFloat(styles.getPropertyValue("--warzone-live-aircraft-model-color-alpha"));
    const blendAmount = Number.parseFloat(styles.getPropertyValue("--warzone-live-aircraft-model-color-blend-amount"));
    return {
        alpha: Number.isFinite(alpha) ? Math.max(0, Math.min(1, alpha)) : 0.96,
        blendAmount: Number.isFinite(whiteness)
            ? Math.max(0, Math.min(1, whiteness))
            : (Number.isFinite(blendAmount) ? Math.max(0, Math.min(1, blendAmount)) : 0.42),
    };
}

function applyCalibrationModelWhitening(model) {
    if (!model) return;
    const tint = getCalibrationModelWhiteningConfig();
    model.color = Cesium.Color.WHITE.withAlpha(tint.alpha);
    model.colorBlendMode = Cesium.ColorBlendMode.MIX;
    model.colorBlendAmount = tint.blendAmount;
}

function getModelUriBySubtype(subtype) {
    const modelBase = "/assets/images/models/air";
    const modelFilePrefix = "model-aircraft-";
    const normalized = String(subtype || "").trim().toLowerCase();
    const map = {
        "aw-1": "aw-1",
        "aw-2": "aw-2",
        "aw-3": "aw-3",
        "bb-1": "bb-1",
        "bb-2": "bb-2",
        "dd-1": "dd-1",
        "ff-1": "ff-1",
        "ff-2": "ff-2",
        "ff-3": "ff-3",
        "ff-4": "ff-4",
        "ff-5": "ff-5",
        "hh-1": "hh-1",
        "hh-2": "hh-2",
        "rr-1": "rr-1",
        "tn-1": "tn-1",
        "tn-2": "tn-2",
        "tp-1": "tp-1",
        "tp-2": "tp-2",
        bomber: "bb-1",
        fighter: "ff-1",
        awacs: "aw-1",
        recon: "aw-2",
        tanker: "tn-2",
        transport: "tp-2",
        drone: "dd-1",
        uav: "dd-1",
        helicopter: "hh-1",
    };
    const code = map[normalized] || "ff-1";
    return `${modelBase}/${modelFilePrefix}${code}.glb`;
}

function createCalibrationLine(viewer, position, headingDeg, lengthMeters = 8000) {
    const headingRad = Cesium.Math.toRadians(Number(headingDeg || 0));
    const cartographic = Cesium.Cartographic.fromCartesian(position);
    if (!cartographic) return null;

    const lon = Cesium.Math.toDegrees(cartographic.longitude);
    const lat = Cesium.Math.toDegrees(cartographic.latitude);
    const alt = Number(cartographic.height || 0);

    const metersPerDegLat = 110540;
    const metersPerDegLon = 111320 * Math.cos(Cesium.Math.toRadians(lat));
    const endLon = lon + ((lengthMeters * Math.sin(headingRad)) / Math.max(metersPerDegLon, 1));
    const endLat = lat + ((lengthMeters * Math.cos(headingRad)) / metersPerDegLat);

    return viewer.entities.add({
        polyline: {
            positions: [
                Cesium.Cartesian3.fromDegrees(lon, lat, alt),
                Cesium.Cartesian3.fromDegrees(endLon, endLat, alt)
            ],
            width: 3,
            material: Cesium.Color.LIME.withAlpha(0.9),
            clampToGround: false,
        }
    });
}

function createCalibrationAircraft(viewer, subtype, config, index) {
    // All calibration models use inland grid slots (10 per row) for easier visual tuning.
    const slot = getCalibrationGridSlot(index);
    const position = Cesium.Cartesian3.fromDegrees(slot.lon, slot.lat, 12000);

    const hpr = new Cesium.HeadingPitchRoll(
        Cesium.Math.toRadians(Number(config.headingOffset || 0)),
        Cesium.Math.toRadians(Number(config.pitch || 0)),
        Cesium.Math.toRadians(Number(config.roll || 0))
    );

    const entity = viewer.entities.add({
        id: `wz-calibration-${subtype}`,
        position,
        orientation: Cesium.Transforms.headingPitchRollQuaternion(position, hpr),
        model: {
            uri: getModelUriBySubtype(subtype),
            scale: Number(config.scale ?? 1),
            minimumPixelSize: Number(config.minimumPixelSize ?? 90),
            maximumScale: Number(config.maximumScale ?? 1200),
        },
        label: {
            text: subtype.toUpperCase(),
            font: "12px sans-serif",
            fillColor: Cesium.Color.WHITE,
            pixelOffset: new Cesium.Cartesian2(0, -40),
        }
    });

    entity.__isCalibrationAircraft = true;
    entity.__subtype = subtype;
    applyCalibrationModelWhitening(entity.model);

    const line = createCalibrationLine(viewer, position, 0);
    if (line) {
        line.__isCalibrationLine = true;
        line.__subtype = subtype;
        line.__pairedCalibrationEntityId = entity.id;
        __devCalibrationEntities.push(line);
    }

    __devCalibrationEntities.push(entity);
    return entity;
}

async function copyTextToClipboard(text = "") {
    const payload = String(text || "");
    if (!payload) return false;
    if (navigator?.clipboard?.writeText) {
        try {
            await navigator.clipboard.writeText(payload);
            return true;
        } catch {
            // Fallback below.
        }
    }
    try {
        const textarea = document.createElement("textarea");
        textarea.value = payload;
        textarea.setAttribute("readonly", "readonly");
        textarea.style.position = "fixed";
        textarea.style.left = "-99999px";
        textarea.style.top = "0";
        document.body.appendChild(textarea);
        textarea.focus();
        textarea.select();
        const copied = document.execCommand("copy");
        document.body.removeChild(textarea);
        return copied;
    } catch {
        return false;
    }
}
function showCopyButtonFeedback(button, ok = true) {
    if (!button) return;
    const defaultLabel = button.dataset.defaultLabel || button.textContent || "Copy Config";
    button.dataset.defaultLabel = defaultLabel;
    button.textContent = ok ? "Copied" : "Copy Failed";
    button.disabled = true;
    window.setTimeout(() => {
        button.textContent = defaultLabel;
        button.disabled = false;
    }, 900);
}
function buildAircraftCalibrationCopySnippet(subtype = "ff-1") {
    void subtype;
    const cfg = getSharedAircraftCalibrationConfig();
    const whiteness = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--warzone-live-aircraft-model-whiteness"));
    const nextWhiteness = Number.isFinite(whiteness) ? Math.max(0, Math.min(1, whiteness)) : 0.28;
    return [
        `/* Aircraft Calibration: ${subtype.toUpperCase()} */`,
        ":root {",
        `  --warzone-live-aircraft-model-whiteness: ${nextWhiteness.toFixed(2)};`,
        `  --warzone-live-aircraft-model-scale: ${Number(cfg.scale ?? 1)};`,
        `  --warzone-live-aircraft-model-scale-zoom-in: ${Number(cfg.scale ?? 1)};`,
        `  --warzone-live-aircraft-model-scale-zoom-out: ${Number(cfg.scale ?? 1)};`,
        `  --warzone-live-aircraft-model-min-pixel-size: ${Number(cfg.minimumPixelSize ?? 90)};`,
        `  --warzone-live-aircraft-model-max-scale: ${Number(cfg.maximumScale ?? 1200)};`,
        `  --warzone-live-aircraft-model-heading-offset-default: ${Number(cfg.headingOffset ?? 0)};`,
        `  --warzone-live-aircraft-model-pitch-offset-default: ${Number(cfg.pitch ?? 0)};`,
        `  --warzone-live-aircraft-model-roll-offset-default: ${Number(cfg.roll ?? 0)};`,
        "}",
    ].join("\n");
}
function buildNavalCalibrationCopySnippet(subtype = "ns-2") {
    const cfg = DEV_NAVAL_CALIBRATION[subtype] || {};
    return [
        `/* Naval Calibration: ${subtype.toUpperCase()} */`,
        ":root {",
        `  --warzone-live-naval-model-scale: ${Number(cfg.scale ?? 35)};`,
        "}",
        "",
        `// Heading Offset (${subtype}): ${Number(cfg.headingOffset ?? 0)}`,
        `// Min Pixel (${subtype}): ${Number(cfg.minimumPixelSize ?? 64)}`,
        `// Max Scale (${subtype}): ${Number(cfg.maximumScale ?? 160)}`,
    ].join("\n");
}

function clearCalibration(viewer) {
    if (viewer) {
        __devCalibrationEntities.forEach((entity) => viewer.entities.remove(entity));
    }
    __devCalibrationEntities = [];
    const tuner = document.getElementById("wz-aircraft-tuner");
    if (tuner) tuner.style.display = "none";
}

function ensureAircraftTunerUI() {
    let panel = document.getElementById("wz-aircraft-tuner");
    if (panel) return panel;

    panel = document.createElement("div");
    panel.id = "wz-aircraft-tuner";
    panel.style.cssText = [
        "position:fixed",
        "right:20px",
        "top:180px",
        "width:250px",
        "padding:12px",
        "background:rgba(8,10,16,.96)",
        "border:1px solid rgba(255,255,255,.14)",
        "box-shadow:0 10px 30px rgba(0,0,0,.35)",
        "color:#fff",
        "z-index:var(--z-dev-tuner-overlay)",
        "font:12px/1.4 Arial,sans-serif",
        "border-radius:0",
        "display:none"
    ].join(";");

    panel.innerHTML = `
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;">
            <div style="font-weight:700;letter-spacing:.04em;">AIRCRAFT TUNER</div>
            <button id="wz-tuner-close" type="button" aria-label="Close Aircraft Tuner" style="padding:2px 8px;cursor:pointer;line-height:1;border:1px solid rgba(255,255,255,.2);background:rgba(255,255,255,.06);color:#fff;border-radius:4px;">X</button>
        </div>

        <label style="display:block;margin-bottom:8px;">
            <div style="margin-bottom:4px;">Aircraft</div>
            <button id="wz-dev-strike-preview" type="button">3D Strike Animation</button>
            <select id="wz-tuner-type" style="width:100%;padding:6px;">
                ${DEV_AIRCRAFT_CALIBRATION_CODES.map((code) => `<option value="${code}">${DEV_AIRCRAFT_CALIBRATION_LABELS[code] || code.toUpperCase()}</option>`).join("")}
            </select>
        </label>

        <label style="display:block;margin-bottom:8px;">
            <div style="display:flex;justify-content:space-between;"><span>Heading</span><strong id="wz-tuner-heading-value">0</strong></div>
            <input id="wz-tuner-heading" type="range" min="-180" max="180" step="1" style="width:100%;" />
        </label>

        <label style="display:block;margin-bottom:8px;">
            <div style="display:flex;justify-content:space-between;"><span>Pitch</span><strong id="wz-tuner-pitch-value">0</strong></div>
            <input id="wz-tuner-pitch" type="range" min="-90" max="90" step="1" style="width:100%;" />
        </label>

        <label style="display:block;margin-bottom:8px;">
            <div style="display:flex;justify-content:space-between;"><span>Roll</span><strong id="wz-tuner-roll-value">0</strong></div>
            <input id="wz-tuner-roll" type="range" min="-90" max="90" step="1" style="width:100%;" />
        </label>

        <label style="display:block;margin-bottom:8px;">
            <div style="display:flex;justify-content:space-between;"><span>Scale</span><strong id="wz-tuner-scale-value">0</strong></div>
            <input id="wz-tuner-scale" type="range" min="1" max="3000" step="1" style="width:100%;" />
        </label>

        <label style="display:block;margin-bottom:8px;">
            <div style="display:flex;justify-content:space-between;"><span>Min Pixel</span><strong id="wz-tuner-min-value">0</strong></div>
            <input id="wz-tuner-min" type="range" min="1" max="400" step="1" style="width:100%;" />
        </label>

        <label style="display:block;margin-bottom:10px;">
            <div style="display:flex;justify-content:space-between;"><span>Max Scale</span><strong id="wz-tuner-max-value">0</strong></div>
            <input id="wz-tuner-max" type="range" min="50" max="10000" step="10" style="width:100%;" />
        </label>

        <label style="display:block;margin-bottom:10px;">
            <div style="display:flex;justify-content:space-between;"><span>Whiteness (All)</span><strong id="wz-tuner-whiteness-value">0</strong></div>
            <input id="wz-tuner-whiteness" type="range" min="0" max="1" step="0.01" style="width:100%;" />
        </label>

        <button id="wz-tuner-zoom-focus" type="button" style="width:100%;padding:8px 10px;cursor:pointer;margin-bottom:8px;">Zoom Focus Level</button>
        <button id="wz-tuner-log" type="button" style="width:100%;padding:8px 10px;cursor:pointer;">Copy Config</button>
    `;

    document.body.appendChild(panel);
    return panel;
}

function getTunerSubtype() {
    return document.getElementById("wz-tuner-type")?.value || "ff-1";
}

function refreshTunerReadouts() {
    const heading = document.getElementById("wz-tuner-heading");
    const pitch = document.getElementById("wz-tuner-pitch");
    const roll = document.getElementById("wz-tuner-roll");
    const scale = document.getElementById("wz-tuner-scale");
    const min = document.getElementById("wz-tuner-min");
    const max = document.getElementById("wz-tuner-max");
    const whiteness = document.getElementById("wz-tuner-whiteness");

    if (heading) document.getElementById("wz-tuner-heading-value").textContent = heading.value;
    if (pitch) document.getElementById("wz-tuner-pitch-value").textContent = pitch.value;
    if (roll) document.getElementById("wz-tuner-roll-value").textContent = roll.value;
    if (scale) document.getElementById("wz-tuner-scale-value").textContent = scale.value;
    if (min) document.getElementById("wz-tuner-min-value").textContent = min.value;
    if (max) document.getElementById("wz-tuner-max-value").textContent = max.value;
    if (whiteness) document.getElementById("wz-tuner-whiteness-value").textContent = Number(whiteness.value).toFixed(2);
}

function loadTunerValues() {
    const subtype = getTunerSubtype();
    const cfg = DEV_AIRCRAFT_CALIBRATION[subtype];
    if (!cfg) return;
    const sharedCfg = getSharedAircraftCalibrationConfig();

    const heading = document.getElementById("wz-tuner-heading");
    const pitch = document.getElementById("wz-tuner-pitch");
    const roll = document.getElementById("wz-tuner-roll");
    const scale = document.getElementById("wz-tuner-scale");
    const min = document.getElementById("wz-tuner-min");
    const max = document.getElementById("wz-tuner-max");
    const whiteness = document.getElementById("wz-tuner-whiteness");
    const cssWhiteness = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--warzone-live-aircraft-model-whiteness"));
    const cssBlendFallback = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--warzone-live-aircraft-model-color-blend-amount"));
    const nextWhiteness = Number.isFinite(cssWhiteness)
        ? Math.max(0, Math.min(1, cssWhiteness))
        : (Number.isFinite(cssBlendFallback) ? Math.max(0, Math.min(1, cssBlendFallback)) : 0.28);

    if (heading) heading.value = Number(sharedCfg.headingOffset ?? cfg.headingOffset ?? 0);
    if (pitch) pitch.value = Number(sharedCfg.pitch ?? cfg.pitch ?? 0);
    if (roll) roll.value = Number(sharedCfg.roll ?? cfg.roll ?? 0);
    if (scale) scale.value = Number(sharedCfg.scale ?? cfg.scale ?? 1);
    if (min) min.value = Number(sharedCfg.minimumPixelSize ?? cfg.minimumPixelSize ?? 90);
    if (max) max.value = Number(sharedCfg.maximumScale ?? cfg.maximumScale ?? 1200);
    if (whiteness) whiteness.value = nextWhiteness.toFixed(2);

    refreshTunerReadouts();
}

function applyAircraftCalibrationConfig() {
    const viewer = window.__warzoneViewer;
    if (!viewer || !Array.isArray(__devCalibrationEntities)) return;
    const sharedCfg = getSharedAircraftCalibrationConfig();

    __devCalibrationEntities.forEach((entity) => {
        if (!entity || !entity.__isCalibrationAircraft) return;

        const subtype = entity.__subtype;
        const config = DEV_AIRCRAFT_CALIBRATION[subtype];
        if (!config) return;

        const position = entity.position?.getValue?.(Cesium.JulianDate.now()) || entity.position;
        if (!position) return;

        entity.orientation = Cesium.Transforms.headingPitchRollQuaternion(
            position,
            new Cesium.HeadingPitchRoll(
                Cesium.Math.toRadians(Number(sharedCfg.headingOffset || 0)),
                Cesium.Math.toRadians(Number(sharedCfg.pitch || 0)),
                Cesium.Math.toRadians(Number(sharedCfg.roll || 0))
            )
        );

        if (entity.model) {
            entity.model.scale = Number(sharedCfg.scale ?? 1);
            entity.model.minimumPixelSize = Number(sharedCfg.minimumPixelSize ?? 90);
            entity.model.maximumScale = Number(sharedCfg.maximumScale ?? 1200);
            applyCalibrationModelWhitening(entity.model);
        }
    });

    refreshTunerReadouts();
    viewer.scene.requestRender();
}

function applyTunerValues() {
    const subtype = getTunerSubtype();
    const cfg = DEV_AIRCRAFT_CALIBRATION[subtype];
    if (!cfg) return;

    const heading = document.getElementById("wz-tuner-heading");
    const pitch = document.getElementById("wz-tuner-pitch");
    const roll = document.getElementById("wz-tuner-roll");
    const scale = document.getElementById("wz-tuner-scale");
    const min = document.getElementById("wz-tuner-min");
    const max = document.getElementById("wz-tuner-max");
    const whiteness = document.getElementById("wz-tuner-whiteness");

    if (heading) applySharedAircraftCalibrationToAll({ headingOffset: Number(heading.value) });
    if (pitch) applySharedAircraftCalibrationToAll({ pitch: Number(pitch.value) });
    if (roll) applySharedAircraftCalibrationToAll({ roll: Number(roll.value) });
    if (scale) applySharedAircraftCalibrationToAll({ scale: Number(scale.value) });
    if (min) applySharedAircraftCalibrationToAll({ minimumPixelSize: Number(min.value) });
    if (max) applySharedAircraftCalibrationToAll({ maximumScale: Number(max.value) });
    const sharedCfg = getSharedAircraftCalibrationConfig();
    const globalWhiteness = whiteness
        ? Math.max(0, Math.min(1, Number(whiteness.value)))
        : 0.28;

    // Live renderer keeps one shared aircraft model scale band as requested.
    const sharedScale = Number(sharedCfg.scale || 1);
    const sharedMinPixel = Number(sharedCfg.minimumPixelSize || 90);
    const sharedMaxScale = Number(sharedCfg.maximumScale || 1200);
    document.documentElement.style.setProperty("--warzone-live-aircraft-model-scale", String(sharedScale));
    document.documentElement.style.setProperty("--warzone-live-aircraft-model-scale-zoom-in", String(sharedScale));
    document.documentElement.style.setProperty("--warzone-live-aircraft-model-scale-zoom-out", String(sharedScale));
    document.documentElement.style.setProperty("--warzone-live-aircraft-model-min-pixel-size", String(sharedMinPixel));
    document.documentElement.style.setProperty("--warzone-live-aircraft-model-max-scale", String(sharedMaxScale));
    // Backward-compatible aliases used by older live-track style lookups.
    document.documentElement.style.setProperty("--warzone-live-track-min-pixel-size", String(sharedMinPixel));
    document.documentElement.style.setProperty("--warzone-live-track-max-scale", String(sharedMaxScale));
    // One global control for all live aircraft model tint.
    document.documentElement.style.setProperty("--warzone-live-aircraft-model-whiteness", String(globalWhiteness));
    document.documentElement.style.setProperty("--warzone-live-aircraft-model-color-blend-amount", String(globalWhiteness));
    document.documentElement.style.setProperty("--warzone-live-aircraft-model-heading-offset-default", String(Number(sharedCfg.headingOffset || 0)));
    document.documentElement.style.setProperty("--warzone-live-aircraft-model-pitch-offset-default", String(Number(sharedCfg.pitch || 0)));
    document.documentElement.style.setProperty("--warzone-live-aircraft-model-roll-offset-default", String(Number(sharedCfg.roll || 0)));
    setAircraftModelHeadingOffset("default", Number(sharedCfg.headingOffset || 0));

    applyAircraftCalibrationConfig();
}

function zoomAircraftCalibrationToFocusLevel() {
    const viewer = window.__warzoneViewer;
    if (!viewer) return;
    const subtype = getTunerSubtype();
    const target = __devCalibrationEntities.find(
        (entity) => entity?.__isCalibrationAircraft && entity.__subtype === subtype
    );
    if (!target) return;
    viewer.camera.cancelFlight?.();
    viewer.flyTo(target, {
        duration: 0.9,
        offset: new Cesium.HeadingPitchRange(
            Cesium.Math.toRadians(DEV_AIRCRAFT_CALIBRATION_FOCUS_HEADING_DEG),
            Cesium.Math.toRadians(DEV_AIRCRAFT_CALIBRATION_FOCUS_PITCH_DEG),
            DEV_AIRCRAFT_CALIBRATION_FOCUS_RANGE_METERS
        ),
    });
}

function bindAircraftTunerUI() {
    const panel = ensureAircraftTunerUI();
    if (panel.dataset.bound === "1") return;
    panel.dataset.bound = "1";

    document.getElementById("wz-tuner-type")?.addEventListener("change", loadTunerValues);
    document.getElementById("wz-tuner-heading")?.addEventListener("input", applyTunerValues);
    document.getElementById("wz-tuner-pitch")?.addEventListener("input", applyTunerValues);
    document.getElementById("wz-tuner-roll")?.addEventListener("input", applyTunerValues);
    document.getElementById("wz-tuner-scale")?.addEventListener("input", applyTunerValues);
    document.getElementById("wz-tuner-min")?.addEventListener("input", applyTunerValues);
    document.getElementById("wz-tuner-max")?.addEventListener("input", applyTunerValues);
    document.getElementById("wz-tuner-whiteness")?.addEventListener("input", applyTunerValues);
    document.getElementById("wz-tuner-zoom-focus")?.addEventListener("click", zoomAircraftCalibrationToFocusLevel);
    document.getElementById("wz-tuner-close")?.addEventListener("click", () => {
        panel.style.display = "none";
    });

    document.getElementById("wz-tuner-log")?.addEventListener("click", async (event) => {
        const subtype = getTunerSubtype();
        const text = buildAircraftCalibrationCopySnippet(subtype);
        const ok = await copyTextToClipboard(text);
        showCopyButtonFeedback(event.currentTarget, ok);
    });
}

function startAircraftCalibration() {
    const viewer = window.__warzoneViewer;
    if (!viewer) return;
    const existing = document.getElementById("wz-aircraft-tuner");
    if (existing && __devCalibrationEntities.length) { existing.style.display = "block"; return; }

    clearCalibration(viewer);
    resetAircraftCalibrationValues();

    let i = 0;
    for (const subtype in DEV_AIRCRAFT_CALIBRATION) {
        createCalibrationAircraft(viewer, subtype, DEV_AIRCRAFT_CALIBRATION[subtype], i++);
    }
    const sharedCfg = getSharedAircraftCalibrationConfig();
    document.documentElement.style.setProperty("--warzone-live-aircraft-model-scale", String(Number(sharedCfg.scale || 1)));
    document.documentElement.style.setProperty("--warzone-live-aircraft-model-scale-zoom-in", String(Number(sharedCfg.scale || 1)));
    document.documentElement.style.setProperty("--warzone-live-aircraft-model-scale-zoom-out", String(Number(sharedCfg.scale || 1)));
    document.documentElement.style.setProperty("--warzone-live-aircraft-model-min-pixel-size", String(Number(sharedCfg.minimumPixelSize || 90)));
    document.documentElement.style.setProperty("--warzone-live-aircraft-model-max-scale", String(Number(sharedCfg.maximumScale || 1200)));
    document.documentElement.style.setProperty("--warzone-live-track-min-pixel-size", String(Number(sharedCfg.minimumPixelSize || 90)));
    document.documentElement.style.setProperty("--warzone-live-track-max-scale", String(Number(sharedCfg.maximumScale || 1200)));
    document.documentElement.style.setProperty("--warzone-live-aircraft-model-heading-offset-default", String(Number(sharedCfg.headingOffset || 0)));
    document.documentElement.style.setProperty("--warzone-live-aircraft-model-pitch-offset-default", String(Number(sharedCfg.pitch || 0)));
    document.documentElement.style.setProperty("--warzone-live-aircraft-model-roll-offset-default", String(Number(sharedCfg.roll || 0)));
    setAircraftModelHeadingOffset("default", Number(sharedCfg.headingOffset || 0));

    const tuner = ensureAircraftTunerUI();
    bindAircraftTunerUI();
    tuner.style.display = "block";
    loadTunerValues();

    viewer.camera.cancelFlight?.();
    viewer.camera.flyTo({
        destination: Cesium.Cartesian3.fromDegrees(45.9, 24.15, 1200000),
        orientation: {
            heading: Cesium.Math.toRadians(0),
            pitch: Cesium.Math.toRadians(-78),
            roll: 0,
        },
        duration: 1.2,
    });

    console.log("=== AIRCRAFT CALIBRATION ACTIVE ===");
    console.log("Aircraft calibration grid loaded on inland terrain (10 columns per row).");
    viewer.scene.requestRender();
}

window.__DEV_AIRCRAFT_CALIBRATION = DEV_AIRCRAFT_CALIBRATION;
window.startAircraftCalibration = () => openAircraftGallery();
window.applyAircraftCalibrationConfig = applyAircraftCalibrationConfig;
window.clearAircraftCalibration = () => clearCalibration(window.__warzoneViewer);

document.addEventListener("click", (e) => {
    if (e.target.closest("#wz-dev-aircraft-calibrate")) {
        openAircraftGallery();
    }
    if (e.target.closest("#wz-dev-strike-preview")) openStrikePreviewTuner();
});

/* ================= NAVAL CALIBRATION MODE ================= */
const DEV_NAVAL_CALIBRATION_CODES = [
    "ac-us-1",
    "ac-cn-1",
    "ac-uk-1",
    "ac-rs-1",
    "hc-1",
    "ni-1",
    "ns-1",
    "ns-2",
    "ns-3",
    "sb-1",
];
const DEV_NAVAL_CALIBRATION_LABELS = Object.freeze({
    "ac-us-1": "AC-US-1",
    "ac-cn-1": "AC-CN-1",
    "ac-uk-1": "AC-UK-1",
    "ac-rs-1": "AC-RS-1",
    "hc-1": "HC-1",
    "ni-1": "NI-1",
    "ns-1": "NS-1",
    "ns-2": "NS-2",
    "ns-3": "NS-3",
    "sb-1": "SB-1",
});
const DEV_NAVAL_LIVE_SUBTYPE_BY_CODE = Object.freeze({
    "ac-us-1": "carrier",
    "ac-cn-1": "carrier",
    "ac-uk-1": "carrier",
    "ac-rs-1": "carrier",
    "hc-1": "amphibious",
    "ni-1": "intelligence",
    "ns-1": "patrol",
    "ns-2": "naval",
    "ns-3": "logistics",
    "sb-1": "submarine",
});
const DEV_NAVAL_CALIBRATION = Object.fromEntries(
    DEV_NAVAL_CALIBRATION_CODES.map((code) => {
        const isSubmarine = code === "sb-1";
        return [code, {
            headingOffset: 180,
            scale: isSubmarine ? 118 : 130,
            minimumPixelSize: 90,
            maximumScale: 1200,
        }];
    })
);
const DEV_CALIBRATION_NAVAL_INDEX_OFFSET = DEV_AIRCRAFT_CALIBRATION_CODES.length;

function getNavalLiveSubtypeKey(code = "") {
    return DEV_NAVAL_LIVE_SUBTYPE_BY_CODE[String(code || "").trim().toLowerCase()] || "naval";
}
let __devNavalCalibrationEntities = [];
function getNavalModelUriBySubtype(subtype) {
    const modelBase = "/assets/images/models/sea";
    const normalized = String(subtype || "").trim().toLowerCase();
    const map = {
        "ac-us-1": "Carrier-US",
        "ac-cn-1": "Carrier-Fujian",
        "ac-uk-1": "Carrier-HMS",
        "ac-rs-1": "Carrier-Russian",
        "ac-fr-1": "Carrier-France",
        "hc-1": "Carrier-LHD",
        "ni-1": "Vessel-ISR",
        "ns-1": "Boat",
        "ns-2": "Vessel-Frigate",
        "ns-3": "Vessel-Frigate",
        "sb-1": "Submarine-SSN",
        carrier: "Carrier-Russian",
        amphibious: "Carrier-LHD",
        intelligence: "Vessel-ISR",
        patrol: "Boat",
        naval: "Vessel-Frigate",
        logistics: "Vessel-Frigate",
        submarine: "Submarine-SSN",
        ssn: "Submarine-SSN",
        ssbn: "Submarine-SSN",
    };
    const code = map[normalized] || "Vessel-Frigate";
    return `${modelBase}/${code}.glb`;
}
function createCalibrationNaval(viewer, subtype, config, index) {
    // Continue the same 10-column inland grid after aircraft slots.
    const slot = getCalibrationGridSlot(DEV_CALIBRATION_NAVAL_INDEX_OFFSET + index);
    const position = Cesium.Cartesian3.fromDegrees(slot.lon, slot.lat, 0);
    const hpr = new Cesium.HeadingPitchRoll(
        Cesium.Math.toRadians(Number(config.headingOffset || 0)),
        0,
        0
    );
    const entity = viewer.entities.add({
        id: `wz-calibration-naval-${subtype}`,
        position,
        orientation: Cesium.Transforms.headingPitchRollQuaternion(position, hpr),
        model: {
            uri: getNavalModelUriBySubtype(subtype),
            scale: Number(config.scale ?? 120),
            minimumPixelSize: Number(config.minimumPixelSize ?? 90),
            maximumScale: Number(config.maximumScale ?? 1200),
        },
        label: {
            text: subtype.toUpperCase(),
            font: "12px sans-serif",
            fillColor: Cesium.Color.WHITE,
            pixelOffset: new Cesium.Cartesian2(0, -35),
        }
    });
    entity.__isCalibrationNaval = true;
    entity.__subtype = subtype;
    applyCalibrationModelWhitening(entity.model);

    const line = createCalibrationLine(viewer, position, 0, 12000);
    if (line) {
        line.__isCalibrationLine = true;
        line.__subtype = subtype;
        line.__pairedCalibrationEntityId = entity.id;
        __devNavalCalibrationEntities.push(line);
    }
    __devNavalCalibrationEntities.push(entity);
    return entity;
}
function clearNavalCalibration(viewer) {
    if (viewer) {
        __devNavalCalibrationEntities.forEach((entity) => viewer.entities.remove(entity));
    }
    __devNavalCalibrationEntities = [];
    const tuner = document.getElementById("wz-naval-tuner");
    if (tuner) tuner.style.display = "none";
}
function ensureNavalTunerUI() {
    let panel = document.getElementById("wz-naval-tuner");
    if (panel) return panel;

    panel = document.createElement("div");
    panel.id = "wz-naval-tuner";
    panel.style.cssText = [
        "position:fixed",
        "right:284px",
        "top:180px",
        "width:250px",
        "padding:12px",
        "background:rgba(8,10,16,.96)",
        "border:1px solid rgba(255,255,255,.14)",
        "box-shadow:0 10px 30px rgba(0,0,0,.35)",
        "color:#fff",
        "z-index:var(--z-dev-tuner-readout)",
        "font:12px/1.4 Arial,sans-serif",
        "border-radius:0",
        "display:none"
    ].join(";");
    panel.innerHTML = `
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;">
            <div style="font-weight:700;letter-spacing:.04em;">NAVAL TUNER</div>
            <button id="wz-naval-tuner-close" type="button" aria-label="Close Naval Tuner" style="padding:2px 8px;cursor:pointer;line-height:1;border:1px solid rgba(255,255,255,.2);background:rgba(255,255,255,.06);color:#fff;border-radius:4px;">X</button>
        </div>
        <label style="display:block;margin-bottom:8px;">
            <div style="margin-bottom:4px;">Asset</div>
            <select id="wz-naval-tuner-type" style="width:100%;padding:6px;">
                ${DEV_NAVAL_CALIBRATION_CODES.map((code) => `<option value="${code}">${DEV_NAVAL_CALIBRATION_LABELS[code] || code.toUpperCase()}</option>`).join("")}
            </select>
        </label>
        <label style="display:block;margin-bottom:8px;">
            <div style="display:flex;justify-content:space-between;"><span>Heading</span><strong id="wz-naval-tuner-heading-value">0</strong></div>
            <input id="wz-naval-tuner-heading" type="range" min="-180" max="180" step="1" style="width:100%;" />
        </label>
        <label style="display:block;margin-bottom:8px;">
            <div style="display:flex;justify-content:space-between;"><span>Scale</span><strong id="wz-naval-tuner-scale-value">0</strong></div>
            <input id="wz-naval-tuner-scale" type="range" min="1" max="3000" step="1" style="width:100%;" />
        </label>
        <label style="display:block;margin-bottom:8px;">
            <div style="display:flex;justify-content:space-between;"><span>Min Pixel</span><strong id="wz-naval-tuner-min-value">0</strong></div>
            <input id="wz-naval-tuner-min" type="range" min="1" max="400" step="1" style="width:100%;" />
        </label>
        <label style="display:block;margin-bottom:10px;">
            <div style="display:flex;justify-content:space-between;"><span>Max Scale</span><strong id="wz-naval-tuner-max-value">0</strong></div>
            <input id="wz-naval-tuner-max" type="range" min="50" max="10000" step="10" style="width:100%;" />
        </label>
        <button id="wz-naval-tuner-log" type="button" style="width:100%;padding:8px 10px;cursor:pointer;">Copy Config</button>
    `;
    document.body.appendChild(panel);
    return panel;
}
function getNavalTunerSubtype() {
    return document.getElementById("wz-naval-tuner-type")?.value || "ns-2";
}
function refreshNavalTunerReadouts() {
    const heading = document.getElementById("wz-naval-tuner-heading");
    const scale = document.getElementById("wz-naval-tuner-scale");
    const min = document.getElementById("wz-naval-tuner-min");
    const max = document.getElementById("wz-naval-tuner-max");
    if (heading) document.getElementById("wz-naval-tuner-heading-value").textContent = heading.value;
    if (scale) document.getElementById("wz-naval-tuner-scale-value").textContent = scale.value;
    if (min) document.getElementById("wz-naval-tuner-min-value").textContent = min.value;
    if (max) document.getElementById("wz-naval-tuner-max-value").textContent = max.value;
}
function loadNavalTunerValues() {
    const subtype = getNavalTunerSubtype();
    const cfg = DEV_NAVAL_CALIBRATION[subtype];
    if (!cfg) return;
    const heading = document.getElementById("wz-naval-tuner-heading");
    const scale = document.getElementById("wz-naval-tuner-scale");
    const min = document.getElementById("wz-naval-tuner-min");
    const max = document.getElementById("wz-naval-tuner-max");
    if (heading) heading.value = Number(cfg.headingOffset ?? 0);
    if (scale) scale.value = Number(cfg.scale ?? 35);
    if (min) min.value = Number(cfg.minimumPixelSize ?? 90);
    if (max) max.value = Number(cfg.maximumScale ?? 1200);
    refreshNavalTunerReadouts();
}
function applyNavalCalibrationConfig() {
    const viewer = window.__warzoneViewer;
    if (!viewer || !Array.isArray(__devNavalCalibrationEntities)) return;
    __devNavalCalibrationEntities.forEach((entity) => {
        if (!entity || !entity.__isCalibrationNaval) return;
        const subtype = entity.__subtype;
        const config = DEV_NAVAL_CALIBRATION[subtype];
        if (!config) return;
        const position = entity.position?.getValue?.(Cesium.JulianDate.now()) || entity.position;
        if (!position) return;
        entity.orientation = Cesium.Transforms.headingPitchRollQuaternion(
            position,
            new Cesium.HeadingPitchRoll(Cesium.Math.toRadians(Number(config.headingOffset || 0)), 0, 0)
        );
        if (entity.model) {
            entity.model.scale = Number(config.scale ?? 120);
            entity.model.minimumPixelSize = Number(config.minimumPixelSize ?? 90);
            entity.model.maximumScale = Number(config.maximumScale ?? 1200);
            applyCalibrationModelWhitening(entity.model);
        }
    });
    refreshNavalTunerReadouts();
    viewer.scene.requestRender();
}
function applyNavalTunerValues() {
    const subtype = getNavalTunerSubtype();
    const cfg = DEV_NAVAL_CALIBRATION[subtype];
    if (!cfg) return;
    const heading = document.getElementById("wz-naval-tuner-heading");
    const scale = document.getElementById("wz-naval-tuner-scale");
    const min = document.getElementById("wz-naval-tuner-min");
    const max = document.getElementById("wz-naval-tuner-max");
    if (heading) cfg.headingOffset = Number(heading.value);
    if (scale) cfg.scale = Number(scale.value);
    if (min) cfg.minimumPixelSize = Number(min.value);
    if (max) cfg.maximumScale = Number(max.value);

    const liveSubtype = getNavalLiveSubtypeKey(subtype);
    const root = document.documentElement;
    root.style.setProperty("--warzone-live-naval-model-scale", String(Number(cfg.scale || 35)));
    root.style.setProperty("--warzone-live-naval-model-scale-focused", String(Number(cfg.scale || 35)));
    root.style.setProperty("--warzone-live-naval-model-min-pixel-size", String(Number(cfg.minimumPixelSize || 90)));
    root.style.setProperty("--warzone-live-naval-model-min-pixel-size-focused", String(Number(cfg.minimumPixelSize || 90)));
    root.style.setProperty("--warzone-live-naval-model-max-scale", String(Number(cfg.maximumScale || 1200)));
    root.style.setProperty("--warzone-live-naval-model-max-scale-focused", String(Number(cfg.maximumScale || 1200)));
    setNavalModelHeadingOffset(subtype, Number(cfg.headingOffset || 0));
    setNavalModelHeadingOffset(liveSubtype, Number(cfg.headingOffset || 0));
    applyNavalCalibrationConfig();
    refreshNavalVisualStyles?.();
}
function bindNavalTunerUI() {
    const panel = ensureNavalTunerUI();
    if (panel.dataset.bound === "1") return;
    panel.dataset.bound = "1";

    document.getElementById("wz-naval-tuner-type")?.addEventListener("change", loadNavalTunerValues);
    document.getElementById("wz-naval-tuner-heading")?.addEventListener("input", applyNavalTunerValues);
    document.getElementById("wz-naval-tuner-scale")?.addEventListener("input", applyNavalTunerValues);
    document.getElementById("wz-naval-tuner-min")?.addEventListener("input", applyNavalTunerValues);
    document.getElementById("wz-naval-tuner-max")?.addEventListener("input", applyNavalTunerValues);
    document.getElementById("wz-naval-tuner-close")?.addEventListener("click", () => {
        clearNavalCalibration(window.__warzoneViewer);
    });
    document.getElementById("wz-naval-tuner-log")?.addEventListener("click", async (event) => {
        const subtype = getNavalTunerSubtype();
        const text = buildNavalCalibrationCopySnippet(subtype);
        const ok = await copyTextToClipboard(text);
        showCopyButtonFeedback(event.currentTarget, ok);
    });
}
function startNavalCalibration() {
    const viewer = window.__warzoneViewer;
    if (!viewer) return;
    clearNavalCalibration(viewer);

    let i = 0;
    Object.keys(DEV_NAVAL_CALIBRATION).forEach((subtype) => {
        createCalibrationNaval(viewer, subtype, DEV_NAVAL_CALIBRATION[subtype], i++);
        const headingOffset = Number(DEV_NAVAL_CALIBRATION[subtype]?.headingOffset || 0);
        const liveSubtype = getNavalLiveSubtypeKey(subtype);
        setNavalModelHeadingOffset(subtype, headingOffset);
        setNavalModelHeadingOffset(liveSubtype, headingOffset);
    });

    const tuner = ensureNavalTunerUI();
    bindNavalTunerUI();
    tuner.style.display = "block";
    loadNavalTunerValues();

    viewer.camera.cancelFlight?.();
    viewer.camera.flyTo({
        destination: Cesium.Cartesian3.fromDegrees(45.9, 24.15, 1500000),
        orientation: {
            heading: Cesium.Math.toRadians(0),
            pitch: Cesium.Math.toRadians(-78),
            roll: 0,
        },
        duration: 1.2,
    });
    console.log("=== NAVAL CALIBRATION ACTIVE ===");
    console.log("Naval calibration grid loaded on inland terrain (continues aircraft 10-column grid).");
    viewer.scene.requestRender();
}

window.__DEV_NAVAL_CALIBRATION = DEV_NAVAL_CALIBRATION;
window.startNavalCalibration = startNavalCalibration;
window.applyNavalCalibrationConfig = applyNavalCalibrationConfig;
window.clearNavalCalibration = () => clearNavalCalibration(window.__warzoneViewer);

document.addEventListener("click", (e) => {
    if (e.target.closest("#wz-dev-naval-calibrate")) {
        startNavalCalibration();
    }
});
