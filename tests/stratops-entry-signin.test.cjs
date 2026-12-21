"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");

test("entry sign-in requires acknowledgement and valid inputs and hands off only on authentication success", async () => {
    const element = () => Object.assign(new EventTarget(), {
        dataset: {}, value: "", validity: { valid: true }, classList: { contains: () => true, toggle() {} },
        setAttribute() {}, focus() {},
    });
    const field = () => Object.assign(element(), { closest: () => ({}) });
    const fields = { email: field(), name: field(), password: field(), consent: field() };
    const acknowledgement = element();
    const close = element();
    const submit = Object.assign(element(), { querySelector: () => null });
    const status = element();
    const form = Object.assign(element(), {
        elements: { namedItem: name => fields[name] }, querySelector: () => null,
    });
    const panel = Object.assign(element(), {
        querySelectorAll: () => [],
        querySelector: selector => ({ "[data-account-form]": form, "[data-account-title]": { id: "title" },
            "[data-account-submit]": submit, "[data-account-status]": status, "[data-account-close]": close })[selector],
    });
    const attributes = new Set();
    const entry = {
        hasAttribute: key => attributes.has(key), toggleAttribute() {},
        setAttribute: key => attributes.add(key), removeAttribute: key => attributes.delete(key),
        querySelector: selector => ({ "[data-stratops-entry-account]": panel,
            "#intro-disclaimer-check": acknowledgement, "#wz-intro-tab-signin": { id: "signin" } })[selector],
    };
    let requests = 0;
    let regionTransitions = 0;
    let managementCloses = 0;
    const origin = "https://app.stratops.space";
    const context = vm.createContext({
        document: { querySelectorAll: () => [], querySelector: () => null, getElementById: () => null,
            body: { classList: { add() {}, toggle() {} } } }, location: { origin, hash: "" },
        window: new EventTarget(), Event,
        domains: { portalOrigin: origin }, process: { env: { NODE_ENV: "production" } },
        AbortSignal, TextEncoder,
        FormData: class { *[Symbol.iterator]() { yield ["email", fields.email.value]; yield ["password", fields.password.value]; } },
        async fetch(url, options) {
            if (url.endsWith("/session")) return Response.json({ member: null });
            if (url.endsWith("/logout")) return new Response(null, { status: 204 });
            assert.equal(url, origin + "/api/stratops/accounts/login");
            assert.equal(options.method, "POST");
            assert.equal(acknowledgement.disabled, !attributes.has("data-account-managing"));
            requests++;
            return requests === 1 ? new Response(null, { status: 401 }) : Response.json({ name: "Fixture member" });
        },
    });
    const source = fs.readFileSync(path.resolve(__dirname, "../dev/assets/js/stratops-account.js"), "utf8");
    vm.runInContext(source.replace(/^import .*;\r?\n/gm, "").replace("export function", "function"), context);
    context.bindStratOpsAccount({ entry, enterAfterSignIn: () => { regionTransitions++; },
        closeManagement: () => { managementCloses++; } });
    const fire = (target, type) => target.dispatchEvent(new Event(type));
    assert.equal(submit.disabled, true);
    fields.email.value = "operator@example.test";
    fields.password.value = "disposable password";
    fire(form, "input");
    fire(form, "submit");
    assert.equal(submit.disabled, true);
    assert.equal(requests, 0);
    acknowledgement.checked = true;
    fields.email.validity.valid = false;
    fire(acknowledgement, "change");
    assert.equal(submit.disabled, true);
    fields.email.validity.valid = true;
    fire(form, "input");
    assert.equal(submit.disabled, false);
    fire(form, "submit");
    await new Promise(setImmediate);
    assert.equal(regionTransitions, 0);
    assert.match(status.textContent, /Sign-in failed/);
    assert.equal(acknowledgement.disabled, false);
    assert.equal(submit.disabled, true);
    fields.password.value = "disposable password";
    fire(form, "input");
    fire(form, "submit");
    await new Promise(setImmediate);
    assert.equal(requests, 2);
    assert.equal(regionTransitions, 1);
    assert.equal(form.hidden, false);
    assert.doesNotMatch(status.textContent, /Signed in as/);
    acknowledgement.checked = false;
    context.window.__openStratOpsAccount();
    await new Promise(setImmediate);
    fields.password.value = "disposable password";
    fire(form, "submit");
    await new Promise(setImmediate);
    assert.equal(context.window.__stratopsMember.name, "Fixture member");
    assert.equal(managementCloses, 1);
    assert.equal(regionTransitions, 1);
    context.window.__openStratOpsAccount();
    await new Promise(setImmediate);
    const logout = new Event("click");
    Object.defineProperty(logout, "target", { value: { closest: () => ({ dataset: { accountView: "logout" } }) } });
    panel.dispatchEvent(logout);
    await new Promise(setImmediate);
    assert.equal(context.window.__stratopsMember, null);
    assert.equal(managementCloses, 2);
});
