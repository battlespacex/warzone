const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { probeEntry, probeNewsletter } = require('../check-stratops-public-entry.cjs');

const html = '<main>fixture</main>';
const flags = '; Secure; HttpOnly; SameSite=Strict; Path=/';
function entryFixture(fault) {
    let calls = 0;
    return async (_url, options) => {
        const step = ++calls;
        assert.equal(options.redirect, 'manual');
        if ([1, 5, 6].includes(step)) return new Response(null, { status: 303, headers: { Location: 'https://stratops.space/' } });
        if (step === 2) {
            assert.equal(options.method, 'POST');
            const headers = { Location: 'https://app.stratops.space/' };
            if (fault !== 'cookie') headers['Set-Cookie'] = '__Host-stratops-launch=fixture' + flags;
            return new Response(null, { status: 303, headers });
        }
        assert.equal(options.headers.Cookie, step === 3 ? '__Host-stratops-launch=fixture' : '__Host-stratops-entry=fixture');
        const headers = { 'Content-Type': 'text/html', 'Cache-Control': 'private, no-store, max-age=0' };
        if (step === 3) headers['Set-Cookie'] = '__Host-stratops-entry=fixture' + flags;
        return new Response(fault === 'bytes' ? 'wrong document' : html, { status: fault === 'exchange-404' ? 404 : 200, headers });
    };
}

test('entry verifies exchange and refresh without logging cookies', async () => {
    const output = [];
    await probeEntry({ request: entryFixture(), expectedHash: createHash('sha256').update(html).digest('hex'), report: line => output.push(line) });
    assert.equal(output.length, 6);
    assert.doesNotMatch(output.join(' '), /fixture|__Host/);
});

test('POST success cannot mask a failed GET, lost cookie or wrong document', async () => {
    for (const [fault, message] of [['exchange-404', /Launch exchange/], ['cookie', /cookie absent/], ['bytes', /different document/]]) {
        await assert.rejects(probeEntry({ request: entryFixture(fault), expectedHash: createHash('sha256').update(html).digest('hex'), report() {} }), message);
    }
});

test('newsletter probes only preflight and availability, rejecting disabled API or mismatched CORS', async () => {
    for (const fault of ['', 'disabled', 'cors']) {
        const request = async (_url, { method, headers }) => {
            assert.ok(['GET', 'OPTIONS'].includes(method));
            return new Response(method === 'GET' ? JSON.stringify({ available: fault !== 'disabled' }) : null, {
                status: method === 'GET' ? 200 : 204,
                headers: { 'Access-Control-Allow-Origin': fault === 'cors' ? '*' : headers.Origin },
            });
        };
        const result = probeNewsletter({ request, report() {} });
        if (fault) await assert.rejects(result, /readiness gate/);
        else await result;
    }
});
