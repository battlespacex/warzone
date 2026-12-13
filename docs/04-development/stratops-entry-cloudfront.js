// Viewer request, JavaScript runtime 2.0, on the existing Default behavior.
function encode(value) {
    try { return encodeURIComponent(decodeURIComponent(value)); }
    catch (error) { return encodeURIComponent(value); }
}

function handler(event) {
    var request = event.request;
    var path;
    try {
        path = decodeURIComponent(request.uri).toLowerCase().replace(/\\/g, '/');
    } catch (error) {
        return { statusCode: 400, statusDescription: 'Bad Request' };
    }
    var parts = [];
    path.split('/').forEach(function (part) {
        if (part === '..') parts.pop();
        else if (part && part !== '.') parts.push(part);
    });
    path = '/' + parts.join('/');

    if (/^\/(?:$|warzone$|(?:(?:warzone\/)?pages\/|warzone\/)?(?:index|intro)\.html$|(?:warzone\/)?pages$)/.test(path)) {
        var destination = 'https://stratops.space/';
        if (request.headers.host && request.headers.host.value === 'app.stratops.space' &&
            request.cookies['__Host-stratops-entry']) {
            destination = '/api/stratops/entry/document';
            var query = [];
            Object.keys(request.querystring).forEach(function (key) {
                var item = request.querystring[key];
                (item.multiValue || [item]).forEach(function (value) {
                    query.push(encode(key) + '=' + encode(value.value));
                });
            });
            if (query.length) destination += '?' + query.join('&');
        }
        return {
            statusCode: 303,
            headers: {
                location: { value: destination },
                'cache-control': { value: 'no-store' }
            }
        };
    }

    // This branch is served by the static origin and has no use for entry credentials.
    delete request.cookies['__Host-stratops-launch'];
    delete request.cookies['__Host-stratops-entry'];
    return request;
}
