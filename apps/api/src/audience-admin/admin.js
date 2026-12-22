const $ = (id) => document.getElementById(id);
const message = $("message");
const status = $("status");
const labels = {
    quota: "The current email allowance has been used.", busy: "A send is in progress. Check Campaigns before continuing.",
    delivery_disabled: "Delivery is disabled. Check the approved sender and delivery settings.",
    duplicate_campaign: "This content already has an approved campaign. Continue it from Campaigns.",
    duplicate_test: "This exact test was already attempted today. Review its receipt in Campaigns.",
    audience_changed: "The eligible audience changed. Preview the recipients again before approving.",
    review_required: "A current campaign review and approval are required.",
    active_campaign_limit: "Two campaigns already have pending deliveries.",
    campaign_limit: "The campaign draft and history limit has been reached.",
    audience_limit: "The audience exceeds the 5,000-recipient campaign review limit.",
    protected_or_missing: "This account is protected or no longer available.",
};
let view = "overview";
let offset = 0;
let templates;
let review;
let previewHtml = "";
let previewTimer;
let previewVersion = 0;
let viewVersion = 0;
let deliveryRunning = false;
let sourceSummary;

async function request(action, data = {}) {
    const response = await fetch("action", {
        method: "POST", credentials: "same-origin", cache: "no-store",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, ...data }),
    });
    const type = response.headers.get("Content-Type") || "";
    const result = type.includes("application/json") ? await response.json() : null;
    if (response.ok) return result;
    const reason = labels[result?.error] || (response.status === 401 ? "Session expired. Sign in again through StratOps."
        : response.status === 403 ? "Administrator authorization is required."
            : response.status === 400 ? "Check the form fields and try again." : "The request could not be confirmed. Check the current status before retrying.");
    throw new Error(reason);
}

function add(parent, tag, text) {
    const element = document.createElement(tag);
    if (text != null) element.textContent = String(text);
    parent.append(element);
    return element;
}
function cell(row, text) { return add(row, "td", text ?? "—"); }
function timestamp(value) { return value ? new Date(value).toLocaleString() : "—"; }
function run(task) { status.textContent = ""; return Promise.resolve().then(task).catch(error => { status.textContent = error.message; }); }

function renderOverview(data) {
    $("overview").replaceChildren();
    for (const [heading, fields] of [
        ["Members", { Total: data.members.total, Verified: data.members.verified, Unverified: data.members.unverified,
            Active: data.members.active, Suspended: data.members.disabled, "Registered in the last seven days": data.members.recent }],
        ["Subscribers", { Total: data.subscribers.total, Confirmed: data.subscribers.active, Pending: data.subscribers.pending,
            Unsubscribed: data.subscribers.unsubscribed, Suppressed: data.subscribers.suppressed, "Consent recorded in the last seven days": data.subscribers.recent }],
        ["Email reservations", { "Campaign and test today": `${data.budget.campaignToday} / 50`,
            "Campaign and test this month": `${data.budget.campaignMonth} / 1,000`, "Campaign and test remaining today": data.budget.campaignRemaining,
            "Newsletter confirmations today / month": `${data.budget.newsletterToday} / ${data.budget.newsletterMonth}`,
            "Newsletter remaining today": Math.min(10 - data.budget.newsletterToday, 100 - data.budget.newsletterMonth),
            "Newsletter remaining this month": 100 - data.budget.newsletterMonth,
            "Membership emails today / month": `${data.budget.accountToday} / ${data.budget.accountMonth}`,
            "Membership remaining today": Math.min(10 - data.budget.accountToday, 100 - data.budget.accountMonth),
            "Membership remaining this month": 100 - data.budget.accountMonth }],
    ]) {
        const section = add($("overview"), "article");
        add(section, "h2", heading);
        const list = add(section, "dl");
        for (const [key, value] of Object.entries(fields)) { add(list, "dt", key); add(list, "dd", value); }
    }
}

const headings = {
    members: ["Name", "Email", "Registered", "Verified", "Status", "Last sign-in", "Session expires", "Actions"],
    subscribers: ["Email", "Status", "Source", "Subscribed", "Confirmed", "Unsubscribed", "Consent", "Updated", "Actions"],
    campaign: ["Subject", "Type", "Created", "Approved", "Status", "Recipients", "Delivery results", "Actions"],
    audit: ["Time", "Administrator ID", "Action", "Target ID"],
};
function actionButton(parent, label, operation) {
    const button = add(parent, "button", label);
    button.type = "button";
    button.addEventListener("click", () => run(async () => {
        button.disabled = true;
        try { await operation(); } finally { button.disabled = false; }
    }));
}
const directoryActions = {
    disable: ["Suspend", "This revokes the current session and prevents sign-in.", "Account suspended."],
    reactivate: ["Reactivate", "The member must sign in again and still needs a verified email.", "Account reactivated."],
    revoke_session: ["Revoke session", "The member must sign in again.", "Session revoked."],
    suppress: ["Suppress", "This blocks newsletter delivery and future signups for this address.", "Subscriber suppressed."],
};
function directoryAction(parent, item, action) {
    const [label, consequence, confirmation] = directoryActions[action];
    actionButton(parent, label, async () => {
        if (!window.confirm(`${label} ${item.email}? ${consequence}`)) return;
        await request(action, { id: item.id, confirm: true });
        await loadView();
        status.textContent = confirmation;
    });
}
function renderDirectory(rows) {
    $("columns").replaceChildren();
    $("rows").replaceChildren();
    const header = add($("columns"), "tr");
    for (const label of headings[view]) add(header, "th", label).scope = "col";
    for (const item of rows) {
        const row = add($("rows"), "tr");
        if (view === "members") {
            const accountStatus = item.suspended_at ? "Suspended" : item.verified_at ? "Active" : "Unverified";
            for (const text of [item.display_name, item.email, timestamp(item.created_at), timestamp(item.verified_at),
                item.administrator ? `${accountStatus} (Administrator)` : accountStatus,
                timestamp(item.last_sign_in_at), timestamp(item.session_expires_at)]) cell(row, text);
            const actions = cell(row, "");
            if (!item.administrator) {
                directoryAction(actions, item, item.suspended_at ? "reactivate" : "disable");
                if (item.session_expires_at) directoryAction(actions, item, "revoke_session");
            }
        } else if (view === "subscribers") {
            for (const text of [item.email, item.status, item.signup_source, timestamp(item.created_at), timestamp(item.confirmed_at),
                timestamp(item.unsubscribed_at), `${item.consent_version} · ${timestamp(item.consent_at)}`, timestamp(item.updated_at)]) cell(row, text);
            const actions = cell(row, "");
            if (item.status !== "suppressed") directoryAction(actions, item, "suppress");
        } else if (view === "campaign") {
            const outcomes = item.outcomes || {};
            for (const text of [item.subject, item.kind, timestamp(item.created_at), timestamp(item.approved_at), item.state, item.recipient_count,
                Object.entries(outcomes).map(([key, count]) => `${key}: ${count}`).join(" · ") || "Awaiting approval"]) cell(row, text);
            const actions = cell(row, "");
            if (item.state === "review") actionButton(actions, "Open draft", async () => {
                const draft = await request("draft", { id: item.id });
                view = "composer";
                document.querySelectorAll("[data-view]").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.view === view)));
                await loadView();
                for (const [name, value] of Object.entries(draft.content)) message.elements[name].value = value;
                invalidateReview();
                $("review").disabled = false;
                queuePreview();
            });
            if (templates?.campaigns && item.state === "pending" && outcomes.pending) {
                actionButton(actions, "Deliver up to 10", () => deliverBatch(item.id));
            }
        } else {
            for (const text of [timestamp(item.created_at), item.actor_id, item.action, item.target_id]) cell(row, text);
        }
    }
    if (!rows.length) {
        const empty = cell(add($("rows"), "tr"), "No matching records.");
        empty.colSpan = headings[view].length;
    }
    $("previous").disabled = offset === 0;
    $("next").disabled = rows.length < 25;
}

async function deliverBatch(id) {
    if (deliveryRunning || !window.confirm("Deliver up to ten messages to the approved audience now?")) return;
    deliveryRunning = true;
    let attempted = 0;
    let unconfirmed = false;
    try {
        for (let index = 0; index < 10; index++) {
            const result = await request("reserve", { id, confirm: true });
            if (result.complete) break;
            attempted++;
            if (result.outcome === "unconfirmed") {
                unconfirmed = true;
                break;
            }
            status.textContent = `${attempted} receipts recorded…`;
        }
        await loadView();
        status.textContent = unconfirmed
            ? `${attempted} receipts recorded. Batch paused after an unconfirmed delivery.`
            : `${attempted} receipts recorded.`;
    } catch (error) {
        await loadView();
        throw error;
    } finally { deliveryRunning = false; }
}

function fields() {
    const data = Object.fromEntries(new FormData(message));
    return { ...data, hero: Number(data.hero) };
}
function invalidateReview() {
    review = null;
    $("review-count").textContent = "";
    $("approve").hidden = true;
}
function queuePreview() {
    clearTimeout(previewTimer);
    const version = ++previewVersion;
    previewHtml = "";
    $("export-html").disabled = true;
    previewTimer = setTimeout(async () => {
        if (!message.checkValidity()) return;
        try {
            const result = await request("preview", { content: fields() });
            if (version !== previewVersion) return;
            previewHtml = result.html;
            $("export-html").disabled = false;
            $("preview").srcdoc = previewHtml;
        } catch (error) { if (version === previewVersion) status.textContent = error.message; }
    }, 450);
}
function selectTemplate() {
    const selected = templates.templates.find(item => item.id === message.elements.template.value);
    for (const [field, value] of Object.entries({ ...selected, intro: "" })) {
        if (field !== "template" && message.elements[field]) message.elements[field].value = value;
    }
    $("review").disabled = !selected.campaign;
    invalidateReview();
    queuePreview();
}

function renderSourceRows() {
    if (!sourceSummary) return;
    const query = $("source-query").value.trim().toLowerCase();
    const region = $("source-region").value;
    const statusFilter = $("source-status").value;
    const sort = $("source-sort").value;
    const reportHours = { reports24h: 24, reports48h: 48, reports72h: 72 }[sort];
    const sortValue = row => row.publisherReports?.[reportHours] ?? row[sort];
    const descending = ["lastSuccessAt", "lastFailureAt", "reports24h", "reports48h", "reports72h"].includes(sort);
    const rows = sourceSummary.sources.filter(row =>
        (!region || (row.region || "Unspecified") === region) &&
        (!statusFilter || row.availability === statusFilter || row.productivity === statusFilter) &&
        (!query || [row.id, row.publisher, row.region, row.category, row.type].some(value => value?.toLowerCase().includes(query))));
    rows.sort((a, b) => {
        const left = sortValue(a), right = sortValue(b);
        if ((left == null) !== (right == null)) return left == null ? 1 : -1;
        const order = typeof left === "number" ? left - right : String(left ?? "").localeCompare(String(right ?? ""));
        return order * (descending ? -1 : 1) || a.publisher.localeCompare(b.publisher);
    });
    const body = $("source-rows");
    body.replaceChildren();
    for (const record of rows) {
        const row = add(body, "tr");
        const failure = record.lastFailureAt ? [timestamp(record.lastFailureAt), record.lastFailure?.replaceAll("_", " "),
            record.lastFailureStage ? `Stage: ${record.lastFailureStage}` : null,
            record.lastFailureMessage,
            record.httpStatus ? `HTTP ${record.httpStatus}` : null,
            record.dependencyStatus ? `Quota store HTTP ${record.dependencyStatus}` : null].filter(Boolean).join(" · ") : "—";
        const metrics = record.cycleCounts || {};
        const counts = [
            ["Fetched", metrics.fetched], ["Parsed", metrics.parsed], ["Evaluated", metrics.evaluated],
            ["Duplicates", metrics.duplicates], ["Rejected", metrics.rejected ?? record.relevanceRejected],
            ["Invalid", record.invalidItems], ["Expired", metrics.expired], ["Accepted", metrics.accepted],
            ["Written", metrics.stored], ["Intel Wire retained", metrics.intelWire],
            ["Deferred", metrics.deferred], ["Map eligible", metrics.mapEligible],
        ].filter(([, value]) => value != null).map(([name, value]) => `${name} ${value}`);
        if (record.lastDownloadAt) counts.unshift(`Last download ${timestamp(record.lastDownloadAt)}`);
        if (record.reused || record.download === "shared") counts.unshift("Shared download");
        if (record.outcome === "completed") counts.unshift("Fetch unmeasured");
        const recent = [24, 48, 72].filter(hours => record.publicationWindows?.[hours] != null)
            .map(hours => `${hours}h ${record.publicationWindows[hours]}`);
        if (recent.length) counts.push(`Publication windows ${recent.join(" / ")}`);
        for (const rejection of record.rejectionReasons || []) counts.push(`${rejection.reason} ${rejection.count}`);
        const retained = [24, 48, 72].map(hours => {
            if (!record.sharedArticleId) return record[`reports${hours}h`];
            const total = record.publisherReports?.[hours];
            return total == null ? "Shared attribution" : `Publisher total ${total}`;
        });
        for (const value of [record.publisher, record.region, record.category, [record.type, record.job].filter(Boolean).join(" / "),
            [record.availability, record.disabledReason || record.freshness, record.productivity].filter(Boolean).join(" · "),
            timestamp(record.lastSuccessAt), failure, ...retained, counts.join(" · ")]) cell(row, value);
    }
    if (!rows.length) cell(add(body, "tr"), "No matching sources.").colSpan = 11;
}

function renderSourceSummary(data) {
    sourceSummary = data;
    const { totals, quota, conflictCycle, productivity72h } = data;
    $("source-totals").textContent = totals ? `Publishers ${totals.publishers ?? "—"} · Pipelines ${totals.pipelines ?? "—"} · Configured feeds ${totals.configured} · Enabled ${totals.enabled} · Disabled ${totals.disabled} · Healthy feeds ${data.healthAvailable ? totals.healthy : "unavailable"}`
        : "Source inventory unavailable.";
    $("source-snapshot").textContent = [`Snapshot ${timestamp(data.asOf)}`,
        data.inventory === "database_registry" ? "Database registry only" : "",
        data.inventoryLimited ? "Inventory incomplete" : "",
        !data.healthAvailable ? "Worker health unavailable" : "",
        data.healthAvailable && data.availability ? ["failed", "restricted", "cooldown", "approval required", "not configured", "stale", "unobserved", "unconfirmed"]
            .filter(state => data.availability[state]).map(state => `${data.availability[state]} ${state}`).join(" · ") : "",
        !data.reportsAvailable ? "Report totals unavailable" : data.reportsLimited ? "Report query reached its limit" : "",
    ].filter(Boolean).join(" · ");
    $("source-deduplication").textContent = [
        productivity72h?.complete ? `72h retained: ${productivity72h.retainedReports} reports across ${productivity72h.retainedSourceIds} source IDs · ${productivity72h.productiveEnabledFeeds} productive feeds · ${productivity72h.healthyEnabledFeedsWithZeroReports} healthy feeds with zero retained reports (${productivity72h.independentlyMeasuredEnabledFeeds} independently measured enabled feeds)` : "Complete 72h productivity unavailable.",
        conflictCycle ? `Conflict cycle ${timestamp(conflictCycle.at)} · Fetched ${conflictCycle.fetched ?? "unavailable"} · Duplicate reports ${conflictCycle.duplicateReports ?? "unavailable"} · Accepted after deduplication ${conflictCycle.acceptedAfterDeduplication ?? "unavailable"}` : "Conflict cycle totals unavailable.",
    ].join(" · ");
    $("source-quota").textContent = quota ?
        `${quota.provider} ${quota.day} UTC · Catalog attempts ${quota.catalogRequests ?? "—"} · Process attempts ${quota.processRequests ?? "—"} · Estimated processing units ${quota.estimatedProcessingUnits ?? "—"}`
        : "Provider quota consumption unavailable.";
    const regional = $("source-coverage");
    regional.replaceChildren();
    for (const row of [...data.coverage].sort((a, b) => a.region.localeCompare(b.region))) {
        const reports = row.reports72h == null ? "Report totals unavailable" :
            `${row.reports72h} retained 72h reports across ${row.reportSources} measured feeds with separate attribution`;
        add(regional, "li", `${row.region} · ${row.configured} configured · ${row.enabled} enabled · ${data.healthAvailable ? row.healthy : "unavailable"} healthy · ${reports}`);
    }
    if (!data.coverage.length) add(regional, "li", "Regional source coverage unavailable.");
    for (const [id, title, values] of [
        ["source-region", "All regions", data.coverage.map(row => row.region).sort()],
        ["source-status", "All statuses", [...new Set(data.sources.flatMap(row => [row.availability, row.productivity]).filter(Boolean))].sort()],
    ]) {
        const input = $(id);
        const previous = input.value;
        input.replaceChildren();
        add(input, "option", title).value = "";
        for (const value of values) add(input, "option", value).value = value;
        if (values.includes(previous)) input.value = previous;
    }
    renderSourceRows();
}

async function loadView() {
    const selected = view;
    const version = ++viewVersion;
    $("overview").hidden = selected !== "overview";
    $("composer").hidden = selected !== "composer";
    $("sources").hidden = selected !== "sources";
    $("directory").hidden = !headings[selected];
    $("search").hidden = !["members", "subscribers"].includes(selected);
    if (headings[selected]) {
        $("columns").replaceChildren();
        $("rows").replaceChildren();
        $("previous").disabled = $("next").disabled = true;
    }
    if (selected === "sources") {
        const data = await request("sources");
        if (version === viewVersion) renderSourceSummary(data);
        return;
    }
    if (selected === "composer" || selected === "campaign") {
        templates ??= await request("templates");
        if (version !== viewVersion) return;
    }
    if (selected === "composer") {
        if (!message.elements.template.options.length) {
            for (const template of templates.templates) add(message.elements.template, "option", template.subject).value = template.id;
            $("test-send").disabled = !templates.testDelivery;
            selectTemplate();
        }
        return;
    }
    const data = await request(selected, { offset, search: $("query").value, filter: $("filter").value });
    if (version !== viewVersion) return;
    if (selected === "overview") renderOverview(data);
    else renderDirectory(data);
}

document.querySelectorAll("[data-view]").forEach(button => button.addEventListener("click", () => run(async () => {
    view = button.dataset.view;
    offset = 0;
    $("query").value = "";
    $("filter").replaceChildren();
    const filters = view === "members" ? ["active", "disabled", "verified", "pending"] : ["active", "pending", "unsubscribed", "suppressed"];
    for (const option of ["all", ...filters]) {
        const label = view === "members" && option === "pending" ? "Unverified"
            : option === "disabled" ? "Suspended" : option[0].toUpperCase() + option.slice(1);
        add($("filter"), "option", label).value = option;
    }
    document.querySelectorAll("[data-view]").forEach(item => item.setAttribute("aria-pressed", String(item === button)));
    await loadView();
})));
$("search").addEventListener("submit", event => { event.preventDefault(); offset = 0; run(loadView); });
$("previous").addEventListener("click", () => { offset = Math.max(0, offset - 25); run(loadView); });
$("next").addEventListener("click", () => { offset += 25; run(loadView); });
message.addEventListener("submit", event => event.preventDefault());
message.addEventListener("input", () => { invalidateReview(); queuePreview(); });
message.elements.template.addEventListener("change", selectTemplate);
document.querySelectorAll("[data-size]").forEach(button => button.addEventListener("click", () => {
    $("preview").classList.toggle("mobile", button.dataset.size === "mobile");
    document.querySelectorAll("[data-size]").forEach(item => item.setAttribute("aria-pressed", String(item === button)));
}));
$("source-query").addEventListener("input", renderSourceRows);
for (const id of ["source-region", "source-status", "source-sort"]) $(id).addEventListener("change", renderSourceRows);
$("export-html").addEventListener("click", () => {
    if (!previewHtml) return;
    const url = URL.createObjectURL(new Blob([previewHtml], { type: "text/html" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "stratops-email-preview.html";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
});
$("test-send").addEventListener("click", () => run(async () => {
    if (!message.reportValidity() || !window.confirm("Send this test to the configured test mailbox?")) return;
    const result = await request("test_send", { confirm: true, content: fields() });
    status.textContent = result.outcome === "accepted" ? "SES accepted the test email." : "Test delivery could not be confirmed.";
}));
$("review").addEventListener("click", () => run(async () => {
    if (!message.reportValidity()) return;
    const content = fields();
    const result = await request("review", { content });
    if (JSON.stringify(content) !== JSON.stringify(fields())) return;
    review = result;
    $("review-count").textContent = `${review.recipientCount} confirmed subscribers with current consent.`;
    $("approve").hidden = !templates.campaigns || review.recipientCount === 0;
    if (!templates.campaigns) status.textContent = "Campaign delivery is disabled.";
}));
$("approve").addEventListener("click", () => run(async () => {
    if (!review || !window.confirm(`Approve this campaign for ${review.recipientCount} subscribers? Delivery is started separately from Campaigns.`)) return;
    await request("approve", { id: review.id, count: review.recipientCount, reviewVersion: review.reviewVersion, confirm: true });
    invalidateReview();
    status.textContent = "Campaign approved. Open Campaigns to start delivery.";
}));
$("sign-out").addEventListener("click", () => run(async () => {
    const response = await fetch("/api/stratops/accounts/logout", {
        method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: "{}",
    });
    if (!response.ok) throw new Error("Sign-out could not be confirmed.");
    window.location.replace("https://stratops.space/");
}));
run(loadView);
