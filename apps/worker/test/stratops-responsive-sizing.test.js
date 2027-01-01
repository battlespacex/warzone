import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const postcss = require("postcss");
const read = path => readFileSync(new URL(`../../../dev/${path}`, import.meta.url), "utf8");
const css = name => postcss.parse(read(`assets/css/${name}.css`));

function declarations(sheet, selector, query) {
    const result = {};
    sheet.walkRules(rule => {
        if (rule.selector !== selector || (rule.parent.name === "media" ? rule.parent.params : undefined) !== query) return;
        for (const node of rule.nodes) if (node.type === "decl") result[node.prop] = node.value;
    });
    return result;
}

test("operational panels consume CSS viewport and safe-area bounds through the shared sizes", () => {
    const root = declarations(css("root"), ":root");
    const panels = css("warzone-components");
    const widgets = declarations(panels, ".warzone-widget.warzone-panel--floating");
    assert.equal(root["--wz-viewport-height"], "100dvh");
    assert.match(root["--wz-workspace-height"], /--wz-viewport-height.*--wz-hud-top.*--wz-hud-bottom/);
    assert.match(root["--wz-hud-bottom"], /--wz-safe-bottom/);
    assert.match(root["--wz-workspace-width"], /--wz-viewport-width.*--wz-hud-start.*--wz-hud-end/);
    assert.match(widgets["--wz-widget-width"], /^clamp\(.*--wz-widget-max-width\)/);
    assert.match(widgets["--wz-widget-height"], /--wz-widget-max-height/);
    assert.match(root["--wz-notice-panel-max-height"], /--wz-widget-max-height/);
    assert.match(declarations(panels, "#warzone-gnss-panel.wz-gnss-detail")["max-height"], /--wz-popup-available-height/);
    assert.match(declarations(panels, ".wz-modal-box")["max-height"], /--wz-modal-available-height/);
    assert.match(declarations(panels, ".wz-intel-wire-detail__box")["max-height"], /--wz-viewer-height.*--wz-modal-available-height/);
    assert.match(declarations(panels, ".wz-satellite-imagery-viewer")["--wz-imagery-panel-height"], /--wz-viewport-height.*--wz-safe-top.*--wz-safe-bottom/);
    assert.match(declarations(css("navigation"), ".wz-widget-manager__panel")["max-height"], /--wz-workspace-height/);
});

test("compact rules keep inline drag coordinates and preserve the map's root font profiles", () => {
    const media = css("mediaqueries");
    const tablet = "(max-width: 980px), (max-width: 1024px) and (orientation: portrait)";
    const origins = declarations(media, ".warzone-ui-layer .warzone-widget[data-widget-id]", tablet);
    assert.match(origins.left, /--wz-widget-inline-room/);
    assert.equal(origins.top, "0");
    media.walkRules(rule => {
        if (!rule.selector.includes(".warzone-panel--floating") && !rule.selector.includes("[data-widget-id]")) return;
        for (const node of rule.nodes) {
            if (["inset", "left", "right", "top", "bottom", "width", "min-width", "max-width", "max-height"].includes(node.prop)) {
                assert.ok(!node.important, `${rule.selector} ${node.prop}`);
            }
        }
    });
    assert.equal(declarations(media, "html", "screen and (max-width: 1920px)")["font-size"], "61.5%");
    assert.equal(declarations(media, "html", "screen and (min-width: 2560px)")["font-size"], "73.5%");
    assert.equal(declarations(media, "html", "screen and (min-width: 3440px)")["font-size"], "62.5%");
});

test("Intel Wire preserves its anchor and clamps the CSS-sized panel without writing its width", () => {
    const source = read("assets/js/essential.js");
    const context = vm.createContext({ window: { innerWidth: 1000 }, document: { documentElement: { clientWidth: 1000 } },
        widgetPresentation: { requestWorkspaceLayout: () => false } });
    const declarations = source.match(/const FEED_EXPAND_VIEWPORT_PAD = \d+;/)[0];
    const functions = ["clampNumber", "positionExpandedFeedPanel"].map(name => source.match(new RegExp(`function ${name}\\([^]*?\\n}`))[0]);
    vm.runInContext([declarations, ...functions].join("\n"), context);
    const parent = { clientWidth: 960, getBoundingClientRect: () => ({ left: 20, width: 960 }) };
    const panel = {
        offsetParent: parent,
        offsetWidth: 600,
        style: {},
        classList: { contains: name => name === "is-feed-expanded" },
    };
    context.positionExpandedFeedPanel(panel, { left: 650, right: 950, width: 300 });
    assert.equal(panel.style.left, "330px");
    assert.equal(panel.style.right, "auto");
    parent.clientWidth = 300;
    panel.offsetWidth = 300;
    context.positionExpandedFeedPanel(panel, { left: 20, right: 320, width: 300 });
    assert.equal(panel.style.left, "0px");
    assert.equal(panel.style.width, undefined);
});

test("tablet preview requires an opted-in development build on loopback", () => {
    const code = read("assets/js/stratops-feature-config.js").replaceAll("export function", "function");
    const mobileWarning = (hostname, devTools, preview) => {
        const context = vm.createContext({
            window: { location: { hostname, search: "?tablet=1" }, localStorage: { tablet: "true" } },
            __STRATOPS_DEV_TOOLS__: devTools, __STRATOPS_LOCAL_TABLET_PREVIEW__: preview,
        });
        vm.runInContext(code, context);
        return context.isStratOpsFeatureEnabled("system.mobileWarning");
    };
    assert.equal(mobileWarning("localhost", true, true), false);
    assert.equal(mobileWarning("127.0.0.1", true, true), false);
    assert.equal(mobileWarning("localhost", true, false), true);
    assert.equal(mobileWarning("localhost", false, true), true);
    assert.equal(mobileWarning("stratops.example.test", true, true), true);
    assert.equal(mobileWarning("192.168.1.10", true, true), true);
    const webpack = readFileSync(new URL("../../../webpack.config.js", import.meta.url), "utf8");
    assert.match(webpack, /__STRATOPS_LOCAL_TABLET_PREVIEW__:\s*JSON\.stringify\(isDev && process\.env\.STRATOPS_DEV_TABLET_PREVIEW === "1"\)/);
});

test("tablet navigation traps Tab in the visible dialog controls and keeps overflow actions in the template", () => {
    const menu = read("partials/nav.html");
    assert.match(menu, /id="wz-mobile-dock-menu"[^>]*aria-hidden="true" inert/);
    assert.match(menu, /data-mobile-action="fullscreen" data-tablet-only/);
    const vmContext = vm.createContext({ getComputedStyle: () => ({ visibility: "visible" }) });
    vm.runInContext(read("assets/js/warzone-widget-manager.js").replaceAll("export function", "function"), vmContext);
    let focused;
    const control = name => ({
        tabIndex: 0, closest: () => null, matches: () => false, getClientRects: () => [1],
        focus() { focused = name; },
    });
    const first = control("first"), last = control("last");
    const hidden = { ...control("hidden"), getClientRects: () => [] };
    const dialog = { querySelectorAll: () => [first, hidden, last], contains: target => target === first || target === last };
    let prevented = 0;
    const press = (target, shiftKey) => vmContext.containDialogTab(dialog, {
        key: "Tab", target, shiftKey, preventDefault() { prevented++; },
    });
    press(first, false);
    assert.equal(prevented, 0);
    press(last, false);
    assert.equal(focused, "first");
    press(first, true);
    assert.equal(focused, "last");
    assert.equal(prevented, 2);
});
