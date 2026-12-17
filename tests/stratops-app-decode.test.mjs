import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const source = readFileSync(new URL("../dev/assets/js/stratops-decode.js", import.meta.url), "utf8");
const appCss = readFileSync(new URL("../dev/assets/css/required.css", import.meta.url), "utf8");
const rootCss = readFileSync(new URL("../dev/assets/css/root.css", import.meta.url), "utf8");
const marketingCss = readFileSync(new URL("../dev/marketing/assets/css/site.css", import.meta.url), "utf8");
const rect = { left: 0, top: 0, width: 10, height: 10 };

function fixture() {
    function element(tag, className = "", content) {
        const node = {
            tag, className, nodeType: 1, isConnected: true, children: [], attributes: new Map(),
            dataset: {}, style: { setProperty() {} }, offsetWidth: 10, offsetHeight: 10,
            getBoundingClientRect: () => rect,
            matches(selector) {
                return selector.split(",").some(part => {
                    const key = part.trim();
                    if (key.startsWith(".")) return this.classList.contains(key.slice(1));
                    if (key === ":disabled") return this.attributes.has("disabled");
                    if (key === '[aria-disabled="true"]' || key === "[aria-hidden='true']") {
                        return this.attributes.get(key.match(/\[([\w-]+)/)[1]) === "true";
                    }
                    return key === tag;
                });
            },
            closest(selector) { return this.matches(selector) ? this : this.parentElement?.closest(selector); },
            contains(target) { return this === target || this.children.some(child => child.contains?.(target)); },
            querySelectorAll(selector) {
                return this.children.filter(child => child.matches)
                    .flatMap(child => [...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector)]);
            },
            append(child) {
                if (Array.isArray(child.children) && !child.tag) {
                    child.children.forEach(entry => this.append(entry));
                    return;
                }
                child.parentElement = this;
                this.children.push(child);
            },
            remove() { this.parentElement.children.splice(this.parentElement.children.indexOf(this), 1); },
            setAttribute(key, value) { this.attributes.set(key, value); },
            removeAttribute(key) { this.attributes.delete(key); },
            get firstChild() { return this.children[0]; },
        };
        node.classList = { contains: name => node.className.split(" ").includes(name) };
        if (content) node.append({ data: content });
        return node;
    }

    const listeners = new Map();
    const document = element("document");
    const root = document.documentElement = element("html");
    const body = document.body = element("body");
    document.append(root);
    root.append(body);
    const button = element("button", "btn-primary");
    const label = element("strong", "", "Track");
    const icon = element("span", "font-icon", "I");
    button.append(label);
    button.append(icon);
    body.append(button);
    const heading = element("h2", "decode", "Air Tracker");
    body.append(heading);
    const configured = element("h3", "configured-heading", "Naval Tracker");
    body.append(configured);
    const frames = new Map();
    const timers = new Map();
    const reduced = { matches: false };
    const hover = { matches: true };
    for (const query of [reduced, hover]) query.addEventListener = (_, callback) => { query.change = callback; };
    const highlights = new Map();
    const mutations = [];
    let viewport;
    let handle = 0;
    const css = { position: "static", getPropertyValue: () => "" };
    Object.assign(document, {
        addEventListener: (name, fn) => listeners.set(name, [...(listeners.get(name) || []), fn]),
        createElement: element,
        createRange: () => ({ setStart() {}, setEnd() {}, getBoundingClientRect: () => rect }),
        createDocumentFragment: () => ({ children: [], append(node) { this.children.push(node); } }),
        createTreeWalker(node) {
            const text = entry => entry.children ? entry.children.flatMap(text) : [entry];
            const remaining = text(node);
            return { nextNode: () => remaining.shift() };
        },
    });
    const context = {
        document, window: { Highlight: Set, CSS: { highlights }, IntersectionObserver: true, addEventListener() {} },
        Highlight: Set, CSS: { highlights }, NodeFilter: { SHOW_TEXT: 4 },
        Node: class {
            static ELEMENT_NODE = 1;
            static [Symbol.hasInstance](node) { return node?.nodeType === 1; }
        },
        matchMedia: query => query.includes("reduced") ? reduced : hover,
        getComputedStyle: () => css,
        performance: { now: () => 0 },
        setTimeout: (callback, delay) => { timers.set(++handle, { callback, delay }); return handle; },
        clearTimeout: id => timers.delete(id),
        requestAnimationFrame: callback => { frames.set(++handle, callback); return handle; },
        cancelAnimationFrame: id => frames.delete(id),
        IntersectionObserver: class {
            constructor(fn, options) { viewport = this; this.callback = fn; this.options = options; }
            observe(node) { node.observed = true; }
            unobserve(node) { node.observed = false; }
        },
        MutationObserver: class {
            constructor(callback) { this.callback = callback; mutations.push(this); }
            observe(target) { (this.targets ??= []).push(target); }
            disconnect() { this.targets = []; }
        },
    };
    vm.runInNewContext(source.replace(/^export /gm, "") +
        '\nDECODE_SELECTORS.push(".configured-heading"); initStratOpsDecode(); initStratOpsDecode();', context);
    return {
        body, root, button, heading, configured, label, icon, element, hover, reduced, viewport, timers,
        hidden: highlights.get("stratops-app-decode-hidden"),
        frame(now) {
            const pending = [...frames.values()];
            frames.clear();
            pending.forEach(callback => callback(now));
        },
        event(name, target, pointerType = "mouse", relatedTarget = null) {
            listeners.get(name)?.forEach(fn => fn({ target, pointerType, relatedTarget }));
        },
        records(target, entries) {
            mutations.filter(observer => observer.targets?.includes(target)).forEach(observer => observer.callback(entries));
        },
        listenerCount(name) { return listeners.get(name).length; },
    };
}

test("hover decodes a static button once and restores the original label and icon", () => {
    const app = fixture();
    const original = app.label.firstChild;
    assert.equal(app.listenerCount("pointerover"), 1);
    assert.equal(app.hidden.size, 0);
    app.event("pointerover", app.label);
    assert.equal(app.hidden.size, 5);
    assert.equal(app.button.children[2].attributes.get("aria-hidden"), "true");
    app.event("pointerout", app.label, "mouse", app.icon);
    app.event("pointerover", app.icon, "mouse", app.label);
    assert.equal(app.button.children.length, 3);
    app.event("pointerout", app.button);
    assert.deepEqual(app.button.children, [app.label, app.icon]);
    assert.equal(app.hidden.size, 0);
    assert.strictEqual(app.label.firstChild, original);
    app.event("pointerover", app.button);
    app.frame(701);
    assert.equal(app.hidden.size, 0);
    assert.strictEqual(app.label.firstChild, original);
});

test("dynamic button updates cancel active decode without starting it again", () => {
    const app = fixture();
    const button = app.element("button", "btn-secondary white", "Refresh");
    app.body.append(button);
    app.event("pointerover", button);
    assert.equal(app.hidden.size, 7);
    button.firstChild.data = "Updated";
    app.records(button, []);
    app.frame(250);
    assert.equal(app.hidden.size, 0);
    assert.equal(button.children.length, 1);
    assert.equal(button.firstChild.data, "Updated");
});

test("viewport decode honors the marketing delay and replays only after leaving view", () => {
    const app = fixture();
    const dynamic = app.element("h2", "decode", "Intel");
    app.body.append(dynamic);
    app.records(app.body, [{ addedNodes: [dynamic], removedNodes: [] }]);
    assert.equal(dynamic.observed, true);
    const intersection = (element, visible) => app.viewport.callback([
        { target: element, isIntersecting: visible, intersectionRatio: Number(visible) },
    ]);
    assert.equal(app.heading.observed, true);
    assert.equal(app.configured.observed, true);
    intersection(dynamic, true);
    assert.equal([...app.timers.values()][0].delay, 200);
    dynamic.firstChild.data = "Feed";
    app.records(dynamic, []);
    intersection(dynamic, true);
    assert.equal(app.hidden.size, 0);
    assert.equal(app.timers.size, 0);
    intersection(dynamic, false);
    intersection(dynamic, true);
    assert.equal(app.hidden.size, 4);
});

test("shared CSS keeps the clipped fill separate from all four brackets and copies the marketing decode controls", () => {
    const fill = appCss.match(/:is\(\.btn-primary, \.btn-secondary\)::after\s*\{([^}]+)\}/)[1];
    const brackets = appCss.match(/:is\(\.btn-primary, \.btn-secondary\)::before\s*\{([^}]+)\}/)[1];
    assert.match(fill, /--btn-cut-diagonal: calc\(var\(--clippath-shape-4-cut\) \*/);
    assert.match(fill, /linear-gradient\(-45deg,\s*transparent/);
    assert.match(fill, /filter: drop-shadow\([^;]+--btn-current-glow/);
    assert.doesNotMatch(fill, /clip-path/);
    assert.doesNotMatch(brackets, /clip-path|drop-shadow/);
    assert.doesNotMatch(appCss, /box-shadow:[^;]+--btn-hover-glow/);
    assert.match(brackets, /opacity: 0/);
    for (const corner of ["top left", "top right", "bottom left", "bottom right"]) {
        assert.equal(brackets.match(new RegExp(`\\) ${corner} /`, "g")).length, 2);
    }
    const marketingRoot = marketingCss.match(/:root\s*\{([^}]+)\}/)[1];
    const marketingDecode = [...marketingRoot.matchAll(/(--decode-[\w-]+):\s*([^;\r\n]+);/g)]
        .filter(([, name]) => name !== "--decode-menu-stagger");
    assert.ok(marketingDecode.length > 0);
    const rootVars = new Map([...rootCss.matchAll(/(--decode-[\w-]+):\s*([^;\r\n]+);/g)]
        .map(([, name, value]) => [name, value.trim()]));
    for (const [, name, value] of marketingDecode) assert.equal(rootVars.get(name), value.trim(), name);
});

test("touch, disabled states, reduced motion and Pause Motion suppress or clear decode", () => {
    const app = fixture();
    app.event("pointerover", app.button, "touch");
    assert.equal(app.hidden.size, 0);
    for (const attribute of ["disabled", "aria-disabled"]) {
        app.button.setAttribute(attribute, "true");
        app.event("pointerover", app.button);
        assert.equal(app.hidden.size, 0);
        app.button.removeAttribute(attribute);
    }
    app.event("pointerover", app.button);
    app.reduced.matches = true;
    app.reduced.change();
    assert.equal(app.hidden.size, 0);
    app.reduced.matches = false;
    app.event("pointerover", app.button);
    app.root.className = "motion-paused";
    app.records(app.root, []);
    assert.equal(app.hidden.size, 0);
    app.event("pointerover", app.button);
    assert.equal(app.hidden.size, 0);
});
