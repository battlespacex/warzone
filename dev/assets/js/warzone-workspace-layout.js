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

export function planDesktopWidgets(bounds, widgets) {
    return new Map(widgets.map(widget => {
        const desired = widget.saved || widget.preferred;
        const position = constrainWorkspaceBox({
            ...desired, width: widget.width, height: widget.header,
        }, bounds);
        const bottom = Math.min(bounds.bottom, position.top + widget.height);
        return [widget.id, { ...position, bottom, height: bottom - position.top, header: widget.header }];
    }));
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

export function tabletLayoutForViewport(width, height, coarsePointer) {
    if (!(width >= 540 && width <= 1400 && height >= 360)) return null;
    if (height >= width) return width <= 1100 ? "portrait" : null;
    return coarsePointer ? "landscape" : null;
}

export function mobileLayoutForViewport(width, height, coarsePointer) {
    if (!(width > 0 && height > 0)) return null;
    if (height >= width) return width <= 544 ? "portrait" : null;
    return height <= 544 && (width <= 960 || coarsePointer && width <= 1100) ? "landscape" : null;
}

export function planTabletWidgets(bounds, widgets, front, layout, gap = 12, allowSecond = true) {
    const positions = new Map();
    const parked = new Set(widgets.map(widget => widget.id));
    const first = widgets.find(widget => widget.id === front) ?? widgets[0];
    if (!first) return { positions, parked };
    const room = bounds.right - bounds.left;
    const landscape = layout === "landscape";
    const place = (widget, left) => {
        positions.set(widget.id, constrainWorkspaceBox({
            ...widget, left, top: landscape ? bounds.top : bounds.bottom - widget.height,
        }, bounds));
        parked.delete(widget.id);
    };
    place(first, landscape ? bounds.left : bounds.left + (room - first.width) / 2);
    const second = allowSecond && landscape && widgets.find(widget => widget !== first &&
        room - first.width - widget.width - gap * 2 >= Math.max(200, room * 0.3));
    if (second) place(second, bounds.right - second.width);
    return { positions, parked };
}

export function createDesktopWorkspace(host = globalThis, doc = host.document) {
    let frame;
    let headers;
    let dock;
    let layers;
    let status;
    let minimizedDock;
    let mobileUtilities;
    let frameRequest = 0;
    let bounds;
    let onLayout;
    let onBoundsChange;
    let observer;
    let appliedHeight;
    let gap = 12;
    let navigation = [];
    let compactPanels = new Map();
    let version = 0;
    let compactRegion;
    let coarseInput;
    let compactViewport;
    const laidOut = new WeakSet();
    const compactPlaced = new Set();
    const hasCoarseInput = () => {
        coarseInput ??= host.matchMedia?.("(any-pointer: coarse)");
        return coarseInput?.matches;
    };
    const getMobileLayout = () => mobileLayoutForViewport(host.innerWidth, host.innerHeight, hasCoarseInput());
    const getTabletLayout = () => getMobileLayout() ? null
        : tabletLayoutForViewport(host.innerWidth, host.innerHeight, hasCoarseInput());
    const getCompactLayout = () => getMobileLayout() || getTabletLayout();
    const active = () => Boolean(frame && (getCompactLayout() || !compactViewport?.matches));
    const isConstrainedTablet = () => {
        const layout = getTabletLayout();
        return layout === "portrait" || layout === "landscape" && (host.innerWidth < 900 || host.innerHeight < 500);
    };
    const isConstrainedLayout = () => Boolean(getMobileLayout() || isConstrainedTablet());

    function clear(panel) {
        compactPlaced.delete(panel);
        if (!laidOut.delete(panel)) return;
        for (const property of ["left", "top", "right", "bottom"]) panel.style[property] = "";
        panel.style.removeProperty("--wz-position-height-limit");
    }

    function compactViewportBounds(layout) {
        const viewport = host.visualViewport;
        const top = layout && viewport?.scale === 1 ? Math.max(0, viewport.offsetTop) : 0;
        const height = layout && viewport?.scale === 1 ? Math.min(host.innerHeight - top, viewport.height) : host.innerHeight;
        const values = {
            "--wz-tablet-visible-top": top,
            "--wz-tablet-visible-height": height,
            "--wz-tablet-keyboard-gap": Math.max(0, host.innerHeight - top - height),
        };
        for (const [property, value] of Object.entries(values)) {
            const next = layout ? `${value}px` : "";
            if (doc.body.style.getPropertyValue?.(property) !== next) doc.body.style.setProperty(property, next);
        }
        return { top, bottom: top + height };
    }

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
            const previousPanels = compactPanels;
            const phone = getMobileLayout();
            const tablet = phone ? null : getTabletLayout();
            const layout = phone || tablet;
            const layoutChanged = doc.body.dataset.tabletLayout !== (tablet || undefined) ||
                doc.body.dataset.mobileLayout !== (phone || undefined);
            if (tablet) doc.body.dataset.tabletLayout = tablet;
            else delete doc.body.dataset.tabletLayout;
            if (phone) doc.body.dataset.mobileLayout = phone;
            else delete doc.body.dataset.mobileLayout;
            const visible = compactViewportBounds(layout);
            if (!layout) for (const panel of compactPlaced) clear(panel);
            if (phone && layers && laidOut.has(layers)) clear(layers);
            const frameRect = active() && visibleRect(frame);
            const frameStyle = host.getComputedStyle(frame);
            gap = parseFloat(frameStyle.getPropertyValue("--wz-workspace-gap")) || 12;
            const phoneClearance = phone ? parseFloat(frameStyle.getPropertyValue("--wz-mobile-widget-bottom-clearance")) || 100 : 0;
            const usableFrame = layout && frameRect ? {
                left: frameRect.left, right: frameRect.right,
                top: Math.max(frameRect.top, visible.top), bottom: Math.min(frameRect.bottom, visible.bottom - phoneClearance),
            } : frameRect;
            const dockRect = visibleRect(dock);
            const statusRect = layout && visibleRect(status);
            const restoreRect = layout && visibleRect(minimizedDock);
            const next = usableFrame && workspaceBounds(usableFrame, {
                headers: [...headers, layout && compactRegion].map(visibleRect).filter(Boolean),
                dock: phone ? null : (isConstrainedTablet() && statusRect) || restoreRect || dockRect, gap,
            });
            bounds = next && next.bottom > next.top ? next : null;
            const layersRect = !phone && doc.body.classList.contains("is-map-layers-open") && visibleRect(layers);
            const layersLeft = layersRect && (parseFloat(host.getComputedStyle(layers).left) || 0);
            const layersFootprint = layersRect && {
                left: layersLeft, right: layersLeft + layersRect.width, top: layersRect.top, bottom: layersRect.bottom,
                width: layersRect.width, height: layersRect.height,
            };
            const blockers = bounds ? [tablet ? visibleRect(layers) : layersFootprint, visibleRect(status)].filter(Boolean) : [];
            navigation = bounds ? [...blockers, restoreRect,
                ...(phone ? mobileUtilities.map(visibleRect) : [])].filter(Boolean) : [];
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
            compactPanels = new Map();
            onLayout();
            if (phone && bounds && doc.body.classList.contains("is-map-layers-open")) {
                const rect = visibleRect(layers);
                if (rect) navigation.push(rect);
            }
            const changed = layoutChanged || Boolean(previous) !== Boolean(bounds) ||
                bounds && Object.keys(bounds).some(key => bounds[key] !== previous[key]) ||
                navigation.length !== previousNavigation.length || navigation.some((rect, index) => {
                    const old = previousNavigation[index];
                    return old && ["left", "top", "right", "bottom"].some(key => rect[key] !== old[key]);
                }) || previousPanels.size !== compactPanels.size || [...compactPanels].some(([id, rect]) => {
                    const old = previousPanels.get(id);
                    return !old || ["left", "top", "right", "bottom"].some(key => rect[key] !== old[key]);
                });
            if (changed) version++;
            if (changed) onBoundsChange?.();
        });
    }

    return {
        bind(reflow, boundsChanged) {
            if (onLayout) return;
            frame = doc.querySelector(".warzone-ui-layer");
            if (!frame) return;
            compactViewport = host.matchMedia?.(COMPACT_QUERY);
            hasCoarseInput();
            onLayout = reflow;
            onBoundsChange = boundsChanged;
            headers = [...doc.querySelectorAll(".warzone-region-bar, .warzone-actions, .warzone-logo")];
            compactRegion = doc.querySelector(".wz-mobile-region-trigger");
            dock = doc.querySelector(".wz-dock");
            layers = doc.querySelector("#wz-map-layers-pane");
            status = doc.querySelector(".wz-widget-dock-status");
            minimizedDock = doc.querySelector(".wz-mobile-minimized-dock");
            mobileUtilities = [...doc.querySelectorAll("[data-mobile-layer-trigger], #wz-reset-orientation, [data-mobile-unfocus]")];
            if (host.ResizeObserver) {
                observer = new host.ResizeObserver(schedule);
                for (const node of [frame, ...headers, compactRegion, dock, layers, status, minimizedDock, ...mobileUtilities]) if (node) observer.observe(node);
            }
            host.addEventListener("resize", schedule, { passive: true });
            host.visualViewport?.addEventListener("resize", schedule, { passive: true });
            host.visualViewport?.addEventListener("scroll", schedule, { passive: true });
            coarseInput?.addEventListener?.("change", schedule);
            doc.addEventListener("fullscreenchange", schedule);
            doc.addEventListener("wz:app-entered", schedule);
            // The HUD's entry transform and the Layers slide can change bounds without resizing an element.
            for (const node of [...headers, dock, layers].filter(Boolean)) {
                node.addEventListener("transitionend", event => {
                    if (event.target === node && event.propertyName === "transform") schedule();
                });
            }
            schedule();
        },
        observe(panel) { observer?.observe(panel); schedule(); },
        unobserve(panel) { observer?.unobserve(panel); clear(panel); schedule(); },
        schedule,
        active,
        getTabletLayout,
        getMobileLayout,
        getCompactLayout,
        isConstrainedTablet,
        isConstrainedLayout,
        getBounds() { return active() ? bounds : null; },
        getVersion() { return version; },
        getPopupObstacles() { return active() ? [...navigation, ...compactPanels.values()] : []; },
        owns(panel) { return laidOut.has(panel); },
        clear,
        place(bindings, front) {
            const phone = getMobileLayout();
            const layout = phone || getTabletLayout();
            if (!bounds) return layout ? { parked: new Set(bindings.filter(binding => binding.eligible).map(binding => binding.id)) } : false;
            const boxes = [];
            for (const { id, panel, position, fixed, eligible = !panel.inert } of bindings) {
                if (!eligible || panel.hidden || !panel.offsetWidth || (!layout && id === "layers")) continue;
                const parent = panel.offsetParent || panel.parentElement;
                const origin = fixed ? { left: 0, top: 0 } : parent.getBoundingClientRect();
                const dragging = panel.classList.contains("is-dragging");
                if (!layout && dragging) continue;
                if (!layout && !position) clear(panel);
                const preferred = !layout && !position ? panel.getBoundingClientRect() : null;
                boxes.push({ id, panel, origin, preferred, width: panel.offsetWidth, height: panel.offsetHeight,
                    header: panel.querySelector(".panel-head, .wz-widget-header")?.offsetHeight || 40,
                    saved: position && { left: origin.left + position.left, top: origin.top + position.top } });
            }
            const readingNotice = isConstrainedLayout() && doc.body.hasAttribute?.("data-tablet-notice-reader");
            const compact = readingNotice ? { positions: new Map(), parked: new Set(boxes.map(box => box.id)) }
                : layout && planTabletWidgets(bounds, boxes, front,
                    !phone && isConstrainedTablet() ? "portrait" : layout, gap, !phone);
            const positions = compact ? compact.positions : planDesktopWidgets(bounds, boxes);
            if (compact) compactPanels = phone
                ? new Map([...positions].filter(([id]) => id !== "layers"))
                : positions;
            for (const { id, panel, origin, preferred, saved } of boxes) {
                // Phone Layers participates in parking, with its position owned by CSS.
                if (phone && id === "layers") continue;
                const rect = positions.get(id);
                if (!rect) continue;
                if (!compact && !saved && preferred.left === rect.left && preferred.top === rect.top && preferred.bottom <= bounds.bottom) continue;
                laidOut.add(panel);
                if (compact) compactPlaced.add(panel);
                panel.style.left = `${rect.left - origin.left}px`;
                panel.style.top = `${rect.top - origin.top}px`;
                panel.style.right = "auto";
                panel.style.bottom = "auto";
                const height = !compact ? `${bounds.bottom - rect.top}px` : "";
                if (panel.style.getPropertyValue("--wz-position-height-limit") !== height) {
                    panel.style.setProperty("--wz-position-height-limit", height);
                }
            }
            return compact || true;
        },
    };
}

export const desktopWorkspace = createDesktopWorkspace();
