const FOCUSED_WIDGETS = { aircraft: "aircraft", naval: "naval", satellite: "orbital" };
const FOCUSED_WIDGET_NAMES = { aircraft: "Air Tracker", naval: "Naval Tracker", orbital: "Orbital Satellite Intel" };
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

export function focusWidgetTrigger(id) {
    const controls = [...document.querySelectorAll("[data-minimized-widget], [data-dock-widget], [data-dock-proxy]")];
    const available = button => !button.closest("[hidden], [inert], [aria-hidden='true']") && button.getClientRects().length;
    const target = controls.find(button => [
        button.dataset.minimizedWidget, button.dataset.dockWidget, button.dataset.dockProxy,
    ].includes(id) && available(button));
    const fallback = controls.find(button => (button.dataset.dockWidget === "layers" || button.dataset.dockProxy === "layers") && available(button));
    const layersPane = document.getElementById("wz-map-layers-pane");
    (target || fallback || (layersPane && available(layersPane) ? layersPane : null) ||
        document.getElementById("wz-mobile-dock-menu-open"))?.focus({ preventScroll: true });
}

export function bindWidgetControls({ presentation, isAvailable, isLayerEnabled, onLayerChange }) {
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

    function render() {
        for (const button of minimized) {
            const id = button.dataset.minimizedWidget;
            button.hidden = !isAvailable(id) || presentation.get(id) !== "minimized";
        }
        if (minimizedDock) minimizedDock.hidden = minimized.every(button => button.hidden);
        if (mobileUnfocus) {
            if (!focused && mobileUnfocus === document.activeElement) focusWidgetTrigger("layers");
            mobileUnfocus.hidden = !focused;
            const name = FOCUSED_WIDGET_NAMES[focused];
            if (name) mobileUnfocus.setAttribute("aria-label", `Unfocus ${name}`);
        }
        const transferringFocus = focusControls.contains(document.activeElement);
        focusControls.hidden = !focused || presentation.isVisible(focused);
        if (!focusControls.hidden) {
            const name = FOCUSED_WIDGET_NAMES[focused];
            focusControls.querySelector("[data-focus-status-label]").textContent = `${name} ${FOCUS_LABELS[focusState] || "focused"}`;
        } else if (transferringFocus) {
            focusWidgetTrigger(focused || "layers");
        }
        const aoiFocused = aoiControls.contains(document.activeElement);
        const aoiVisible = isAvailable("aoi") && presentation.isVisible("aoi");
        aoiControls.hidden = !isAvailable("aoi") || !isLayerEnabled("aoi") || aoiVisible;
        for (const button of aoiDockButtons) {
            button.classList.toggle("wz-dock--gone", aoiVisible);
            button.setAttribute("aria-hidden", String(aoiVisible));
        }
        if (aoiControls.hidden && aoiFocused) focusWidgetTrigger("aoi");
    }

    for (const button of minimized) {
        button.addEventListener("click", () => {
            const id = button.dataset.minimizedWidget;
            if (!isAvailable(id) || presentation.get(id) !== "minimized") return;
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
}
