// Existing exact "/" behavior (stratops-api), viewer request, runtime 2.0.
function handler(event) {
    var request = event.request;
    if (!request.headers.host || request.headers.host.value !== 'app.stratops.space') {
        return {
            statusCode: 303,
            headers: { location: { value: 'https://stratops.space/' }, 'cache-control': { value: 'no-store' } }
        };
    }
    if (request.uri !== '/') return { statusCode: 404 };
    if (request.method !== 'GET' && request.method !== 'HEAD' && request.method !== 'POST') {
        return { statusCode: 405, headers: { allow: { value: 'GET, HEAD, POST' } } };
    }
    request.uri = '/stratops-entry-root';
    return request;
}
