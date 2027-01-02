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

export function trackerDeliveryIssue(error, label, { providerHttpStatus, backoff } = {}) {
    const status = Number(providerHttpStatus || error?.status || 0);
    const subject = providerHttpStatus ? `${label} provider` : `${label} data service`;
    if ([401, 403].includes(status)) return { state: 'authentication-error', message: `${subject} denied access.` };
    if (status === 429) return { state: 'rate-limited', message: `${subject} is rate limited.` };
    if (backoff || status === 503) return { state: 'unavailable', message: `${subject} is temporarily unavailable.` };
    if (error) return { state: 'connection-failure', message: `${subject} request failed.` };
    return null;
}

export function aircraftObservationTime(row) {
    return Date.parse(row.occurred_at || row.last_seen_at || '');
}

export function isCurrentAircraftObservation(time, windowMs, now = Date.now()) {
    return Number.isFinite(time) && time <= now && now - time <= windowMs;
}

export function aircraftFeedPresentation({ loading, error, backoff, providerHttpStatus, count = 0, historicalAvailable = false,
    delayed = false, limited = false, lastReadAt, emptyMessage }) {
    const issue = trackerDeliveryIssue(error, 'Aircraft', { providerHttpStatus, backoff });
    const lastRead = lastReadAt ? ` Last data read ${new Date(lastReadAt).toLocaleString()}.` : '';
    if (issue) {
        return { state: issue.state,
            message: issue.message + lastRead +
                (count ? ' Retained observations shown; freshness is not confirmed.' : historicalAvailable ? ' Historical observations available in Recent / Ended.' : ''),
            showWithItems: true };
    }
    if (loading && !count) return { state: 'loading', message: 'Loading aircraft observations…' };
    if (count && delayed) return { state: 'delayed', message: 'Delayed observations — not live positions.', showWithItems: true };
    if (!count && historicalAvailable) return { state: 'historical', message: 'No current observations. Historical observations available in Recent / Ended.' };
    if (limited && !count) return { state: 'limited', message: 'No matching aircraft observations in the available data sample. Regional coverage is limited.' + lastRead };
    return { state: count ? 'available' : 'empty', message: (emptyMessage || 'No aircraft observations returned for the selected region and filters. Provider coverage is unverified.') + lastRead };
}
