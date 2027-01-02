import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const helper = readFileSync(new URL('../../../dev/assets/js/warzone-aircraft-feed-state.js', import.meta.url), 'utf8');
const { boundedAircraftRequest, aircraftFeedPresentation } = await import('data:text/javascript;base64,' + Buffer.from(helper).toString('base64'));
const essential = readFileSync(new URL('../../../dev/assets/js/essential.js', import.meta.url), 'utf8');
const apiSource = readFileSync(new URL('../../../dev/assets/js/supabase.js', import.meta.url), 'utf8');

test('deadline settles an unresponsive operation and aborts it without retrying', async () => {
    let calls = 0, signal;
    const result = await boundedAircraftRequest(s => { calls++; signal = s; return new Promise(() => {}); }, { timeoutMs: 10 });
    assert.equal(result.error.code, 'AIRCRAFT_TIMEOUT');
    assert.equal(signal.aborted, true);
    assert.equal(calls, 1);
});
test('external cancellation and already-aborted requests settle without stale work', async () => {
    const controller = new AbortController();
    const pending = boundedAircraftRequest(() => new Promise(() => {}), { signal: controller.signal });
    controller.abort();
    assert.equal((await pending).error.name, 'AbortError');
    let calls = 0;
    await boundedAircraftRequest(() => { calls++; }, { signal: controller.signal });
    assert.equal(calls, 0);
});
test('successful result survives and request timer/listener are removed', async () => {
    const controller = new AbortController();
    const result = { data: [{ fixture: true }], error: null };
    assert.equal(await boundedAircraftRequest(() => result, { signal: controller.signal, timeoutMs: 10 }), result);
    controller.abort();
    await new Promise(resolve => setTimeout(resolve, 15));
    assert.equal(result.error, null);
});
for (const [input, expected] of [
    [{ loading: true }, 'loading'], [{}, 'empty'], [{ historicalAvailable: true }, 'historical'],
    [{ count: 2, delayed: true }, 'delayed'], [{ count: 2 }, 'available'],
    [{ error: { status: 403 } }, 'authentication-error'], [{ error: { status: 429 } }, 'rate-limited'],
    [{ limited: true }, 'limited'],
    [{ error: { status: 503 } }, 'unavailable'], [{ backoff: true }, 'unavailable'],
    [{ error: { code: 'AIRCRAFT_TIMEOUT' } }, 'connection-failure'],
    [{ error: new TypeError('Failed to fetch') }, 'connection-failure'],
]) test('presentation ' + expected + ' ' + JSON.stringify(input), () => assert.equal(aircraftFeedPresentation(input).state, expected));
test('failed refresh labels retained observations without claiming they are current', () => {
    const state = aircraftFeedPresentation({ error: new Error(), count: 3 });
    assert.equal(state.showWithItems, true);
    assert.match(state.message, /freshness is not confirmed/);
});
function apiHarness(fetchImpl, database) {
    const start = apiSource.indexOf('    async getAircraftTracks(');
    const end = apiSource.indexOf('    async lookupAircraft(', start);
    return vm.runInNewContext('({' + apiSource.slice(start, end) + '})', {
        boundedAircraftRequest, fetch: fetchImpl, API_BASE: database ? '' : 'https://example.invalid',
        supabase: database, AIRCRAFT_HISTORY_WINDOW_MS: 72 * 3600000, AIRCRAFT_HISTORY_LIMIT: 1000,
    });
}
test('actual API method retains HTTP status and catches malformed JSON', async () => {
    const api = apiHarness(async () => ({ ok: false, status: 403 }));
    assert.equal((await api.getAircraftTracks()).error.status, 403);
    const bad = apiHarness(async () => ({ ok: true, json() { throw new SyntaxError('bad response'); } }));
    assert.equal((await bad.getAircraftTracks()).error.name, 'SyntaxError');
});
test('direct database path receives bounded cancellation and retains query policy', async () => {
    let signal;
    const calls = [];
    const query = { then(resolve) { resolve({ data: [], error: null }); }, abortSignal(s) { signal = s; return this; } };
    for (const method of ['select', 'eq', 'gte', 'order', 'limit']) query[method] = (...args) => { calls.push([method, ...args]); return query; };
    const api = apiHarness(null, { from: () => query });
    assert.equal((await api.getAircraftTracks()).error, null);
    assert.equal(signal instanceof AbortSignal, true);
    assert.ok(calls.some(([method, value]) => method === 'limit' && value === 1000));
    assert.ok(calls.some(([method, column, value]) => method === 'eq' && column === 'category' && value === 'military'));
});
function refreshHarness(operation) {
    const start = essential.indexOf('async function refreshAircraftHistoryCache(');
    const end = essential.indexOf('function startAircraftLiveSync(', start);
    const context = vm.createContext({ AbortController, Date, performance, console: { error() {} }, api: { getAircraftTracks: operation },
        __aircraftHistoryCache: [], __aircraftHistoryLoadingPromise: null, __aircraftHistoryController: null,
        __aircraftHistoryFetchError: null, __aircraftHistoryLastLoadedAt: 0, __aircraftHistoryLimited: false, renders: 0, syncs: 0,
        AIRCRAFT_HISTORY_REFRESH_MS: 180000, AIRCRAFT_HISTORY_CACHE_MAX_ROWS: 1200,
        isDocumentHidden: () => false, isAircraftTrackingFeatureEnabled: () => true, isLayerEnabled: () => true,
        markTrackerPerf() {}, normalizeAircraftHistoryRowsProgressively: async rows => rows,
        syncLiveAircraftFromHistoryRows() { context.syncs++; }, requestAircraftMovementsWidgetRender() { context.renders++; },
    });
    vm.runInContext(essential.slice(start, end), context);
    return context;
}
test('actual refresh coalesces requests, settles loading, rerenders, and recovers after failure', async () => {
    let resolve, calls = 0;
    const context = refreshHarness(() => { calls++; return new Promise(r => { resolve = r; }); });
    const one = context.refreshAircraftHistoryCache(true), two = context.refreshAircraftHistoryCache(true);
    assert.equal(calls, 1);
    const error = { status: 503 };
    resolve({ data: [], error });
    await Promise.all([one, two]);
    assert.equal(context.__aircraftHistoryLoadingPromise, null);
    assert.equal(context.__aircraftHistoryFetchError, error);
    assert.equal(context.renders, 1);
    const retry = context.refreshAircraftHistoryCache(true);
    resolve({ data: [], error: null });
    await retry;
    assert.equal(context.__aircraftHistoryFetchError, null);
    assert.equal(context.syncs, 1);
    assert.equal(context.renders, 2);
});
test('superseded refresh cannot overwrite newer status or clear its controller', async () => {
    let resolve;
    const context = refreshHarness(() => new Promise(r => { resolve = r; }));
    const pending = context.refreshAircraftHistoryCache(true);
    const replacement = new AbortController();
    context.__aircraftHistoryController = replacement;
    resolve({ error: { status: 403 } });
    await pending;
    assert.equal(context.__aircraftHistoryController, replacement);
    assert.equal(context.__aircraftHistoryFetchError, null);
    assert.equal(context.renders, 0);
});

test('a map response body remains cancellable after headers arrive', async () => {
    const start = apiSource.indexOf('async function fetchLatest(');
    const end = apiSource.indexOf('function abortPendingApiRequests(', start);
    let receivedSignal;
    const context = vm.createContext({ AbortSignal, AbortController, __activeApiRequests: new Map(),
        fetch: async (_url, { signal }) => {
            receivedSignal = signal;
            return { text: () => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true })) };
        },
    });
    vm.runInContext(apiSource.slice(start, end), context);
    const controller = new AbortController();
    const response = await context.fetchLatest('fixture', 'https://example.invalid', { signal: controller.signal });
    const body = response.text();
    controller.abort();
    await assert.rejects(body, { name: 'AbortError' });
    assert.equal(receivedSignal.aborted, true);
    assert.equal(context.__activeApiRequests.size, 0);
});

test('naval history keeps its authenticated request and aborts a stalled response body', async () => {
    const start = apiSource.indexOf('    async getNavalHistory(');
    const end = apiSource.indexOf('    async getNavalPositionHistory(', start);
    const deadline = new AbortController();
    let request;
    let markReading;
    const reading = new Promise(resolve => { markReading = resolve; });
    const api = vm.runInNewContext('({' + apiSource.slice(start, end) + '})', {
        URLSearchParams, API_BASE: 'https://example.invalid', MEMBER_HISTORY_API_BASE: 'https://members.example.invalid',
        AbortSignal: { timeout(ms) { assert.equal(ms, 20000); return deadline.signal; }, any: AbortSignal.any },
        fetch: async (url, options) => {
            assert.match(url, /^https:\/\/members\.example\.invalid\/events\/naval\/history\?/);
            request = options;
            return { ok: true, json: () => new Promise((_, reject) => {
                options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true });
                markReading();
            }) };
        },
    });
    const pending = api.getNavalHistory({}, { signal: new AbortController().signal });
    await reading;
    deadline.abort(new DOMException('Request timed out', 'TimeoutError'));
    await assert.rejects(pending, { name: 'TimeoutError' });
    assert.equal(request.credentials, 'include');
    assert.equal(request.cache, 'no-store');
});
