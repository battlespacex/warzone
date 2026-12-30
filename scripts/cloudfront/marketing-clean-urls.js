// Replacement for the existing stratops.space marketing viewer-request function.
var marketingPages = ['index', 'advantage', 'capabilities', 'intelligence', 'about', 'partners', 'contact', 'legal'];
function marketingQueryString(query) {
    var parts = [];
    Object.keys(query || {}).forEach(function (key) {
        var item = query[key];
        (item.multiValue || [item]).forEach(function (entry) {
            parts.push(key + '=' + entry.value);
        });
    });
    return parts.length ? '?' + parts.join('&') : '';
}
function redirect(location, request) {
    return { statusCode: 301, statusDescription: 'Moved Permanently',
        headers: { location: { value: location + marketingQueryString(request.querystring) } } };
}
function pageName(uri) {
    if (uri === '/') return 'index';
    var match = /^\/(?:pages\/)?([\w-]+)(?:\.html)?\/*$/.exec(uri);
    if (!match) return null;
    var name = match[1] === 'advantages' ? 'advantage' : match[1];
    return marketingPages.indexOf(name) !== -1 ? name : null;
}
function handler(event) {
    var request = event.request;
    var uri = request.uri;
    var host = request.headers.host && request.headers.host.value.toLowerCase();
    if (host !== 'stratops.space' && host !== 'www.stratops.space') return request;
    var readable = request.method === 'GET' || request.method === 'HEAD';
    var name = pageName(uri);
    var canonical = name === 'index' ? '/' : '/' + name;
    // Keep the existing www redirect, including non-page URLs and query strings.
    // Combine host and page redirects into a single redirect for GET/HEAD.
    if (host === 'www.stratops.space') {
        return redirect('https://stratops.space' + (readable && name ? canonical : uri), request);
    }
    if (!readable) {
        // Preserve the old non-GET/HEAD behavior on existing public routes.
        var oldRoute = uri.replace(/\/+$/, '');
        if (uri === '/') request.uri = '/pages/index.html';
        else if (/^\/(?:advantages|advantage|capabilities|intelligence|about|partners|contact)$/.test(oldRoute)) {
            request.uri = '/pages/' + (oldRoute === '/advantages' ? 'advantage' : oldRoute.slice(1)) + '.html';
        }
        return request;
    }
    if (!name) return request;
    if (uri !== canonical) return redirect(canonical, request);
    request.uri = '/pages/' + name + '.html';
    return request;
}
