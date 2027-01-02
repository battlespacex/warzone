const FOCUSED_WIDGETS = { aircraft: "aircraft", naval: "naval", satellite: "orbital" };
const FOCUS_LABELS = { entering: "focusing", temporarily_suspended: "focus suspended", asset_unavailable: "focused asset unavailable" };

export function containDialogTab(dialog, event) {
    if (event.key !== "Tab") return;
    const controls = [...dialog.querySelectorAll('button, a[href], input, textarea, select, iframe, video[controls], [tabindex]')]
        .filter(control => control.tabIndex >= 0 && !control.matches(":disabled") && control.getClientRects().length &&
            !control.closest("[inert], [hidden]") && getComputedStyle(control).visibility === "visible");
    const boundary = event.shiftKey ? controls.at(0) : controls.at(-1);
    if (boundary && event.target !== boundary && dialog.contains(event.target)) return;
    event.preventDefault();
    (event.shiftKey ? controls.at(-1) : controls.at(0))?.focus();
}

export function bindWidgetManager({ presentation, isAvailable, isLayerEnabled, onLayerChange }) {
    const manager = document.querySelector(".wz-widget-manager");
    if (!manager) return () => {};
    const trigger = manager.querySelector("[data-widget-manager-toggle]");
    const dialog = manager.querySelector("[data-widget-manager-panel]");
    const rows = [...dialog.querySelectorAll("[data-manage-widget]")];
    const layerStatuses = [...dialog.querySelectorAll("[data-managed-layer]")];
    const focusControls = document.querySelector(".wz-widget-focus-status");
    const mobileUnfocus = document.querySelector("[data-mobile-unfocus]");
    const minimizedDock = document.querySelector(".wz-mobile-minimized-dock");
    const minimized = [...(minimizedDock?.querySelectorAll("[data-minimized-widget]") ?? [])];
    const aoiControls = document.querySelector(".wz-widget-aoi-status");
    const aoiDockButtons = document.querySelectorAll("#dock-aoi-lens, #wz-mobile-aoi-lens");
    let focused = "";
    let focusState = "";
    let activeAsset = "";

    function unfocus() {
        if (focused) document.dispatchEvent(new CustomEvent("wz:widget-unfocus", { detail: { widgetId: focused } }));
    }

    function setOpen(open, restoreFocus = false) {
        dialog.hidden = !open;
        trigger.setAttribute("aria-expanded", String(open));
        if (restoreFocus) trigger.focus();
        else if (open && presentation.isMobile()) dialog.querySelector("[data-widget-manager-close]")?.focus();
    }

    function render() {
        for (const button of minimized) {
            const id = button.dataset.minimizedWidget;
            button.hidden = !isAvailable(id) || presentation.get(id) !== "minimized";
        }
        if (minimizedDock) minimizedDock.hidden = minimized.every(button => button.hidden);
        if (mobileUnfocus) {
            if (!focused && mobileUnfocus === document.activeElement) trigger.focus();
            mobileUnfocus.hidden = !focused;
            const name = rows.find(row => row.dataset.manageWidget === focused)?.querySelector("[data-managed-name]").textContent;
            if (name) mobileUnfocus.setAttribute("aria-label", `Unfocus ${name}`);
        }
        for (const row of rows) {
            const id = row.dataset.manageWidget;
            const mode = presentation.get(id);
            row.hidden = !isAvailable(id);
            row.querySelector("[data-managed-mode]").textContent = presentation.isParked(id)
                ? "Expanded · in background" : mode[0].toUpperCase() + mode.slice(1);
            const action = mode === "expanded" ? "Bring forward" : mode === "minimized" ? "Restore" : "Open";
            const button = row.querySelector("[data-widget-restore]");
            button.textContent = action;
            button.setAttribute("aria-label", `${action} ${row.querySelector("[data-managed-name]").textContent}`);
        }
        for (const status of layerStatuses) {
            status.querySelector("[data-managed-layer-state]").textContent = isLayerEnabled(status.dataset.managedLayer) ? "On" : "Off";
        }
        const transferringFocus = focusControls.contains(document.activeElement);
        focusControls.hidden = !focused || presentation.isVisible(focused);
        if (!focusControls.hidden) {
            const name = rows.find(row => row.dataset.manageWidget === focused)?.querySelector("[data-managed-name]").textContent;
            focusControls.querySelector("[data-focus-status-label]").textContent = `${name} ${FOCUS_LABELS[focusState] || "focused"}`;
        } else if (transferringFocus) {
            trigger.focus();
        }
        const aoiFocused = aoiControls.contains(document.activeElement);
        const aoiVisible = isAvailable("aoi") && presentation.isVisible("aoi");
        aoiControls.hidden = !isAvailable("aoi") || !isLayerEnabled("aoi") || aoiVisible;
        for (const button of aoiDockButtons) {
            button.classList.toggle("wz-dock--gone", aoiVisible);
            button.setAttribute("aria-hidden", String(aoiVisible));
        }
        if (aoiControls.hidden && aoiFocused) trigger.focus();
    }

    manager.addEventListener("click", (event) => {
        const button = event.target.closest("button");
        if (!button) return;
        if (button === trigger) setOpen(dialog.hidden);
        else if (button.hasAttribute("data-widget-manager-close")) setOpen(false, true);
        else if (button.hasAttribute("data-widget-minimize-all")) presentation.minimizeAll(isAvailable);
        else if (button.hasAttribute("data-widget-reset-positions")) presentation.resetPositions();
        else if (button.hasAttribute("data-widget-restore")) {
            const id = button.closest("[data-manage-widget]").dataset.manageWidget;
            if (!isAvailable(id)) return;
            setOpen(false, true);
            presentation.set(id, "expanded", { focus: true });
        }
    });
    document.addEventListener("keydown", (event) => {
        if (event.key !== "Escape" || dialog.hidden || !manager.contains(event.target)) return;
        event.preventDefault();
        event.stopPropagation();
        setOpen(false, true);
    });
    document.addEventListener("pointerdown", (event) => {
        if (!dialog.hidden && !manager.contains(event.target)) setOpen(false);
    }, true);
    for (const button of minimized) {
        button.addEventListener("click", () => {
            const id = button.dataset.minimizedWidget;
            if (!isAvailable(id) || presentation.get(id) !== "minimized") return;
            trigger.focus({ preventScroll: true });
            presentation.set(id, "expanded", { focus: true });
        });
    }
    mobileUnfocus?.addEventListener("click", unfocus);
    focusControls.querySelector("[data-focus-unfocus]").addEventListener("click", unfocus);
    focusControls.querySelector("[data-focus-restore]").addEventListener("click", () => {
        if (focused && isAvailable(focused)) presentation.set(focused, "expanded", { focus: true });
    });
    aoiControls.querySelector("[data-aoi-restore]").addEventListener("click", () => presentation.set("aoi", "expanded", { focus: true }));
    aoiControls.querySelector("[data-aoi-compact-clear]").addEventListener("click", () => window.__warzoneAoiLens?.clear());
    aoiControls.querySelector("[data-aoi-compact-exit]").addEventListener("click", () => window.__warzoneAoiLens?.close());
    document.addEventListener("wz:asset-focus-changed", (event) => {
        const state = event.detail;
        focusState = state.state;
        focused = state.assetId && !["inactive", "exiting"].includes(state.state) ? FOCUSED_WIDGETS[state.assetType] || "" : "";
        if (!focused) activeAsset = "";
        if (focused && state.state === "active") {
            const asset = `${focused}:${state.assetId}`;
            if (asset !== activeAsset) presentation.onAssetFocus(focused, state);
            activeAsset = asset;
        }
        render();
    });
    presentation.subscribe(render);
    presentation.subscribeVisibility(render);
    onLayerChange(render);
    render();
    return () => trigger.focus();
}
