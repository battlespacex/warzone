import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const postcss = require("postcss");
const read = path => readFileSync(new URL(`../../../dev/${path}`, import.meta.url), "utf8");
const css = name => postcss.parse(read(`assets/css/${name}.css`));

function declarations(sheet, selector, query) {
    const result = {};
    sheet.walkRules(rule => {
        const media = rule.parent.name === "media" ? rule.parent.params.replace(/\s+/g, " ") : undefined;
        if (rule.selector !== selector || media !== query) return;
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
    assert.match(declarations(css("navigation"), ".wz-widget-dock-status")["max-height"], /--wz-workspace-height/);
});

test("compact rules keep inline drag coordinates and shared pixel density profiles", () => {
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
    assert.equal(declarations(media, ":root", "screen and (max-width: 1920px)")["--wz-ui-scale"], ".984");
    assert.equal(declarations(media, ":root", "screen and (min-width: 2560px)")["--wz-ui-scale"], "1.176");
    assert.equal(declarations(media, ":root", "screen and (min-width: 3440px)")["--wz-ui-scale"], "1");
    media.walkRules("html", rule => assert.ok(!rule.nodes.some(node => node.prop === "font-size")));
});

test("first-party operational sources use pixel lengths rather than root-relative sizing", () => {
    const directory = fileURLToPath(new URL("../../../dev/", import.meta.url));
    const scopes = [directory];
    const violations = [];
    const remUnit = /(?:\b\d+(?:\.\d+)?|\.\d+|\})(?:rem)\b/i;
    const remConversion = /(?:endsWith\(\s*["']rem["']|px\|rem\b|rootFontSize|getComputedStyle\(document\.documentElement\)\.fontSize)/;
    while (scopes.length) {
        const folder = scopes.pop();
        for (const entry of readdirSync(folder, { withFileTypes: true })) {
            const path = join(folder, entry.name);
            if (entry.isDirectory()) {
                if (path !== join(directory, "marketing")) scopes.push(path);
            } else if (/\.(?:css|html|js|mjs|cjs|jsx|ts|tsx|svg|json|webmanifest)$/i.test(entry.name)) {
                const lines = readFileSync(path, "utf8").split(/\r?\n/);
                for (const [index, line] of lines.entries()) {
                    if (remUnit.test(line) || remConversion.test(line)) violations.push(`${relative(directory, path)}:${index + 1}`);
                }
            }
        }
    }
    assert.deepEqual(violations, []);
});

test("pixel sizing profiles cover desktop, tablet and phone widths in both orientations", () => {
    const root = declarations(css("root"), ":root");
    const media = css("mediaqueries");
    const monitorWidths = [1024,1280,1280,1366,1440,1536,1600,1600,1600,1680,1920,1920,2560,2560,2560,3000,3400,3440,3840,3840,5120];
    const tabletPairs = [[600,960],[768,1024],[800,1280],[810,1080],[820,1180],[834,1194],[900,1200],[1024,1366]];
    const phonePairs = [[320,568],[360,640],[375,667],[390,844],[393,852],[412,915],[430,932],[480,960]];
    const profiles = [
        [width => width <= 1920, "screen and (max-width: 1920px)"],
        [width => width >= 2560, "screen and (min-width: 2560px)"],
        [width => width >= 3440, "screen and (min-width: 3440px)"],
        [width => width >= 360 && width <= 440, "only screen and (min-width: 360px) and (max-width: 440px)"],
    ];
    const scaleAt = width => profiles.reduce((scale, [applies, query]) => applies(width)
        ? Number(declarations(media, ":root", query)["--wz-ui-scale"]) : scale, Number(root["--wz-ui-scale"]));
    const pixels = (value, density) => {
        const variable = /^var\((--[\w-]+)\)$/.exec(value);
        if (variable) return pixels(root[variable[1]], density);
        const length = /^calc\(([\d.]+)px \* var\(--wz-ui-scale\)\)$/.exec(value);
        assert.ok(length, value);
        return Number(length[1]) * density;
    };
    const widths = monitorWidths.concat([414.5, 1921, 2400], ...tabletPairs, ...phonePairs);
    for (const width of widths) {
        const density = scaleAt(width);
        const expected = width >= 3440 ? 1 : width >= 2560 ? 1.176 : width > 1920 ? 1.6
            : width >= 360 && width <= 440 ? 1 : .984;
        assert.equal(density, expected, `${width}px density`);
        assert.ok(Math.abs(pixels(root["--text-base"], density) - 12.5 * expected) < .001);
        assert.ok(Math.abs(pixels(root["--wz-widget-standard-width"], density) - 320 * expected) < .001);
        assert.ok(Math.abs(pixels(root["--wz-modal-inset"], density) - 20 * expected) < .001);
    }
    const typedLengths = new Set();
    css("root").walkAtRules("property", rule => {
        if (rule.nodes.some(node => node.prop === "syntax" && node.value === '"<length>"')) typedLengths.add(rule.params);
    });
    for (const name of ["--text-base", "--event-marker-label-size", "--event-marker-label-padding-x",
        "--hotspot-stack-width", "--hotspot-stack-offset", "--wz-satellite-hover-gap",
        "--warzone-event-count-font-size", "--warzone-event-count-font-size-10plus", "--warzone-event-count-font-size-100plus"]) {
        assert.ok(typedLengths.has(name), `${name} exposes resolved pixels to JS`);
    }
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
    vm.runInContext(read("assets/js/warzone-widget-controls.js").replaceAll("export function", "function"), vmContext);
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

test("phone navigation and reading reuse existing editable controls and the CSS safe area", () => {
    const menu = read("partials/nav.html");
    assert.doesNotMatch(menu, /data-widget-manager-toggle|data-manage-widget/);
    assert.match(menu, /data-mobile-action="account" data-mobile-only/);
    assert.match(menu, /data-mobile-action="settings" data-mobile-only\s+aria-controls="warzone-mobile-settings-panel"/);
    assert.match(menu, /id="warzone-mobile-settings-panel" hidden role="dialog"/);
    assert.match(menu, /data-focus-unfocus/);
    assert.match(read("partials/component-templates.html"), /class="btn-secondary wz-intel-wire-mobile-back" data-mobile-only\s+data-intel-wire-modal-close>Back to Intel Wire/);
    assert.match(read("partials/notice-templates.html"), /data-action="return-list" hidden>Back to notices/);
    const rules = css("mediaqueries");
    const landscape = declarations(rules, 'body[data-mobile-layout="landscape"]');
    assert.match(landscape["--wz-compact-pane-width"], /44dvw/);
    const mobile = declarations(rules, "body[data-mobile-layout]");
    assert.match(mobile["--wz-compact-pane-height"], /--wz-mobile-widget-height-limit.*--wz-desktop-panel-room/);
    const root = declarations(css("root"), ":root");
    assert.equal(root["--wz-mobile-widget-inset"], "35px");
    assert.equal(root["--wz-mobile-widget-bottom-clearance"], "100px");
    assert.equal(root["--wz-mobile-widget-max-height"], ".4");
    assert.equal(root["--wz-mobile-widget-header-height"], "34px");
    assert.equal(declarations(rules, "body[data-mobile-layout] .wz-dock").display, "contents");
    assert.equal(declarations(rules, "body:is([data-tablet-layout], [data-mobile-layout]) .wz-mobile-minimized-dock:not([hidden])").display, "flex");
    assert.equal(declarations(rules, "body[data-mobile-layout] .wz-mobile-region-trigger").left,
        "calc(var(--wz-safe-left) + 6px)");
    assert.match(declarations(rules, "body[data-mobile-layout] .wz-replay-playback-notice")["inset-block-end"],
        /--wz-mobile-widget-bottom-clearance.*--wz-safe-bottom.*--wz-tablet-keyboard-gap/);
});

test("phone popup rules leave the 40 percent cap on ordinary widgets", () => {
    const rules = css("mediaqueries");
    const root = declarations(css("root"), ":root");
    assert.equal(root["--wz-phone-surface-padding"], "10px");
    assert.equal(root["--wz-phone-detail-height-limit"], "80dvh");
    const detailRules = "body[data-mobile-layout] :is(.wz-popup, .wz-event-popup, #warzone-notice-popup)";
    assert.match(declarations(rules, detailRules)["--wz-popup-available-height"], /--wz-phone-detail-height-limit/);
    rules.walkRules(rule => {
        if (!rule.selector.includes("[data-mobile-layout]") || !rule.selector.includes(".wz-event-popup")) return;
        for (const node of rule.nodes) {
            if (node.type === "decl") assert.doesNotMatch(node.value, /--wz-compact-pane-height/, rule.selector);
        }
    });
});
