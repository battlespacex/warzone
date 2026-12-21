import domains from "../../../apps/shared/stratops-domains.json";
import "../css/stratops-audience.css";

const api = `${domains.apiOrigin}/stratops/newsletter`;

export function scheduleWebAnalytics({ origin, token, location = window.location, doc = document, win = window }) {
    if (!/^[0-9a-f]{32}$/i.test(token) || location.origin !== origin || location.search || location.hash) return;
    if (doc.referrer && /[?#]/.test(doc.referrer)) return;
    const addBeacon = () => {
        if (location.search || location.hash || doc.querySelector('script[data-cf-beacon]')) return;
        const beacon = doc.createElement("script");
        beacon.async = true;
        beacon.src = "https://static.cloudflareinsights.com/beacon.min.js";
        beacon.setAttribute("data-cf-beacon", JSON.stringify({ token, spa: false }));
        doc.head.append(beacon);
    };
    if (doc.readyState === "complete") win.setTimeout(addBeacon, 0);
    else win.addEventListener("load", addBeacon, { once: true });
}

function request(path, body) {
    return fetch(`${api}/${path}`, {
        credentials: "omit",
        cache: "no-store",
        referrerPolicy: "no-referrer",
        signal: AbortSignal.timeout(9000),
        ...(body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
    });
}

function configureNewsletter(container, localPreview = false) {
    const form = container.querySelector("form");
    const fields = form.querySelector("fieldset");
    const status = container.querySelector("[data-newsletter-status]");
    const isDisclosure = container.matches("details");
    let checked = false;
    if (localPreview) {
        const receipt = document.querySelector("#newsletter-receipt-dialog");
        const receiptTitle = receipt?.querySelector("h2");
        const receiptDescription = receipt?.querySelector("#newsletter-receipt-description") ?? receipt?.querySelector("h2 + p");
        if (receiptTitle) receiptTitle.textContent = "Test Subscription Request Received";
        if (receiptDescription) receiptDescription.textContent = "Local preview only. No confirmation email was sent and no subscription was created.";
    }
    const check = async () => {
        if ((isDisclosure && !container.open) || checked) return;
        checked = true;
        if (localPreview) {
            fields.disabled = false;
            status.textContent = "Local preview: use an email ending in .test. No emails are sent.";
            return;
        }
        status.textContent = "Checking newsletter availability…";
        try {
            const response = await request("availability");
            if (response.ok && (await response.json()).available === true) {
                fields.disabled = false;
                status.textContent = "";
                return;
            }
        } catch { /* Leave the form disabled. */ }
        status.textContent = "Newsletter signup is currently unavailable.";
        checked = false;
    };
    form.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (fields.disabled || !form.reportValidity()) return;
        const data = new FormData(form);
        if (localPreview) {
            const email = String(data.get("email") ?? "").trim();
            if (!/^[^\s@]+@[^\s@]+\.test$/i.test(email) || data.get("consent") !== "on" || data.get("website")) {
                status.textContent = "Use a .test email address and provide consent to test the form locally.";
                return;
            }
            form.reset();
            status.textContent = "Request received. Local preview only; no email was sent and no subscription was created.";
            return;
        }
        fields.disabled = true;
        status.textContent = "Submitting your request…";
        try {
            const response = await request("subscribe", {
                email: data.get("email"), consent: data.get("consent") === "on", website: data.get("website"),
            });
            if (response.status === 202) {
                form.reset();
                status.textContent = "Request received. Eligible addresses receive a confirmation link when sending capacity is available.";
            } else if (response.status === 400) {
                status.textContent = "Check your email address and consent, then try again.";
            } else {
                status.textContent = "Newsletter signup is currently unavailable. Try again later.";
            }
        } catch {
            status.textContent = "Newsletter signup is currently unavailable. Try again later.";
        } finally {
            fields.disabled = false;
        }
    });
    if (isDisclosure) container.addEventListener("toggle", check);
    void check();
}

function configureNewsletterAction() {
    const panel = document.querySelector("[data-newsletter-action]");
    const match = /^#newsletter-(confirm|unsubscribe)=([A-Za-z0-9_.-]{1,80})$/.exec(window.location.hash);
    if (!panel || !match) return;
    const [, action, token] = match;
    history.replaceState(history.state, "", `${location.pathname}${location.search}#audience-privacy`);
    const button = panel.querySelector("[data-newsletter-action-button]");
    const status = panel.querySelector("[data-newsletter-action-status]");
    button.textContent = action === "confirm" ? "Confirm subscription" : "Unsubscribe";
    panel.hidden = false;
    panel.scrollIntoView();
    button.addEventListener("click", async () => {
        button.disabled = true;
        try {
            const response = await request(action, { token });
            if (response.status === 204) {
                status.textContent = action === "confirm" ? "Your StratOps subscription is confirmed." : "You are unsubscribed from StratOps updates.";
                return;
            }
            if (response.status === 400) {
                status.textContent = "This link is invalid, expired, or already used.";
                return;
            }
        } catch { /* Keep the action available for a retry. */ }
        status.textContent = "This action is currently unavailable. Try again later.";
        button.disabled = false;
    });
}

export function startStratOpsAudience(site) {
    const origin = site === "marketing" ? domains.publicOrigin : domains.portalOrigin;
    const localPreview = process.env.NODE_ENV === "development" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
    if (location.origin !== origin && !localPreview) return;
    if (localPreview) {
        if (STRATOPS_NEWSLETTER_PUBLIC) {
            document.querySelectorAll("[data-stratops-newsletter]").forEach(container => configureNewsletter(container, true));
        }
        return;
    }
    if (site === "marketing" || ["/", "/warzone/", "/api/stratops/entry/document"].includes(location.pathname)) {
        scheduleWebAnalytics({ origin, token: STRATOPS_AUDIENCE_ANALYTICS_TOKEN });
    }
    if (site === "marketing") configureNewsletterAction();
    if (STRATOPS_NEWSLETTER_PUBLIC) {
        document.querySelectorAll("[data-stratops-newsletter]").forEach(configureNewsletter);
    }
}
