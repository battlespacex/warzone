const { createHash } = require('node:crypto');
const { request: httpsRequest } = require('node:https');
const { Readable } = require('node:stream');
const { publicOrigin, portalOrigin, apiOrigin } = require('../apps/shared/stratops-domains.json');

const desktop = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36';
const apex = portalOrigin + '/';
const launchName = '__Host-stratops-launch';
const entryName = '__Host-stratops-entry';

function sessionCookie(response, name) {
    const header = response.headers.getSetCookie().find(value => value.startsWith(name + '='));
    if (!header) return '';
    const [cookie, ...attributes] = header.split(';').map(value => value.trim());
    const flags = attributes.map(value => value.toLowerCase());
    if (flags.some(value => value.startsWith('domain=')) ||
        !['secure', 'httponly', 'path=/', 'samesite=strict'].every(flag => flags.includes(flag))) return '';
    return cookie;
}

// Fetch can rewrite Sec-Fetch-Mode to cors. Preserve the browser navigation headers.
function navigationRequest(url, { method, signal, headers }) {
    return new Promise((resolve, reject) => {
        const options = { method, signal, headers: { ...headers } };
        if (method === 'POST') {
            options.headers['Content-Type'] = 'application/x-www-form-urlencoded';
            options.headers['Content-Length'] = '0';
        }
        const request = httpsRequest(url, options, incoming => {
            try {
                const headers = new Headers();
                for (let index = 0; index < incoming.rawHeaders.length; index += 2) {
                    headers.append(incoming.rawHeaders[index], incoming.rawHeaders[index + 1]);
                }
                resolve(new Response(Readable.toWeb(incoming), { status: incoming.statusCode, headers }));
            } catch (error) {
                incoming.destroy();
                reject(error);
            }
        });
        request.on('error', reject);
        request.end();
    });
}

async function probeEntry({ request = navigationRequest, expectedHash, report = console.log } = {}) {
    const send = (url, headers = {}, method = 'GET') => request(url, {
        method, redirect: 'manual', signal: AbortSignal.timeout(20000),
        headers: { 'User-Agent': desktop, ...headers },
    });
    const redirect = async (label, destination, response) => {
        const location = response.headers.get('location');
        const matches = location === destination;
        let target = '<absent>';
        if (location) {
            try {
                const parsed = new URL(location, apex);
                target = parsed.origin + parsed.pathname;
            } catch { target = '<invalid>'; }
        }
        const source = response.headers.get('x-cache') || '<unreported>';
        report(label + ': HTTP ' + response.status + ', Location: ' + target + ', expected Location: ' + matches + ', X-Cache: ' + source);
        await response.body?.cancel();
        if (response.status !== 303 || !matches) throw Error(label + ' failed.');
    };
    await redirect('Anonymous root', publicOrigin + '/', await send(apex));
    const post = await send(apex, { Origin: publicOrigin, 'Sec-Fetch-Site': 'same-site', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document' }, 'POST');
    const launch = sessionCookie(post, launchName);
    await redirect('Desktop launch', apex, post);
    if (!launch) throw Error('Launch cookie absent or its security attributes differ.');
    let entry;
    for (const label of ['Launch exchange', 'Admitted refresh']) {
        const response = await send(apex, { Cookie: entry || launch });
        report(label + ': HTTP ' + response.status);
        if (response.status !== 200 || !/^text\/html(?:\s*;|$)/i.test(response.headers.get('content-type') || '') ||
            !/(?:^|,)\s*no-store\s*(?:,|$)/i.test(response.headers.get('cache-control') || '')) {
            await response.body?.cancel();
            throw Error(label + ' did not return protected no-store HTML.');
        }
        if (!entry) {
            entry = sessionCookie(response, entryName);
            if (!entry) throw Error('Entry cookie absent or its security attributes differ.');
        }
        const bytes = Buffer.from(await response.arrayBuffer());
        if (createHash('sha256').update(bytes).digest('hex') !== expectedHash.toLowerCase()) {
            throw Error(label + ' served different document bytes.');
        }
    }
    await redirect('Anonymous root after admitted refresh', publicOrigin + '/', await send(apex));
    await redirect('Mobile entry', publicOrigin + '/', await send(apex, { Cookie: entry, 'Sec-CH-UA-Mobile': '?1' }));
}

async function probeNewsletter({ request = fetch, report = console.log } = {}) {
    for (const origin of [publicOrigin, portalOrigin]) {
        for (const method of ['OPTIONS', 'GET']) {
            const url = apiOrigin + '/stratops/newsletter/' + (method === 'GET' ? 'availability' : 'subscribe');
            const headers = { Origin: origin };
            if (method === 'OPTIONS') {
                headers['Access-Control-Request-Method'] = 'POST';
                headers['Access-Control-Request-Headers'] = 'content-type';
            }
            const response = await request(url, { method, headers, redirect: 'manual', signal: AbortSignal.timeout(15000) });
            const cors = response.headers.get('access-control-allow-origin') === origin;
            let available = false;
            if (method === 'GET' && response.ok) available = (await response.json()).available === true;
            else await response.body?.cancel();
            report(origin + ' ' + method + ': HTTP ' + response.status + ', exact CORS: ' + cors +
                (method === 'GET' ? ', available: ' + available : ''));
            if (!cors || (method === 'GET' ? response.status !== 200 || !available : response.status !== 204)) {
                throw Error('Newsletter routing or readiness gate failed.');
            }
        }
    }
}

module.exports = { probeEntry, probeNewsletter };

if (require.main === module) {
    const [mode, hash] = process.argv.slice(2);
    const run = mode === 'entry' && /^[a-f0-9]{64}$/i.test(hash || '') ? () => probeEntry({ expectedHash: hash })
        : mode === 'newsletter' && !hash ? probeNewsletter : null;
    if (!run) {
        console.error('Usage: node scripts/check-stratops-public-entry.cjs entry <approved-sha256> | newsletter');
        process.exitCode = 1;
    } else run().catch(error => {
        console.error(error.name === 'TypeError' ? 'Network request failed.' : error.message);
        process.exitCode = 1;
    });
}
