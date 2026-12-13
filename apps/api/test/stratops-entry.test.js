import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import test from "node:test";
import express from "express";
import { mountStratOpsEntry } from "../src/routes.stratops-entry.js";

const key = "a".repeat(64);
const marketing = "https://stratops.space";
const prefix = "/api/stratops/entry";
const entryPath = prefix + "/document";
const fixtureHtml = fileURLToPath(new URL("../../../dev/pages/index.html", import.meta.url));
const launch = { method: "POST", headers: { Origin: marketing, "Sec-Fetch-Site": "same-site", "Sec-Fetch-Mode": "navigate" } };
const readCookie = (response, name) => response.headers.getSetCookie()
    .find(cookie => cookie.startsWith(`__Host-stratops-${name}=`));

async function fixture(t, options = {}) {
    const app = express();
    const used = new Set();
    let now = 1_800_000_000_000;
    mountStratOpsEntry(app, {
        clock: () => now,
        settings: {
            enabled: true, originKey: key, signingKey: "b".repeat(64),
            sessionSeconds: 300, documentPath: fixtureHtml, ...options.settings,
        },
        consume: options.consume ?? (async nonce => {
            if (used.has(nonce)) return false;
            used.add(nonce);
            return true;
        }),
    });
    app.get("/health", (req, res) => res.json({ headers: req.headers, raw: req.rawHeaders }));
    const server = app.listen(0, "127.0.0.1");
    t.after(() => server.close());
    await new Promise((resolve, reject) => server.once("listening", resolve).once("error", reject));
    return {
        advance: seconds => { now += seconds * 1000; },
        request: (path, { headers, method } = {}) => new Promise((resolve, reject) => {
            const req = httpRequest({
                host: "127.0.0.1", port: server.address().port, path, method,
                headers: { "X-StratOps-Entry-Origin": key, ...headers },
            }, res => {
                const chunks = [];
                const responseHeaders = new Headers();
                for (let i = 0; i < res.rawHeaders.length; i += 2)
                    responseHeaders.append(res.rawHeaders[i], res.rawHeaders[i + 1]);
                res.on("data", chunk => chunks.push(chunk));
                res.on("end", () => resolve(new Response(Buffer.concat(chunks), {
                    status: res.statusCode, headers: responseHeaders,
                })));
                res.on("error", reject);
            });
            req.on("error", reject);
            req.end();
        }),
    };
}

test("desktop launch exchanges once, serves the entry document on refresh, and expires", async t => {
    const { request, advance } = await fixture(t);
    const direct = await request(entryPath);
    assert.equal(direct.status, 303);
    assert.equal(direct.headers.get("location"), marketing + "/");
    assert.match(direct.headers.get("cache-control"), /no-store/);

    const issued = await request(prefix + "/launch?return=https://example.org", launch);
    assert.equal(issued.status, 303);
    assert.equal(issued.headers.get("location"), prefix + "/exchange");
    const issuedCookie = readCookie(issued, "launch");
    assert.match(issuedCookie, /Max-Age=60; Path=\/;.*HttpOnly; Secure; SameSite=Strict/);
    assert.doesNotMatch(issuedCookie, /Domain=/i);
    const exchange = { headers: { Cookie: issuedCookie.split(";")[0] } };
    const responses = await Promise.all([
        request(prefix + "/exchange", exchange),
        request("/stratops/entry/exchange", exchange),
    ]);
    assert.deepEqual(responses.map(r => r.headers.get("location")).sort(), [entryPath, marketing + "/"]);
    const accepted = responses.find(r => r.headers.get("location") === entryPath);
    assert.match(readCookie(accepted, "launch"), /Expires=Thu, 01 Jan 1970/);
    const acceptedCookie = readCookie(accepted, "entry");
    assert.match(acceptedCookie, /Max-Age=300; Path=\/;.*HttpOnly; Secure; SameSite=Strict/);
    assert.doesNotMatch(acceptedCookie, /Domain=/i);
    const session = { headers: { Cookie: acceptedCookie.split(";")[0] } };
    for (let i = 0; i < 2; i++) {
        const document = await request(entryPath, session);
        assert.equal(document.status, 200);
        assert.match(document.headers.get("cache-control"), /no-store/);
        assert.equal(await document.text(), readFileSync(fixtureHtml, "utf8"));
    }
    advance(300);
    assert.equal((await request(entryPath, session)).headers.get("location"), marketing + "/");
});

test("rejects tampering, duplicate cookies, expired launches and purpose substitution", async t => {
    const { request, advance } = await fixture(t);
    const issued = await request(prefix + "/launch", launch);
    const cookie = readCookie(issued, "launch").split(";")[0];
    const tampered = cookie.replace(/(\.[^.])/, (_, segment) => segment === ".A" ? ".B" : ".A");
    for (const Cookie of [tampered, cookie + "; " + cookie]) {
        const invalid = await request(prefix + "/exchange", { headers: { Cookie } });
        assert.equal(invalid.headers.get("location"), marketing + "/");
        assert.equal(readCookie(invalid, "entry"), undefined);
    }
    const swapped = await request(entryPath, { headers: { Cookie: cookie.replace("-launch=", "-entry=") } });
    assert.equal(swapped.headers.get("location"), marketing + "/");
    const head = await request(prefix + "/exchange", { headers: { Cookie: cookie }, method: "HEAD" });
    assert.equal(head.status, 405);
    advance(60);
    const expired = await request(prefix + "/exchange", { headers: { Cookie: cookie } });
    assert.equal(expired.headers.get("location"), marketing + "/");
    assert.equal(readCookie(expired, "entry"), undefined);
});

test("requires the private origin header and exact marketing origin, and strips credentials from other API requests", async t => {
    const { request } = await fixture(t);
    assert.equal((await request(entryPath, { headers: { "X-StratOps-Entry-Origin": "" } })).status, 403);
    for (const headers of [
        {}, { Origin: "https://www.stratops.space" }, { Origin: "https://stratops.space.example.org" },
        { ...launch.headers, "Sec-Fetch-Site": "cross-site" }, { ...launch.headers, "Sec-Fetch-Mode": "cors" },
    ]) {
        const response = await request(prefix + "/launch", { method: "POST", headers });
        assert.equal(response.status, 403);
        assert.equal(response.headers.getSetCookie().length, 0);
    }
    const health = await request("/health", {
        headers: { Cookie: "__Host-stratops-entry=secret; existing=kept; __Host-stratops-launch=temporary" },
    });
    const reflected = await health.json();
    assert.equal(reflected.headers.cookie, "existing=kept");
    assert.doesNotMatch(JSON.stringify(reflected), /stratops-entry|stratops-launch|temporary|secret/i);
});

test("blocks mobile launch and document access by default, with a configurable override", async t => {
    const { request } = await fixture(t);
    for (const mobile of [{ "Sec-CH-UA-Mobile": "?1" }, { "User-Agent": "Mozilla/5.0 (iPhone)" }]) {
        const denied = await request(prefix + "/launch", { ...launch, headers: { ...launch.headers, ...mobile } });
        assert.equal(denied.headers.get("location"), marketing + "/");
        assert.equal(denied.headers.getSetCookie().length, 0);

        const issued = await request(prefix + "/launch", launch);
        const Cookie = readCookie(issued, "launch").split(";")[0];
        assert.equal((await request(prefix + "/exchange", { headers: { Cookie, ...mobile } })).headers.get("location"),
            marketing + "/");
        const exchanged = await request(prefix + "/exchange", { headers: { Cookie } });
        const session = readCookie(exchanged, "entry").split(";")[0];
        assert.equal((await request(entryPath, { headers: { Cookie: session, ...mobile } })).headers.get("location"),
            marketing + "/");
    }
    const enabled = await fixture(t, { settings: { mobileAllowed: true } });
    assert.ok(readCookie(await enabled.request(prefix + "/launch", {
        ...launch, headers: { ...launch.headers, "Sec-CH-UA-Mobile": "?1" },
    }), "launch"));
});

test("fails closed for a disabled gateway or unavailable nonce store", async t => {
    const disabled = await fixture(t, { settings: { enabled: false } });
    assert.equal((await disabled.request(entryPath)).status, 503);
    const { request } = await fixture(t, { consume: async () => { throw new Error("private failure"); } });
    const issued = await request(prefix + "/launch", launch);
    const response = await request(prefix + "/exchange", { headers: { Cookie: readCookie(issued, "launch").split(";")[0] } });
    assert.equal(response.status, 503);
    assert.equal(readCookie(response, "entry"), undefined);
    assert.doesNotMatch(await response.text(), /private failure/);
});

test("edge redirects operational aliases through the uncached API and leaves static content on the existing origin", () => {
    const source = readFileSync(new URL("../../../docs/04-development/stratops-entry-cloudfront.js", import.meta.url), "utf8");
    const handler = runInNewContext(source + "\nhandler");
    const make = (uri, { host = "app.stratops.space", cookies = {}, querystring = {} } = {}) =>
        ({ request: { uri, headers: { host: { value: host } }, cookies, querystring } });
    const cookies = { "__Host-stratops-entry": { value: "opaque" } };
    for (const path of ["/", "/index.html", "/PAGES/INDEX.HTML", "/pages/%69ndex.html", "/warzone/", "/warzone//pages/index.html", "/assets/../pages/intro.html"]) {
        assert.equal(handler(make(path)).headers.location.value, marketing + "/");
        const res = handler(make(path, { cookies, querystring: { support: { value: "success" }, next: { value: "//example.org" } } }));
        assert.equal(res.headers.location.value, entryPath + "?support=success&next=%2F%2Fexample.org");
        assert.equal(res.headers["cache-control"].value, "no-store");
    }
    assert.equal(handler(make("/", { host: "example.cloudfront.net", cookies })).headers.location.value, marketing + "/");
    for (const uri of ["/assets/main.js", "/pages/report.html", "/poster/", "/robots.txt", "/api/events"]) {
        const event = make(uri, { cookies: { ...cookies, existing: { value: "kept" } } });
        assert.equal(handler(event), event.request);
        assert.equal(event.request.uri, uri);
        assert.deepEqual(event.request.cookies, { existing: { value: "kept" } });
    }
});
