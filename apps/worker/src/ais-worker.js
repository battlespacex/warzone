// apps/worker/src/ais-worker.js
//
// Multi-source military AIS tracker. Provider adapters normalize observations;
// this file retains StratOps naval qualification and Supabase contracts.
//
// Ship type 35 = Military vessel (IMO standard)
// Name / hull-prefix matching is kept intentionally strict to avoid civilian traffic.
//
import { supabase } from "./supabase.js";
import { createNavalSnapshotMerger } from "./tracking/merge.js";
const mergeNavalObservations = createNavalSnapshotMerger();
import { runConfiguredProviders, providerPipelineSnapshot } from "./tracking/provider-health.js";
import { createNavalProviders } from "./tracking/naval/registry.js";
import { persistPrivateNavalHistory } from "./naval-private-history.js";
import { resolveNavalIdentity, createNavalIdentityRegistry, navalCandidateEvidence, validMmsi, validImo } from "../../shared/naval-identity.js";

// ─── Naval vessel name patterns ───────────────────────────────────────────────

const NAVAL_NAME_PATTERNS = [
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
    /\bINS\b/i,
    /\bPNS\b/i,
    /\bTCG\b/i,
    /\bJDS\b/i,
    /\bJS\s+[A-Z0-9]/i,
    /\bFGS\b/i,
    /\bIRIS\s+[A-Z0-9]/i,
    /\bRFS\b/i,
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
    /\bDESTROYER\b/i,
    /\bGUIDED MISSILE CRUISER\b/i,
    /\bFRIGATE\b/i,
    /\bCORVETTE\b/i,
    /\bSUBMARINE\b/i,
    /\bAIRCRAFT CARRIER\b/i,
    /\bHELICOPTER CARRIER\b/i,
    /\bLIGHT CARRIER\b/i,
    /\bAMPHIBIOUS ASSAULT\b/i,
    /\bLANDING HELICOPTER DOCK\b/i,
    /\bLANDING PLATFORM DOCK\b/i,
    /\bAMPHIBIOUS TRANSPORT DOCK\b/i,
    /\bMINE COUNTERMEASURE\b/i,
    /\bMINEHUNTER\b/i,
    /\bMINESWEEPER\b/i,
    /\bREPLENISHMENT\b/i,
    /\bFLEET OILER\b/i,
    /\bCOMBAT SUPPORT SHIP\b/i,
    /\bOFFSHORE PATROL VESSEL\b/i,
    /\bMISSILE BOAT\b/i,
    /\bFAST ATTACK CRAFT\b/i,
    /\bWARSHIP\b/i,
];
const CIVILIAN_VESSEL_PATTERNS = [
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
    /\bTOWING\b/i,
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
// AIS may publish historic hull identifiers or museum/retired contacts. Keep
// these out of the operational layer even when they resemble a military hull.
const NON_OPERATIONAL_NAVAL_PATTERNS = [
    /\bCV[-\s]?0?9\b/i, // USS Essex (CV-9), decommissioned in 1969.
    /\b(?:DECOMMISSIONED|RETIRED|MUSEUM(?:\s+SHIP)?|PRESERVED|SCRAPPED|STRICKEN|DISPOSED)\b/i,
];
const NAVAL_CLASS_PATTERNS = {
    carrier: /\bCVN[-\s]?\d+\b|\bCV[-\s]?\d+\b|AIRCRAFT CARRIER|HELICOPTER CARRIER|LIGHT CARRIER/i,
    destroyer: /\bDDG[-\s]?\d+\b|DESTROYER|GUIDED MISSILE DESTROYER/i,
    frigate: /\bFFG[-\s]?\d+\b|FRIGATE/i,
    corvette: /CORVETTE/i,
    cruiser: /\bCG[-\s]?\d+\b|CRUISER|GUIDED MISSILE CRUISER/i,
    submarine: /\bSSN[-\s]?\d+\b|\bSSBN[-\s]?\d+\b|\bSSK[-\s]?\d+\b|SUBMARINE/i,
    logistics: /\bAOR[-\s]?\d+\b|\bAOE[-\s]?\d+\b|\bT-AO[-\s]?\d+\b|\bT-AKE[-\s]?\d+\b|\bT-AKR[-\s]?\d+\b|REPLENISHMENT|FLEET OILER|COMBAT SUPPORT|SUPPLY SHIP/i,
    patrol: /PATROL|OFFSHORE PATROL VESSEL|\bOPV\b|FAST ATTACK|FAST ATTACK CRAFT|MISSILE BOAT|GUNBOAT/i,
    minesweeper: /MINE COUNTERMEASURE|MINEHUNTER|MINESWEEPER|\bMCM\b|\bMHC\b/i,
    amphibious: /\bLHD[-\s]?\d+\b|\bLHA[-\s]?\d+\b|\bLPD[-\s]?\d+\b|\bLPH[-\s]?\d+\b|\bLSD[-\s]?\d+\b|\bLST[-\s]?\d+\b|AMPHIBIOUS ASSAULT|LANDING HELICOPTER DOCK|LANDING PLATFORM DOCK|AMPHIBIOUS TRANSPORT DOCK|LANDING SHIP/i,
};

function normalizeString(value) {
    return String(value || "").trim();
}

function matchesPatternList(patterns, values) {
    return values.some((value) => patterns.some((pattern) => pattern.test(value)));
}

function isCivilianVesselName(name, callSign = "") {
    const haystacks = [normalizeString(name), normalizeString(callSign)].filter(Boolean);
    return matchesPatternList(CIVILIAN_VESSEL_PATTERNS, haystacks);
}

function isMilitaryVesselName(name, callSign = "") {
    const haystacks = [normalizeString(name), normalizeString(callSign)].filter(Boolean);
    return matchesPatternList(NAVAL_NAME_PATTERNS, haystacks);
}

function isKnownNonOperationalNavalContact(vessel = {}) {
    const identity = [
        vessel.name,
        vessel.callSign,
        vessel.status,
        vessel.operationalStatus,
        vessel.operational_status,
        vessel.serviceStatus,
        vessel.service_status,
        vessel.navStatus,
        vessel.operatingStatus,
    ]
        .map(normalizeString)
        .filter(Boolean)
        .join(" ");
    return NON_OPERATIONAL_NAVAL_PATTERNS.some((pattern) => pattern.test(identity));
}

// ─── Ship type 35 = military ──────────────────────────────────────────────────
// AIS ship types: 35 = Military ops.
// Keep this strict so we do not ingest civilian pilot boats, service craft, or cargo.

function isMilitaryShipType(shipType) {
    const t = Number(shipType);
    return t === 35;
}

function identifierSet(value) {
    return new Set(String(value || "").split(",").map((item) => item.replace(/\D/g, "")).filter(Boolean));
}

function callsignSet(value) {
    return new Set(String(value || "").split(",").map((item) => item.trim().toUpperCase()).filter(Boolean));
}

// ─── Vessel type classification ───────────────────────────────────────────────

function classifyVessel(name, shipType, callSign = "") {
    const n = (name || "").toUpperCase();
    const c = (callSign || "").toUpperCase();
    const haystack = `${n} ${c}`.trim();
    if (NAVAL_CLASS_PATTERNS.carrier.test(haystack)) return "carrier";
    if (NAVAL_CLASS_PATTERNS.destroyer.test(haystack)) return "destroyer";
    if (NAVAL_CLASS_PATTERNS.cruiser.test(haystack)) return "destroyer";
    if (NAVAL_CLASS_PATTERNS.frigate.test(haystack)) return "frigate";
    if (NAVAL_CLASS_PATTERNS.corvette.test(haystack)) return "corvette";
    if (NAVAL_CLASS_PATTERNS.submarine.test(haystack)) return "submarine";
    if (NAVAL_CLASS_PATTERNS.logistics.test(haystack)) return "logistics";
    if (NAVAL_CLASS_PATTERNS.patrol.test(haystack)) return "patrol";
    if (NAVAL_CLASS_PATTERNS.minesweeper.test(haystack)) return "minesweeper";
    if (NAVAL_CLASS_PATTERNS.amphibious.test(haystack)) return "naval";
    if (Number(shipType) === 35) return "naval";
    return "naval";
}

let knownMilitaryIdentifierCache = null;
function defaultKnownMilitaryIdentifiers() {
    const mmsi = process.env.NAVAL_KNOWN_MILITARY_MMSI;
    const imo = process.env.NAVAL_KNOWN_MILITARY_IMO;
    const callsigns = process.env.NAVAL_KNOWN_MILITARY_CALLSIGNS;
    const registry = process.env.NAVAL_VERIFIED_IDENTITIES_JSON || "[]";
    if (!knownMilitaryIdentifierCache || knownMilitaryIdentifierCache.mmsi !== mmsi
        || knownMilitaryIdentifierCache.imo !== imo || knownMilitaryIdentifierCache.callsigns !== callsigns
        || knownMilitaryIdentifierCache.registry !== registry) {
        const verifiedIdentities = JSON.parse(registry);
        if (!Array.isArray(verifiedIdentities)) throw new Error("NAVAL_VERIFIED_IDENTITIES_JSON must be an array");
        knownMilitaryIdentifierCache = {
            mmsi, imo, callsigns, registry, verifiedIdentities: createNavalIdentityRegistry(verifiedIdentities),
            knownMilitaryMmsi: identifierSet(mmsi),
            knownMilitaryImo: identifierSet(imo),
            knownMilitaryCallsigns: callsignSet(callsigns),
        };
    }
    return knownMilitaryIdentifierCache;
}

export function qualifyMilitaryVessel(vessel, options = {}) {
    if (!validMmsi(vessel.mmsi) && !validImo(vessel.imoNumber || vessel.imo)) return { accepted: false, reason: "invalid_identifier" };
    const defaults = options.knownMilitaryMmsi === undefined || options.knownMilitaryImo === undefined
        || options.knownMilitaryCallsigns === undefined ? defaultKnownMilitaryIdentifiers() : null;
    const {
        knownMilitaryMmsi = defaults.knownMilitaryMmsi,
        knownMilitaryImo = defaults.knownMilitaryImo,
        knownMilitaryCallsigns = defaults.knownMilitaryCallsigns,
    } = options;
    if (isKnownNonOperationalNavalContact(vessel)) return { accepted: false, reason: "non_operational" };
    const identity = resolveNavalIdentity(vessel, { records: options.verifiedIdentities
        || defaultKnownMilitaryIdentifiers().verifiedIdentities, trustEmbedded: false });
    if (identity.verification_status === "conflict") return { accepted: false, reason: "identity_conflict", identity };
    if (identity.verification_status === "verified") return {
        accepted: identity.military_status === "military", reason: identity.military_status === "military"
            ? "verified_identity" : "rejected_civilian", identity,
    };
    // A configured whitelist is an operator assertion, not a name-derived registry.
    // Commercial AIS evidence still requires an explicit verified identity to override it.
    if (identity.military_status === "commercial") return { accepted: false, reason: "rejected_civilian" };
    if (knownMilitaryMmsi.has(String(vessel.mmsi || ""))) return { accepted: true, reason: "known_military_mmsi" };
    if (knownMilitaryImo.has(String(vessel.imoNumber || ""))) return { accepted: true, reason: "known_military_imo" };
    if (knownMilitaryCallsigns.has(String(vessel.callSign || "").trim().toUpperCase())) return { accepted: true, reason: "known_military_callsign" };
    // Retain reported military candidates without upgrading AIS type/flags to verified ownership.
    if (vessel.providerMilitaryFlag === true) return { accepted: true, reason: "provider_military_flag" };
    if (isMilitaryShipType(vessel.shipType)) return { accepted: true, reason: "military_ship_type" };
    if (isMilitaryVesselName(vessel.name, vessel.callSign) || navalCandidateEvidence(vessel).confidence === "candidate") return { accepted: true, reason: "unverified_name_hint" };
    return { accepted: false, reason: "unverified_identity" };
}

export function isMilitaryVessel(vessel, options) {
    return qualifyMilitaryVessel(vessel, options).accepted;
}

// ─── Supabase upsert ──────────────────────────────────────────────────────────

function navalSourceName(vessel) {
    const providers = [...new Set((vessel.lastSourceObservations || [])
        .map((item) => String(item?.provider || item?.source || "").trim().toLowerCase())
        .filter(Boolean))];
    const labels = { fintraffic: "Fintraffic / Digitraffic", aisstream: "AISStream" };
    return providers.map((provider) => labels[provider] || provider).join(", ") || "Unknown source";
}

function navalIdentityMetadata(vessel) {
    const identity = vessel.identity || resolveNavalIdentity(vessel, { trustEmbedded: false });
    return { identity_verification: identity.identity_verification, military_status: identity.military_status,
        verification_status: identity.verification_status, identity_conflicts: identity.conflicts,
        operator: identity.operator || null, naval_force: identity.naval_force || null,
        ship_class: identity.ship_class || null, flag_country: identity.flag_state || vessel.country || null,
        observed_at: vessel.observedAt || null, qualification_reason: vessel.qualificationReason || "unverified_identity",
        qualification_level: identity.verification_status === "verified" ? "confirmed" : "probable" };
}

function buildNavalEvent(vessel) {
    const { mmsi, name, shipType, lat, lon, speed, heading, country, callSign, imoNumber } = vessel;
    const subcat = vessel.identity?.category && vessel.identity.category !== "unknown" ? vessel.identity.category : "naval";
    const speedKt = Number.isFinite(speed) ? speed.toFixed(1) : null;

    const vesselLabel = name || callSign || `Military Vessel MMSI:${mmsi}`;
    const displayName = `${subcat === "naval" ? "UNVERIFIED CONTACT" : subcat.toUpperCase()} ${vesselLabel}`;

    const title = country
        ? `${displayName} — ${country}`
        : displayName;

    const summary = [
        name ? `Vessel: ${name}` : null,
        speedKt ? `Speed: ${speedKt} kt` : null,
        heading != null ? `Heading: ${Math.round(heading)}°` : null,
        country ? `Flag: ${country}` : null,
        callSign ? `Call Sign: ${callSign}` : null,
        imoNumber ? `IMO: ${imoNumber}` : null,
        `MMSI: ${mmsi}`,
    ].filter(Boolean).join(" · ");

    return {
        // dedupe_key is the unique conflict field used by the events table
        dedupe_key: `ais-${vessel.trackIdentity}`,
        source_key: `ais-${vessel.trackIdentity}`,
        source_name: navalSourceName(vessel),
        category: vessel.identity?.military_status === "military" ? "military" : "unverified",
        subcategory: subcat,
        title,
        summary,
        lat,
        lon,
        severity: "medium",   // TEXT — valid value
        confidence: 75,          // INTEGER — was "high" (string) which caused the upsert error
        occurred_at: vessel.observedAt || null,
        report_type: "signal",
        metadata: {
            ...navalIdentityMetadata(vessel),
            mmsi,
            vessel_name: name || null,
            ship_type: shipType || null,
            vessel_class: subcat,
            speed_kts: speedKt ? parseFloat(speedKt) : null,
            heading: heading != null ? Math.round(heading) : null,
            country: country || null,
            call_sign: callSign || null,
            imo_number: imoNumber || null,
            sources: vessel.lastSourceObservations,
            source_count: vessel.sourceCount,
            corroboration: vessel.corroboration,
            source_confidence: vessel.sourceConfidence,
            source_disagreements: vessel.sourceDisagreements,
        },
    };
}

export function buildNavalTrack(vessel) {
    const { mmsi, name, shipType, lat, lon, speed, heading, country, callSign, imoNumber } = vessel;
    const vesselClass = vessel.identity?.category && vessel.identity.category !== "unknown" ? vessel.identity.category : "naval";
    const vesselLabel = name || callSign || `Military Vessel MMSI:${mmsi}`;

    return {
        track_key: `ais-${vessel.trackIdentity}`,
        track_type: "naval",
        category: vessel.identity?.military_status === "military" ? "military" : "unverified",
        subcategory: vesselClass,
        source_name: navalSourceName(vessel),
        title: country ? `${vesselLabel} — ${country}` : vesselLabel,
        lat,
        lon,
        altitude_ft: null,
        speed_kts: Number.isFinite(speed) ? Math.round(speed) : null,
        heading_deg: Number.isFinite(heading) ? Math.round(heading) : null,
        region: null,
        country: country || null,
        status: "active",
        occurred_at: vessel.observedAt || null,
        updated_at: vessel.observedAt || null,
        metadata: {
            ...navalIdentityMetadata(vessel),
            mmsi,
            vessel_name: name || null,
            ship_type: shipType ?? null,
            vessel_class: vesselClass,
            call_sign: callSign || null,
            imo_number: imoNumber ?? null,
            sources: vessel.lastSourceObservations,
            source_count: vessel.sourceCount,
            corroboration: vessel.corroboration,
            source_confidence: vessel.sourceConfidence,
            source_disagreements: vessel.sourceDisagreements,
        },
    };
}

function buildNavalTrackHistoryRow(vessel) {
    const { mmsi, name, shipType, lat, lon, speed, heading, callSign } = vessel;
    if (!mmsi) return null;
    const shipTypeCode = Number(vessel.shipTypeCode ?? shipType);
    return {
        mmsi,
        vessel_name: name || callSign || `Military Vessel MMSI:${mmsi}`,
        ship_type: Number.isFinite(shipTypeCode) ? Math.round(shipTypeCode) : null,
        vessel_class: vessel.vesselClass || "naval",
        lat,
        lon,
        speed_kts: Number.isFinite(speed) ? Number(speed) : null,
        heading_deg: Number.isFinite(heading) ? Number(heading) : null,
        status: "active",
        last_seen_at: vessel.observedAt || null,
    };
}

async function upsertNavalEvents(events) {
    if (!events.length) return;

    // onConflict: "dedupe_key" — this is the unique column on the events table.
    // "source_key" has no unique constraint so the old upsert was silently failing.
    const { error } = await supabase
        .from("events")
        .upsert(events, { onConflict: "dedupe_key", ignoreDuplicates: false });

    if (error) {
        console.error("[ais] Supabase upsert error:", error.message);
        throw error;
    } else {
        console.log(`[ais] Upserted ${events.length} naval vessel events`);
    }
}

async function upsertNavalTracks(tracks) {
    if (!tracks.length) return 0;
    const { error } = await supabase
        .from("tracks")
        .upsert(tracks, { onConflict: "track_key", ignoreDuplicates: false });
    if (error) {
        console.error("[ais] Naval tracks upsert error:", error.message);
        throw error;
    } else {
        console.log(`[ais] Upserted ${tracks.length} naval tracks`);
        return tracks.length;
    }
}

async function upsertNavalTrackHistory(rows) {
    if (!rows.length) return;
    const { error } = await supabase
        .from("naval_tracks_log")
        .upsert(rows, { onConflict: "mmsi", ignoreDuplicates: false });
    if (error) {
        console.error("[ais] Naval history upsert error:", error.message);
        throw error;
    } else {
        console.log(`[ais] Upserted ${rows.length} naval history rows`);
    }
}

async function endReconciledNavalTracks(trackKeys) {
    if (!trackKeys.length) return;
    const { error } = await supabase
        .from("tracks")
        .update({ status: "ended", updated_at: new Date().toISOString() })
        .in("track_key", trackKeys);
    if (error) console.error("[ais] Temporary naval track reconciliation error:", error.message);
}

function toLegacyVessel(observation) {
    const finiteOrNull = (value) => {
        if (value === null || value === undefined || value === "") return null;
        const number = Number(value);
        return Number.isFinite(number) ? number : null;
    };
    return {
        mmsi: observation.mmsi,
        trackIdentity: observation.mmsi || (observation.imo ? `imo-${observation.imo}` : ""),
        imoNumber: observation.imo || null,
        callSign: observation.callsign || "",
        name: observation.vessel_name || "",
        lat: finiteOrNull(observation.latitude),
        lon: finiteOrNull(observation.longitude),
        speed: finiteOrNull(observation.speed_kts),
        heading: finiteOrNull(observation.heading_deg),
        shipType: observation.ship_type ?? null,
        shipTypeCode: observation.ship_type_code ?? null,
        country: observation.country || "",
        militaryHint: Boolean(observation.military_hint),
        providerMilitaryFlag: Boolean(observation.provider_military_flag),
        navStatus: observation.nav_status || "",
        operatingStatus: observation.operating_status || "",
        operator: observation.operator || "",
        metadata: observation.metadata || {},
        sourceCount: observation.source_count || 1,
        corroboration: observation.corroboration || "single-source",
        sourceConfidence: observation.source_confidence || 60,
        lastSourceObservations: observation.last_source_observations || [],
        sourceDisagreements: observation.source_disagreements || 0,
        observedAt: observation.observed_at,
    };
}

const temporaryTrackByImo = new Map();
const reportedDisabledProviders = new Set();
const committedNavalWrites = new Map();
const committedPrivateNavalWrites = new Map();

function privateHistorySignature(vessel) {
    return JSON.stringify([
        vessel.mmsi, vessel.imoNumber, vessel.callSign, vessel.name, vessel.operator,
        vessel.country, vessel.vesselClass, vessel.lat, vessel.lon, vessel.speed,
        vessel.heading, vessel.observedAt, vessel.sourceConfidence,
        vessel.lastSourceObservations, vessel.qualificationReason,
    ]);
}

export function selectChangedNavalWrites(events, tracks, historyRows, committed = new Map()) {
    const historyByMmsi = new Map(historyRows.map((row) => [String(row.mmsi), row]));
    const selected = { events: [], tracks: [], history: [], signatures: [] };
    tracks.forEach((track, index) => {
        const event = events[index];
        const history = historyByMmsi.get(String(track.metadata?.mmsi || ""));
        const signature = JSON.stringify([event, track, history || null]);
        if (committed.get(track.track_key) === signature) return;
        selected.events.push(event);
        selected.tracks.push(track);
        if (history) selected.history.push(history);
        selected.signatures.push([track.track_key, signature]);
    });
    return selected;
}

const defaultPersistence = Object.freeze({
    upsertEvents: upsertNavalEvents,
    upsertTracks: upsertNavalTracks,
    upsertHistory: upsertNavalTrackHistory,
    endAliases: endReconciledNavalTracks,
});

export async function runAisWorker(options = {}) {
    const ownsProviders = !Array.isArray(options.providers);
    const providers = ownsProviders ? createNavalProviders() : options.providers;
    const persistence = options.persistence || defaultPersistence;
    const logger = options.logger || console;
    const qualificationOptions = defaultKnownMilitaryIdentifiers();
    for (const provider of providers) {
        if (provider.enabled !== false) continue;
        if (reportedDisabledProviders.has(provider.id) && options.reportProviderStates !== true) continue;
        logger.log?.(`[ais:${provider.id}] DISABLED${provider.disabledReason ? ` ${provider.disabledReason}` : ""}`);
        reportedDisabledProviders.add(provider.id);
    }

    const liveProviders = providers.filter((provider) => provider.enrichmentOnly !== true);
    const enrichmentProviders = providers.filter((provider) => provider.enrichmentOnly === true);
    const providerResults = await runConfiguredProviders("ais", liveProviders, { logger });
    if (ownsProviders) {
        for (const provider of providers) provider.shutdown?.();
    }
    const priority = new Map(providers.map((provider) => [provider.id, provider.priority]));
    let aisStreamDiagnostics = null;
    const providerDiagnostics = {};
    const acceptedByProviderObservation = new WeakMap();
    let observations = providerResults.flatMap(({ provider, observations: items, diagnostics }) => {
        providerDiagnostics[provider.id] = diagnostics || {};
        let providerMilitary = 0;
        const prioritized = items.map((item) => {
            const accepted = isMilitaryVessel(toLegacyVessel(item), qualificationOptions);
            if (accepted) providerMilitary++;
            const observation = { ...item, priority: priority.get(item.source || provider.id) ?? 999 };
            acceptedByProviderObservation.set(observation, accepted);
            return observation;
        });
        if (provider.id === "aisstream") {
            aisStreamDiagnostics = diagnostics || {};
            if (diagnostics?.connected) logger.log?.("[ais:aisstream] CONNECTED");
            logger.log?.(`[ais:aisstream] received=${diagnostics?.received || 0} position=${diagnostics?.position || 0} static=${diagnostics?.static || 0} unique_mmsi=${diagnostics?.unique_mmsi || 0} candidates=${items.length} military=${providerMilitary}`);
        } else if (provider.id === "fintraffic") {
            if (diagnostics?.connected) logger.log?.("[ais:fintraffic] CONNECTED");
            logger.log?.(`[ais:fintraffic] received=${diagnostics?.received || 0} location=${diagnostics?.location || 0} metadata=${diagnostics?.metadata || 0} malformed=${diagnostics?.malformed || 0} invalid=${diagnostics?.invalid || 0} unique_mmsi=${diagnostics?.unique_mmsi || 0} candidates=${items.length} military=${providerMilitary}`);
        } else {
            logger.log?.(`[ais:${provider.id}] fetched=${diagnostics?.fetched ?? items.length} normalized=${diagnostics?.normalized ?? items.length} valid=${diagnostics?.valid ?? items.length} military=${providerMilitary}`);
        }
        return prioritized;
    });

    for (const provider of enrichmentProviders) {
        if (provider.enabled === false) continue;
        const liveMmsi = [...new Set(observations.map((item) => String(item.mmsi || "").replace(/\D/g, "")).filter(Boolean))];
        const cached = provider.getCachedObservations?.(liveMmsi) || [];
        const cachedMmsi = new Set(cached.map((item) => item.mmsi));
        observations.push(...cached.map((item) => ({ ...item, priority: priority.get(provider.id) ?? 999 })));

        const lookupCandidate = observations.find((item) => item.source !== provider.id && item.mmsi
            && !cachedMmsi.has(item.mmsi) && (acceptedByProviderObservation.get(item)
                ?? isMilitaryVessel(toLegacyVessel(item), qualificationOptions)));
        if (!lookupCandidate) {
            if (cached.length) logger.log?.(`[ais:${provider.id}] cache_hits=${cached.length}`);
            else if (options.reportProviderStates === true) logger.log?.(`[ais:${provider.id}] DEGRADED idle_no_enrichment_candidate`);
            continue;
        }

        const enrichmentResult = await runConfiguredProviders("ais", [{
            ...provider,
            fetchObservations: () => provider.fetchObservations({ mmsis: [lookupCandidate.mmsi] }),
        }], { logger });
        for (const result of enrichmentResult) {
            const diagnostics = result.diagnostics || {};
            const status = diagnostics.quota_blocked || diagnostics.interval_blocked ? "DEGRADED" : "HEALTHY";
            logger.log?.(`[ais:${provider.id}] ${status} fetched=${result.observations.length} cached=${diagnostics.cached === true ? 1 : 0} quota_remaining=${diagnostics.quota_remaining ?? "unknown"}`);
            observations.push(...result.observations.map((item) => ({ ...item, priority: priority.get(provider.id) ?? 999 })));
        }
    }

    const canonical = mergeNavalObservations(observations, {
        freshnessMs: Number(process.env.NAVAL_CORROBORATION_WINDOW_MS) || 5 * 60_000,
        maxSpeedKts: Number(process.env.NAVAL_MAX_PLAUSIBLE_SPEED_KTS) || 80,
    });
    const qualificationCounts = {
        known_military_mmsi: 0,
        known_military_imo: 0,
        known_military_callsign: 0,
        military_name_match: 0,
        provider_military_flag: 0,
        military_ship_type: 0,
        non_operational: 0,
        rejected_civilian: 0,
    };
    const military = [];
    for (const observation of canonical) {
        const vessel = toLegacyVessel(observation);
        const qualification = qualifyMilitaryVessel(vessel, qualificationOptions);
        qualificationCounts[qualification.reason] = (qualificationCounts[qualification.reason] || 0) + 1;
        if (qualification.reason === "identity_conflict") logger.warn?.(`[ais] identity_conflict mmsi=${vessel.mmsi || "unknown"}`);
        if (qualification.accepted) military.push({
            ...vessel,
            name: qualification.identity?.vessel_name || vessel.name,
            operator: qualification.identity?.operator || "",
            country: qualification.identity?.flag_state || vessel.country,
            qualificationReason: qualification.reason,
            identity: qualification.identity || resolveNavalIdentity(vessel, { trustEmbedded: false }),
            vesselClass: qualification.identity?.category === "unknown" ? "naval" : qualification.identity?.category || "naval",
        });
    }
    const corroborated = military.filter((vessel) => vessel.sourceCount > 1).length;
    const validPosition = observations.filter((item) => item.latitude != null && item.longitude != null && Number.isFinite(Number(item.latitude)) && Number.isFinite(Number(item.longitude))).length;
    logger.log?.(`[ais] raw=${observations.length} valid_position=${validPosition} known_military_mmsi=${qualificationCounts.known_military_mmsi} known_military_imo=${qualificationCounts.known_military_imo} known_military_callsign=${qualificationCounts.known_military_callsign} military_name_match=${qualificationCounts.military_name_match} military_ship_type=${qualificationCounts.military_ship_type + qualificationCounts.provider_military_flag} rejected_civilian=${qualificationCounts.rejected_civilian} non_operational=${qualificationCounts.non_operational} canonical=${military.length} corroborated=${corroborated}`);

    const events = military.map(buildNavalEvent);
    const tracks = military.map(buildNavalTrack);
    const historyRows = military.map(buildNavalTrackHistoryRow).filter(Boolean);
    const aliasesToEnd = [];
    for (const vessel of military) {
        const imo = String(vessel.imoNumber || "");
        if (!imo) continue;
        if (!vessel.mmsi) {
            temporaryTrackByImo.set(imo, `ais-${vessel.trackIdentity}`);
            continue;
        }
        const temporaryKey = temporaryTrackByImo.get(imo);
        const canonicalKey = `ais-${vessel.trackIdentity}`;
        if (temporaryKey && temporaryKey !== canonicalKey) aliasesToEnd.push(temporaryKey);
        temporaryTrackByImo.delete(imo);
    }
    await persistence.endAliases?.([...new Set(aliasesToEnd)]);
    const writes = persistence === defaultPersistence
        ? selectChangedNavalWrites(events, tracks, historyRows, committedNavalWrites)
        : { events, tracks, history: historyRows, signatures: [] };
    await persistence.upsertEvents(writes.events);
    const upserted = await persistence.upsertTracks(writes.tracks);
    await persistence.upsertHistory(writes.history);
    let privateHistory = null;
    if (options.privateHistoryEnabled ?? process.env.NAVAL_PRIVATE_HISTORY_ENABLED === "true") {
        const cache = options.privateHistoryCache || committedPrivateNavalWrites;
        const signatures = new Map();
        const pending = military.filter((vessel) => {
            const signature = privateHistorySignature(vessel);
            if (cache.get(vessel.trackIdentity) === signature) return false;
            signatures.set(vessel, signature);
            return true;
        });
        if (pending.length) {
            try {
                privateHistory = await (options.persistPrivateHistory || persistPrivateNavalHistory)(pending);
                for (const vessel of pending) {
                    cache.delete(vessel.trackIdentity);
                    cache.set(vessel.trackIdentity, signatures.get(vessel));
                }
                while (cache.size > 50_000) cache.delete(cache.keys().next().value);
            } catch (error) {
                privateHistory = { error: true };
                logger.error?.(`[ais] Private naval history write failed: ${error?.message || error}`);
            }
        }
    }
    for (const [key, signature] of writes.signatures) {
        committedNavalWrites.delete(key);
        committedNavalWrites.set(key, signature);
    }
    while (committedNavalWrites.size > 50_000) {
        committedNavalWrites.delete(committedNavalWrites.keys().next().value);
    }
    logger.log?.(`[ais] candidates=${canonical.length} military=${military.length} canonical=${military.length} corroborated=${corroborated} upserted=${upserted}`);

    return {
        provider_count: providers.length,
        raw: observations.length,
        valid_position: validPosition,
        military: military.length,
        canonical: military.length,
        corroborated,
        upserted,
        private_history: privateHistory,
        qualification: qualificationCounts,
        aisstream: aisStreamDiagnostics,
        providers: providerDiagnostics,
        provider_states: providerPipelineSnapshot("ais", providers, providerDiagnostics),
        registry_validation: qualificationOptions.verifiedIdentities.validation,
    };
}

export async function runVesselApiDiagnostic(mmsi, { logger = console } = {}) {
    const provider = createNavalProviders().find((item) => item.id === "vesselapi");
    if (!provider?.enabled) {
        logger.log?.(`[ais:vesselapi] DISABLED${provider?.disabledReason ? ` ${provider.disabledReason}` : ""}`);
        return { observation: null, diagnostics: { disabled: true } };
    }
    const result = await provider.lookupVesselByMmsi(mmsi, { automatic: false });
    const status = result.diagnostics?.quota_blocked ? "DEGRADED" : "HEALTHY";
    logger.log?.(`[ais:vesselapi] ${status} mmsi=${String(mmsi || "").replace(/\D/g, "")} cached=${result.diagnostics?.cached === true ? 1 : 0} quota_remaining=${result.diagnostics?.quota_remaining ?? "unknown"}`);
    return result;
}
