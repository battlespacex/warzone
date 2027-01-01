const PREFERRED_ORIGINS = {
    counter: [0, 0], escalation: [1, 0], cyber: [1, 1], airspace: [0, 1],
    aircraft: [0.15, 0], naval: [0.85, 0], gnss: [0, 0.65],
    orbital: [0.2, 1], aoi: [1, 0.4], feed: [1, 0.55], notices: [1, 0.8],
};
const COMPACT_QUERY = "(max-width: 1024px) and (orientation: portrait), (max-width: 768px)";
const clamp = (value, min, max) => Math.max(min, Math.min(value, Math.max(min, max)));

export function constrainWorkspaceBox(box, bounds) {
    const width = Math.min(box.width, Math.max(0, bounds.right - bounds.left));
    const height = Math.min(box.height, Math.max(0, bounds.bottom - bounds.top));
    const left = clamp(box.left, bounds.left, bounds.right - width);
    const top = clamp(box.top, bounds.top, bounds.bottom - height);
    return { left, top, right: left + width, bottom: top + height, width, height };
}

function areaOverlapping(a, b, gap = 0) {
    return Math.max(0, Math.min(a.right, b.right + gap) - Math.max(a.left, b.left - gap)) *
        Math.max(0, Math.min(a.bottom, b.bottom + gap) - Math.max(a.top, b.top - gap));
}

function positionDefault(widget, bounds, occupied, gap) {
    const [x, y] = PREFERRED_ORIGINS[widget.id];
    const width = Math.min(widget.width, bounds.right - bounds.left);
    const height = Math.min(widget.height, bounds.bottom - bounds.top);
    const right = bounds.right - width;
    const bottom = bounds.bottom - height;
    const preferredLeft = bounds.left + (right - bounds.left) * x;
    const preferredTop = bounds.top + (bottom - bounds.top) * y;
    const xs = new Set([preferredLeft, bounds.left, right]);
    const ys = new Set([preferredTop, bounds.top, bottom]);
    for (const rect of occupied) {
        xs.add(clamp(rect.right + gap, bounds.left, right));
        xs.add(clamp(rect.left - width - gap, bounds.left, right));
        ys.add(clamp(rect.bottom + gap, bounds.top, bottom));
        ys.add(clamp(rect.top - height - gap, bounds.top, bottom));
    }
    let best;
    let bestScore = Infinity;
    for (const left of xs) for (const top of ys) {
        const rect = { left, top, right: left + width, bottom: top + height, width, height };
        const header = { ...rect, bottom: top + Math.min(widget.header, height) };
        let overlap = 0;
        let coveredHeaders = 0;
        for (const other of occupied) {
            overlap += areaOverlapping(rect, other, gap);
            const otherHeader = { ...other, bottom: Math.min(other.bottom, other.top + (other.header ?? other.height)) };
            coveredHeaders += areaOverlapping(header, other) + areaOverlapping(rect, otherHeader);
        }
        const distance = Math.abs(left - preferredLeft) + Math.abs(top - preferredTop);
        const score = (overlap > 0 ? 1 : 0) * 1e12 + coveredHeaders * 1e5 + overlap * 10 + distance;
        if (score >= bestScore) continue;
        bestScore = score;
        best = rect;
    }
    return best;
}

export function planDesktopWidgets(bounds, widgets, obstacles = [], gap = 12) {
    const placed = new Map();
    const occupied = [...obstacles];
    // Saved coordinates belong to the user. Reserve the visible part without moving it to avoid other panels.
    for (const widget of widgets) {
        if (!widget.saved) continue;
        const position = constrainWorkspaceBox({ ...widget.saved, width: widget.width, height: widget.header + 96 }, bounds);
        const bottom = Math.min(bounds.bottom, position.top + widget.height);
        const rect = { ...position, bottom, height: bottom - position.top, header: widget.header };
        placed.set(widget.id, rect);
        occupied.push(rect);
    }
    const defaults = new Map(widgets.map(widget => [widget.id, widget]));
    for (const id of Object.keys(PREFERRED_ORIGINS)) {
        const widget = defaults.get(id);
        if (!widget || widget.saved) continue;
        const rect = { ...positionDefault(widget, bounds, occupied, gap), header: widget.header };
        placed.set(id, rect);
        occupied.push(rect);
    }
    return placed;
}

export function popupPosition(bounds, { x, y, width, height, gap, top }, obstacles = []) {
    const right = x + gap;
    const left = x - width - gap;
    const sides = right + width <= bounds.right ? [right, left] : [left, right];
    const tops = [top ?? y - height / 2];
    for (const obstacle of obstacles) {
        sides.push(obstacle.right + gap, obstacle.left - width - gap);
        tops.push(obstacle.top - height - gap, obstacle.bottom + gap);
    }
    let best;
    let leastOverlap = Infinity;
    for (const desiredTop of tops) for (const desiredLeft of sides) {
        const rect = constrainWorkspaceBox({ left: desiredLeft, top: desiredTop, width, height }, bounds);
        const overlap = obstacles.reduce((sum, obstacle) => sum + areaOverlapping(rect, obstacle), 0);
        if (!overlap) return rect;
        if (overlap < leastOverlap) { best = rect; leastOverlap = overlap; }
    }
    return best;
}

export function workspaceBounds(frame, { headers = [], dock, gap = 12 } = {}) {
    return {
        left: frame.left,
        right: frame.right,
        top: Math.min(frame.bottom, Math.max(frame.top, ...headers.map(rect => rect.bottom + gap))),
        bottom: Math.max(frame.top, Math.min(frame.bottom, dock ? dock.top - gap : frame.bottom)),
    };
}

export function createDesktopWorkspace(host = globalThis, doc = host.document) {
    let frame;
    let headers;
    let dock;
    let layers;
    let status;
    let manager;
    let frameRequest = 0;
    let bounds;
    let onLayout;
    let onBoundsChange;
    let observer;
    let appliedHeight;
    let gap = 12;
    let navigation = [];
    let blockers = [];
    let version = 0;
    const laidOut = new WeakSet();
    const active = () => Boolean(frame && !host.matchMedia?.(COMPACT_QUERY).matches);

    function visibleRect(element) {
        if (!element?.getClientRects().length || host.getComputedStyle(element).visibility === "hidden") return null;
        const rect = element.getBoundingClientRect();
        return rect.width && rect.height ? rect : null;
    }

    function schedule() {
        if (!frame || frameRequest) return;
        frameRequest = host.requestAnimationFrame(() => {
            frameRequest = 0;
            const previous = bounds;
            const previousNavigation = navigation;
            const frameRect = active() && visibleRect(frame);
            gap = parseFloat(host.getComputedStyle(frame).getPropertyValue("--wz-workspace-gap")) || 12;
            const next = frameRect && workspaceBounds(frameRect, {
                headers: headers.map(visibleRect).filter(Boolean),
                dock: visibleRect(dock), gap,
            });
            bounds = next && next.bottom > next.top ? next : null;
            const layersRect = doc.body.classList.contains("is-map-layers-open") && visibleRect(layers);
            const layersLeft = layersRect && (parseFloat(host.getComputedStyle(layers).left) || 0);
            const layersFootprint = layersRect && {
                left: layersLeft, right: layersLeft + layersRect.width, top: layersRect.top, bottom: layersRect.bottom,
                width: layersRect.width, height: layersRect.height,
            };
            blockers = bounds ? [layersFootprint, visibleRect(status)].filter(Boolean) : [];
            navigation = bounds ? [...blockers, visibleRect(manager)].filter(Boolean) : [];
            const height = bounds ? `${bounds.bottom - bounds.top}px` : "";
            if (height !== appliedHeight) {
                appliedHeight = height;
                doc.body.style.setProperty("--wz-desktop-panel-room", height);
            }
            if (bounds) {
                for (const edge of ["left", "top", "right", "bottom"]) {
                    if (bounds[edge] !== previous?.[edge]) doc.body.style.setProperty(`--wz-desktop-${edge}`, `${bounds[edge]}px`);
                }
            }
            if (Boolean(previous) !== Boolean(bounds)) {
                if (bounds) doc.body.dataset.desktopWorkspace = "ready";
                else delete doc.body.dataset.desktopWorkspace;
            }
            const changed = Boolean(previous) !== Boolean(bounds) ||
                bounds && Object.keys(bounds).some(key => bounds[key] !== previous[key]) ||
                navigation.length !== previousNavigation.length || navigation.some((rect, index) => {
                    const old = previousNavigation[index];
                    return old && ["left", "top", "right", "bottom"].some(key => rect[key] !== old[key]);
                });
            if (changed) version++;
            onLayout();
            if (changed) onBoundsChange?.();
        });
    }

    return {
        bind(reflow, boundsChanged) {
            if (onLayout) return;
            frame = doc.querySelector(".warzone-ui-layer");
            if (!frame) return;
            onLayout = reflow;
            onBoundsChange = boundsChanged;
            headers = [...doc.querySelectorAll(".warzone-region-bar, .warzone-actions, .warzone-logo")];
            dock = doc.querySelector(".wz-dock");
            layers = doc.querySelector("#wz-map-layers-pane");
            status = doc.querySelector(".wz-widget-dock-status");
            manager = doc.querySelector(".wz-widget-manager__panel");
            if (host.ResizeObserver) {
                observer = new host.ResizeObserver(schedule);
                for (const node of [frame, ...headers, dock, layers, status, manager]) if (node) observer.observe(node);
            }
            host.addEventListener("resize", schedule, { passive: true });
            doc.addEventListener("fullscreenchange", schedule);
            doc.addEventListener("wz:app-entered", schedule);
            // The HUD's entry transform and the Layers slide can change bounds without resizing an element.
            for (const node of [...headers, dock].filter(Boolean)) {
                node.addEventListener("transitionend", event => {
                    if (event.target === node && event.propertyName === "transform") schedule();
                });
            }
            schedule();
        },
        observe(panel) { observer?.observe(panel); schedule(); },
        unobserve(panel) { observer?.unobserve(panel); schedule(); },
        schedule,
        active,
        getBounds() { return active() ? bounds : null; },
        getVersion() { return version; },
        getPopupObstacles() { return active() ? navigation : []; },
        owns(panel) { return laidOut.has(panel); },
        clear(panel) {
            if (!laidOut.delete(panel)) return;
            for (const property of ["left", "top", "right", "bottom"]) panel.style[property] = "";
            panel.style.removeProperty("--wz-position-height-limit");
        },
        place(bindings) {
            if (!bounds) return false;
            const boxes = [];
            for (const { id, panel, position, fixed } of bindings) {
                if (!PREFERRED_ORIGINS[id] || panel.inert || panel.hidden || !panel.offsetWidth) continue;
                const parent = panel.offsetParent || panel.parentElement;
                const origin = fixed ? { left: 0, top: 0 } : parent.getBoundingClientRect();
                const dragging = panel.classList.contains("is-dragging");
                const rect = dragging ? panel.getBoundingClientRect() : null;
                boxes.push({ id, panel, origin, dragging, width: panel.offsetWidth, height: panel.offsetHeight,
                    header: panel.querySelector(".panel-head, .wz-widget-header")?.offsetHeight || 40,
                    saved: rect || (position && { left: origin.left + position.left, top: origin.top + position.top }) });
            }
            const positions = planDesktopWidgets(bounds, boxes, blockers, gap);
            for (const { id, panel, origin, dragging, saved } of boxes) {
                if (dragging) continue;
                const rect = positions.get(id);
                laidOut.add(panel);
                panel.style.left = `${rect.left - origin.left}px`;
                panel.style.top = `${rect.top - origin.top}px`;
                panel.style.right = "auto";
                panel.style.bottom = "auto";
                const height = saved ? `${bounds.bottom - rect.top}px` : "";
                if (panel.style.getPropertyValue("--wz-position-height-limit") !== height) {
                    panel.style.setProperty("--wz-position-height-limit", height);
                }
            }
            return true;
        },
    };
}

export const desktopWorkspace = createDesktopWorkspace();
