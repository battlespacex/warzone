const form = document.querySelector("form");
form.addEventListener("submit", async event => {
    event.preventDefault();
    const status = form.querySelector("[role=status]");
    const button = form.querySelector("button");
    button.disabled = true;
    status.textContent = "";
    try {
        const response = await fetch("/api/stratops/accounts/login", { method: "POST", credentials: "same-origin",
            headers: { "Content-Type": "application/json" }, body: JSON.stringify(Object.fromEntries(new FormData(form))) });
        if (!response.ok) throw new Error();
        location.assign("/api/stratops/audience-admin/");
    } catch { status.textContent = "Sign-in failed. Check your local account and try again."; }
    finally { button.disabled = false; }
});
