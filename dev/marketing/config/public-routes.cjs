'use strict';
const routes = require('./routes.json');
const publicOrigin = 'https://stratops.space';
const names = new Set(routes.map(route => route.name));
const canonicalPath = name => name === 'index' ? '/' : '/' + name;
const artifactPath = name => '/pages/' + name + '.html';
function resolvePath(pathname) {
  if (pathname === '/') return { name: 'index', canonical: '/', artifact: artifactPath('index') };
  const match = /^\/(?:pages\/)?([\w-]+)(?:\.html)?\/*$/.exec(pathname);
  if (!match) return null;
  const name = match[1] === 'advantages' ? 'advantage' : match[1];
  if (!names.has(name)) return null;
  return { name, canonical: canonicalPath(name), artifact: artifactPath(name) };
}
// Only normalize known marketing-page links; leave external, app, asset and API URLs alone.
function normalizeUrl(value) {
  const match = /^(https:\/\/(?:www\.)?stratops\.space|\/\/(?:www\.)?stratops\.space)?(\/[^?#]*|(?:\.\/)?(?:pages\/)?[\w-]+(?:\.html|\/)?)((?:[?#].*)?)$/i.exec(value);
  if (!match) return value;
  const pathname = match[2].startsWith('/') ? match[2] : '/' + match[2].replace(/^\.\//, '');
  const route = resolvePath(pathname);
  if (!route) return value;
  return (match[1] ? publicOrigin : '') + route.canonical + match[3];
}
function normalizeHtml(html) {
  return html.replace(/<([a-z][\w:-]*)(?:\s+(?:[^>"']|"[^"]*"|'[^']*')*)?>/gi, (tag, element) => {
    if (/^(?:a|area|link)$/i.test(element)) {
      return tag.replace(/(\shref\s*=\s*)(["'])(.*?)\2/gi, (_, prefix, quote, url) => prefix + quote + normalizeUrl(url) + quote);
    }
    if (/^meta$/i.test(element) && /\b(?:property|name)\s*=\s*["'](?:og:url|twitter:url)["']/i.test(tag)) {
      return tag.replace(/(\scontent\s*=\s*)(["'])(.*?)\2/gi, (_, prefix, quote, url) => prefix + quote + normalizeUrl(url) + quote);
    }
    return tag;
  });
}
function normalizeSitemap(xml) {
  return xml.replace(/(<loc>)([^<]+)(<\/loc>)/gi, (_, start, url, end) => start + normalizeUrl(url.trim()) + end);
}
function routeMiddleware(req, res, next) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  const i = req.url.indexOf('?');
  const pathname = i < 0 ? req.url : req.url.slice(0, i);
  const query = i < 0 ? '' : req.url.slice(i);
  const route = resolvePath(pathname);
  if (!route) return next();
  if (pathname !== route.canonical) return res.redirect(301, route.canonical + query);
  req.url = route.artifact + query;
  next();
}
module.exports = { routes, publicOrigin, canonicalPath, artifactPath, resolvePath, normalizeUrl, normalizeHtml, normalizeSitemap, routeMiddleware };
