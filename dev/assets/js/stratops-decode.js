// Add selectors here to opt existing text into the same animation as .decode.
export const DECODE_SELECTORS = [".decode, .wz-modal header h2, .wz-modal h2, .panel-head h2"];

const BUTTONS = ".btn-primary, .btn-secondary";
const CONTROL = "button, input, select, textarea, [role='button']";
const SKIP_TEXT = "svg, script, style, textarea, [contenteditable]:not([contenteditable='false']), [aria-hidden='true'], .sr-only, .font-icon, .static-icon, [class*='stratops-ico-']";
const HIGHLIGHT_NAME = "stratops-app-decode-hidden";
const segmenter = typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
    : null;
let initialized = false;

function number(css, name, fallback) {
    const value = parseFloat(css.getPropertyValue(name));
    return Number.isFinite(value) ? value : fallback;
}

function probability(css, name, fallback) {
    return Math.min(1, Math.max(0, number(css, name, fallback)));
}

function milliseconds(css, name, fallback) {
    const units = css.getPropertyValue(name).trim();
    return Math.max(0, number(css, name, fallback) * (/[^m]s$/i.test(units) ? 1000 : 1));
}

function settings(css, button) {
    return {
        duration: Math.max(1, milliseconds(css, "--decode-duration", 700)),
        delay: button ? milliseconds(css, "--btn-decode-delay", 0) : milliseconds(css, "--decode-delay", 200),
        speed: Math.max(1, milliseconds(css, "--decode-speed", 35)),
        jitter: milliseconds(css, "--decode-random-interval", 45),
        start: milliseconds(css, "--decode-random-start", 120),
        settle: probability(css, "--decode-settle-min", .45),
        block: probability(css, "--decode-block-chance", .30),
        blank: probability(css, "--decode-blank-chance", .12),
        blink: probability(css, "--decode-blink-min", .25),
        levels: [
            probability(css, "--decode-block-dark", .2),
            probability(css, "--decode-block-medium", .5),
            probability(css, "--decode-block-light", 1),
        ],
        glyphs: Array.from(css.getPropertyValue("--decode-characters").trim().replace(/^(["'])(.*)\1$/, "$2") || "ABCDEFGHIJKLMNOPQRSTUVWXYZ"),
    };
}

function collect(element, boundarySelector) {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const letters = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const parent = node.parentElement;
        if (!/\S/.test(node.data) || parent.closest(SKIP_TEXT) || parent.closest(boundarySelector) !== element) continue;
        const segments = segmenter ? Array.from(segmenter.segment(node.data), part => part.segment) : Array.from(node.data);
        let offset = 0;
        for (const letter of segments) {
            const begin = offset;
            offset += letter.length;
            if (!/\S/.test(letter)) continue;
            const range = document.createRange();
            range.setStart(node, begin);
            range.setEnd(node, offset);
            letters.push({ range, parent });
        }
    }
    return letters;
}

function pick(items) {
    return items[Math.floor(Math.random() * items.length)];
}

export function initStratOpsDecode() {
    if (initialized || !window.Highlight || !window.CSS?.highlights || !window.IntersectionObserver) return;
    initialized = true;

    const root = document.documentElement;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    const hover = matchMedia("(hover: hover) and (pointer: fine)");
    const selector = DECODE_SELECTORS.join(", ");
    const buttonSelector = [BUTTONS, CONTROL].join(", ");
    const boundarySelector = [selector, buttonSelector].join(", ");
    const hidden = new Highlight();
    const active = new Map();
    const observed = new WeakMap();
    CSS.highlights.set(HIGHLIGHT_NAME, hidden);

    const paused = () => reduced.matches || root.classList.contains("motion-paused") ||
        document.body.classList.contains("motion-paused") || document.hidden;
    const disabled = element => element.matches(':disabled, [aria-disabled="true"]');

    function finish(element) {
        const state = active.get(element);
        if (!state) return;
        active.delete(element);
        cancelAnimationFrame(state.frame);
        clearTimeout(state.timer);
        state.observer?.disconnect();
        for (const { range } of state.letters) hidden.delete(range);
        state.layer?.remove();
        if (state.anchored) element.removeAttribute("data-app-decode-anchor");
    }

    function play(element, button) {
        if (active.has(element) || paused() || disabled(element)) return;
        const css = getComputedStyle(element);
        const options = settings(css, button);
        const letters = collect(element, button ? buttonSelector : boundarySelector);
        if (!letters.length) return;

        const anchored = css.position === "static";
        if (anchored) element.setAttribute("data-app-decode-anchor", "");
        const layer = document.createElement("span");
        layer.className = "app-decode-layer";
        layer.setAttribute("aria-hidden", "true");
        element.append(layer);
        const state = { anchored, layer, letters };
        active.set(element, state);

        const base = layer.getBoundingClientRect();
        const scaleX = layer.offsetWidth ? base.width / layer.offsetWidth : 1;
        const scaleY = layer.offsetHeight ? base.height / layer.offsetHeight : 1;
        if (!scaleX || !scaleY) {
            finish(element);
            return;
        }
        const fragment = document.createDocumentFragment();
        const fonts = new Map();
        for (const entry of letters) {
            const { range, parent } = entry;
            const rect = range.getBoundingClientRect();
            if (!rect.width || !rect.height) continue;
            if (!fonts.has(parent)) fonts.set(parent, getComputedStyle(parent));
            const font = fonts.get(parent);
            const char = document.createElement("span");
            char.className = "app-decode-char";
            char.dataset.state = "blank";
            Object.assign(char.style, {
                left: `${(rect.left - base.left + rect.width / 2) / scaleX}px`,
                top: `${(rect.top - base.top + rect.height / 2) / scaleY}px`,
                fontFamily: font.fontFamily,
                fontSize: font.fontSize,
                fontWeight: font.fontWeight,
                fontStyle: font.fontStyle,
                color: font.color,
            });
            fragment.append(char);
            const start = Math.random() * Math.min(options.start, options.duration * .5);
            entry.char = char;
            entry.next = start;
            entry.end = start + (options.duration - start) * (options.settle + Math.random() * (1 - options.settle));
            hidden.add(range);
        }
        layer.append(fragment);
        if (!layer.firstChild) {
            finish(element);
            return;
        }

        // Restore the live label immediately if the widget updates during playback.
        state.observer = new MutationObserver(() => finish(element));
        state.observer.observe(element, {
            childList: true, characterData: true, subtree: true, attributes: true,
            attributeFilter: ["disabled", "aria-disabled", "hidden"],
        });
        const start = performance.now() + options.delay;
        function frame(now) {
            if (paused() || !element.isConnected || disabled(element)) {
                finish(element);
                return;
            }
            const elapsed = now - start;
            let pending = false;
            for (const entry of letters) {
                const { char, range } = entry;
                if (!char) continue;
                if (elapsed >= entry.end) {
                    hidden.delete(range);
                    char.dataset.state = "blank";
                    entry.char = null;
                    continue;
                }
                pending = true;
                if (elapsed < entry.next) continue;
                entry.next = elapsed + options.speed + Math.random() * options.jitter;
                const roll = Math.random();
                if (roll < options.blank) {
                    char.dataset.state = "blank";
                } else if (roll < options.blank + (1 - options.blank) * options.block) {
                    char.style.setProperty("--decode-current-opacity", pick(options.levels));
                    char.dataset.state = "block";
                } else {
                    char.dataset.glyph = pick(options.glyphs);
                    char.style.setProperty("--decode-current-opacity", options.blink + Math.random() * (1 - options.blink));
                    char.dataset.state = "glyph";
                }
            }
            if (pending) state.frame = requestAnimationFrame(frame);
            else finish(element);
        }
        if (options.delay) {
            state.timer = setTimeout(() => { state.frame = requestAnimationFrame(frame); }, options.delay);
        } else {
            state.frame = requestAnimationFrame(frame);
        }
    }

    function setup() {
        const threshold = probability(getComputedStyle(root), "--decode-threshold", .15);
        const viewport = new IntersectionObserver(entries => {
            for (const entry of entries) {
                const element = entry.target;
                const state = observed.get(element);
                if (!state) continue;
                if (!entry.isIntersecting) {
                    finish(element);
                    if (number(getComputedStyle(element), "--decode-replay", 1)) state.played = false;
                } else if (entry.intersectionRatio >= threshold && !state.played) {
                    state.played = true;
                    play(element, false);
                }
            }
        }, { threshold: [0, threshold] });

        function observe(element) {
            if (element.closest(`${BUTTONS}, ${CONTROL}`) || observed.has(element)) return;
            observed.set(element, { played: false });
            viewport.observe(element);
        }

        function visit(node, callback) {
            if (node.nodeType !== Node.ELEMENT_NODE || node.classList.contains("app-decode-layer")) return;
            if (node.matches(selector)) callback(node);
            node.querySelectorAll(selector).forEach(callback);
        }

        document.querySelectorAll(selector).forEach(observe);
        new MutationObserver(records => {
            for (const record of records) {
                for (const node of record.addedNodes) {
                    if (node.isConnected) visit(node, observe);
                }
                for (const node of record.removedNodes) {
                    if (node.isConnected) continue;
                    visit(node, element => {
                        viewport.unobserve(element);
                        observed.delete(element);
                        finish(element);
                    });
                }
            }
        }).observe(document.body, { childList: true, subtree: true });

        function hoverButton(event) {
            const element = event.target.closest?.(buttonSelector);
            return element?.matches(`${BUTTONS}, ${selector}`) ? element : null;
        }

        function movesWithin(element, event) {
            return event.relatedTarget instanceof Node && element.contains(event.relatedTarget);
        }

        document.addEventListener("pointerover", event => {
            const element = hoverButton(event);
            if (element && hover.matches && event.pointerType !== "touch" && !movesWithin(element, event)) {
                play(element, true);
            }
        });
        document.addEventListener("pointerout", event => {
            const element = hoverButton(event);
            if (element && !movesWithin(element, event)) finish(element);
        });
        document.addEventListener("pointercancel", event => finish(hoverButton(event)));

        const finishActive = () => active.forEach((_, element) => finish(element));
        const syncMotion = () => { if (paused()) finishActive(); };
        const motionObserver = new MutationObserver(syncMotion);
        motionObserver.observe(root, { attributes: true, attributeFilter: ["class"] });
        motionObserver.observe(document.body, { attributes: true, attributeFilter: ["class"] });
        reduced.addEventListener("change", syncMotion);
        hover.addEventListener("change", finishActive);
        document.addEventListener("visibilitychange", syncMotion);
        window.addEventListener("resize", finishActive, { passive: true });
        document.fonts?.addEventListener("loadingdone", finishActive);
    }

    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", setup, { once: true });
    else setup();
}
