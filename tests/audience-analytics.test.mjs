import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync(new URL("../dev/assets/js/stratops-audience.js", import.meta.url), "utf8");
const scheduleWebAnalytics = vm.runInNewContext(
    `(${source.match(/export (function scheduleWebAnalytics\([^]*?\n})/)[1]})`,
);

function fixture(origin, { hash = "", search = "", referrer = "" } = {}) {
    const scripts = [];
    const scheduled = [];
    const doc = {
        readyState: "loading",
        referrer,
        querySelector: () => scripts[0],
        createElement: () => ({ setAttribute(name, value) { this[name] = value; } }),
        head: { append: (element) => scripts.push(element) },
    };
    return {
        scripts, scheduled, doc,
        location: { origin, hash, search },
        win: { addEventListener: (name, action) => { assert.equal(name, "load"); scheduled.push(action); } },
    };
}

test("the analytics beacon is deferred, site-specific and added once", () => {
    const site = "https://app.stratops.space";
    const browser = fixture(site);
    const token = "f".repeat(32);
    scheduleWebAnalytics({ ...browser, origin: site, token });
    scheduleWebAnalytics({ ...browser, origin: site, token });
    assert.equal(browser.scripts.length, 0);
    browser.scheduled.forEach((run) => run());
    assert.equal(browser.scripts.length, 1);
    const [beacon] = browser.scripts;
    assert.equal(beacon.src, "https://static.cloudflareinsights.com/beacon.min.js");
    assert.equal(beacon.async, true);
    assert.deepEqual(JSON.parse(beacon["data-cf-beacon"]), { token, spa: false });
});

test("disabled, foreign, query, fragment and sensitive-referrer visits schedule zero beacons", () => {
    const site = "https://stratops.space";
    const token = "a".repeat(32);
    for (const [browser, key] of [
        [fixture(site), ""], [fixture(site), "placeholder"], [fixture("https://battlespacex.com"), token],
        [fixture(site, { hash: "#newsletter-confirm=fixture" }), token], [fixture(site, { search: "?code=fixture" }), token],
        [fixture(site, { referrer: site + "/?code=fixture" }), token],
    ]) {
        scheduleWebAnalytics({ ...browser, origin: site, token: key });
        assert.equal(browser.scheduled.length, 0);
        assert.equal(browser.scripts.length, 0);
    }
});

test("newsletter availability supports the new section and the legacy disclosure", async () => {
    const configure = source.match(/(function configureNewsletter\([^]*?\n})/)[1];
    const markup = readFileSync(new URL("../dev/partials/stratops-newsletter.html", import.meta.url), "utf8");
    assert.match(markup, /<div class="stratops-newsletter" data-stratops-newsletter>/);
    assert.match(markup, /<fieldset disabled>/);
    for (const disclosure of [false, true]) {
        let resolve;
        const calls = [];
        const handlers = {};
        const fields = { disabled: true };
        const status = { textContent: "" };
        const form = { querySelector: () => fields, addEventListener() {}, reportValidity() {} };
        const container = {
            open: false, matches: selector => disclosure && selector === "details",
            querySelector: selector => selector === "form" ? form : status,
            addEventListener: (name, callback) => { handlers[name] = callback; },
        };
        const bind = vm.runInNewContext(`${configure}; configureNewsletter`, {
            request: path => { calls.push(path); return new Promise(done => { resolve = done; }); },
        });
        bind(container);
        if (disclosure) {
            assert.deepEqual(calls, []);
            container.open = true;
        }
        const checked = handlers.toggle?.();
        assert.deepEqual(calls, ["availability"]);
        assert.equal(fields.disabled, true);
        resolve({ ok: true, json: async () => ({ available: true }) });
        await checked;
        await new Promise(setImmediate);
        assert.equal(fields.disabled, false);
        assert.equal(status.textContent, "");
    }
});

test("marketing newsletter action dialog opens after the shared handler scrubs the token", () => {
    const adapter = readFileSync(new URL("../dev/marketing/assets/js/newsletter-dialog.js", import.meta.url), "utf8");
    const action = { hidden: false };
    const modal = { open: false, showModal() { this.open = true; } };
    vm.runInNewContext(adapter, {
        location: { hash: "#audience-privacy" },
        document: {
            readyState: "complete",
            querySelector: selector => selector === "[data-newsletter-action]" ? action :
                selector === "#newsletter-action-dialog" ? modal : null,
        },
        MutationObserver: class { observe() {} },
        window: { addEventListener() {} },
    });
    assert.equal(modal.open, true);
});
