// One index per owned cache. Stale heap entries are discarded by object identity.
const indexes = new WeakMap();
const compare = (a,b) => a.at - b.at || a.order - b.order;
function push(heap, entry) {
    let i = heap.length; heap.push(entry);
    while (i) { const p = (i - 1) >> 1; if (compare(heap[p], entry) <= 0) break; heap[i] = heap[p]; i = p; } heap[i] = entry;
}
function pop(heap) {
    const first = heap[0], last = heap.pop(); if (!heap.length) return first;
    let i = 0;
    while (i * 2 + 1 < heap.length) { let c = i * 2 + 1; if (c + 1 < heap.length && compare(heap[c + 1],heap[c]) < 0) c++; if (compare(last,heap[c]) <= 0) break; heap[i] = heap[c]; i = c; } heap[i] = last; return first;
}
export function indexAisCache(cache, rebuild = false) {
    if (rebuild || !indexes.has(cache)) { const heap = []; heap.orders = new Map(); heap.next = 0; for (const [key, state] of cache) { const order=heap.next++; heap.orders.set(key,order); push(heap, {key, state, order, at:Number(state.updatedAt || 0)}); } indexes.set(cache, heap); }
    return indexes.get(cache);
}
export function maintainAisCache(cache, now, ttl, capacity, update) {
    let heap = indexAisCache(cache);
    if (update) { if(!heap.orders.has(update[0]))heap.orders.set(update[0],heap.next++); push(heap, {key:update[0],state:update[1],order:heap.orders.get(update[0]),at:Number(update[1].updatedAt || 0)}); }
    while (heap.length) {
        const head = heap[0];
        if (cache.get(head.key) !== head.state) { pop(heap); if(!cache.has(head.key))heap.orders.delete(head.key); continue; }
        if (now - head.at < ttl && cache.size <= capacity) break;
        pop(heap); cache.delete(head.key); heap.orders.delete(head.key);
    }
    if (heap.length > Math.max(64, cache.size * 3)) heap = indexAisCache(cache, true);
}
