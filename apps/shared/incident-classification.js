const VERSION = "reported-method-v1";
const LABELS = Object.freeze({
    airstrike: "Air-delivered strike", drone: "Drone strike", kamikaze: "Kamikaze drone strike",
    missile: "Missile strike", ballistic: "Ballistic missile strike", cruise: "Cruise missile strike",
    hypersonic: "Hypersonic missile strike", supersonic: "Supersonic missile strike", subsonic: "Subsonic missile strike",
    rocket: "Rocket strike", artillery: "Artillery strike", unknown: "Strike — method unknown",
});

const SPECULATIVE = /\b(?:could|would|might|may|will|possible|potential|plans?|threatens?|simulat\w*|exercise|drill|unconfirmed|unverified|alleged|denies|denied|false claims|test launch)\b/i;
const CONTEXT = /^(?:how|why|what|opinion|after|following)\b|\b(?:reacts?|condemns?|slams?|fears?|prepares?|considers?|orders?|approves?|unveils?)\b/i;
const NON_STRIKE = /\b(?:debris|wreckage|fragments?|intercept\w*|shot down|downed|crashed|failed launch)\b/i;
const DELIVERY = /\b(?:hit|hits|struck|strikes|bombed|attacked|damaged|destroyed|(?:were |was )?(?:fired|launched)\s+(?:at|against|into))\b/i;
const AIR = /\b(?:air(?:[ -]|-delivered )?strikes?|aerial bombardment|(?:aircraft|warplanes?|bombers?|fighters?|jets?|f-\d{2}s?)\s+(?:(?:led|leads?) (?:the )?bombing|bombed|struck|carried out (?:a |the )?(?:attack|strike|bombing))|dropped\s+(?:[\w-]+\s+){0,5}(?:bombs?|air-dropped munitions))\b/i;
const WEAPON = /\b(?:(?:one[ -]way(?: attack)?|kamikaze|suicide|attack)\s+(?:drones?|uavs?)|loitering munitions?|shahed(?:[ -]\d+)?|drones?|uavs?|(?:ballistic|cruise|supersonic|subsonic|hypersonic)\s+missiles?|missiles?|rockets?|tomahawks?|artillery|shelling)\b/gi;

function methodForWeapon(value) {
    if (/\b(?:one[ -]way|kamikaze|suicide|loitering|shahed)\b/i.test(value)) return "kamikaze";
    if (/drone|uav/i.test(value)) return "drone";
    if (/tomahawk|cruise/i.test(value)) return "cruise";
    if (/missile/i.test(value)) return value.toLowerCase().split(/\s+/)[0].replace(/^missiles?$/, "missile");
    if (/rocket/i.test(value)) return "rocket";
    return "artillery";
}

function lead(value) {
    return typeof value === "string" ? value.replace(/<[^>]*>/g, " ").replace(/\b(?:[A-Z]\.){2,}/g, word => word.replaceAll(".", ""))
        .replace(/\s+/g, " ").trim() : "";
}

function reportedMethod(clause) {
    // Stop at the target description or commentary so a weapon stored at a site
    // cannot become the method of attack.
    const core = clause.split(/\b(?:which|that|where)\b|[,;]\s+|\b(?:who|while|after|following|according to)\b/i, 1)[0];
    if (SPECULATIVE.test(core) || NON_STRIKE.test(core)) return null;
    const methods = new Set();
    for (const match of core.matchAll(WEAPON)) {
        const before = core.slice(0, match.index);
        const after = core.slice(match.index + match[0].length);
        const target = /^\s+(?:sites?|bases?|facilit\w*|depots?|plants?|factor\w*|systems?|defen[cs]es?|programs?|storage|warehouses?)\b/i.test(after);
        if (target || /\b(?:destroyed|targeted|hit|bombed|houses?|housed|stores?|stored|contains?|contained|housing)\s+(?:the\s+)?$/i.test(before)) continue;
        const followedByIncident = after.trim().replace(/^(?:(?:reportedly|directly|successfully|also)\s+)+/i, '').match(DELIVERY)?.index === 0;
        if (/^\s+(?:strikes?|attacks?)\b/i.test(after) ||
            followedByIncident ||
            /\b(?:hit by|struck by|attacked with)\s+(?:(?:a|an|the|several|multiple|\d+)\s+)?$/i.test(before) ||
            /\b(?:fired|launched)\s+(?:(?:a|an|the|several|multiple|\d+)\s+)?$/i.test(before) && /^\s+(?:at|against|into)\b/i.test(after)) {
            methods.add(methodForWeapon(match[0]));
        }
    }
    if (/\b(?:shelling|artillery fire)\b/i.test(core)) methods.add("artillery");
    if (methods.size > 1) return "unknown";
    if (methods.size === 1) return [...methods][0];
    return AIR.test(core) ? "airstrike" : null;
}

export function classifyReportedStrike(event = {}) {
    const title = lead(event.title || event.display_title || event.displayTitle);
    if (!title || SPECULATIVE.test(title) || CONTEXT.test(title) || NON_STRIKE.test(title) ||
        /\b(?:procurement|contracts?|prototypes?|test flight|launch test|retrospective)\b/i.test(title)) return null;
    const headline = reportedMethod(title);
    if (headline && !["unknown", "missile", "drone"].includes(headline)) return makeClassification(headline);
    const raw = event.raw || {};
    const sources = [event.summary || event.display_summary || event.displaySummary || event.description,
        event.original_source_content || event.metadata?.reviewed_incident_source_excerpt || raw._reviewed_incident_source_excerpt ||
        event.metadata?.original_source_content || raw._latest_article_update ||
        raw.full_content || raw["content:encoded"] || raw.content];
    let method = headline;
    for (const source of sources) for (const clause of lead(source).slice(0, 2200).split(/(?<=[.!?;])\s+/).slice(0, 4)) {
        if (!clause || CONTEXT.test(clause.split(/\b(?:which|that)\b/i, 1)[0])) continue;
        const reported = reportedMethod(clause);
        if (!reported) continue;
        if (!method || method === "missile" && /^(?:ballistic|cruise|hypersonic|supersonic|subsonic)$/.test(reported) ||
            method === "drone" && reported === "kamikaze") method = reported;
        break;
    }
    return method ? makeClassification(method) : null;
}

function makeClassification(method) {
    return { version: VERSION, category: "strike", method };
}

export function getIncidentClassification(event = {}) {
    const stored = event.incident_classification || event.metadata?.incident_classification || event.raw?._incident_classification;
    return stored?.version === VERSION && stored.category === "strike" && Object.hasOwn(LABELS, stored.method)
        ? makeClassification(stored.method) : null;
}

export const classifyUnknownStrike = () => makeClassification("unknown");
export const incidentClassificationLabel = classification => LABELS[classification?.method] || null;
export const incidentWeaponType = classification => ({ airstrike: "air strike", kamikaze: "kamikaze drone", unknown: null,
    ballistic: "ballistic missile", cruise: "cruise missile", hypersonic: "hypersonic missile",
    supersonic: "supersonic missile", subsonic: "subsonic missile" })[classification.method] ?? (classification.method === "unknown" ? null : classification.method);
