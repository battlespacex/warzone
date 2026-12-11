# Regional startup browser capture

Use the same Chrome profile, cache setting, region, saved layer preferences and network conditions for the baseline and candidate. For the candidate, run the existing local app with `npm run dev:app`. Compare repeated runs of the same build before comparing different builds. A production-to-local comparison also includes differences in asset delivery and API routing.

1. Stop on the region picker. Open DevTools and enable **Preserve log** in Network. Start a Performance recording and enable memory. If using the console helper below, paste it before starting the recording.
2. Confirm the region. Start dragging the globe as soon as it accepts input. Continue recording for 20 seconds. Repeat with a region switch and a switch back. Use the existing Continue control when exercising simultaneous layers with synthetic data in a local preview.
3. Stop recording. In the Performance trace use the confirm click and the first presented frame with visible camera movement as the endpoints. Read total scripting time, long tasks, input delay, JSON parsing and layout in the selected interval. Local builds include the `stratops-*` User Timing entries for app stages. Inspect the main-thread call stacks and the network timeline together to identify work that overlaps.
4. Use the Network summary for exact captured request counts and transferred bytes, including cross-origin requests. Filter **Fetch/XHR** for API durations and response sizes. Check the map response’s `Server-Timing` header for database and serialization durations when present. Record response status and aggregate counts only.
5. On the local build, `window.__stratopsStartupDiagnostics?.()` returns phase lengths, resource totals, JSON parse measures, and current entity and primitive counts. Use the heap timeline after repeated switches to compare steady-state usage. JavaScript heap does not include GPU memory.

The console helper also works on builds without the development diagnostics. It prints a 20-second aggregate for each confirmation. Its gesture measurement is the first pressed pointer move handled by the canvas, followed by two animation frames. Use the trace to verify that the globe actually moved.

```js
(() => {
window.stopRegionalCapture?.();
const capture = new AbortController();
let sample;
let timer;
const observer = new PerformanceObserver((list) => {
    for (const task of list.getEntries()) {
        if (sample && task.startTime >= sample.start) sample.tasks.push(task.duration);
    }
});
observer.observe({ type: "longtask" });
performance.setResourceTimingBufferSize(5000);
document.addEventListener("click", (event) => {
    if (!event.isTrusted || !event.target.closest?.("#wz-region-confirm")) return;
    const current = { start: performance.now(), tasks: [], firstGestureMs: null };
    sample = current;
    clearTimeout(timer);
    timer = setTimeout(() => {
        const resources = performance.getEntriesByType("resource")
            .filter(({ startTime }) => startTime >= current.start && startTime < current.start + 20000);
        const viewer = window.__warzoneViewer;
        console.table({
            firstGestureMs: current.firstGestureMs,
            completedRequests: resources.length,
            reportedTransferBytes: resources.reduce((sum, entry) => sum + entry.transferSize, 0),
            zeroReportedBytes: resources.filter((entry) => entry.transferSize === 0).length,
            longTaskMs: current.tasks.reduce((sum, duration) => sum + duration, 0),
            blockingMs: current.tasks.reduce((sum, duration) => sum + Math.max(0, duration - 50), 0),
            longestTaskMs: Math.max(0, ...current.tasks),
            entities: viewer?.entities?.values?.length ?? null,
            primitives: viewer?.scene?.primitives?.length ?? null,
            groundPrimitives: viewer?.scene?.groundPrimitives?.length ?? null,
            usedJSHeapBytes: performance.memory?.usedJSHeapSize ?? null,
        });
    }, 20000);
}, { capture: true, signal: capture.signal });
document.addEventListener("pointermove", (event) => {
    if (!sample || sample.firstGestureMs !== null || !event.isTrusted ||
        !event.buttons || event.target !== window.__warzoneViewer?.scene?.canvas) return;
    const current = sample;
    current.firstGestureMs = "awaiting frame";
    requestAnimationFrame(() => requestAnimationFrame((time) => {
        current.firstGestureMs = Math.round(time - current.start);
    }));
}, { capture: true, passive: true, signal: capture.signal });
window.stopRegionalCapture = () => {
    capture.abort();
    observer.disconnect();
    clearTimeout(timer);
};
})();
```

Resource Timing can omit sizes for cached or cross-origin responses. The long-task total covers observed main-thread tasks over 50 ms. The blocking total is the time above 50 ms per task.
