// File Path: /assets/js/warzone-capture-shot.js
const TOP_LOGO_SRC = "/assets/images/web/logo-stratops-battlespacex.svg";
const WATERMARK_LOGO_SRC = "/assets/images/web/Battlespacex-full-logo.svg";
export const CAPTURE_OPERATIONAL_OVERLAY_SELECTORS = Object.freeze([
    "#warzone-hotspot-layer",
    "#wz-radar-label-layer",
]);

let captureInFlight = false;
const capturedMapCredits = new WeakMap();

export function initWarzoneCaptureShot(viewer) {
    if (!viewer?.scene?.canvas) return null;
    const buttons = [
        document.getElementById("dock-capture-shot"),
        document.getElementById("wz-mobile-capture-shot"),
    ].filter(Boolean);
    buttons.forEach((button) => {
        if (button.__wzCaptureBound) return;
        button.__wzCaptureBound = true;
        button.addEventListener("click", (event) => {
            event.preventDefault();
            event.stopPropagation();
            void captureShot(viewer, buttons);
            closeMobileMenu();
        });
    });
    window.__warzoneCaptureShot = () => captureShot(viewer, buttons);
    return window.__warzoneCaptureShot;
}

async function captureShot(viewer, buttons = [], options = {}) {
    if (captureInFlight || !viewer?.scene?.canvas) return false;
    captureInFlight = true;
    setButtonsBusy(buttons, true);
    const filename = makeCaptureFilename();
    let fileHandle = null;
    try {
        // Encode successfully before a picker can create an empty destination file.
        const blob = await composeCaptureBlob(viewer);
        if (canUseSavePicker()) {
            try {
                fileHandle = await window.showSaveFilePicker({
                    suggestedName: filename,
                    types: [{
                        description: "PNG image",
                        accept: { "image/png": [".png"] },
                    }],
                });
            } catch (error) {
                if (error?.name === "AbortError") return false;
                console.warn("Capture Shot file picker unavailable; falling back to browser download:", error);
            }
        }
        if (fileHandle) {
            const writable = await fileHandle.createWritable();
            try {
                await writable.write(blob);
                await writable.close();
            } catch (error) {
                await writable.abort?.().catch(() => {});
                throw error;
            }
            return true;
        }
        if (await tryShareCapture(blob, filename)) return true;
        downloadBlob(blob, filename);
        return true;
    } catch (error) {
        console.warn("Capture Shot failed:", error);
        window.alert?.(getCaptureErrorMessage(error));
        return false;
    } finally {
        void options;
        setButtonsBusy(buttons, false);
        captureInFlight = false;
    }
}

async function composeCaptureBlob(viewer) {
    let visibleEsri;
    const output = await copyNextSceneFrame(viewer, () => {
        const logo = document.querySelector('#warzone-map-credits img[alt="Esri"]');
        if (logo?.getClientRects().length && isVisibleCaptureLayer(logo) && isVisibleCaptureLayer(logo.parentElement)) {
            visibleEsri = { src: logo.currentSrc || logo.src, label: "Esri" };
        }
    });
    assertCaptureReadable(output, "map imagery");
    const width = output.width;
    const height = output.height;
    const ctx = output.getContext("2d");
    if (!ctx) throw new Error("Capture canvas is unavailable.");
    await waitForOverlayFrame();
    await drawOperationalOverlayLayers(ctx, output, viewer.scene.canvas);
    await drawBranding(ctx, width, height);
    await paintMapCaptureCredits(ctx, output, { compact: true, visibleEsri });
    assertCaptureReadable(output, "branding");
    return new Promise((resolve, reject) => {
        try {
            output.toBlob((blob) => {
                if (blob) resolve(blob);
                else reject(new Error("Browser returned an empty capture image."));
            }, "image/png", 1);
        } catch (error) {
            reject(captureStageError(error, "PNG export"));
        }
    });
}

function captureStageError(error, stage) {
    const failure = new Error(`Capture failed at ${stage}: ${error?.message || "unknown error"}`, { cause: error });
    failure.name = error?.name || "Error";
    failure.captureStage = stage;
    return failure;
}

export function assertCaptureReadable(canvas, stage) {
    try {
        canvas.getContext("2d").getImageData(0, 0, 1, 1);
    } catch (error) {
        throw captureStageError(error, stage);
    }
}

function waitForOverlayFrame() {
    return new Promise((resolve) => window.requestAnimationFrame(() => resolve()));
}

async function drawOperationalOverlayLayers(ctx, output, sourceCanvas) {
    const canvasRect = sourceCanvas?.getBoundingClientRect?.();
    if (!canvasRect?.width || !canvasRect?.height) return;
    const scaleX = output.width / canvasRect.width;
    const scaleY = output.height / canvasRect.height;
    for (const selector of CAPTURE_OPERATIONAL_OVERLAY_SELECTORS) {
        const layer = document.querySelector(selector);
        if (!isVisibleCaptureLayer(layer)) continue;
        const rect = layer.getBoundingClientRect();
        if (!rect.width || !rect.height) continue;
        try {
            const image = await rasterizeDomLayer(layer, rect, Math.max(scaleX, scaleY));
            if (!image) continue;
            ctx.drawImage(
                image,
                (rect.left - canvasRect.left) * scaleX,
                (rect.top - canvasRect.top) * scaleY,
                rect.width * scaleX,
                rect.height * scaleY
            );
            assertCaptureReadable(output, selector);
        } catch (error) {
            // Do not report success with required operational overlays silently missing.
            throw captureStageError(error, selector);
        }
    }
}

function isVisibleCaptureLayer(layer) {
    if (!layer || layer.hidden) return false;
    const style = window.getComputedStyle(layer);
    return style.display !== "none" && style.visibility !== "hidden" && Number(style.opacity || 1) > 0;
}

async function rasterizeDomLayer(layer, rect, scale) {
    const clone = layer.cloneNode(true);
    inlineComputedTree(layer, clone);
    await bakeObservationIcons(layer, clone, scale);
    clone.removeAttribute("id");
    clone.setAttribute("aria-hidden", "true");
    clone.style.position = "absolute";
    clone.style.inset = "0";
    clone.style.width = `${rect.width}px`;
    clone.style.height = `${rect.height}px`;
    clone.style.margin = "0";
    clone.style.transform = "none";
    const wrapper = document.createElement("div");
    wrapper.setAttribute("xmlns", "http://www.w3.org/1999/xhtml");
    wrapper.style.position = "relative";
    wrapper.style.width = `${rect.width}px`;
    wrapper.style.height = `${rect.height}px`;
    wrapper.style.overflow = "visible";
    wrapper.appendChild(clone);
    const serialized = new XMLSerializer().serializeToString(wrapper);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(rect.width * scale)}" height="${Math.ceil(rect.height * scale)}" viewBox="0 0 ${rect.width} ${rect.height}"><foreignObject width="100%" height="100%">${serialized}</foreignObject></svg>`;
    // A serialized SVG data URL avoids foreignObject/blob canvas-taint differences
    // between browsers. External resources remain subject to normal SVG/CORS restrictions.
    const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    return new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => {
            resolve(image);
        };
        image.onerror = () => {
            reject(new Error("Operational overlay rasterization failed."));
        };
        image.src = url;
    });
}

async function bakeObservationIcons(layer, clone, scale) {
    const selector = ".wzhs-satellite-observation__icon";
    const originals = [...layer.querySelectorAll(selector)];
    const copies = [...clone.querySelectorAll(selector)];
    const rendered = new Map();
    await Promise.all(originals.map(async (icon, index) => {
        if (!icon.getClientRects().length) return;
        const style = window.getComputedStyle(icon);
        const mask = [style.maskImage, style.webkitMaskImage].find(value => value?.startsWith("url("));
        const maskUrl = /^url\(["']?(.*?)["']?\)$/.exec(mask || "")?.[1];
        if (!maskUrl) return;
        const width = Math.ceil(parseFloat(style.width) * scale);
        const height = Math.ceil(parseFloat(style.height) * scale);
        if (!(width > 0 && height > 0)) return;
        const key = JSON.stringify([maskUrl, style.backgroundColor, width, height]);
        if (!rendered.has(key)) rendered.set(key, (async () => {
            const image = await loadImage(maskUrl);
            const canvas = document.createElement("canvas");
            canvas.width = width;
            canvas.height = height;
            const ctx = canvas.getContext("2d");
            const fit = Math.min(width / image.naturalWidth, height / image.naturalHeight);
            const w = image.naturalWidth * fit;
            const h = image.naturalHeight * fit;
            ctx.drawImage(image, (width - w) / 2, (height - h) / 2, w, h);
            ctx.globalCompositeOperation = "source-in";
            ctx.fillStyle = style.backgroundColor;
            ctx.fillRect(0, 0, width, height);
            return canvas.toDataURL("image/png");
        })());
        const copy = copies[index];
        const image = await rendered.get(key);
        copy.style.setProperty("mask-image", "none", "important");
        copy.style.setProperty("-webkit-mask-image", "none", "important");
        copy.style.setProperty("background", `center / contain no-repeat url("${image}")`, "important");
    }));
}

function inlineComputedTree(source, clone) {
    const style = window.getComputedStyle(source);
    for (let index = 0; index < style.length; index += 1) {
        const property = style[index];
        clone.style.setProperty(property, style.getPropertyValue(property), style.getPropertyPriority(property));
    }
    clone.style.setProperty("animation", "none", "important");
    clone.style.setProperty("transition", "none", "important");
    const sourceChildren = Array.from(source.children || []);
    const cloneChildren = Array.from(clone.children || []);
    sourceChildren.forEach((child, index) => {
        if (cloneChildren[index]) inlineComputedTree(child, cloneChildren[index]);
    });
}

export function copyNextSceneFrame(viewer, onFrame) {
    return new Promise((resolve, reject) => {
        const scene = viewer?.scene;
        const sourceCanvas = scene?.canvas;
        if (!scene || !sourceCanvas) {
            reject(new Error("Cesium scene is unavailable."));
            return;
        }
        let removePostRender = null;
        const timeoutId = window.setTimeout(() => {
            removePostRender?.();
            reject(captureStageError(new Error("Timed out waiting for the map frame."), "map frame"));
        }, 2500);
        removePostRender = scene.postRender.addEventListener(() => {
            try {
                const width = Math.max(1, sourceCanvas.width || sourceCanvas.clientWidth || 0);
                const height = Math.max(1, sourceCanvas.height || sourceCanvas.clientHeight || 0);
                const output = document.createElement("canvas");
                output.width = width;
                output.height = height;
                const ctx = output.getContext("2d");
                if (!ctx) throw new Error("Capture canvas is unavailable.");
                // Copy during postRender while the WebGL framebuffer is still readable.
                ctx.drawImage(sourceCanvas, 0, 0, width, height);
                onFrame?.();
                window.clearTimeout(timeoutId);
                removePostRender?.();
                // Cesium updates the native credit DOM at endFrame, after postRender.
                queueMicrotask(() => {
                    try {
                        capturedMapCredits.set(output, readMapCaptureCredits(document.getElementById("warzone-cesium-credit-container")));
                        resolve(output);
                    } catch (error) {
                        reject(captureStageError(error, "map attribution"));
                    }
                });
            } catch (error) {
                window.clearTimeout(timeoutId);
                removePostRender?.();
                reject(captureStageError(error, "map frame"));
            }
        });
        scene.requestRender?.();
    });
}

export function readMapCaptureCredits(container) {
    if (!container) return [];
    const elements = container.querySelectorAll(".cesium-widget-credits .cesium-credit-wrapper, .cesium-credit-lightbox li, #wz-selfhosted-terrain-credit");
    const entries = [];
    const seenText = new Set();
    const seenImages = new Set();
    for (const element of elements) {
        const text = element.textContent.replace(/\s+/g, " ").trim();
        const logos = [...element.querySelectorAll("img")].flatMap(image => {
            const src = image.currentSrc || image.src;
            if (!src || seenImages.has(src)) return [];
            seenImages.add(src);
            return [{ src, label: image.title || image.alt || image.closest("a")?.hostname || "" }];
        });
        const uniqueText = seenText.has(text) ? "" : text;
        if (text) seenText.add(text);
        if (uniqueText || logos.length) entries.push({ text: uniqueText, logos });
    }
    return entries;
}

export async function paintMapCaptureCredits(ctx, frame, { top, right = false, compact = false, visibleEsri } = {}) {
    const credits = [...(capturedMapCredits.get(frame) || [])];
    if (visibleEsri?.src && !credits.some(({ logos }) => logos.some(logo =>
        logo.src === visibleEsri.src || /\besri\b/i.test(logo.label)))) {
        credits.push({ text: "", logos: [visibleEsri] });
    }
    if (!credits.length) return;
    const { width, height } = ctx.canvas;
    const scale = Math.max(1, Math.min(2, width / 1200));
    const padding = compact ? 0 : 8 * scale;
    const gap = (compact ? 3 : 5) * scale;
    const rowHeight = (compact ? 12 : 22) * scale;
    const logoHeightLimit = (compact ? 10 : 18) * scale;
    const maxWidth = Math.floor(width * (compact ? 0.2 : top == null ? 0.7 : 0.48)) - padding * 2;
    const rows = [];
    const entries = await Promise.all(credits.map(async ({ text, logos }) => ({
        text,
        logos: await Promise.all(logos.map(async logo => {
            try { return { image: await loadImage(logo.src) }; }
            catch (error) {
                if (!logo.label || logo.label === "Map provider credit") throw captureStageError(error, "map attribution");
                return { text: logo.label };
            }
        })),
    })));
    ctx.save();
    try {
        ctx.font = `${(compact ? 10 : 13) * scale}px system-ui, sans-serif`;
        ctx.textBaseline = "middle";
        let row = [], rowWidth = 0;
        for (const { text, logos } of entries) {
            const parts = [...logos, ...text.split(" ").filter(Boolean).map(word => ({ text: word }))];
            if (row.length) parts.unshift({ text: "·" });
            for (const part of parts) {
                const width = part.image
                    ? Math.min(maxWidth, logoHeightLimit * part.image.naturalWidth / part.image.naturalHeight)
                    : Math.min(maxWidth, ctx.measureText(part.text).width);
                if (row.length && rowWidth + width > maxWidth) {
                    rows.push({ parts: row, width: rowWidth - gap });
                    row = [];
                    rowWidth = 0;
                }
                row.push({ ...part, width });
                rowWidth += width + gap;
            }
        }
        if (row.length) rows.push({ parts: row, width: rowWidth - gap });
        const boxWidth = Math.max(...rows.map(row => row.width)) + padding * 2;
        const boxHeight = rows.length * rowHeight + padding;
        const edgeScale = Math.min(1, width / 800);
        const insetX = compact ? 26 * edgeScale : padding;
        const insetBottom = compact ? 24 * edgeScale : padding;
        const x = right ? width - boxWidth - insetX : insetX;
        const y = top ?? height - boxHeight - insetBottom;
        if (y < 0 || y + boxHeight > height) throw new Error("Capture is too small to display the map attribution.");
        if (compact) {
            ctx.strokeStyle = "rgba(0, 0, 0, .85)";
            ctx.lineWidth = 2 * scale;
            ctx.lineJoin = "round";
        } else {
            ctx.fillStyle = "#111820";
            ctx.fillRect(x, y, boxWidth, boxHeight);
        }
        ctx.fillStyle = compact ? "#e7ebef" : "#fff";
        rows.forEach(({ parts }, index) => {
            let left = x + padding;
            const center = y + padding / 2 + rowHeight * (index + 0.5);
            for (const part of parts) {
                if (part.image) {
                    const logoHeight = part.width * part.image.naturalHeight / part.image.naturalWidth;
                    ctx.drawImage(part.image, left, center - logoHeight / 2, part.width, logoHeight);
                } else {
                    if (compact) ctx.strokeText(part.text, left, center, part.width);
                    ctx.fillText(part.text, left, center, part.width);
                }
                left += part.width + gap;
            }
        });
    } finally {
        ctx.restore();
    }
}

async function drawBranding(ctx, width, height) {
    const [topLogo, watermarkLogo] = await Promise.all([
        loadImage(TOP_LOGO_SRC),
        loadImage(WATERMARK_LOGO_SRC),
    ]);
    if (topLogo) {
        const logoWidth = Math.min(width * 0.285, 385);
        const logoHeight = logoWidth * (topLogo.naturalHeight / Math.max(1, topLogo.naturalWidth));
        drawImageContain(ctx, topLogo, (width - logoWidth) / 2, 20, logoWidth, logoHeight, 0.98);
    }
    if (watermarkLogo) {
        const markWidth = Math.min(width * 0.18, 260);
        const markHeight = markWidth * (watermarkLogo.naturalHeight / Math.max(1, watermarkLogo.naturalWidth));
        drawImageContain(ctx, watermarkLogo, width - markWidth - 26, height - markHeight - 24, markWidth, markHeight, 0.72);
    }
}

function drawImageContain(ctx, image, x, y, width, height, alpha = 1) {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.shadowColor = "rgba(0,0,0,0.72)";
    ctx.shadowBlur = 14;
    ctx.shadowOffsetY = 2;
    ctx.drawImage(image, x, y, width, height);
    ctx.restore();
}

export function loadImage(src) {
    return new Promise((resolve, reject) => {
        const image = new Image();
        image.crossOrigin = "anonymous";
        image.decoding = "async";
        image.onload = () => resolve(image);
        image.onerror = () => reject(captureStageError(new Error(`Unable to load ${src}`), "branding"));
        image.src = src;
    });
}

export function canUseSavePicker() {
    return typeof window.showSaveFilePicker === "function" &&
        window.isSecureContext === true &&
        !isLikelyMobile();
}

async function tryShareCapture(blob, filename) {
    if (!isLikelyMobile() || typeof File !== "function" || !navigator?.canShare || !navigator?.share) return false;
    const file = new File([blob], filename, { type: "image/png" });
    if (!navigator.canShare({ files: [file] })) return false;
    try {
        await navigator.share({
            files: [file],
            title: "StratOps Capture Shot",
        });
        return true;
    } catch (error) {
        if (error?.name !== "AbortError") console.warn("Capture Shot share failed; falling back to download:", error);
        return false;
    }
}

export function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.rel = "noopener";
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function makeCaptureFilename() {
    const now = new Date();
    const date = now.toISOString().slice(0, 10);
    const hh = String(now.getHours()).padStart(2, "0");
    const mm = String(now.getMinutes()).padStart(2, "0");
    return `stratops-capture-${date}-${hh}${mm}.png`;
}

function setButtonsBusy(buttons, busy) {
    buttons.forEach((button) => {
        button.classList.toggle("is-active", busy);
        button.disabled = busy;
        button.setAttribute("aria-busy", String(busy));
    });
}

function isLikelyMobile() {
    return window.matchMedia?.("(pointer: coarse), (max-width: 767px)")?.matches === true;
}

function getCaptureErrorMessage(error) {
    if (error?.name === "SecurityError") {
        return `Capture blocked by browser canvas security at ${error.captureStage || "image export"}. The browser could not export that layer. Check its imagery or asset CORS configuration; no layers were removed.`;
    }
    return error?.captureStage
        ? `Capture Shot failed at ${error.captureStage}. No complete image was saved. Try again after the map finishes loading.`
        : "Capture Shot failed. Try again after the map finishes loading.";
}

function closeMobileMenu() {
    const menu = document.getElementById("wz-mobile-dock-menu");
    const backdrop = document.getElementById("wz-mobile-dock-backdrop");
    menu?.classList?.remove("is-open");
    backdrop?.classList?.remove("is-open");
    menu?.setAttribute("aria-hidden", "true");
    backdrop?.setAttribute("aria-hidden", "true");
}
