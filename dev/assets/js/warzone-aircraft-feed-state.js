// One deadline per existing request; this does not schedule retries or polling.
export async function boundedAircraftRequest(operation, { signal, timeoutMs = 20000 } = {}) {
    const controller = new AbortController();
    let timer;
    let cancel;
    const cancelled = new Promise((_, reject) => {
        cancel = () => {
            const error = new Error('Aircraft request cancelled');
            error.name = 'AbortError';
            reject(error);
            controller.abort();
        };
        signal?.addEventListener('abort', cancel, { once: true });
        timer = setTimeout(() => {
            const error = new Error('Aircraft connection timed out');
            error.code = 'AIRCRAFT_TIMEOUT';
            reject(error);
            controller.abort();
        }, timeoutMs);
    });
    try {
        if (signal?.aborted) cancel();
        return await Promise.race([
            cancelled,
            Promise.resolve().then(() => {
                if (controller.signal.aborted) throw Object.assign(new Error('Cancelled'), { name: 'AbortError' });
                return operation(controller.signal);
            }),
        ]);
    } catch (error) {
        return { data: [], error };
    } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', cancel);
    }
}

export function aircraftFeedPresentation({ loading, error, backoff, count = 0, historicalAvailable = false, delayed = false, emptyMessage }) {
    if (error || backoff) {
        const unavailable = backoff || [401, 403, 429, 503].includes(Number(error?.status));
        return { state: unavailable ? 'unavailable' : 'connection-failure',
            message: (unavailable ? 'Aircraft feed temporarily unavailable.' : 'Aircraft connection failed.') +
                (count ? ' Retained observations shown; freshness is not confirmed.' : historicalAvailable ? ' Historical observations available in Recent / Ended.' : ''),
            showWithItems: true };
    }
    if (loading && !count) return { state: 'loading', message: 'Loading aircraft observations…' };
    if (count && delayed) return { state: 'delayed', message: 'Delayed observations — not live positions.', showWithItems: true };
    if (!count && historicalAvailable) return { state: 'historical', message: 'No current observations. Historical observations available in Recent / Ended.' };
    return { state: count ? 'available' : 'empty', message: emptyMessage || 'No available aircraft observations in the selected region and filters.' };
}
