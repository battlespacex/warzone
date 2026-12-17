import domains from "../../../apps/shared/stratops-domains.json";
import "../css/stratops-account.css";

const labels = {
    login: "Sign in", register: "Send verification email", recover: "Send recovery email",
    verify: "Set password and verify account", reset: "Set new password",
};

export function bindStratOpsAccount() {
    if (![domains.publicOrigin, domains.portalOrigin].includes(location.origin)) return;
    const dialog = document.querySelector("[data-stratops-account]");
    if (!dialog || dialog.dataset.bound) return;
    dialog.dataset.bound = "true";
    const form = dialog.querySelector("[data-account-form]");
    const status = dialog.querySelector("[data-account-status]");
    const submit = dialog.querySelector("[data-account-submit]");
    const actions = [...dialog.querySelectorAll("[data-account-view]")];
    const email = form.elements.namedItem("email");
    const name = form.elements.namedItem("name");
    const password = form.elements.namedItem("password");
    const consent = form.elements.namedItem("consent");
    const link = /^#stratops-account-(verify|reset)=([A-Za-z0-9_-]{43})$/.exec(location.hash);
    let view = "login";
    let busy = false;
    let linkToken = link?.[2] || "";

    async function request(action, body = {}) {
        return fetch(`${domains.portalOrigin}/api/stratops/accounts/${action}`, {
            credentials: "include", cache: "no-store", referrerPolicy: "no-referrer",
            redirect: "error", signal: AbortSignal.timeout(8000),
            method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
        });
    }

    function show(next, message = "") {
        view = next;
        const member = next === "member";
        const needsEmail = ["login", "register", "recover"].includes(next);
        const needsPassword = ["login", "verify", "reset"].includes(next);
        for (const [field, visible] of [[email, needsEmail], [name, next === "register"],
            [password, needsPassword], [consent, next === "register"]]) {
            field.closest("label").hidden = field.disabled = !visible;
            field.required = visible;
        }
        password.value = "";
        consent.checked = false;
        password.autocomplete = next === "login" ? "current-password" : "new-password";
        form.hidden = member;
        submit.textContent = labels[next] || "";
        actions.forEach((button) => {
            const action = button.dataset.accountView;
            button.hidden = member ? action !== "logout" : action === "logout" || action === next;
        });
        status.textContent = message;
    }

    async function run(work) {
        if (busy) return;
        busy = true;
        submit.disabled = true;
        actions.forEach((button) => { button.disabled = true; });
        try {
            await work();
        } catch {
            status.textContent = "Account service is unavailable. Try again later.";
        } finally {
            busy = false;
            submit.disabled = false;
            actions.forEach((button) => { button.disabled = false; });
        }
    }

    document.querySelectorAll("[data-open-stratops-account]").forEach((button) => {
        button.hidden = false;
        button.addEventListener("click", () => {
            if (!dialog.open) dialog.showModal();
            show("login", "Checking session…");
            void run(async () => {
                const response = await request("session");
                if (!response.ok) throw new Error();
                const { member } = await response.json();
                show(member ? "member" : "login", member ? `Signed in as ${member.name}.` : "");
            });
        });
    });
    dialog.addEventListener("keydown", (event) => event.stopPropagation());
    dialog.addEventListener("close", () => { password.value = ""; });
    dialog.addEventListener("click", (event) => {
        const action = event.target.closest("[data-account-view]")?.dataset.accountView;
        if (!action || busy) return;
        if (action !== "logout") {
            show(action);
            return;
        }
        void run(async () => {
            if ((await request("logout", {})).status !== 204) throw new Error();
            show("login", "Signed out.");
        });
    });
    form.addEventListener("submit", (event) => {
        event.preventDefault();
        if (busy) return;
        if (!password.disabled && (Array.from(password.value).length < 12 ||
            new TextEncoder().encode(password.value).length > 72 || password.value.includes("\u0000"))) {
            status.textContent = "Use at least 12 characters and no more than 72 UTF-8 bytes.";
            return;
        }
        void run(async () => {
            const action = view;
            const body = Object.fromEntries(new FormData(form));
            if (action === "register") body.consent = body.consent === "on";
            if (action === "verify" || action === "reset") body.token = linkToken;
            password.value = "";
            status.textContent = "Working…";
            const response = await request(action, body);
            if (response.status === 202) {
                show("login", "If eligible, check your inbox for a StratOps email.");
            } else if (response.status === 204) {
                linkToken = "";
                show("login", "Password saved. Sign in to StratOps.");
            } else if (response.ok && action === "login") {
                const member = await response.json();
                show("member", `Signed in as ${member.name}.`);
            } else if (response.status === 401) {
                status.textContent = "Sign-in failed. Check your credentials and verify your email.";
            } else if (response.status === 429) {
                status.textContent = "Too many requests. Try again shortly.";
            } else if (response.status === 400) {
                status.textContent = action === "verify" || action === "reset"
                    ? "The link is invalid or expired, or the password is too short."
                    : "Check the details and try again.";
            } else {
                throw new Error();
            }
        });
    });
    if (link) {
        history.replaceState(history.state, "", location.pathname + location.search);
        show(link[1], "Use at least 12 characters for your StratOps password.");
        dialog.showModal();
    }
}
