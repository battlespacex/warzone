import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";

const { parseDocument, DomUtils } = createRequire(import.meta.url)("htmlparser2");
const templatePath = name => new URL(`../../../dev/partials/${name}.html`, import.meta.url);
const bindings = readFileSync(new URL("../../../dev/assets/js/warzone-component-templates.js", import.meta.url), "utf8");

export function readComponentTemplates(name) {
    const doc = parseDocument(readFileSync(templatePath(name), "utf8"));
    return new Map(doc.children.filter(node => node.name === "template")
        .map(node => [node.attribs.id, DomUtils.getInnerHTML(node)]));
}

export function installComponentBindings(context) {
    vm.runInContext(bindings.replace(/\bexport /g, ""), context);
}

export function installStatusBindings(context, source) {
    installComponentBindings(context);
    for (const name of ["isCurrentStatusReport", "renderStatusFeedRows", "createStatusReport", "createCountryStatusSummary",
        "renderCountryStatus", "renderCyberStatus", "renderAirspaceStatus"]) {
        const expression = source.match(new RegExp(`function ${name}\\([^]*?\\n}`));
        if (!expression) throw new Error(`Missing status renderer: ${name}`);
        vm.runInContext(expression[0], context);
    }
}

export function installTrackerRowBindings(context) {
    installComponentBindings(context);
    const source = readFileSync(new URL("../../../dev/assets/js/warzone-track-row.js", import.meta.url), "utf8");
    vm.runInContext(source.replace(/^import .*\n/m, "").replace(/\bexport /g, ""), context);
}

function matches(node, selector) {
    if (selector.startsWith("#")) return node.id === selector.slice(1);
    if (selector.startsWith(".")) return selector.slice(1).split(".").every(name => node.classList.contains(name));
    const attr = selector.match(/^\[([^=\]]+)(?:="([^"]*)")?\]$/);
    if (attr) {
        const value = node.getAttribute(attr[1]);
        return value !== null && (attr[2] === undefined || attr[2] === value);
    }
    return node.tagName === selector.toLowerCase();
}

// Exercises template cloning and bindings without emulating layout or network requests.
class FixtureNode {
    constructor(tagName, value = "") {
        this.tagName = tagName;
        this.value = value;
        this.childNodes = [];
        this.dataset = {};
        this.attributes = {};
        this.style = {};
        this.className = "";
        this.hidden = false;
        this.listeners = new Map();
    }

    get children() { return this.childNodes.filter(node => node.tagName !== "#text"); }
    get childElementCount() { return this.children.length; }
    get firstChild() { return this.childNodes[0] || null; }
    get firstElementChild() { return this.children[0] || null; }
    get parentElement() { return this.parentNode || null; }
    get nextSibling() { return this.parentNode?.childNodes[this.parentNode.childNodes.indexOf(this) + 1] || null; }
    get nextElementSibling() { return this.parentNode?.children[this.parentNode.children.indexOf(this) + 1] || null; }
    get textContent() { return this.tagName === "#text" ? this.value : this.childNodes.map(node => node.textContent).join(""); }
    set textContent(value) {
        if (this.tagName === "#text") this.value = String(value);
        else this.replaceChildren(new FixtureNode("#text", String(value)));
    }

    get classList() {
        const tokens = () => this.className.split(/\s+/).filter(Boolean);
        const contains = name => tokens().includes(name);
        return {
            contains, has: contains,
            add: name => { if (!contains(name)) this.className = [...tokens(), name].join(" "); },
            remove: name => { this.className = tokens().filter(value => value !== name).join(" "); },
            toggle: (name, on) => this.classList[on ?? !contains(name) ? "add" : "remove"](name),
        };
    }

    setAttribute(name, value) {
        this.attributes[name] = String(value);
        if (name === "class") this.className = value;
        else if (name === "id") this.id = value;
        else if (name === "hidden") this.hidden = true;
        else if (name.startsWith("data-")) this.dataset[name.slice(5).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())] = String(value);
    }

    getAttribute(name) {
        if (name.startsWith("data-")) return this.dataset[name.slice(5).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())] ?? null;
        return this[name] ?? this.attributes[name] ?? null;
    }

    removeAttribute(name) { delete this.attributes[name]; delete this[name]; }
    hasAttribute(name) { return this.getAttribute(name) !== null; }
    closest(selector) {
        const selectors = selector.split(",").map(value => value.trim());
        for (let node = this; node; node = node.parentNode) {
            if (selectors.some(value => matches(node, value))) return node;
        }
        return null;
    }
    contains(node) {
        for (let current = node; current; current = current.parentNode) if (current === this) return true;
        return false;
    }
    appendChild(node) { this.append(node); return node; }
    removeChild(node) { if (node.parentNode === this) node.remove(); return node; }
    append(...nodes) { for (const node of nodes) this.insertBefore(node, null); }
    prepend(...nodes) { const before = this.childNodes[0]; for (const node of nodes) this.insertBefore(node, before); }
    insertBefore(node, before) {
        if (node.tagName === "#fragment") {
            for (const child of [...node.childNodes]) this.insertBefore(child, before);
            return;
        }
        node.remove();
        const index = before ? this.childNodes.indexOf(before) : this.childNodes.length;
        if (index < 0) throw new Error("Fixture insertion point is outside the parent");
        this.childNodes.splice(index, 0, node);
        node.parentNode = this;
    }
    insertAdjacentElement(position, node) {
        if (position !== "afterend") throw new Error("Unsupported fixture insertion");
        this.parentNode.insertBefore(node, this.nextSibling);
    }
    replaceChildren(...nodes) { for (const child of [...this.childNodes]) child.remove(); this.append(...nodes); }
    remove() {
        if (!this.parentNode) return;
        const siblings = this.parentNode.childNodes;
        siblings.splice(siblings.indexOf(this), 1);
        this.parentNode = null;
    }
    addEventListener(type, listener) { this.listeners.set(type, listener); }
    removeEventListener(type, listener) { if (this.listeners.get(type) === listener) this.listeners.delete(type); }
    getBoundingClientRect() { return { width: 200, height: 140 }; }
    querySelectorAll(selector) {
        const chain = selector.split(/ (?![^\[]*\])/);
        const descendants = this.children.flatMap(child => [child, ...child.querySelectorAll("*")]);
        if (selector === "*") return descendants;
        return descendants.filter(node => {
            if (!matches(node, chain.at(-1))) return false;
            let ancestor = node.parentNode;
            for (let index = chain.length - 2; index >= 0; index--) {
                while (ancestor && !matches(ancestor, chain[index])) ancestor = ancestor.parentNode;
                if (!ancestor) return false;
                ancestor = ancestor.parentNode;
            }
            return true;
        });
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
    cloneNode(deep) {
        const copy = new FixtureNode(this.tagName, this.value);
        for (const [name, value] of Object.entries(this.attributes)) copy.setAttribute(name, value);
        Object.assign(copy.dataset, this.dataset);
        copy.className = this.className;
        copy.hidden = this.hidden;
        if (deep) copy.append(...this.childNodes.map(node => node.cloneNode(true)));
        return copy;
    }
}

function toFixtureNode(node) {
    const fixture = new FixtureNode(node.type === "text" ? "#text" : node.name, node.data);
    for (const [name, value] of Object.entries(node.attribs || {})) fixture.setAttribute(name, value);
    for (const child of node.children || []) if (["tag", "text"].includes(child.type)) fixture.append(toFixtureNode(child));
    return fixture;
}

export function createComponentDocument(html = "") {
    const templates = new Map([...readComponentTemplates("component-templates"), ...readComponentTemplates("notice-templates")]);
    const body = new FixtureNode("body");
    body.append(...parseDocument(html).children.filter(node => node.type === "tag").map(toFixtureNode));
    return {
        body,
        createElement: tag => new FixtureNode(tag),
        createTextNode: text => new FixtureNode("#text", String(text)),
        getElementById(id) {
            if (!templates.has(id)) return body.querySelector("#" + id);
            const content = new FixtureNode("#fragment");
            content.append(...parseDocument(templates.get(id)).children.filter(node => node.type === "tag").map(toFixtureNode));
            return { content };
        },
    };
}
