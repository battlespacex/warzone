import domains from "../../../apps/shared/stratops-domains.json";
import "../css/stratops-account.css";

const labels = {
    login: "Sign in", register: "Send verification email", recover: "Send recovery email",
    verify: "Set password and verify account", reset: "Set new password",
};

const descriptions = {
    login: "Sign in to your StratOps account to access the platform and available member features.",
    register: "Create your StratOps account. Verify your email address to complete registration.",
    recover: "Enter your registered email address to receive a secure password reset link.",
    verify: "Create a secure password to complete your account registration.",
    reset: "Enter a new password to restore access to your StratOps account.",
};

export function bindStratOpsAccount({ entry, enterAfterSignIn, openManagement, closeManagement } = {}) {
    const local = process.env.NODE_ENV === "development" && ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
    if (!local && ![domains.publicOrigin, domains.portalOrigin].includes(location.origin)) return;
    const panel = entry?.querySelector("[data-stratops-entry-account]") ?? document.querySelector("[data-stratops-account]");
    if (!panel || panel.dataset.bound) return;
    panel.dataset.bound = "true";
    const form = panel.querySelector("[data-account-form]");
    const title = panel.querySelector("[data-account-title]");
    const description = panel.querySelector("[data-account-description]");
    const status = panel.querySelector("[data-account-status]");
    const submit = panel.querySelector("[data-account-submit]");
    const submitLabel = submit.querySelector("span") ?? submit;
    const actions = [...panel.querySelectorAll("[data-account-view]")];
    const closeButton = entry?.querySelector("[data-account-close]") ?? panel.querySelector("[data-account-close]");
    const continueLink = panel.querySelector("[data-account-continue]");
    const entryContinueLabel = entry?.querySelector("#wz-intro-accept-label");
    const privacy = panel.querySelector("[data-account-privacy]");
    const policy = entry?.querySelector("#wz-intro-privacy");
    let closePrivacy;
    if (policy) {
        const title = policy.querySelector("h2");
        const body = policy.parentElement;
        let trigger;
        let previousScroll;
        let previousLabel;
        entry.addEventListener("click", (event) => {
            const link = event.target.closest("[data-account-privacy], a[href$='/about/#audience-privacy']");
            if (!link) return;
            event.preventDefault();
            if (busy) return;
            trigger = link;
            previousScroll = body.scrollTop;
            previousLabel = entry.getAttribute("aria-labelledby");
            entry.setAttribute("data-privacy-open", "");
            entry.setAttribute("aria-labelledby", title.id);
            policy.hidden = false;
            policy.classList.add("is-active");
            body.scrollTop = 0;
            title.focus({ preventScroll: true });
        });
        closePrivacy = (restoreFocus = true) => {
            policy.classList.remove("is-active");
            policy.hidden = true;
            entry.removeAttribute("data-privacy-open");
            if (previousLabel === null) entry.removeAttribute("aria-labelledby");
            else entry.setAttribute("aria-labelledby", previousLabel);
            body.scrollTop = previousScroll;
            if (restoreFocus) trigger?.focus({ preventScroll: true });
        };
        policy.querySelector("[data-entry-privacy-back]").addEventListener("click", () => closePrivacy());
    }
    const signInTab = entry?.querySelector("#wz-intro-tab-signin");
    const acknowledgement = entry?.querySelector("#intro-disclaimer-check");
    const email = form.elements.namedItem("email");
    const name = form.elements.namedItem("name");
    const password = form.elements.namedItem("password");
    const consent = form.elements.namedItem("consent");
    const link = /^#stratops-account-(verify|reset)=([A-Za-z0-9_-]{43})$/.exec(location.hash);
    let view = "login";
    let busy = false;
    let linkToken = link?.[2] || "";
    let managementTrigger;
    let localReady;
    let membershipRevision = 0;
    let sessionRead;
    let expiryTimer;
    let currentMember = null;
    let waitingForVerification = false;
    const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel("stratops-membership") : null;

    function isEntrySignIn() {
        return view === "login" && Boolean(entry && !entry.hasAttribute("data-account-managing"));
    }

    function hasValidPassword() {
        return Array.from(password.value).length >= 12 &&
            new TextEncoder().encode(password.value).length <= 72 && !password.value.includes("\u0000");
    }

    function syncSubmit() {
        submit.disabled = busy || (isEntrySignIn() && (
            !acknowledgement?.checked || !email.value.trim() || !email.validity.valid || !hasValidPassword()
        ));
    }

    async function verifyLocalService() {
        const response = await fetch("/__stratops_dev_accounts", {
            credentials: "omit", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(3000),
        });
        const mode = response.headers.get("X-StratOps-Dev-Accounts");
        if (response.status === 204 && ["fixture", "loopback"].includes(mode)) return;
        const message = mode === "unconfigured"
            ? "The local account service is unconfigured. Check the account API settings in the dev terminal."
            : "Restart the local dev server with npm run dev to load the account service.";
        throw new Error(message, { cause: "local-account" });
    }

    async function request(action, body = {}) {
        if (local) {
            localReady ??= verifyLocalService().catch(error => {
                localReady = undefined;
                throw error;
            });
            await localReady;
        }
        const response = await fetch(`${local ? "" : domains.portalOrigin}/api/stratops/accounts/${action}`, {
            credentials: "include", cache: "no-store", referrerPolicy: "no-referrer",
            redirect: "error", signal: AbortSignal.timeout(8000),
            method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
        });
        if (local && !response.headers.has("X-StratOps-Dev-Accounts")) {
            localReady = undefined;
            throw new Error("Restart the local dev server with npm run dev to load the account service.", { cause: "local-account" });
        }
        if (local && [403, 502, 503].includes(response.status)) {
            throw new Error("The local account service is unavailable. Check the account API settings in the dev terminal.", { cause: "local-account" });
        }
        return response;
    }

    function showSession(member, next = "login", message = "") {
        show(member ? "member" : next, member ? `Signed in as ${member.name}.` : message);
    }

    function publishMember(member) {
        membershipRevision++;
        const previous = currentMember;
        currentMember = member;
        clearTimeout(expiryTimer);
        const expiresAt = Date.parse(member?.expiresAt);
        if (expiresAt > Date.now()) {
            expiryTimer = setTimeout(() => {
                publishMember(null);
                if (view === "member") show("login", "Your StratOps session has expired.");
                if (entry) void refreshMembership();
            }, expiresAt - Date.now());
        }
        if (!entry) return;
        window.__stratopsMember = member;
        document.body.classList.add("has-stratops-membership");
        document.body.classList.toggle("is-stratops-member", Boolean(member));
        const header = document.getElementById("wz-nav-login-btn")?.querySelector("span");
        if (header) header.textContent = member ? "My Account" : "Sign In";
        if (entryContinueLabel) entryContinueLabel.textContent = member ? "Continue to StratOps" : "Continue as Guest";
        document.querySelectorAll("[data-stratops-guest-notice]").forEach(notice => { notice.hidden = Boolean(member); });
        if (Boolean(previous) !== Boolean(member)) window.dispatchEvent(new Event("stratops-auth-changed"));
    }

    function setStatus(message, error = false) {
        status.textContent = message;
        status.hidden = !message;
        status.classList.toggle("wz-error-container", Boolean(entry && error));
    }

    function show(next, message = "") {
        const accountOnly = entry && (entry.hasAttribute("data-account-managing") || !["login", "member"].includes(next));
        view = next;
        const member = next === "member";
        if (description) {
            description.textContent = descriptions[next] || "";
            description.hidden = !descriptions[next];
        }
        const needsEmail = ["login", "register", "recover"].includes(next);
        const needsPassword = ["login", "verify", "reset"].includes(next);
        for (const [field, visible] of [[email, needsEmail], [name, next === "register"],
        [password, needsPassword], [consent, next === "register"]]) {
            const wrapper = field.closest(".wz-form-fieldbox")
                || field.closest("[data-account-consent]")
                || field.closest("label");

            if (wrapper) {
                wrapper.hidden = !visible;
            }

            field.disabled = !visible;
            field.required = visible;
        }
        password.value = "";
        consent.checked = false;
        password.autocomplete = next === "login" ? "current-password" : "new-password";
        form.hidden = member;
        if (continueLink) continueLink.hidden = !member;
        if (privacy) privacy.hidden = !["login", "register"].includes(next);
        submitLabel.textContent = entry && next === "login" ? "Sign In" : labels[next] || "";
        actions.forEach((button) => {
            const action = button.dataset.accountView;
            if (entry) {
                button.hidden = member ? action !== "logout" : next === "login"
                    ? !["register", "recover"].includes(action) : action !== "login";
            } else {
                button.hidden = member ? action !== "logout" : action === "logout" || action === next;
            }
        });
        if (entry) {
            entry.toggleAttribute("data-account-only", accountOnly);
            panel.setAttribute("role", accountOnly ? "region" : "tabpanel");
            panel.setAttribute("aria-labelledby", accountOnly ? title.id : signInTab.id);
            panel.setAttribute("aria-hidden", String(!accountOnly && !panel.classList.contains("is-active")));
            title.textContent = ({
                login: "Sign In", register: "Create Account", recover: "Forgot Password",
                verify: "Verify Your Account", reset: "Reset Your Password", member: "StratOps Account"
            })[next];
        }
        setStatus(message);
        syncSubmit();
    }

    async function run(work) {
        if (busy) return;
        const lockAcknowledgement = isEntrySignIn() && acknowledgement;
        busy = true;
        if (lockAcknowledgement) acknowledgement.disabled = true;
        syncSubmit();
        actions.forEach((button) => { button.disabled = true; });
        try {
            await work();
        } catch (error) {
            const message = error.cause === "local-account" ? error.message : "Account service is unavailable. Try again later.";
            setStatus(message, true);
        } finally {
            busy = false;
            if (lockAcknowledgement) acknowledgement.disabled = false;
            syncSubmit();
            actions.forEach((button) => { button.disabled = false; });
        }
    }

    async function checkSession() {
        sessionRead ??= request("session").then(async response => {
            if (!response.ok) throw new Error();
            return (await response.json()).member;
        }).finally(() => { sessionRead = undefined; });
        return sessionRead;
    }

    async function refreshMembership() {
        if (busy || sessionRead) return;
        const revision = membershipRevision;
        try {
            const member = await checkSession();
            if (busy || revision !== membershipRevision) return;
            publishMember(member);
            if (process.env.NODE_ENV === "development" && local && member?.developmentFixture === true &&
                entry && !entry.hidden && !entry.hasAttribute("data-account-managing") && acknowledgement) {
                acknowledgement.checked = true;
                enterAfterSignIn?.();
            }
            if (member && waitingForVerification && entry?.hasAttribute("data-account-managing")) {
                finishManagement();
            } else if ((!member && view === "member") || (member && view === "login")) {
                showSession(member);
            }
        } catch {
            // A transport failure does not establish that the server revoked the session.
        }
    }

    function openAccount(trigger) {
        if (busy) return;
        if (entry) {
            managementTrigger = trigger;
            entry.setAttribute("data-account-managing", "");
            closeButton.hidden = false;
            openManagement?.();
            if (trigger?.dataset.openStratopsAccount === "register" && !window.__stratopsMember) {
                show("register");
                name.focus();
                return;
            }
        } else if (!panel.open) panel.showModal();
        show("login", "Checking session…");
        void run(async () => {
            const member = await checkSession();
            publishMember(member);
            showSession(member);
        });
    }

    function finishManagement() {
        waitingForVerification = false;
        entry.removeAttribute("data-account-managing");
        closeButton.hidden = true;
        if (entry.hasAttribute("data-privacy-open")) closePrivacy?.(false);
        closeManagement?.();
        showSession(currentMember);
        managementTrigger?.focus();
    }

    if (entry) window.__openStratOpsAccount = openAccount;
    document.querySelectorAll("[data-open-stratops-account]").forEach((button) => {
        button.hidden = false;
        button.addEventListener("click", () => openAccount(button));
    });
    panel.addEventListener("keydown", (event) => event.stopPropagation());
    panel.addEventListener("close", () => { password.value = ""; });
    closeButton?.addEventListener("click", () => {
        if (busy || !entry?.hasAttribute("data-account-managing")) return;
        finishManagement();
    });
    panel.addEventListener("click", (event) => {
        const action = event.target.closest("[data-account-view]")?.dataset.accountView;
        if (!action || busy) return;
        if (action !== "logout") {
            waitingForVerification = false;
            linkToken = "";
            show(action);
            if (entry) {
                if (action === "login" && !entry.hasAttribute("data-account-managing")) signInTab.click();
                (action === "register" ? name : email).focus();
            }
            return;
        }
        void run(async () => {
            if ((await request("logout", {})).status !== 204) throw new Error();
            publishMember(null);
            channel?.postMessage("refresh");
            if (entry?.hasAttribute("data-account-managing")) finishManagement();
            else showSession(null, "login", "Signed out.");
        });
    });
    form.addEventListener("submit", (event) => {
        event.preventDefault();
        if (busy) return;
        const entering = isEntrySignIn();
        if (entering && !acknowledgement?.checked) {
            setStatus("Acknowledge the Rules of Engagement before signing in.", true);
            return;
        }
        const invalid = form.querySelector("input:invalid");
        if (invalid) {
            setStatus(invalid.validationMessage, true);
            invalid.focus();
            return;
        }
        if (!password.disabled && !hasValidPassword()) {
            setStatus("Use at least 12 characters and no more than 72 UTF-8 bytes.", true);
            return;
        }
        void run(async () => {
            const action = view;
            const body = Object.fromEntries(new FormData(form));
            if (action === "register") body.consent = body.consent === "on";
            if (action === "verify" || action === "reset") body.token = linkToken;
            if (action === "verify") body.establishSession = true;
            password.value = "";
            setStatus(({
                login: "Signing in…", register: "Requesting a verification link…",
                recover: "Requesting a recovery link…", verify: "Saving your password…", reset: "Saving your password…"
            })[action]);
            const response = await request(action, body);
            if (response.status === 202) {
                if (action === "register" && entry?.hasAttribute("data-account-managing")) waitingForVerification = true;
                const fixture = local && response.headers.get("X-StratOps-Dev-Accounts") === "fixture";
                show(entry ? action : "login", fixture
                    ? "For eligible .test accounts, the link appears in the dev terminal."
                    : "If eligible, check your inbox for a StratOps email.");
            } else if (response.status === 204) {
                if (action === "reset") publishMember(null);
                linkToken = "";
                show("login", "Password saved. Sign in to StratOps.");
            } else if (response.ok && action === "verify") {
                linkToken = "";
                const verified = await response.json();
                await sessionRead?.catch(() => { });
                const restored = await checkSession().catch(() => null);
                const member = restored && restored.name === verified.name &&
                    Date.parse(restored.expiresAt) === Date.parse(verified.expiresAt) ? restored : null;
                publishMember(member);
                if (member) {
                    channel?.postMessage("refresh");
                    if (entry?.hasAttribute("data-account-managing")) finishManagement();
                    else show("member", "Account verified. Continue to StratOps.");
                } else {
                    show("login");
                    setStatus("Your password was saved, but the session could not be restored. Sign in to continue.", true);
                }
            } else if (response.ok && action === "login") {
                const member = await response.json();
                publishMember(member);
                channel?.postMessage("refresh");
                if (entering) enterAfterSignIn?.();
                else if (entry?.hasAttribute("data-account-managing")) finishManagement();
                else showSession(member);
            } else if (response.status === 401) {
                setStatus("Sign-in failed. Check your credentials and verify your email.", true);
            } else if (response.status === 429) {
                setStatus("Too many requests. Try again shortly.", true);
            } else if (response.status === 400) {
                setStatus(action === "verify" || action === "reset"
                    ? "The link is invalid or expired, or the password is too short."
                    : "Check the details and try again.", true);
            } else {
                throw new Error();
            }
        });
    });
    if (entry) {
        form.addEventListener("input", syncSubmit);
        acknowledgement?.addEventListener("change", syncSubmit);
    }
    syncSubmit();
    actions.forEach((button) => { button.disabled = false; });
    if (entry) {
        publishMember(null);
        window.addEventListener("focus", () => { if (!document.hidden) void refreshMembership(); });
        document.addEventListener("visibilitychange", () => { if (!document.hidden) void refreshMembership(); });
        channel?.addEventListener("message", event => {
            if (event.data === "refresh") void refreshMembership();
        });
    }
    if (link) {
        history.replaceState(history.state, "", location.pathname + location.search);
        show(link[1], "Use at least 12 characters for your StratOps password.");
        if (!entry) panel.showModal();
    } else if (entry) {
        show("login");
        void refreshMembership();
    }
}
