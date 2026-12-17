import { getActiveRegion, onRegionChange } from "./warzone-region-selector.js";

function readDelay(style, name, fallback) {
    const value = style.getPropertyValue(name).trim();
    if (!/^\d+(?:\.\d+)?m?s$/.test(value)) return fallback;
    return parseFloat(value) * (value.endsWith("ms") ? 1 : 1000);
}

export function createFocusMouseHint(canvas, getPanel, { floating = false, nativeInput = false } = {}) {
    const listeners = new AbortController();
    const options = { signal: listeners.signal, passive: true, capture: true };
    const style = getComputedStyle(document.documentElement);
    const initialDelay = readDelay(style, "--focus-hint-initial-delay", 800);
    const idleDelay = readDelay(style, "--focus-hint-idle-delay", 10000);
    let dragging = false;
    let nativePointer = null;
    let timer;
    let hint;
    let observer;
    let lastInteraction = null;

    const hide = () => {
        clearTimeout(timer);
        hint?.classList.remove("is-visible");
    };
    const schedule = (delay) => {
        hide();
        if (!hint || dragging || document.hidden) return;
        timer = setTimeout(() => hint.classList.add("is-visible"), delay);
    };
    const interact = () => {
        lastInteraction = performance.now();
        schedule(idleDelay);
    };
    const drag = () => {
        if (dragging) return;
        dragging = true;
        interact();
    };
    const release = () => {
        if (!dragging) return;
        dragging = false;
        interact();
    };
    const resetInput = () => {
        nativePointer = null;
        dragging = false;
        interact();
    };

    // Surface trackers signal accepted rotation and zoom from their own handlers.
    // Orbital focus uses Cesium's inputs, so observe only a canvas drag or scroll.
    if (nativeInput) {
        window.addEventListener("pointerdown", (event) => {
            if (event.target !== canvas || nativePointer) return;
            nativePointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
        }, options);
        window.addEventListener("pointermove", (event) => {
            if (!nativePointer || nativePointer.id !== event.pointerId || (event.buttons === 0 && event.pointerType !== "touch")) return;
            if (event.clientX !== nativePointer.x || event.clientY !== nativePointer.y) drag();
        }, options);
        const endNativeDrag = (event) => {
            if (!nativePointer || nativePointer.id !== event.pointerId) return;
            nativePointer = null;
            release();
        };
        window.addEventListener("pointerup", endNativeDrag, options);
        window.addEventListener("pointercancel", endNativeDrag, options);
        window.addEventListener("wheel", (event) => {
            if (event.target === canvas && Number.isFinite(event.deltaY) && event.deltaY !== 0) interact();
        }, options);
    }
    window.addEventListener("blur", resetInput, options);
    document.addEventListener("visibilitychange", resetInput, options);

    const regionId = getActiveRegion()?.id;
    const unsubscribe = onRegionChange(({ region }) => {
        if (region?.id !== regionId) queueMicrotask(() => guidance.dispose());
    });

    const guidance = {
        drag,
        release,
        zoom: interact,
        ready() {
            if (listeners.signal.aborted || hint) return;
            const panel = getPanel();
            if (!panel?.isConnected) return;
            hint = document.createElement("div");
            hint.className = floating ? "wz-focus-mouse-hint is-floating" : "wz-focus-mouse-hint";
            hint.setAttribute("role", "img");
            hint.setAttribute("aria-label", "Drag to rotate the view. Scroll to zoom.");
            const mouse = document.createElement("span");
            mouse.className = "wz-focus-mouse-hint__mouse stratops-ico-mouse-guide-1";
            mouse.setAttribute("aria-hidden", "true");
            hint.appendChild(mouse);
            for (const [direction, icon] of [
                ["up", "top"], ["down", "bottom"], ["left", "previous"], ["right", "next"],
            ]) {
                const arrow = document.createElement("span");
                arrow.className = `wz-focus-mouse-hint__${direction} font-icon stratops-ico-${icon}-1`;
                arrow.setAttribute("aria-hidden", "true");
                hint.appendChild(arrow);
            }
            panel.after(hint);
            if (floating) {
                const position = () => { hint.style.top = `${panel.offsetTop + panel.offsetHeight}px`; };
                position();
                observer = new ResizeObserver(position);
                observer.observe(panel);
            }
            const remainingIdle = lastInteraction === null ? 0 : idleDelay - (performance.now() - lastInteraction);
            schedule(Math.max(initialDelay, remainingIdle));
        },
        dispose() {
            if (listeners.signal.aborted) return;
            listeners.abort();
            unsubscribe();
            hide();
            observer?.disconnect();
            hint?.remove();
        },
    };
    return guidance;
}
