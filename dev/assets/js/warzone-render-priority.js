// CSS numbers are sampled when a Cesium graphic is built. DOM overlays use CSS directly.
export function readRenderPriority(name, fallback = 0) {
    if (typeof document === "undefined" || typeof getComputedStyle !== "function") return fallback;
    const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    const number = value ? Number(value) : NaN;
    return Number.isFinite(number) ? number : fallback;
}

export function groundPriority(name) {
    return Math.round(readRenderPriority(name));
}

const primitivePriorities = new WeakMap();

export function addGroundPrimitiveByPriority(collection, primitive, priority) {
    const added = collection.add(primitive);
    primitivePriorities.set(added, priority);
    // Keep the existing insertion order for equal priorities.
    for (let index = collection.length - 2; index >= 0; index--) {
        const previous = primitivePriorities.get(collection.get(index)) ?? 0;
        if (previous <= priority) break;
        collection.lower(added);
    }
    return added;
}
