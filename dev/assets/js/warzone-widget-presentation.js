import { desktopWorkspace } from "./warzone-workspace-layout.js";

const STORAGE_KEY = "wz_widget_presentation";
const DEFAULTS = {
    counter: true, layers: true, escalation: true, aircraft: false, naval: false,
    orbital: false, feed: false, airspace: true, cyber: true, aoi: false,
    gnss: false, notices: false,
};
const MODES = new Set(["expanded", "minimized", "closed"]);

export function createWidgetPresentation({ getStorage = () => globalThis.localStorage, minimizeOnFocus = () => false, startsCompact = () => false, workspace } = {}) {
    const entries = new Map();
    const listeners = new Set();
    const visibilityListeners = new Set();
    const panels = new Map();
    const deferredFocus = new Map();
    let parked = new Set();
    let front = null;

    function read(key) {
        try { return JSON.parse(getStorage()?.getItem(key) ?? "null"); } catch { return null; }
    }

    function initialize() {
        if (entries.size) return;
        const state = read(STORAGE_KEY);
        const legacy = read("wz_widget_visibility");
        const legacyLayers = read("wz_map_layers_open");
        const compact = startsCompact();
        for (const [id, fallback] of Object.entries(DEFAULTS)) {
            const previous = id === "layers" ? legacyLayers : legacy?.[id];
            const saved = state?.[id];
            const opensByDefault = typeof previous === "boolean" ? previous : fallback && !compact;
            entries.set(id, {
                mode: MODES.has(saved?.mode) ? saved.mode : opensByDefault ? "expanded" : "closed",
                position: Number.isFinite(saved?.position?.left) && Number.isFinite(saved?.position?.top) ? saved.position : null,
                maximized: id === "feed" && saved?.maximized === true,
            });
        }
    }

    function persist() {
        try { getStorage()?.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(entries))); } catch { }
    }

    function get(id) {
        initialize();
        return entries.get(id)?.mode;
    }

    function canPresent(id) {
        const binding = panels.get(id);
        return get(id) === "expanded" && !binding?.blocked?.() && !binding?.covered?.();
    }

    function isVisible(id) {
        return canPresent(id) && !parked.has(id);
    }

    function render(id) {
        const binding = panels.get(id);
        if (!binding) return;
        const { panel, renderVisibility } = binding;
        const mode = get(id);
        const visible = isVisible(id);
        panel.dataset.widgetPresentation = mode;
        panel.classList.toggle("wz-tablet-parked", parked.has(id));
        panel.inert = !visible;
        panel.setAttribute("aria-hidden", String(!visible));
        if (renderVisibility) renderVisibility(visible);
        else panel.classList.toggle("wz-is-hidden", !visible);
        panel.classList.toggle("wz-widget--front", visible && front === id);
        panel.querySelector("[data-panel-collapse]")?.setAttribute("aria-expanded", String(visible));
    }

    function bringToFront(id) {
        if (get(id) !== "expanded" || front === id) return;
        const previous = front;
        front = id;
        render(previous);
        render(id);
        workspace?.schedule();
    }

    function set(id, mode, { focus = false } = {}) {
        const prior = get(id);
        if (!prior || !MODES.has(mode)) return false;
        deferredFocus.delete(id);
        if (focus && mode === "expanded" && (!panels.has(id) || parked.has(id))) {
            deferredFocus.set(id, globalThis.document?.activeElement);
        }
        entries.get(id).mode = mode;
        render(id);
        if (mode === "expanded") bringToFront(id);
        if (!workspace?.active() && mode === "expanded" && prior !== mode && entries.get(id).position) applyPosition(id);
        if (prior !== mode) {
            persist();
            for (const listener of listeners) listener(id, mode);
            workspace?.schedule();
        }
        const panel = panels.get(id)?.panel;
        if (focus && mode === "expanded" && !panel?.inert) panel?.focus({ preventScroll: true });
        return true;
    }

    function applyPosition(id, { reset = false } = {}) {
        const binding = panels.get(id);
        if (!binding) return;
        const { panel, defaultPosition } = binding;
        const position = entries.get(id).position;
        if (position) {
            const parent = panel.offsetParent || panel.parentElement;
            const width = defaultPosition ? globalThis.innerWidth : parent?.clientWidth;
            const height = defaultPosition ? globalThis.innerHeight : parent?.clientHeight;
            const clamp = (value, size, panelSize) => Math.max(0, size ? Math.min(value, Math.max(0, size - panelSize)) : value);
            panel.style.left = `${clamp(position.left, width, panel.offsetWidth)}px`;
            panel.style.top = `${clamp(position.top, height, panel.offsetHeight)}px`;
            panel.style.right = "auto";
            panel.style.bottom = "auto";
        } else if (defaultPosition) {
            defaultPosition();
        } else if (reset) {
            for (const property of ["left", "top", "right", "bottom"]) panel.style[property] = "";
        }
    }

    function register(id, panel, options = {}) {
        if (!get(id) || !panel) return () => {};
        panels.set(id, { panel, ...options });
        const raise = () => {
            if (!workspace?.getCompactLayout?.()) bringToFront(id);
        };
        const onClick = (event) => {
            const button = event.target.closest("[data-panel-collapse], [data-widget-close], [data-map-layers-close]");
            if (!button || button.disabled || button.getAttribute("aria-disabled") === "true") return;
            set(id, button.hasAttribute("data-panel-collapse") ? "minimized" : "closed");
            options.returnFocus?.();
        };
        panel.addEventListener("pointerdown", raise, true);
        panel.addEventListener("focusin", raise);
        panel.addEventListener("click", onClick);
        if (!panel.hasAttribute("tabindex")) panel.tabIndex = -1;
        render(id);
        if (!workspace?.active()) applyPosition(id);
        workspace?.observe(panel);
        if (deferredFocus.has(id) && !panel.inert) {
            const origin = deferredFocus.get(id);
            deferredFocus.delete(id);
            if (origin === globalThis.document?.activeElement) panel.focus({ preventScroll: true });
        }
        return () => {
            panel.removeEventListener("pointerdown", raise, true);
            panel.removeEventListener("focusin", raise);
            panel.removeEventListener("click", onClick);
            if (panels.get(id)?.panel === panel) panels.delete(id);
            workspace?.unobserve(panel);
        };
    }

    function savePosition(id, position) {
        if (workspace?.getCompactLayout?.() || !get(id) || !Number.isFinite(position?.left) || !Number.isFinite(position?.top)) return;
        workspace?.pinDesktopPeers?.(panels.get(id)?.panel);
        entries.get(id).position = { left: position.left, top: position.top };
        persist();
        workspace?.schedule();
    }

    function resetPositions() {
        initialize();
        workspace?.resetDesktopPeers?.();
        for (const [id, entry] of entries) {
            const hadPosition = Boolean(entry.position);
            entry.position = null;
            if (!workspace?.active() && (hadPosition || panels.get(id)?.defaultPosition)) applyPosition(id, { reset: true });
        }
        persist();
        workspace?.schedule();
    }

    function reflowPositions() {
        const bindings = [...panels].map(([id, binding]) => ({
            id, panel: binding.panel, position: entries.get(id).position,
            fixed: binding.fixed ?? Boolean(binding.defaultPosition),
            eligible: canPresent(id),
        }));
        const placement = workspace?.active() && workspace.place(bindings, front);
        const previous = parked;
        parked = placement?.parked ?? new Set();
        for (const { id, panel, position } of bindings) {
            if (previous.has(id) !== parked.has(id) || panel.inert === isVisible(id)) {
                render(id);
                for (const listener of visibilityListeners) listener(id);
            }
            if (!panel.inert && deferredFocus.has(id)) {
                const origin = deferredFocus.get(id);
                deferredFocus.delete(id);
                if (origin === globalThis.document?.activeElement) panel.focus({ preventScroll: true });
            }
            if (placement) continue;
            const wasPlaced = workspace?.owns(panel);
            workspace?.clear(panel);
            if (!panel.inert && (position || wasPlaced)) applyPosition(id, { reset: wasPlaced });
        }
    }

    return {
        get, set, register, render, bringToFront, savePosition, resetPositions, isVisible,
        isParked(id) { return parked.has(id); },
        isCompact() { return Boolean(workspace?.getCompactLayout?.()); },
        isMobile() { return Boolean(workspace?.getMobileLayout?.()); },
        reflowPositions,
        bindWorkspace(onBoundsChange) { workspace?.bind(reflowPositions, onBoundsChange); },
        getWorkspaceBounds() { return workspace?.getBounds(); },
        requestWorkspaceLayout() {
            if (!workspace?.active()) return false;
            workspace.schedule();
            return true;
        },
        isMaximized(id) {
            initialize();
            return entries.get(id)?.maximized === true;
        },
        setMaximized(id, maximized) {
            if (id !== "feed") return;
            initialize();
            entries.get(id).maximized = Boolean(maximized);
            persist();
            workspace?.schedule();
        },
        minimizeAll(available = () => true) {
            for (const id of Object.keys(DEFAULTS)) if (get(id) === "expanded" && available(id)) set(id, "minimized");
        },
        onAssetFocus(id, state) {
            if (isVisible(id) && minimizeOnFocus(id, state)) set(id, "minimized");
        },
        subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
        subscribeVisibility(listener) {
            visibilityListeners.add(listener);
            return () => visibilityListeners.delete(listener);
        },
    };
}

export const widgetPresentation = createWidgetPresentation({
    workspace: desktopWorkspace,
    minimizeOnFocus: () => desktopWorkspace.isConstrainedLayout(),
    startsCompact: () => Boolean(desktopWorkspace.getMobileLayout()) ||
        globalThis.matchMedia?.("(max-width: 1024px) and (orientation: portrait), (max-width: 768px)")?.matches === true,
});
