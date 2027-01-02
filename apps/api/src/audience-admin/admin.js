const $ = (id) => document.getElementById(id);
const message = $("message");
const dirtyDialogs = new Set();
const openDialogs = [];
const status = {
    set textContent(value) { notify(value); },
    get textContent() { return feedback().textContent; },
};
function feedback() {
    return openDialogs.filter(dialog => dialog.open).reverse()
        .map(dialog => dialog.querySelector(".dialog-feedback")).find(Boolean) || $("status");
}
function notify(value, kind = "info") {
    const target = feedback();
    target.dataset.kind = kind;
    target.textContent = value;
}
function openDialog(id) {
    const dialog = $(id);
    if (!dialog.open) {
        dialog.returnValue = "";
        const feedback = dialog.querySelector(".dialog-feedback");
        if (feedback) feedback.textContent = "";
        dialog.showModal();
        openDialogs.push(dialog);
        dialog.addEventListener("close", () => {
            const index = openDialogs.indexOf(dialog);
            if (index !== -1) openDialogs.splice(index, 1);
        }, { once: true });
    }
    return dialog;
}
function confirmAction(message) {
    $("confirm-message").textContent = message;
    const dialog = openDialog("confirm-dialog");
    return new Promise(resolve => dialog.addEventListener("close", () => resolve(dialog.returnValue === "confirm"), { once: true }));
}
async function closeAdminDialog(dialog) {
    if (dirtyDialogs.has(dialog.id) && !(await confirmAction("Discard unsaved changes?"))) return;
    if (dialog.id === "composer" && dirtyDialogs.has(dialog.id)) selectTemplate();
    dirtyDialogs.delete(dialog.id);
    dialog.close();
}
for (const dialog of document.querySelectorAll("dialog")) {
    dialog.addEventListener("cancel", event => {
        event.preventDefault();
        void closeAdminDialog(dialog);
    });
    dialog.addEventListener("click", event => {
        if (event.target.closest("[data-close-dialog]")) void closeAdminDialog(dialog);
    });
}
const labels = {
    quota: "The current email allowance has been used.", busy: "A send is in progress. Check Campaigns before continuing.",
    confirmation_busy: "Two confirmation requests are in progress. Try again when one finishes.",
    delivery_disabled: "Delivery is disabled. Check the approved sender and delivery settings.",
    newsletter_ses_disabled: "Newsletter SMTP delivery is disabled.",
    newsletter_sender_unverified: "Newsletter delivery requires a verified sender.",
    newsletter_smtp_endpoint_invalid: "Configure an Amazon SES SMTP endpoint on port 587.",
    newsletter_from_invalid: "The newsletter From address must be noreply@stratops.space.",
    newsletter_sender_identity_invalid: "Configure a valid newsletter sender identity.",
    newsletter_smtp_credentials_invalid: "Configure valid newsletter SMTP credentials.",
    newsletter_smtp_unavailable: "The newsletter SMTP sender is unavailable.",
    newsletter_signing_unavailable: "Newsletter delivery requires database configuration and a valid token signing key.",
    newsletter_mailing_details_required: "This action requires a valid sender identity and mailing address.",
    duplicate_campaign: "This content already has an approved campaign. Continue it from Campaigns.",
    duplicate_test: "This exact test was already attempted today. Review its receipt in Campaigns.",
    audience_changed: "The eligible audience changed. Preview the recipients again before approving.",
    review_required: "A current campaign review and approval are required.",
    active_campaign_limit: "Two campaigns already have pending deliveries.",
    campaign_limit: "The campaign draft and history limit has been reached.",
    audience_limit: "The audience exceeds the 5,000-recipient campaign review limit.",
    protected_or_missing: "This account is protected or no longer available.",
    source_probe_required: "Run a successful source test with recent eligible articles before enabling this feed.",
    source_not_manageable: "This source is held or is managed outside the conflict news registry.",
    source_not_testable: "This source does not have a reviewed public test endpoint.",
    source_control_unavailable: "Source administration is unavailable. Check worker diagnostics.",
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
let sourceImport;
let sourceEditing;
let hideSourceDuplicates = false;
const selectedSources = new Set();
const selectedImportRows = new Set();
const expandedSourceRegions = new Set();
let visibleRows = [];
const selection = new Set();
let selectVisible;
let confirmationTimer;
let confirmationClockOffset = 0;
let confirmationControls = [];
const isPeopleView = value => value === "members" || value === "subscribers";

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
    const error = new Error(reason);
    error.retryable = response.status === 429;
    throw error;
}

function add(parent, tag, text) {
    const element = document.createElement(tag);
    if (text != null) element.textContent = String(text);
    parent.append(element);
    return element;
}
function cell(row, text) { return add(row, "td", text ?? "—"); }
function timestamp(value) { return value ? new Date(value).toLocaleString() : "—"; }
function run(task) {
    return Promise.resolve().then(task).catch(error => {
        if (error.matches) showSourceDetails("Duplicate Source Warning", [
            ["Submitted source", [error.submitted?.publisher, error.submitted?.url].filter(Boolean).join(" · ")],
            ...error.matches.map(match => [match.id, duplicateDescription(match)]),
        ]);
        else notify(error.message, "error");
    });
}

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
    for (const [kind, title, recent] of [
        ["members", "Recent member registrations", data.recentMembers],
        ["subscribers", "Recent newsletter subscriptions", data.recentSubscribers],
    ]) {
        const section = add($("overview"), "article");
        add(section, "h2", title);
        const list = add(section, "ul");
        for (const item of recent || []) {
            const state = kind === "subscribers" ? subscriptionLabels[item.status] : "";
            const row = add(list, "li", [item.email, timestamp(item.created_at), state].filter(Boolean).join(" · "));
            if (item.unread) addNewBadge(row);
        }
        if (!recent?.length) add(section, "p", "No registrations in the last seven days.");
        const unread = (recent || []).filter(item => item.unread).map(item => item.id);
        if (unread.length) actionButton(section, "Mark these registrations as read", () => reviewRegistrations(kind, unread));
    }
}

const headings = {
    members: ["Select", "Name", "Email", "Registered", "Verified", "Status", "Role", "Newsletter Subscription", "Last sign-in", "Session expires", "Actions"],
    subscribers: ["Select", "Email", "Status", "Source", "Subscribed", "Confirmed", "Unsubscribed", "Consent", "Updated", "Actions"],
    campaign: ["Subject", "Type", "Created", "Approved", "Status", "Recipients", "Delivery results", "Actions"],
    audit: ["Time", "Administrator", "Action", "Affected record", "Result"],
};
function actionButton(parent, label, operation) {
    const button = add(parent, "button", label);
    button.type = "button";
    button.addEventListener("click", () => run(async () => {
        button.disabled = true;
        try { await operation(); } finally { button.disabled = false; }
    }));
    return button;
}
const directoryActions = {
    disable: ["Suspend Account", "This revokes the current session and prevents sign-in."],
    reactivate: ["Reinstate Account", "The member must sign in again and still needs a verified email."],
    revoke_session: ["Revoke Session", "The member must sign in again."],
    promote: ["Make Administrator", "This grants dashboard access after the member signs in again."],
    demote: ["Remove Administrator", "This removes dashboard access and revokes the current session."],
    subscribe: ["Subscribe", "Eligible records with documented consent receive a confirmation request."],
    unsubscribe: ["Unsubscribe", "This stops newsletter delivery and records the opt-out."],
    send_confirmation: ["Send Subscription Confirmation", "This sends a new confirmation link for an eligible pending request."],
    suppress: ["Suppress", "This blocks newsletter delivery and future signups for this address."],
};
const subscriptionLabels = { active: "Subscribed", unsubscribed: "Unsubscribed", none: "Not subscribed",
    pending: "Pending confirmation", suppressed: "Suppressed" };
const resultLabels = { ok: "Completed", confirmation_sent: "Confirmation accepted for delivery",
    confirmation_reserved: "Confirmation reserved for delivery",
    confirmation_cancelled: "Confirmation cancelled because it was no longer eligible",
    confirmation_check_unavailable: "Confirmation was cancelled because recipient eligibility could not be checked",
    confirmation_required: "Confirmation required", consent_required: "Use the subscriber’s own signup to record consent",
    suppressed: "Address is suppressed", unchanged: "Already in the requested state", confirmation_cooldown: "Confirmation cooldown active",
    last_administrator: "The last eligible administrator is protected", member_ineligible: "A verified, active member is required",
    quota: "Newsletter confirmation quota reached", protected_or_missing: "Account is protected or no longer available",
    failed: "Operation failed", delivery_unconfirmed: "The mail server did not confirm acceptance. Check the current status before sending again." };

function confirmationAvailability(value, now) {
    const minutes = Math.ceil((Date.parse(value) - now) / 60000);
    const availability = `Another confirmation is available at ${timestamp(value)}.`;
    return minutes > 0 ? `${minutes} min remaining. ${availability}` : availability;
}

function updateConfirmationControls() {
    const now = Date.now() + confirmationClockOffset;
    let delay = Infinity;
    confirmationControls = confirmationControls.filter(({ buttons, note, availableAt }) => {
        const remaining = Date.parse(availableAt) - now;
        for (const button of buttons) button.disabled = remaining > 0;
        note.hidden = remaining <= 0;
        if (remaining <= 0) return false;
        note.textContent = confirmationAvailability(availableAt, now);
        delay = Math.min(delay, remaining % 60000 || 60000);
        return true;
    });
    if (Number.isFinite(delay)) confirmationTimer = setTimeout(updateConfirmationControls, delay);
}

const auditActions = {
    review: "Review Campaign", approve: "Approve Campaign", reserve: "Reserve Campaign Delivery",
    test_send: "Send Test Email", settle: "Record Delivery Result",
};

function renderAuditRow(row, item) {
    cell(row, timestamp(item.created_at));
    cell(row, [item.actor_name, item.actor_email].filter(Boolean).join(" · ") || "Administrator unavailable");
    const label = directoryActions[item.action]?.[0] || auditActions[item.action] || "Recorded Action";
    cell(row, label);
    const target = [item.target_name, item.target_email].filter(Boolean).join(" · ");
    const fallback = ["review", "approve"].includes(item.action) ? "Campaign"
        : ["reserve", "test_send", "settle"].includes(item.action) ? "Email delivery" : "Record unavailable";
    cell(row, target || fallback);
    const result = cell(row, resultLabels[item.result] || item.result);
    const details = add(result, "details");
    add(details, "summary", "Audit details");
    add(details, "div", `Administrator ID ${item.actor_id ?? "—"}`);
    add(details, "div", `Target ID ${item.target_id ?? "—"}`);
    if (label === "Recorded Action") add(details, "div", `Action code ${item.action}`);
}

function addNewBadge(parent) {
    add(parent, "span", "NEW").className = "audience-badge";
}
function updateNotifications(counts) {
    if (!counts) return;
    for (const [kind, count] of Object.entries({ ...counts, overview: counts.members + counts.subscribers })) {
        const badge = $(`${kind}-count`);
        badge.textContent = count ? String(count) : "";
        badge.hidden = !count;
        if (count) badge.setAttribute("aria-label", `${count} unread registrations`);
    }
}
async function reviewRegistrations(kind, ids) {
    const receipt = await request("review_notifications", { kind, ids });
    updateNotifications(receipt.notifications);
    await loadView();
}
function subscriptionActions(parent, item, current) {
    if (current === "suppressed") return;
    const subscribe = current !== "active" && directoryAction(parent, item, "subscribe");
    if (current === "pending") {
        const resend = directoryAction(parent, item, "send_confirmation");
        const availableAt = item.confirmation_available_at;
        if (Date.parse(availableAt) > Date.now() + confirmationClockOffset) {
            const note = add(parent, "div");
            confirmationControls.push({ buttons: [subscribe, resend], note, availableAt });
        }
    }
    if (current === "pending" || current === "active") directoryAction(parent, item, "unsubscribe");
}
function directoryAction(parent, item, action) {
    const [label, consequence] = directoryActions[action];
    return actionButton(parent, label, async () => {
        if (!await confirmAction(`${label} ${item.email}? ${consequence}`)) return;
        const receipt = await request(action, { id: item.id, kind: view, confirm: true });
        await loadView();
        const itemResult = receipt.results[0];
        status.textContent = itemResult?.confirmation_available_at
            ? confirmationAvailability(itemResult.confirmation_available_at, Date.now() + confirmationClockOffset)
            : resultLabels[itemResult?.result] || "The operation could not be confirmed.";
        if (itemResult?.audit_unconfirmed) status.textContent += " The audit receipt could not be verified.";
    });
}
function selectionCheckbox(parent, label) {
    const box = add(parent, "input");
    box.type = "checkbox";
    box.setAttribute("aria-label", label);
    return box;
}
function updateSelection() {
    if (!isPeopleView(view)) return;
    selectVisible.checked = visibleRows.length > 0 && selection.size === visibleRows.length;
    selectVisible.indeterminate = selection.size > 0 && selection.size < visibleRows.length;
    $("bulk").hidden = selection.size === 0;
    $("selection-count").textContent = `${selection.size} selected`;
    for (const box of $("rows").querySelectorAll("input[data-record-id]")) box.checked = selection.has(box.dataset.recordId);
}
function renderDirectory(rows) {
    selection.clear();
    visibleRows = rows;
    $("columns").replaceChildren();
    $("rows").replaceChildren();
    const header = add($("columns"), "tr");
    for (const label of headings[view]) {
        const th = add(header, "th", label === "Select" ? "" : label);
        th.scope = "col";
        if (label !== "Select") continue;
        selectVisible = selectionCheckbox(th, "Select all visible rows");
        selectVisible.disabled = !rows.length;
        selectVisible.addEventListener("change", () => {
            selection.clear();
            if (selectVisible.checked) for (const item of visibleRows) selection.add(item.id);
            updateSelection();
        });
    }
    for (const item of rows) {
        const row = add($("rows"), "tr");
        if (isPeopleView(view)) {
            const box = selectionCheckbox(cell(row, ""), `Select ${item.email}`);
            box.dataset.recordId = item.id;
            box.addEventListener("change", () => {
                if (box.checked) selection.add(item.id);
                else selection.delete(item.id);
                updateSelection();
            });
        }
        if (view === "members") {
            const accountStatus = item.suspended_at ? "Suspended" : item.verified_at ? "Active" : "Unverified";
            cell(row, item.display_name);
            const email = cell(row, item.email);
            if (item.unread) addNewBadge(email);
            for (const text of [timestamp(item.created_at), timestamp(item.verified_at), accountStatus,
                item.administrator ? "Administrator" : "Standard User", subscriptionLabels[item.subscription_status],
                timestamp(item.last_sign_in_at), timestamp(item.session_expires_at)]) cell(row, text);
            const actions = cell(row, "");
            if (!item.protected && (!item.administrator || item.admin_management)) {
                directoryAction(actions, item, item.suspended_at ? "reactivate" : "disable");
                if (item.session_expires_at) directoryAction(actions, item, "revoke_session");
                if (item.admin_management && (item.administrator || (item.verified_at && !item.suspended_at))) {
                    directoryAction(actions, item, item.administrator ? "demote" : "promote");
                }
            }
            subscriptionActions(actions, item, item.subscription_status);
        } else if (view === "subscribers") {
            const email = cell(row, item.email);
            if (item.unread) addNewBadge(email);
            for (const text of [subscriptionLabels[item.status], item.signup_source, timestamp(item.created_at), timestamp(item.confirmed_at),
                timestamp(item.unsubscribed_at), `${item.consent_version} · ${timestamp(item.consent_at)}`, timestamp(item.updated_at)]) cell(row, text);
            const actions = cell(row, "");
            subscriptionActions(actions, item, item.status);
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
            renderAuditRow(row, item);
        }
    }
    if (!rows.length) {
        const empty = cell(add($("rows"), "tr"), "No matching records.");
        empty.colSpan = headings[view].length;
    }
    $("previous").disabled = offset === 0;
    $("next").disabled = rows.length < 25;
    if (isPeopleView(view)) {
        $("review-directory").hidden = !rows.some(item => item.unread);
        updateSelection();
    }
}

async function deliverBatch(id) {
    if (deliveryRunning || !await confirmAction("Deliver up to ten messages to the approved audience now?")) return;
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

function getMatchingSourceRows() {
    const query = $("source-query").value.trim().toLowerCase();
    const region = $("source-region").value;
    const statusFilter = $("source-status").value;
    const type = $("source-type").value;
    const permission = $("source-permission")?.value;
    const sort = $("source-sort").value;
    const reportHours = { reports24h: 24, reports48h: 48, reports72h: 72 }[sort];
    const sortValue = row => row.publisherReports?.[reportHours] ?? row[sort];
    const descending = ["lastSuccessAt", "lastFailureAt", "reports24h", "reports48h", "reports72h"].includes(sort);
    const rows = sourceSummary.sources.filter(row =>
        (!region || (row.region || "Unspecified") === region) && (!type || row.type === type) &&
        (!statusFilter || row.availability === statusFilter || row.productivity === statusFilter || row.registryStatus === statusFilter) &&
        (!permission || row.permission === permission) &&
        (!query || [row.id, row.publisher, row.region, row.category, row.type, row.endpoint, row.country].some(value => value?.toLowerCase().includes(query))));
    rows.sort((a, b) => {
        const left = sortValue(a), right = sortValue(b);
        if ((left == null) !== (right == null)) return left == null ? 1 : -1;
        const order = typeof left === "number" ? left - right : String(left ?? "").localeCompare(String(right ?? ""));
        return order * (descending ? -1 : 1) || a.publisher.localeCompare(b.publisher);
    });
    return rows;
}

function renderSourceRows() {
    if (!sourceSummary) return;
    renderReviewedSources();
    const rows = getMatchingSourceRows();
    const byRegion = new Map();
    for (const source of rows) {
        const region = source.region || "Unspecified";
        if (!byRegion.has(region)) byRegion.set(region, []);
        byRegion.get(region).push(source);
    }
    const regional = $("source-coverage");
    regional.replaceChildren();
    const sort = $("source-coverage-sort").value;
    const coverage = sourceSummary.coverage.filter(row => byRegion.has(row.region));
    coverage.sort((a, b) => {
        if (sort === "region") return a.region.localeCompare(b.region);
        const left = sort === "lastSuccessAt" ? Date.parse(a[sort]) : a[sort];
        const right = sort === "lastSuccessAt" ? Date.parse(b[sort]) : b[sort];
        return (Number.isFinite(right) ? right : -1) - (Number.isFinite(left) ? left : -1) || a.region.localeCompare(b.region);
    });
    for (const record of coverage) {
        const row = add(regional, "tr");
        const button = add(cell(row, ""), "button", record.region);
        button.type = "button";
        const expanded = expandedSourceRegions.has(record.region);
        button.setAttribute("aria-expanded", String(expanded));
        button.addEventListener("click", () => {
            if (expanded) expandedSourceRegions.delete(record.region);
            else expandedSourceRegions.add(record.region);
            renderSourceRows();
            [...regional.querySelectorAll("button[aria-expanded]")].find(item => item.textContent === record.region)?.focus();
        });
        for (const value of [record.configured, record.enabled, sourceSummary.healthAvailable ? record.healthy : null,
            sourceSummary.healthAvailable ? record.unhealthy : null, record.fetched, record.retained, record.rejected,
            record.reports24h, record.reports72h, timestamp(record.lastSuccessAt)]) cell(row, value);
        if (!expanded) continue;
        const details = cell(add(regional, "tr"), "");
        details.colSpan = 11;
        const template = $("source-details-template").content.cloneNode(true);
        renderIndividualSources(template.querySelector("[data-source-details]"), byRegion.get(record.region));
        details.append(template);
    }
    if (!coverage.length) cell(add(regional, "tr"), "No matching configured sources.").colSpan = 11;
}

function renderIndividualSources(body, rows) {
    for (const record of rows) {
        const row = add(body, "tr");
        const selectCell = cell(row, "");
        if (Number.isSafeInteger(sourceSummary?.revision)) {
            const select = add(selectCell, "input");
            select.type = "checkbox";
            select.setAttribute("aria-label", `Select ${record.publisher}`);
            const key = `${record.job}/${record.id}`;
            select.checked = selectedSources.has(key);
            select.addEventListener("change", () => {
                if (select.checked) selectedSources.add(key);
                else selectedSources.delete(key);
                updateSourceSelectionButtons();
            });
        }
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
        const retained = [24, 72].map(hours => {
            if (!record.sharedArticleId) return record[`reports${hours}h`];
            const total = record.publisherReports?.[hours];
            return total == null ? "Shared attribution" : `Publisher total ${total}`;
        });
        for (const value of [record.publisher, [record.type, record.job].filter(Boolean).join(" / "), record.endpoint,
            record.country, record.enabled ? "Enabled" : "Disabled", record.permission, record.validationStatus,
            [record.availability, record.disabledReason || record.freshness, record.productivity].filter(Boolean).join(" · "),
            timestamp(record.lastSuccessAt), timestamp(record.latestPublication), failure,
            retained.map(value => value ?? "—").join(" / "), counts.join(" · ")]) cell(row, value);
        const actions = cell(row, "");
        if (Number.isSafeInteger(sourceSummary?.revision)) {
            actionButton(actions, "Source Details", () => showSourceDetails(record.publisher, [
                ["ID", record.id], ["Name", record.name], ["Family", record.family],
                ["Origin", record.origin], ["Status", record.registryStatus], ["Region", record.region],
                ["Language", record.language], ["Interval", record.interval], ["Attribution", record.attributionRequirements],
                ["Notes", record.notes],
            ]));
            actionButton(actions, "Edit Source", () => openSourceEditor(record));
            if (record.runtimeMode === "managed") {
                if (["rss", "atom"].includes(record.type) && record.endpoint) {
                    actionButton(actions, "Test Source", () => testSelectedSources([record]));
                }
                actionButton(actions, "Review Permission", async () => {
                    const { permission, attributionConfirmed } = await reviewPermission(record.permission) || {};
                    if (!permission) return;
                    await sourceRegistryRequest("permission", { keys: [`${record.job}/${record.id}`], permission, attributionConfirmed, confirm: true });
                    await loadView();
                });
                if (record.enabled || record.registryStatus === "Ready to enable") {
                    actionButton(actions, record.enabled ? "Disable" : "Enable", () => setSelectedSources(record.enabled ? "disable" : "enable", [record]));
                }
            }
        }
        if (record.reuseDocumentation) {
            const link = add(actions, "a", "Publisher reuse terms");
            link.href = record.reuseDocumentation;
            link.target = "_blank";
            link.rel = "noopener noreferrer";
        }
        if (record.sourceControl?.testable) actionButton(actions, "Test feed", async () => {
            const result = await request("source_control", { id: record.id, operation: "test" });
            await loadView();
            const rejections = Object.entries(result.rejections || {})
                .map(([reason, count]) => `${count} ${reason.replaceAll("_", " ")}`).join(", ");
            const summary = result.ok
                ? `${result.entries} entries · ${result.recent72h} published in 72h · latest ${timestamp(result.latestPublication)}${result.eligible == null ? "" : ` · ${result.eligible} eligible context reports`}${result.cached ? " · cached test" : ""}.`
                : `Source test could not verify the response${result.httpStatus ? ` (HTTP ${result.httpStatus})` : ""}.`;
            showSourceDetails("Source Test Results", [[record.publisher, summary], ["Excluded", rejections]]);
        });
        if (record.sourceControl?.manageable && (record.enabled || !record.sourceControl.requiresProbe || record.sourceControl.probeReady)) {
            actionButton(actions, record.enabled ? "Disable" : "Enable", async () => {
                const operation = record.enabled ? "disable" : "enable";
                if (Number.isSafeInteger(sourceSummary?.revision)) return setSelectedSources(operation, [record]);
                if (!await confirmAction(`${record.enabled ? "Disable" : "Enable"} ${record.publisher} for scheduled collection?`)) return;
                await request("source_control", { id: record.id, operation, confirm: true });
                status.textContent = "Saved. The change takes effect on the next scheduled conflict collection.";
            });
        }
    }
}

function renderReviewedSources() {
    const candidates = sourceSummary.reviewedCandidates || [];
    const query = $("source-query").value.trim().toLowerCase();
    const matches = candidates.filter(({ publisher, region, endpoint, reason }) =>
        !query || [publisher, region, endpoint, reason].some(value => value.toLowerCase().includes(query)));
    $("source-review-count").textContent = `Disabled source candidates (${matches.length} of ${candidates.length})`;
    const body = $("source-review");
    const rows = document.createDocumentFragment();
    for (const record of matches) {
        const row = add(rows, "tr");
        for (const value of [record.publisher, record.region, record.endpoint,
            `${record.decision.replaceAll("_", " ")}. ${record.reason}`]) cell(row, value);
        const evidence = cell(row, "");
        if (record.evidence) {
            const link = add(evidence, "a", "Review evidence");
            link.href = record.evidence;
            link.target = "_blank";
            link.rel = "noopener noreferrer";
        }
    }
    if (!matches.length) cell(add(rows, "tr"), "No matching review candidates.").colSpan = 5;
    body.replaceChildren(rows);
}

async function sourceRegistryRequest(operation, data = {}) {
    const response = await fetch("source-registry", { method: "POST", credentials: "same-origin", cache: "no-store",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ operation, ...data }) });
    if (response.ok && ["export", "template"].includes(operation)) return response.blob();
    const result = response.headers.get("Content-Type")?.includes("application/json") ? await response.json() : null;
    if (response.ok) return result;
    if (result?.exact) {
        throw Object.assign(new Error("Duplicate feed"), { matches: result.exact, submitted: result.submitted });
    }
    const errors = {
        source_invalid_workbook: "The workbook is invalid, exceeds a limit, or contains formulas or external links.",
        source_revision_changed: "The registry changed. Refresh and preview the changes again.",
        source_not_eligible: "A selected source is awaiting permission or technical validation.",
        source_inventory_unavailable: "Complete source inventory is unavailable. Refresh after the worker synchronizes.",
    };
    const error = new Error(errors[result?.error] || `Source operation could not be completed (HTTP ${response.status}).`);
    error.retryable = response.status === 429;
    throw error;
}

function downloadSourceFile(name, content) {
    const url = URL.createObjectURL(content);
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function openSourceEditor(record = {}, correction = null) {
    sourceEditing = { id: record.id, job: record.job, correction };
    const form = $("source-editor");
    form.reset();
    for (const field of form.elements) {
        if (!field.name) continue;
        if (field.type === "checkbox") field.checked = record.enabled === true;
        else if (record[field.name] != null) field.value = record[field.name];
        field.disabled = record.runtimeMode === "static" && ((!record.canManageEndpoint && ["endpoint", "type", "articlePath"].includes(field.name)) ||
            (field.name === "enabled" && !record.sourceControl?.manageable));
    }
    $("source-editor-title").textContent = correction ? `Correct Row ${correction}` : record.id ? "Edit Source" : "Add Source";
    dirtyDialogs.delete("source-editor-dialog");
    openDialog("source-editor-dialog");
    form.elements.publisher.focus();
}

function showSourceDetails(title, fields, articles = []) {
    $("source-detail-title").textContent = title;
    const list = $("source-detail-fields");
    list.replaceChildren();
    for (const [label, value] of fields) if (value != null && value !== "") {
        add(list, "dt", label);
        add(list, "dd", value);
    }
    const previews = $("source-test-articles");
    previews.replaceChildren();
    for (const article of articles) {
        if (!/^https:\/\//i.test(article.url)) continue;
        const link = add(add(previews, "p"), "a", article.title);
        link.href = article.url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
    }
    openDialog("source-detail-dialog");
}
function reviewPermission(current) {
    const value = $("permission-value");
    const attestation = $("permission-attestation");
    value.value = ["approved", "unconfirmed", "restricted"].includes(current) ? current : "unconfirmed";
    attestation.checked = false;
    attestation.required = value.value === "approved";
    const dialog = openDialog("permission-dialog");
    return new Promise(resolve => dialog.addEventListener("close", () =>
        resolve(dialog.returnValue === "save" ? { permission: value.value, attributionConfirmed: attestation.checked } : null), { once: true }));
}
function updateSourceSelectionButtons() {
    const empty = !sourceSummary || visibleSourceSelection().length === 0;
    for (const operation of ["test", "enable", "disable"]) $("source-" + operation + "-selected").disabled = empty;
}

function duplicateDescription(match) {
    return [match.reason, match.publisher, match.url, match.id, match.region, match.category, match.pipeline,
        match.enabled ? "enabled" : "disabled", match.rowNumber ? `row ${match.rowNumber}` : ""].filter(Boolean).join(" · ");
}

function showExistingSource(match) {
    const record = sourceSummary.sources.find(item => item.job === match.pipeline && item.id === match.id);
    if (!record) return;
    showSourceDetails(record.publisher, [
        ["Source ID", record.id], ["URL", record.endpoint], ["Pipeline", record.job],
        ["Region", record.region], ["Category", record.category], ["Status", record.enabled ? "Enabled" : "Disabled"],
    ]);
}

function probeDescription(result) {
    return [result.ok ? "Connected" : "Connection failed", result.httpStatus ? `HTTP ${result.httpStatus}` : "",
        result.adapterCompatible === true ? "Compatible feed" : "", result.entries != null ? `${result.entries} entries` : "",
        result.recent72h != null ? `${result.recent72h} published in 72h` : "", result.latestPublication ?
            `Latest ${timestamp(result.latestPublication)}` : "", result.eligible != null ? `${result.eligible} eligible context reports` : "",
        result.reason].filter(Boolean).join(" · ");
}

function renderSourcePreview(preview, keepSelection = false) {
    sourceImport = preview;
    if (!keepSelection) {
        selectedImportRows.clear();
        hideSourceDuplicates = false;
        for (const row of preview.rows) if (["new", "modified"].includes(row.status)) selectedImportRows.add(row.number);
    }
    const summary = preview.summary;
    $("source-import-counts").textContent = `${summary.total} detected · ${summary.new} new · ${summary.modified} modified · ${summary.unchanged} unchanged · ${summary.duplicate} duplicates · ${summary.invalid} invalid · ${summary.permissionReview} need permission review · ${summary.technicalValidation} need testing · ${summary.eligible} eligible`;
    const body = $("source-import-rows");
    body.replaceChildren();
    const available = preview.rows.filter(row => ["new", "modified"].includes(row.status));
    $("source-import-all").checked = available.length > 0 && available.every(row => selectedImportRows.has(row.number));
    $("source-import-apply").disabled = !available.some(row => selectedImportRows.has(row.number));
    for (const record of preview.rows) {
        if (hideSourceDuplicates && record.status === "duplicate") continue;
        const row = add(body, "tr");
        const selection = cell(row, "");
        if (available.includes(record)) {
            const check = add(selection, "input");
            check.type = "checkbox";
            check.checked = selectedImportRows.has(record.number);
            check.setAttribute("aria-label", `Select row ${record.number}`);
            check.addEventListener("change", () => {
                if (check.checked) selectedImportRows.add(record.number);
                else selectedImportRows.delete(record.number);
                $("source-import-all").checked = available.every(item => selectedImportRows.has(item.number));
                $("source-import-apply").disabled = !selectedImportRows.size;
            });
        }
        cell(row, record.number);
        cell(row, record.status);
        const details = cell(row, "");
        for (const description of [record.submitted ? [record.submitted.publisher, record.submitted.url].join(" · ") : "",
            record.next?.publisher, record.reason, record.hold, ...(record.changes || []).map(change =>
                `${change.field} · ${change.before ?? "—"} → ${change.after ?? "—"}`),
            ...(record.exact || []).map(duplicateDescription), ...(record.overlaps || []).map(duplicateDescription)]) {
            if (description) add(details, "div", description);
        }
        if (record.testResult) add(details, "p", probeDescription(record.testResult));
        for (const article of record.articles || []) {
            if (!/^https:\/\//i.test(article.url)) continue;
            const link = add(add(details, "div"), "a", article.title);
            link.href = article.url;
            link.target = "_blank";
            link.rel = "noopener noreferrer";
        }
        const actions = cell(row, "");
        if (record.status === "invalid") {
            actionButton(actions, "Correct Row", () => openSourceEditor(record.draft, record.number));
        }
        if (available.includes(record) && record.next.runtimeMode === "managed" && ["rss", "atom"].includes(record.next.type)) {
            actionButton(actions, "Test Source", async () => {
                renderSourcePreview(await sourceRegistryRequest("test_preview", { preview: preview.id, rows: [record.number] }), true);
            });
        }
        for (const match of (record.exact || []).filter(match => !match.rowNumber)) {
            actionButton(actions, `View Existing Source · ${match.id}`, () => showExistingSource(match));
            actionButton(actions, `Edit Existing Source · ${match.id}`, async () => {
                renderSourcePreview(await sourceRegistryRequest("match_existing", {
                    preview: preview.id, row: record.number, id: match.id, pipeline: match.pipeline,
                }));
            });
        }
    }
    if (available.length) dirtyDialogs.add("source-import-preview");
    else dirtyDialogs.delete("source-import-preview");
    openDialog("source-import-preview");
}

const visibleSourceSelection = () => sourceSummary.sources.filter(row => selectedSources.has(`${row.job}/${row.id}`));

async function testSelectedSources(records) {
    if (!records.length || records.length > 25) throw new Error("Select 1 to 25 sources.");
    const results = [];
    const articles = [];
    for (const [index, row] of records.entries()) {
        status.textContent = `Testing ${row.publisher} (${index + 1} of ${records.length}).`;
        const test = () => row.runtimeMode === "managed" ? sourceRegistryRequest("test", { keys: [`${row.job}/${row.id}`] }) :
            request("source_control", { operation: "test", id: row.id });
        try {
            let result;
            try { result = await test(); }
            catch (error) {
                if (!error.retryable && !error.message.includes("429")) throw error;
                status.textContent = `Waiting for the worker’s one-minute test limit before testing ${row.publisher}.`;
                await new Promise(resolve => setTimeout(resolve, 60_000));
                result = await test();
            }
            const validation = result.validation || result;
            results.push([row.publisher, probeDescription(validation)]);
            articles.push(...(validation.previews || []));
        } catch (error) { results.push([row.publisher, error.message]); }
    }
    await loadView();
    showSourceDetails("Source Test Results", results, articles);
}

async function setSelectedSources(operation, records) {
    if (!records.length || records.length > 25) throw new Error("Select 1 to 25 sources.");
    if (!await confirmAction(`${operation === "enable" ? "Enable" : "Disable"} ${records.length} selected source(s)?`)) return;
    await sourceRegistryRequest(operation, { keys: records.map(row => `${row.job}/${row.id}`), confirm: true });
    await loadView();
    notify("Source configuration saved.", "success");
}

function renderTrackerSources(trackers) {
    const body = $("tracker-source-rows");
    body.replaceChildren();
    const summaries = [];
    for (const [domain, label] of [["aircraft", "Aircraft"], ["naval", "Naval"]]) {
        const tracker = trackers?.[domain];
        if (!tracker) { summaries.push(`${label} diagnostics unavailable`); continue; }
        const cycle = tracker.cycle;
        const cycleInfo = !cycle ? "Awaiting collection" : cycle.failed ? `Cycle failed ${timestamp(cycle.completedAt)}`
            : `Cycle ${timestamp(cycle.completedAt)} · ${cycle.raw ?? "—"} received · ${cycle.accepted ?? "—"} eligible · ${cycle.delivered ?? "—"} track rows written`;
        summaries.push(`${label} ${tracker.enabled ? "enabled" : "disabled"} · ${cycleInfo}`);
        for (const provider of tracker.providers) {
            const row = add(body, "tr");
            for (const value of [label, provider.id,
                [provider.status.toLowerCase(), provider.disabledReason?.toLowerCase().replaceAll("_", " ")].filter(Boolean).join(" · "),
                timestamp(provider.lastAttemptAt), timestamp(provider.lastSuccessAt),
                [provider.lastFailureReason?.replaceAll("_", " "), provider.lastFailureAt && timestamp(provider.lastFailureAt)].filter(Boolean).join(" · ") || "—",
                provider.auth, provider.rateLimited ? `Rate limited · retry ${timestamp(provider.nextRetryAt)}` : "—",
                provider.observations === 0 ? "Successful empty response" : provider.observations,
                `${provider.freshness} · ${timestamp(provider.latestObservationAt)}`, provider.scope]) cell(row, value);
        }
    }
    $("tracker-source-cycles").textContent = summaries.join(" | ");
}

function renderSourceSummary(data) {
    sourceSummary = data;
    renderTrackerSources(data.trackers);
    updateSourceSelectionButtons();
    $("source-management").hidden = !Number.isSafeInteger(data.revision);
    $("source-review-count").parentElement.hidden = Number.isSafeInteger(data.revision);
    const { totals, quota, conflictCycle, productivity72h } = data;
    const research = $("research-source-status");
    research.replaceChildren();
    if (!Array.isArray(data.research)) add(research, "li").textContent = "Historical source status unavailable.";
    for (const dataset of data.research || []) {
        const row = add(research, "li");
        const sourceLink = add(row, "a");
        sourceLink.href = dataset.terms;
        sourceLink.textContent = dataset.name;
        const counts = [["Collected", dataset.stats.fetched], ["Retained", dataset.stats.retained],
            ["Rejected", dataset.stats.rejected], ["Missing values", dataset.stats.missing],
            ["Duplicates", dataset.stats.duplicates], ["Outside historical window", dataset.stats.outsideWindow]]
            .filter(([, value]) => value != null).map(([label, value]) => `${label} ${value}`);
        row.append(" ", [dataset.license, dataset.outcome, dataset.reason?.replaceAll("_", " "),
            dataset.stale ? "Stale snapshot" : null, `Last attempt ${timestamp(dataset.attemptedAt)}`,
            `Last successful collection ${timestamp(dataset.collectedAt)}`, ...counts].filter(Boolean).join(" · "));
    }
    $("source-totals").textContent = totals ? `Publishers ${totals.publishers ?? "—"} · Pipelines ${totals.pipelines ?? "—"} · Configured feeds ${totals.configured} · Enabled ${totals.enabled} · Disabled ${totals.disabled} · Healthy feeds ${data.healthAvailable ? totals.healthy : "unavailable"}`
        : "Source inventory unavailable.";
    $("source-snapshot").textContent = [`Snapshot ${timestamp(data.asOf)}`,
        data.inventory === "database_registry" ? "Database registry only" : "",
        data.inventoryLimited ? "Inventory incomplete" : "",
        !data.healthAvailable ? "Worker health unavailable" : "",
        Number.isSafeInteger(data.revision) ? `Registry revision ${data.revision} · worker ${data.sync?.status === "current" &&
            data.sync.revision === data.revision ? "synchronized" : "pending or unavailable"} · ${timestamp(data.sync?.checkedAt)}` : "",
        data.healthAvailable && data.availability ? ["failed", "restricted", "cooldown", "approval required", "not configured", "stale", "unobserved", "unconfirmed"]
            .filter(state => data.availability[state]).map(state => `${data.availability[state]} ${state}`).join(" · ") : "",
        !data.reportsAvailable ? "Report totals unavailable" : data.reportsLimited ? "Report query reached its limit" : "",
    ].filter(Boolean).join(" · ");
    $("source-deduplication").textContent = [
        productivity72h?.complete ? `72h retained: ${productivity72h.retainedReports} reports across ${productivity72h.retainedSourceIds} source IDs · ${productivity72h.productiveEnabledFeeds} productive feeds · ${productivity72h.healthyEnabledFeedsWithZeroReports} healthy feeds with zero retained reports (${productivity72h.independentlyMeasuredEnabledFeeds} independently measured enabled feeds)` : "Complete 72h productivity unavailable.",
        conflictCycle ? `Conflict cycle ${timestamp(conflictCycle.at)} · Fetched ${conflictCycle.fetched ?? "unavailable"} · Duplicate reports ${conflictCycle.duplicateReports ?? "unavailable"} · Accepted after deduplication ${conflictCycle.acceptedAfterDeduplication ?? "unavailable"}` : "Conflict cycle totals unavailable.",
        ...((conflictCycle?.locationScopes || []).map(row => {
            const scope = row.scope.replaceAll("_", " ");
            const levels = [["Verified location", row.verifiedLocation], ["Approximate locality", row.approximateLocality],
                ["Country level", row.countryLevel], ["Regional level", row.regionLevel], ["Subject context", row.subjectContext],
                ["Unresolved", row.unresolved]].filter(([, value]) => value != null);
            return `${scope} (reports processed in this cycle): ${levels.map(([label, value]) => `${label} ${value}`).join(", ")}`;
        })),
        conflictCycle?.breakdown ? [
            `Within-feed duplicates ${conflictCycle.breakdown.feedDuplicates ?? "unavailable"}`,
            `Cross-feed duplicate URLs ${conflictCycle.breakdown.crossFeedDuplicates ?? "unavailable"}`,
            ...conflictCycle.breakdown.reasons.map(entry => `${entry.reason} ${entry.count}`),
            `Unclassified differences ${conflictCycle.breakdown.unclassified ?? "unavailable"}`,
            `Failed sources ${conflictCycle.breakdown.failedSources ?? "unavailable"}`,
            `Source parse failures ${conflictCycle.breakdown.parseFailedSources ?? "unavailable"}`
        ].join(" · ") : "",
    ].join(" · ");
    $("source-quota").textContent = quota ?
        `${quota.provider} ${quota.day} UTC · Catalog attempts ${quota.catalogRequests ?? "—"} · Process attempts ${quota.processRequests ?? "—"} · Estimated processing units ${quota.estimatedProcessingUnits ?? "—"}`
        : "Provider quota consumption unavailable.";
    for (const [id, title, values] of [
        ["source-region", "All regions", data.coverage.map(row => row.region).sort()],
        ["source-type", "All source types", [...new Set(data.sources.map(row => row.type).filter(Boolean))].sort()],
        ["source-status", "All statuses", [...new Set(data.sources.flatMap(row => [row.availability, row.productivity, row.registryStatus]).filter(Boolean))].sort()],
        ["source-permission", "All permissions", [...new Set(data.sources.map(row => row.permission).filter(Boolean))].sort()],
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

let xNews;
let xEditing;
let xSettingsRevision;
let xSettingsDirty = false;
let xLoading = false;
const xDate = at => at ? new Date(at).toLocaleString() : "—";
const xCosts = micros => (micros / 1_000_000).toFixed(3);

async function xRequest(action, data = {}) {
    const response = await fetch("x-news", {
        method: "POST", credentials: "same-origin", cache: "no-store",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, ...data }),
    });
    const body = response.headers.get("Content-Type")?.includes("application/json") ? await response.json() : null;
    if (response.ok) return body;
    throw new Error({
        x_revision_changed: "X source settings changed. Refresh before saving.",
        x_active_limit: "Disable an active source before activating another. The limit is six.",
        x_duplicate_handle: "That X username is already registered.",
        x_invalid_configuration: "Check the source fields and use an interval from 5 to 1,440 minutes.",
        x_source_missing: "This source was removed. Refresh the list.",
    }[body?.error] || "X source administration is unavailable.");
}

function renderXNews() {
    if (!xNews) return;
    const { config, status: scheduled, usage, references, ready } = xNews;
    const active = config.sources.filter(source => source.enabled).length;
    const stateById = new Map(scheduled.map(source => [source.id, source]));
    const refs = new Map(references.map(source => [source.id, source]));
    $("x-counts").textContent = `${active} active of 6 allowed · ${config.sources.length - active} inactive`;
    $("x-readiness").textContent = !config.enabled ? "X ingestion is off." : ready === true ? "Worker is ready."
        : ready === false ? "Worker is held. Confirm approved use, credentials and billing cycle on the server."
            : "Worker readiness is unavailable.";
    $("x-budget").textContent = `UTC day ${usage.day}/110 reads (estimated USD $${xCosts(usage.dayMicros)}) · Billing cycle ${usage.reads}/3,400 reads (estimated USD $${xCosts(usage.micros)} of $17) · Cycle ends ${xDate(usage.reset)}` +
        (usage.warning ? ` · ${usage.warning}% budget threshold reached` : "") +
        (usage.held ? " · Insufficient allowance for another full page" : "") + ". Actual charges are in the X Developer Console.";
    const search = $("x-search").value.trim().toLowerCase();
    const filter = $("x-filter").value;
    const rows = document.createDocumentFragment();
    for (const source of config.sources) {
        if (filter !== "all" && (filter === "active") !== source.enabled) continue;
        if (![source.name, source.handle, source.category, source.region].join(" ").toLowerCase().includes(search)) continue;
        const row = $("x-row-template").content.firstElementChild.cloneNode(true);
        row.dataset.id = source.id;
        const scan = stateById.get(source.id);
        for (const [field, value] of Object.entries({
            name: source.name, handle: `@${source.handle}`,
            scope: [source.category, source.region].filter(Boolean).join(" · ") || "—",
            interval: `${source.interval ?? config.interval} min${source.interval === null ? " (default)" : ""}`,
            status: !source.enabled ? "Inactive" : !config.enabled ? "Paused" : ready !== true ? "Worker held" : scan?.error || "Active",
            success: xDate(scan?.lastSuccessAt), next: ready === true ? xDate(scan?.nextAt) : "—",
            post: xDate(scan?.lastPostAt), count: scan?.retrieved ?? "—",
        })) row.querySelector(`[data-field="${field}"]`).textContent = value;
        const reference = refs.get(source.id);
        if (reference && /^https:\/\/x\.com\/[a-z0-9_]{1,15}\/status\/\d{1,19}$/i.test(reference.url)) {
            const link = row.querySelector('[data-field="reference"]');
            link.href = reference.url;
            link.hidden = false;
        }
        const toggle = row.querySelector('[data-action="toggle"]');
        toggle.textContent = source.enabled ? "Deactivate" : "Activate";
        toggle.disabled = !source.enabled && active >= 6;
        rows.append(row);
    }
    $("x-rows").replaceChildren(rows);
}

async function loadXNews(version = viewVersion) {
    if (xLoading) return;
    xLoading = true;
    try {
        const data = await xRequest("snapshot");
        if (view !== "x-news" || version !== viewVersion) return;
        xNews = data;
        if (!xSettingsDirty) {
            const form = $("x-settings");
            form.elements.enabled.checked = data.config.enabled;
            form.elements.interval.value = data.config.interval;
            form.elements.applyAll.checked = false;
            xSettingsRevision = data.config.revision;
        }
        renderXNews();
    } finally { xLoading = false; }
}

function editXSource(source) {
    if (!xNews) return;
    const form = $("x-source-editor");
    form.reset();
    xEditing = { id: source?.id || "", revision: xNews.config.revision };
    $("x-editor-title").textContent = source ? "Edit X source" : "Add X source";
    for (const name of ["name", "handle", "category", "region", "authorId", "rssSourceId", "interval"]) {
        form.elements[name].value = source?.[name] ?? "";
    }
    form.elements.enabled.checked = source?.enabled === true;
    form.elements.enabled.disabled = !source?.enabled && xNews.config.sources.filter(item => item.enabled).length >= 6;
    openDialog("x-source-dialog");
}

async function saveXNews(action, data) {
    while (xLoading) await new Promise(resolve => setTimeout(resolve, 25));
    const receipt = await xRequest(action, data);
    return receipt.notified ? "X settings saved. Worker notified." : "X settings saved. The worker will pick them up on its next configuration check.";
}

$("x-settings").addEventListener("input", () => { xSettingsDirty = true; });
$("x-settings").addEventListener("submit", event => {
    event.preventDefault();
    const { enabled, interval, applyAll } = event.currentTarget.elements;
    run(async () => {
        const result = await saveXNews("settings", { revision: xSettingsRevision, enabled: enabled.checked,
            interval: Number(interval.value), applyAll: applyAll.checked });
        xSettingsDirty = false;
        await loadXNews();
        notify(result);
    });
});
$("x-source-editor").addEventListener("input", () => dirtyDialogs.add("x-source-dialog"));
$("x-source-editor").addEventListener("submit", event => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = Object.fromEntries(new FormData(form));
    run(async () => {
        const result = await saveXNews("save", { revision: xEditing.revision, source: {
            ...data, id: xEditing.id, enabled: form.elements.enabled.checked, interval: data.interval ? Number(data.interval) : null,
        } });
        dirtyDialogs.delete("x-source-dialog");
        $("x-source-dialog").close();
        await loadXNews();
        notify(result);
    });
});
$("x-rows").addEventListener("click", event => {
    const button = event.target.closest("[data-action]");
    if (!button || !xNews) return;
    const source = xNews.config.sources.find(item => item.id === button.closest("tr")?.dataset.id);
    if (!source) return;
    if (button.dataset.action === "edit") { editXSource(source); return; }
    const revision = xNews.config.revision;
    run(async () => {
        const removing = button.dataset.action === "delete";
        if (removing && !(await confirmAction(`Delete @${source.handle} from X sources?`))) return;
        const result = removing ? await saveXNews("delete", { revision, id: source.id })
            : await saveXNews("save", { revision, source: { ...source, enabled: !source.enabled } });
        await loadXNews();
        notify(result);
    });
});
$("x-add").addEventListener("click", () => editXSource());
$("x-refresh").addEventListener("click", () => run(async () => {
    if (xSettingsDirty && !(await confirmAction("Discard unsaved X settings?"))) return;
    xSettingsDirty = false;
    await loadXNews();
}));
$("x-search").addEventListener("input", renderXNews);
$("x-filter").addEventListener("change", renderXNews);
setInterval(() => {
    if (view === "x-news" && !document.hidden && !$("x-rows").contains(document.activeElement)) {
        void loadXNews().catch(() => {});
    }
}, 15_000);

async function loadView() {
    const selected = view;
    const version = ++viewVersion;
    clearTimeout(confirmationTimer);
    confirmationControls = [];
    $("overview").hidden = selected !== "overview";
    $("sources").hidden = selected !== "sources";
    $("x-news").hidden = selected !== "x-news";
    $("directory").hidden = !headings[selected];
    $("search").hidden = !isPeopleView(selected);
    $("review-directory").hidden = true;
    $("bulk").hidden = true;
    document.querySelectorAll("[data-member-filter]").forEach(field => { field.hidden = selected !== "members"; });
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
    if (selected === "x-news") {
        await loadXNews(version);
        return;
    }
    if (selected === "campaign") {
        templates ??= await request("templates");
        if (version !== viewVersion) return;
    }
    const data = await request(selected, { offset, search: $("query").value, filter: $("filter").value,
        role: $("role-filter").value, verification: $("verification-filter").value,
        subscription: $("subscription-filter").value, unread: $("unread-filter").checked });
    if (version !== viewVersion) return;
    confirmationClockOffset = data.confirmation_clock ? Date.parse(data.confirmation_clock) - Date.now() : 0;
    if (selected === "overview") renderOverview(data);
    else renderDirectory(isPeopleView(selected) ? data.rows : data);
    if (confirmationControls.length) updateConfirmationControls();
    updateNotifications(data.notifications);
}

document.querySelectorAll("[data-view]").forEach(button => button.addEventListener("click", () => run(async () => {
    if (button.dataset.view === "composer") {
        templates ??= await request("templates");
        if (!message.elements.template.options.length) {
            for (const template of templates.templates) add(message.elements.template, "option", template.subject).value = template.id;
            $("test-send").disabled = !templates.testDelivery;
            selectTemplate();
        }
        openDialog("composer");
        return;
    }
    view = button.dataset.view;
    offset = 0;
    $("query").value = "";
    $("role-filter").value = $("verification-filter").value = $("subscription-filter").value = "all";
    $("unread-filter").checked = false;
    $("bulk-operation").replaceChildren();
    const bulk = view === "members" ? ["subscribe", "unsubscribe", "disable", "reactivate", "revoke_session"] : ["subscribe", "unsubscribe"];
    for (const operation of bulk) add($("bulk-operation"), "option", directoryActions[operation][0]).value = operation;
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
$("review-directory").addEventListener("click", () => run(() =>
    reviewRegistrations(view, visibleRows.filter(item => item.unread).map(item => item.id))));
$("clear-selection").addEventListener("click", () => { selection.clear(); updateSelection(); });
$("apply-bulk").addEventListener("click", () => run(async () => {
    const button = $("apply-bulk");
    if (button.disabled || !selection.size) return;
    const kind = view;
    const ids = [...selection];
    const operation = $("bulk-operation").value;
    const [label, consequence] = directoryActions[operation];
    if (!await confirmAction(`${label} for ${ids.length} selected records? ${consequence}`)) return;
    button.disabled = true;
    try {
        const receipt = await request("bulk", { kind, ids, operation, confirm: true });
        await loadView();
        let successful = 0, skipped = 0, failed = 0;
        const reasons = new Map();
        let nextConfirmation;
        for (const { result, confirmation_available_at } of receipt.results) {
            if (result === "ok" || result === "confirmation_sent") successful++;
            else {
                if (["failed", "delivery_unconfirmed", "confirmation_check_unavailable"].includes(result)) failed++;
                else skipped++;
                reasons.set(result, (reasons.get(result) || 0) + 1);
                if (confirmation_available_at && (!nextConfirmation || Date.parse(confirmation_available_at) < Date.parse(nextConfirmation))) {
                    nextConfirmation = confirmation_available_at;
                }
            }
        }
        status.textContent = `${successful} successful, ${skipped} skipped, ${failed} failed.`;
        if (reasons.size) status.textContent += " " + [...reasons].map(([reason, count]) =>
            `${count} · ${resultLabels[reason] || reason}`).join(". ");
        if (nextConfirmation) status.textContent += ` ${confirmationAvailability(nextConfirmation, Date.now() + confirmationClockOffset)}`;
        if (receipt.results.some(result => result.audit_unconfirmed)) status.textContent += " Some audit receipts could not be verified.";
    } finally { button.disabled = false; }
}));
message.addEventListener("submit", event => event.preventDefault());
message.addEventListener("input", () => {
    dirtyDialogs.add("composer");
    invalidateReview();
    queuePreview();
});
message.elements.template.addEventListener("change", selectTemplate);
document.querySelectorAll("[data-size]").forEach(button => button.addEventListener("click", () => {
    $("preview").classList.toggle("mobile", button.dataset.size === "mobile");
    document.querySelectorAll("[data-size]").forEach(item => item.setAttribute("aria-pressed", String(item === button)));
}));
$("source-query").addEventListener("input", renderSourceRows);
for (const id of ["source-region", "source-type", "source-status", "source-permission", "source-sort", "source-coverage-sort"]) $(id).addEventListener("change", renderSourceRows);
$("source-add").addEventListener("click", () => openSourceEditor());
$("source-editor").addEventListener("input", () => dirtyDialogs.add("source-editor-dialog"));
$("source-editor-cancel").addEventListener("click", () => void closeAdminDialog($("source-editor-dialog")));
$("permission-value").addEventListener("change", event => { $("permission-attestation").required = event.target.value === "approved"; });
$("source-editor").addEventListener("submit", event => {
    event.preventDefault();
    run(async () => {
        const form = event.target;
        const values = Object.fromEntries(new FormData(form));
        if (!form.elements.enabled.disabled) values.enabled = form.elements.enabled.checked;
        if (sourceEditing.id) Object.assign(values, { id: sourceEditing.id, job: sourceEditing.job });
        const correction = sourceEditing.correction;
        const data = correction ? await sourceRegistryRequest("correct_row", { preview: sourceImport.id, row: correction, values }) :
            await sourceRegistryRequest("preview", { rows: [values] });
        dirtyDialogs.delete("source-editor-dialog");
        $("source-editor-dialog").close();
        renderSourcePreview(data);
    });
});
for (const operation of ["export", "template"]) $("source-" + operation).addEventListener("click", () => run(async () => {
    downloadSourceFile(operation === "template" ? "stratops-source-template.xlsx" : "stratops-sources.xlsx",
        await sourceRegistryRequest(operation));
}));
$("source-import").addEventListener("click", () => $("source-file").click());
$("source-file").addEventListener("change", event => run(async () => {
    const file = event.target.files[0];
    event.target.value = "";
    if (!file) return;
    const format = file.name.split(".").at(-1).toLowerCase();
    if (!["xlsx", "csv"].includes(format) || file.size > 2 * 1024 * 1024) throw new Error("Choose an XLSX or CSV file up to 2 MiB.");
    const bytes = new Uint8Array(await file.arrayBuffer());
    const chunks = [];
    for (let i = 0; i < bytes.length; i += 16_384) chunks.push(String.fromCharCode(...bytes.subarray(i, i + 16_384)));
    renderSourcePreview(await sourceRegistryRequest("preview", { format, workbook: btoa(chunks.join("")) }));
}));
$("source-import-all").addEventListener("change", event => {
    selectedImportRows.clear();
    if (event.target.checked) for (const row of sourceImport.rows) if (["new", "modified"].includes(row.status)) selectedImportRows.add(row.number);
    renderSourcePreview(sourceImport, true);
});
$("source-remove-duplicates").addEventListener("click", event => {
    hideSourceDuplicates = !hideSourceDuplicates;
    event.target.textContent = hideSourceDuplicates ? "Show Exact Duplicates" : "Hide Exact Duplicates";
    renderSourcePreview(sourceImport, true);
});
$("source-import-cancel").addEventListener("click", () => void closeAdminDialog($("source-import-preview")));
$("source-import-preview").addEventListener("close", () => { if (!$("source-import-preview").open) sourceImport = null; });
$("source-import-apply").addEventListener("click", () => run(async () => {
    if (!await confirmAction(`Apply ${selectedImportRows.size} selected source changes?`)) return;
    const result = await sourceRegistryRequest("apply", { preview: sourceImport.id, rows: [...selectedImportRows], confirm: true });
    dirtyDialogs.delete("source-import-preview");
    $("source-import-preview").close();
    sourceImport = null;
    await loadView();
    notify(`Saved source configuration revision ${result.revision}.`, "success");
}));
$("source-test-import").addEventListener("click", () => run(async () => {
    const previewId = sourceImport.id;
    const rows = sourceImport.rows.filter(row => selectedImportRows.has(row.number) && row.next?.runtimeMode === "managed" &&
        ["rss", "atom"].includes(row.next.type));
    if (!rows.length || rows.length > 25) throw new Error("Select 1 to 25 supported RSS or Atom changes.");
    for (const row of rows) {
        if (sourceImport?.id !== previewId) break;
        status.textContent = `Testing ${row.next.publisher}.`;
        const test = () => sourceRegistryRequest("test_preview", { preview: previewId, rows: [row.number] });
        let result = await test();
        if (result.rows.find(record => record.number === row.number)?.testResult?.busy) {
            status.textContent = `Waiting for the worker’s one-minute test limit before testing ${row.next.publisher}.`;
            await new Promise(resolve => setTimeout(resolve, 60_000));
            if (sourceImport?.id !== previewId) break;
            result = await test();
        }
        if (sourceImport?.id === previewId) renderSourcePreview(result, true);
    }
    status.textContent = "Source tests are shown in the import preview.";
}));
$("source-error-report").addEventListener("click", () => {
    const quote = value => {
        const text = String(value ?? "");
        return '"' + (/^\s*[=+@-]/.test(text) ? "'" : "") + text.replaceAll('"', '""') + '"';
    };
    const rows = [["Row", "Status", "Submitted publisher", "Submitted URL", "Reason", "Existing records"],
        ...sourceImport.rows.filter(row => ["duplicate", "invalid"].includes(row.status)).map(row =>
            [row.number, row.status, row.submitted?.publisher, row.submitted?.url, row.reason, row.exact?.map(duplicateDescription).join(" | ")])];
    downloadSourceFile("stratops-source-import-errors.csv", new Blob([rows.map(row => row.map(quote).join(",")).join("\r\n")], { type: "text/csv" }));
});
$("source-test-selected").addEventListener("click", () => run(() => testSelectedSources(visibleSourceSelection())));
for (const operation of ["enable", "disable"]) $("source-" + operation + "-selected").addEventListener("click", () =>
    run(() => setSelectedSources(operation, visibleSourceSelection())));
$("source-refresh").addEventListener("click", () => run(async () => { await sourceRegistryRequest("refresh"); await loadView(); }));
$("source-download-snapshot").addEventListener("click", () => run(async () => {
    const snapshot = await sourceRegistryRequest("snapshot");
    downloadSourceFile("stratops-source-snapshot.json", new Blob([JSON.stringify(snapshot, null, 2)], { type: "application/json" }));
}));
$("source-history").addEventListener("click", () => run(async () => {
    const history = await sourceRegistryRequest("history");
    const body = $("source-history-rows");
    body.replaceChildren();
    for (const entry of history) {
        const row = add(body, "tr");
        for (const value of [timestamp(entry.created_at), entry.actor_id, entry.operation, entry.added, entry.modified,
            entry.result, entry.revision, entry.previous_revision]) cell(row, value);
        actionButton(cell(row, ""), "Restore Previous Configuration", async () => {
            if (!await confirmAction(`Restore the configuration before revision ${entry.revision}?`)) return;
            await sourceRegistryRequest("restore", { expectedRevision: sourceSummary.revision, revision: entry.revision, confirm: true });
            $("source-history-view").close();
            await loadView();
        });
    }
    openDialog("source-history-view");
}));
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
    if (!message.reportValidity() || !await confirmAction("Send this test to the configured test mailbox?")) return;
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
    if (!review || !await confirmAction(`Approve this campaign for ${review.recipientCount} subscribers? Delivery is started separately from Campaigns.`)) return;
    await request("approve", { id: review.id, count: review.recipientCount, reviewVersion: review.reviewVersion, confirm: true });
    invalidateReview();
    dirtyDialogs.delete("composer");
    notify("Campaign approved. Open Campaigns to start delivery.", "success");
}));
$("sign-out").addEventListener("click", () => run(async () => {
    const response = await fetch("/api/stratops/accounts/logout", {
        method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: "{}",
    });
    if (!response.ok) throw new Error("Sign-out could not be confirmed.");
    window.location.replace(window.location.origin === "http://localhost:8080" ? "/audience-admin-sign-in" : "https://stratops.space/");
}));
run(loadView);
