import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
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
const rootPath = "/stratops-entry-root";
const load = path => readFileSync(new URL(path, import.meta.url), "utf8");
const { prepareEntryEdge } = createRequire(import.meta.url)("../../../scripts/prepare-stratops-entry-edge.cjs");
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
        readS3Document: options.readS3Document,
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

test("S3 document is read only after admission and remains private on refresh", async t => {
    let reads = 0;
    const bytes = Buffer.from('<html><input id="wz-intro-accept"></html>');
    const { request } = await fixture(t, {
        settings: { documentSource: "s3", documentBucketOwner: "123456789012", documentPath: "" },
        readS3Document: async () => { reads++; return bytes; },
    });
    assert.equal((await request(rootPath)).status, 303);
    assert.equal((await request(entryPath)).status, 303);
    assert.equal((await request(rootPath, { headers: { "X-StratOps-Entry-Origin": "invalid" } })).status, 403);
    const issued = await request(rootPath, launch);
    assert.equal(reads, 0);
    const exchanged = await request(rootPath, { headers: { Cookie: readCookie(issued, "launch").split(";")[0] } });
    assert.equal(exchanged.status, 200);
    assert.equal(await exchanged.text(), bytes.toString());
    assert.match(exchanged.headers.get("cache-control"), /no-store/);
    assert.equal(exchanged.headers.get("etag"), null);
    const Cookie = readCookie(exchanged, "entry").split(";")[0];
    const legacyDocument = await request(entryPath, { headers: { Cookie } });
    assert.equal(legacyDocument.status, 303);
    assert.equal(legacyDocument.headers.get("location"), "/");
    assert.equal(reads, 1);
    const refresh = await request(rootPath, { headers: { Cookie, "If-None-Match": "*" } });
    assert.equal(refresh.status, 200);
    assert.equal(await refresh.text(), bytes.toString());
    const head = await request(rootPath, { method: "HEAD", headers: { Cookie } });
    assert.equal(head.status, 200);
    assert.equal(head.headers.get("content-length"), String(bytes.length));
    assert.equal(await head.text(), "");
    assert.equal((await request(rootPath, { headers: { Cookie, "sec-ch-ua-mobile": "?1" } })).status, 303);
    assert.equal(reads, 3);
});

test("S3 mode fails closed without an owner or when its document store fails", async t => {
    const missing = await fixture(t, { settings: { documentSource: "s3", documentBucketOwner: "" } });
    assert.equal((await missing.request(rootPath, launch)).status, 503);
    const bad = await fixture(t, {
        settings: { documentSource: "s3", documentBucketOwner: "123456789012" },
        readS3Document: async () => { throw new Error("private storage details"); },
    });
    const issued = await bad.request(rootPath, launch);
    const response = await bad.request(rootPath, { headers: { Cookie: readCookie(issued, "launch").split(";")[0] } });
    assert.equal(response.status, 503);
    assert.doesNotMatch(await response.text(), /private storage details|wz-intro-accept/);
});

test("legacy launch routes to the apex, exchanges once, and expires", async t => {
    const { request, advance } = await fixture(t);
    const direct = await request(entryPath);
    assert.equal(direct.status, 303);
    assert.equal(direct.headers.get("location"), marketing + "/");
    assert.match(direct.headers.get("cache-control"), /no-store/);

    const issued = await request(prefix + "/launch?return=https://example.org", launch);
    assert.equal(issued.status, 303);
    assert.equal(issued.headers.get("location"), "/");
    const issuedCookie = readCookie(issued, "launch");
    assert.match(issuedCookie, /Max-Age=60; Path=\/;.*HttpOnly; Secure; SameSite=Strict/);
    assert.doesNotMatch(issuedCookie, /Domain=/i);
    const exchange = { headers: { Cookie: issuedCookie.split(";")[0] } };
    const responses = await Promise.all([
        request(prefix + "/exchange", exchange),
        request("/stratops/entry/exchange", exchange),
    ]);
    assert.deepEqual(responses.map(r => r.headers.get("location")).sort(), ["/", marketing + "/"]);
    const accepted = responses.find(r => r.headers.get("location") === "/");
    assert.match(readCookie(accepted, "launch"), /Expires=Thu, 01 Jan 1970/);
    const acceptedCookie = readCookie(accepted, "entry");
    assert.match(acceptedCookie, /Max-Age=300; Path=\/;.*HttpOnly; Secure; SameSite=Strict/);
    assert.doesNotMatch(acceptedCookie, /Domain=/i);
    const session = { headers: { Cookie: acceptedCookie.split(";")[0] } };
    for (let i = 0; i < 2; i++) {
        const document = await request(rootPath, session);
        assert.equal(document.status, 200);
        assert.match(document.headers.get("cache-control"), /no-store/);
        assert.equal(await document.text(), readFileSync(fixtureHtml, "utf8"));
    }
    advance(300);
    assert.equal((await request(entryPath, session)).headers.get("location"), marketing + "/");
});

test("a cached marketing launcher enters through the apex without visiting the old document URL", async t => {
    const { request } = await fixture(t);
    const issued = await request(prefix + "/launch", launch);
    assert.equal(issued.status, 303);
    assert.equal(issued.headers.get("location"), "/");
    const document = await request(rootPath, { headers: { Cookie: readCookie(issued, "launch").split(";")[0] } });
    assert.equal(document.status, 200);
    assert.ok(readCookie(document, "entry"));
    assert.equal(await document.text(), readFileSync(fixtureHtml, "utf8"));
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

test("default edge redirects operational aliases to the root and leaves static content on the existing origin", () => {
    const source = readFileSync(new URL("../../../docs/04-development/stratops-entry-cloudfront.js", import.meta.url), "utf8");
    const handler = runInNewContext(source + "\nhandler");
    const make = (uri, { host = "app.stratops.space", cookies = {}, querystring = {} } = {}) =>
        ({ request: { uri, headers: { host: { value: host } }, cookies, querystring } });
    const cookies = { "__Host-stratops-entry": { value: "opaque" } };
    for (const path of ["/index.html", "/PAGES/INDEX.HTML", "/pages/%69ndex.html", "/warzone/", "/warzone//pages/index.html", "/assets/../pages/intro.html", rootPath]) {
        assert.equal(handler(make(path)).headers.location.value, marketing + "/");
        const res = handler(make(path, { cookies, querystring: { support: { value: "success" }, next: { value: "//example.org" } } }));
        assert.equal(res.headers.location.value, "/?support=success&next=%2F%2Fexample.org");
        assert.equal(res.headers["cache-control"].value, "no-store");
    }
    assert.equal(handler(make("/", { host: "example.cloudfront.net", cookies })).headers.location.value, marketing + "/");
    assert.equal(handler(make("/", { cookies })).headers.location.value, marketing + "/");
    for (const uri of ["/assets/main.js", "/pages/report.html", "/poster/", "/robots.txt", "/api/events"]) {
        const event = make(uri, { cookies: { ...cookies, existing: { value: "kept" } } });
        assert.equal(handler(event), event.request);
        assert.equal(event.request.uri, uri);
        assert.deepEqual(event.request.cookies, { existing: { value: "kept" } });
    }
});

test("root POST and GET exchange a launch once and serve the document at the same viewer URL", async t => {
    const { request, advance } = await fixture(t);
    const landing = await request(rootPath);
    assert.equal(landing.status, 303);
    assert.equal(landing.headers.get("x-stratops-entry-redirect"), "marketing");
    assert.equal(landing.headers.get("location"), null);
    const issued = await request(rootPath, launch);
    assert.equal(issued.status, 303);
    assert.equal(issued.headers.get("x-stratops-entry-redirect"), "app");
    assert.equal(issued.headers.get("location"), null);
    assert.match(issued.headers.get("cache-control"), /no-store/);
    const launchHeader = { Cookie: readCookie(issued, "launch").split(";")[0] };
    const head = await request(rootPath, { method: "HEAD", headers: launchHeader });
    assert.equal(head.status, 303);
    assert.equal(readCookie(head, "entry"), undefined);
    const responses = await Promise.all([request(rootPath, { headers: launchHeader }), request(rootPath, { headers: launchHeader })]);
    assert.deepEqual(responses.map(item => item.status).sort(), [200, 303]);
    const [appDocument] = responses.filter(item => item.status === 200);
    assert.equal(await appDocument.text(), readFileSync(fixtureHtml, "utf8"));
    assert.match(readCookie(appDocument, "launch"), /Expires=Thu, 01 Jan 1970/);
    const session = readCookie(appDocument, "entry");
    assert.match(session, /Max-Age=300; Path=\/;.*HttpOnly; Secure; SameSite=Strict/);
    const headers = { Cookie: session.split(";")[0] };
    assert.equal((await request(rootPath, { headers })).status, 200);
    advance(300);
    assert.equal((await request(rootPath, { headers })).headers.get("x-stratops-entry-redirect"), "marketing");
});

test("root denies direct origins, mobile sessions, duplicate tokens and unavailable nonce storage", async t => {
    const { request, advance } = await fixture(t);
    const noOriginKey = await request(rootPath, { headers: { "X-StratOps-Entry-Origin": "" } });
    assert.equal(noOriginKey.status, 403);
    const wrongOrigin = await request(rootPath, { ...launch, headers: { ...launch.headers, Origin: "https://example.org" } });
    assert.equal(wrongOrigin.status, 403);
    const mobile = { "Sec-CH-UA-Mobile": "?1" };
    assert.equal((await request(rootPath, { ...launch, headers: { ...launch.headers, ...mobile } })).headers.get("x-stratops-entry-redirect"), "marketing");
    const cookie = readCookie(await request(rootPath, launch), "launch").split(";")[0];
    for (const headers of [{ Cookie: cookie, ...mobile }, { Cookie: cookie + "; " + cookie }]) {
        const denied = await request(rootPath, { headers });
        assert.equal(denied.headers.get("x-stratops-entry-redirect"), "marketing");
        assert.equal(readCookie(denied, "entry"), undefined);
    }
    advance(60);
    assert.equal((await request(rootPath, { headers: { Cookie: cookie } })).status, 303);
    const broken = await fixture(t, { consume: async () => { throw Error("private error"); } });
    const token = readCookie(await broken.request(rootPath, launch), "launch").split(";")[0];
    const unavailable = await broken.request(rootPath, { headers: { Cookie: token } });
    assert.equal(unavailable.status, 503);
    assert.equal(readCookie(unavailable, "entry"), undefined);
    assert.doesNotMatch(await unavailable.text(), /private error/);
});

test("edge rewrites the existing root behavior internally and preserves existing poster and static behaviors", () => {
    const edge = runInNewContext(load("../../../deploy/stratops-app-root.js") + "\nhandler");
    const event = { request: { uri: "/", method: "POST", cookies: { existing: {} },
        querystring: { support: { value: "success" } }, headers: { host: { value: "app.stratops.space" } } } };
    assert.equal(edge(event), event.request);
    assert.equal(event.request.uri, rootPath);
    assert.equal(event.request.method, "POST");
    assert.equal(event.request.querystring.support.value, "success");
    assert.ok(event.request.cookies.existing);
    assert.equal(edge({ request: { ...event.request, uri: "/", method: "PATCH" } }).statusCode, 405);
    assert.equal(edge({ request: { ...event.request, uri: "/", headers: { host: { value: "example.cloudfront.net" } } } })
        .headers.location.value, marketing + "/");

    const live = "function handler(event) {\n  const r = event.request;\n  if (r.uri === '/poster') r.uri = '/poster/index.html';\n  return r;\n}";
    const defaults = runInNewContext(prepareEntryEdge("app-default", live) + "\nhandler");
    const make = (uri, host) => ({ request: { uri, headers: { host: { value: host } }, cookies: {}, querystring: {} } });
    assert.equal(defaults(make("/poster", "app.stratops.space")).uri, "/poster/index.html");
    assert.equal(defaults(make("/assets/cesium/releases/current/a.js", "app.stratops.space")).uri, "/assets/cesium/releases/current/a.js");
    assert.equal(defaults(make("/index.html", "app.stratops.space")).headers.location.value, marketing + "/");
    const marketEdge = runInNewContext(prepareEntryEdge("marketing", live) + "\nhandler");
    for (const path of ["/poster", "/poster/"]) {
        const poster = marketEdge(make(path, "stratops.space"));
        assert.equal(poster.statusCode, 308);
        assert.equal(poster.headers.location.value, "https://app.stratops.space/poster");
    }
    assert.equal(marketEdge(make("/contact/", "stratops.space")).uri, "/contact/");
    assert.throws(() => prepareEntryEdge("app-default", prepareEntryEdge("app-default", live)), /manual review/);
});

test("IIS writes only the two fixed root destinations after proxying and retains both API inbound rewrites", () => {
    const config = load("../../../apps/api/web.config");
    assert.match(config, /name="BlockPublicEntryRootAlias"[\s\S]*?statusCode="404"/);
    for (const [marker, destination] of [["app", "https://app.stratops.space/"], ["marketing", marketing + "/"]]) {
        const rules = config.match(/<rule name="StratOpsEntryRoot[^"]*"[\s\S]*?<\/rule>/g);
        assert.ok(rules.some(rule => rule.includes('serverVariable="RESPONSE_Location" pattern="^$"') &&
            rule.includes('input="{UNENCODED_URL}" pattern="^/stratops-entry-root') &&
            rule.includes('input="{RESPONSE_X_StratOps_Entry_Redirect}" pattern="^' + marker + '$"') &&
            rule.includes('value="' + destination + '"')));
    }
    assert.match(config, /name="ReverseProxyApi"[\s\S]*?url="http:\/\/localhost:8080\/\{R:1\}"/);
    assert.match(config, /name="ReverseProxy"[\s\S]*?url="http:\/\/localhost:8080\/\{R:1\}"/);
});

test("the marketing launch posts directly to the app apex in a new tab at the existing desktop breakpoint", () => {
    const marketingSource = load("../../../dev/marketing/assets/js/site.js");
    const start = marketingSource.indexOf("  const mobileEntry =");
    const finish = marketingSource.indexOf("  document.addEventListener('click', launchPlatform);", start);
    let submitted;
    let narrow = false;
    const launchPlatform = runInNewContext(marketingSource.slice(start, finish) + "\nlaunchPlatform", {
        matchMedia: query => { assert.equal(query, "(max-width: 980px)"); return { get matches() { return narrow; } }; },
        URL,
        location: { origin: marketing },
        document: { createElement: () => ({ remove() {}, submit() { submitted = this; } }), body: { append() {} } },
    });
    const click = { target: { closest: () => ({ href: "https://app.stratops.space/" }) }, preventDefault() {} };
    launchPlatform(click);
    assert.equal(submitted.method, "POST");
    assert.equal(submitted.action, "https://app.stratops.space/");
    assert.equal(submitted.target, "_blank");
    assert.equal(submitted.rel, "noopener");
    submitted = undefined;
    narrow = true;
    launchPlatform(click);
    assert.equal(submitted, undefined);
});
