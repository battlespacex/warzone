const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const MANIFEST = "cesium-assets.json";
const CESIUM_MINIMIZER_OPTIONS = { javascript: { extractComments: false }, css: {} };
// This exact input fingerprint already shipped under the original build-wide identifier.
const LEGACY_STANDARD_RELEASES = new Map([
    ["1.143.0:26ba737446929bb4234b5b304ad09c505b2508c04299661680ebecfbc94c309a", "12298e2e1965b06f"],
]);
const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
function listFiles(directory, prefix = "") {
    return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
        const relative = prefix + entry.name;
        return entry.isDirectory() ? listFiles(path.join(directory, entry.name), relative + "/") : [relative];
    }).sort();
}

function dependencyLocks(root) {
    const packages = JSON.parse(fs.readFileSync(path.join(root, "package-lock.json"), "utf8")).packages;
    const inputs = new Map();
    function visit(key) {
        const entry = packages[key];
        if (!entry || inputs.has(key)) return;
        const { version, integrity, dependencies, optionalDependencies, peerDependencies } = entry;
        inputs.set(key, { version, integrity });
        const parents = key.split("/node_modules/");
        for (const name of Object.keys({ ...dependencies, ...optionalDependencies, ...peerDependencies })) {
            for (let i = parents.length; i >= 0; i--) {
                // Package resolution nests dependencies under the containing package.
                const nested = i ? `${parents.slice(0, i).join("/node_modules/")}/node_modules/${name}` : `node_modules/${name}`;
                if (packages[nested]) { visit(nested); break; }
            }
        }
    }
    for (const name of ["webpack", "copy-webpack-plugin", "terser-webpack-plugin", "css-minimizer-webpack-plugin"]) {
        visit(`node_modules/${name}`);
    }
    return [...inputs.keys()].sort().map((key) => [key, inputs.get(key)]);
}

function getCesiumRelease(root, variant = "standard") {
    const source = path.join(root, "node_modules/cesium/Build/Cesium");
    const version = JSON.parse(fs.readFileSync(path.join(root, "node_modules/cesium/package.json"), "utf8")).version;
    const custom = path.join(root, "dev/public/assets/cesium");
    const sourceFiles = listFiles(source);
    const customFiles = fs.existsSync(custom) ? listFiles(custom) : [];
    const hash = crypto.createHash("sha256").update(variant);
    const customPaths = new Set(customFiles);
    const expectedPaths = [...new Set([...sourceFiles, ...customFiles])].sort();
    // Hash the effective copy inputs. A custom file replaces its vendor counterpart.
    for (const relative of expectedPaths) {
        const directory = customPaths.has(relative) ? custom : source;
        hash.update(relative + "\0" + sha256(fs.readFileSync(path.join(directory, relative))) + "\0");
    }
    hash.update(JSON.stringify(CESIUM_MINIMIZER_OPTIONS));
    hash.update(JSON.stringify(dependencyLocks(root)));
    if (variant === "compact") {
        // The compact pass compiles the vendor workers directly, even if the copy pass overlays one.
        for (const relative of sourceFiles.filter(file => file.startsWith("Workers/") && customPaths.has(file))) {
            hash.update("compact-vendor\0" + relative + "\0" + sha256(fs.readFileSync(path.join(source, relative))) + "\0");
        }
        for (const relative of ["scripts/build-cesium-compact.cjs", "scripts/cesium-worker-dynamic-import-loader.cjs"]) {
            hash.update(relative + "\0" + fs.readFileSync(path.join(root, relative), "utf8").replace(/\r\n/g, "\n") + "\0");
        }
    }
    const fingerprint = hash.digest("hex");
    const legacyId = variant === "standard" && LEGACY_STANDARD_RELEASES.get(`${version}:${fingerprint}`);
    const release = `${version}-${legacyId || fingerprint.slice(0, 16)}-${variant}`;
    return { schemaVersion: 1, release, variant, cesiumVersion: version,
        baseUrl: `/assets/cesium/releases/${release}`, source, custom: customFiles.length ? custom : null,
        expectedPaths,
        receipt: path.join(root, "node_modules/.cache/stratops-cesium", release + ".json") };
}

class CesiumAssetManifestPlugin {
    constructor(release) { this.release = release; }
    copyPatterns(destination) {
        const pattern = { from: this.release.source, to: destination, toType: "dir",
            filter: () => !this.reused, noErrorOnMissing: true, globOptions: { dot: true } };
        return this.release.custom
            ? [pattern, { ...pattern, from: this.release.custom, priority: 1, force: true }]
            : [pattern];
    }
    apply(compiler) {
        const { source, custom, expectedPaths, receipt, ...release } = this.release;
        compiler.hooks.thisCompilation.tap("CesiumAssetManifest", (compilation) => {
            this.reused = release.variant === "standard" && compiler.outputPath
                ? findReusableManifest(compiler.outputPath, release, expectedPaths, receipt) : null;
            compilation.hooks.processAssets.tap({ name: "CesiumAssetManifest",
                stage: compiler.webpack.Compilation.PROCESS_ASSETS_STAGE_REPORT }, () => {
                const prefix = release.baseUrl.slice(1) + "/";
                const files = this.reused?.files || compilation.getAssets().filter((asset) => asset.name.startsWith(prefix))
                    .map((asset) => {
                        const bytes = Buffer.from(asset.source.buffer());
                        return { path: asset.name.slice(prefix.length), bytes: bytes.length, sha256: sha256(bytes) };
                    }).sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
                if (!files.length) throw new Error("Cesium release contains no emitted files; check the copy destination");
                if (expectedPaths && !matchesInventory(files, expectedPaths)) {
                    throw new Error("Cesium release is incomplete; check the vendor and custom asset directories");
                }
                compilation.emitAsset(MANIFEST, new compiler.webpack.sources.RawSource(
                    JSON.stringify({ ...release, files }, null, 2) + "\n"));
            });
        });
        compiler.hooks.done?.tap("CesiumAssetManifest", (stats) => {
            if (stats.hasErrors() || release.variant !== "standard") return;
            if (receipt && (!this.reused || !fs.existsSync(receipt))) {
                try {
                    fs.mkdirSync(path.dirname(receipt), { recursive: true });
                    fs.copyFileSync(path.join(compiler.outputPath, MANIFEST), receipt);
                } catch (error) {
                    console.warn(`Cesium local reuse receipt unavailable: ${error.code || error.name}`);
                }
            }
            console.info(`Cesium ${this.reused ? "reused (complete, no vendor files recopied)" : "built"}: ${release.baseUrl}`);
            console.info(`S3 upload: required unless the destination already has this verified complete release. ` +
                `This build does not check S3. Upload ${release.baseUrl.slice(1)}/ before publishing HTML and the manifest if needed. Keep previous releases.`);
        });
    }
}

function matchesInventory(files, expectedPaths) {
    const paths = new Set(files.map((file) => file.path));
    return paths.size === expectedPaths.length && expectedPaths.every((entry) => paths.has(entry));
}

function findReusableManifest(buildDirectory, release, expectedPaths, receipt) {
    for (const candidate of [path.join(buildDirectory, MANIFEST), receipt].filter(Boolean)) {
        try {
            const manifest = parseManifest(candidate);
            if (manifest.release !== release.release || manifest.variant !== release.variant
                || (expectedPaths && !matchesInventory(manifest.files, expectedPaths))) continue;
            verifyManifestFiles(buildDirectory, manifest);
            return manifest;
        } catch {
            // Missing, partial or corrupt local releases fall back to the complete build.
        }
    }
    return null;
}

function parseManifest(filename) {
    const manifest = JSON.parse(fs.readFileSync(filename, "utf8"));
    if (manifest.schemaVersion !== 1 || !/^\d+\.\d+\.\d+-[a-f0-9]{16}-(standard|compact)$/.test(manifest.release)
        || manifest.baseUrl !== `/assets/cesium/releases/${manifest.release}`
        || !Array.isArray(manifest.files) || !manifest.files.length) throw new Error("Invalid Cesium asset manifest");
    const seen = new Set();
    for (const file of manifest.files) {
        if (!file.path || file.path.split("/").some((part) => !part || part === "." || part === "..")
            || /[\\:?#]/.test(file.path) || !/^[a-f0-9]{64}$/.test(file.sha256)
            || !Number.isSafeInteger(file.bytes) || file.bytes < 0 || seen.has(file.path)) {
            throw new Error("Invalid Cesium manifest file entry");
        }
        seen.add(file.path);
    }
    for (const name of ["createGeometry", "createPolygonGeometry", "createGroundPolylineGeometry", "combineGeometry", "createEllipseGeometry"]) {
        if (!seen.has(`Workers/${name}.js`)) throw new Error(`Missing Cesium worker in manifest: ${name}`);
    }
    return manifest;
}

function verifyBuild(buildDirectory) {
    const manifest = readManifest(buildDirectory);
    verifyManifestFiles(buildDirectory, manifest);
    return manifest;
}

function readManifest(buildDirectory) {
    return parseManifest(path.join(buildDirectory, MANIFEST));
}

function verifyManifestFiles(buildDirectory, manifest) {
    const directory = path.join(buildDirectory, manifest.baseUrl.slice(1));
    const known = new Set(manifest.files.map((file) => file.path));
    for (const file of manifest.files) {
        const bytes = fs.readFileSync(path.join(directory, file.path));
        if (bytes.length !== file.bytes || sha256(bytes) !== file.sha256) throw new Error(`Cesium integrity mismatch: ${file.path}`);
        if (!file.path.startsWith("Workers/") || !file.path.endsWith(".js")) continue;
        for (const match of bytes.toString("utf8").matchAll(/["'](\.\/[^"']+\.js)["']/g)) {
            const dependency = path.posix.normalize(path.posix.join(path.posix.dirname(file.path), match[1]));
            if (!known.has(dependency)) throw new Error(`Missing worker dependency: ${file.path} -> ${dependency}`);
        }
    }
}

async function verifyLive(buildDirectory, baseUrl) {
    const manifest = verifyBuild(buildDirectory);
    const origin = new URL(baseUrl);
    if (!/^https?:$/.test(origin.protocol) || origin.username || origin.password || origin.search || origin.hash
        || origin.pathname !== "/") throw new Error("Expected a site origin URL");
    // Sequential pre-publication checks, not a load test. Include request IDs in errors for AWS.
    for (const file of manifest.files) {
        const response = await fetch(new URL(`${manifest.baseUrl}/${file.path}`, origin), {
            redirect: "error", signal: AbortSignal.timeout(30000),
        });
        const context = `${file.path} (HTTP ${response.status}, ${response.headers.get("x-cache") || "no X-Cache"}, ` +
            `request ${response.headers.get("x-amz-cf-id") || "unknown"})`;
        if (response.status !== 200) throw new Error(`Cesium delivery failed: ${context}`);
        if (!/\bimmutable\b/i.test(response.headers.get("cache-control") || "")
            || !/\bmax-age=31536000\b/.test(response.headers.get("cache-control") || "")) {
            throw new Error(`Cesium immutable cache header missing: ${context}`);
        }
        if (file.path.endsWith(".js") && !/^(application|text)\/(?:x-)?javascript\b/i.test(response.headers.get("content-type") || "")) {
            throw new Error(`Cesium JavaScript MIME type invalid: ${context}`);
        }
        const bytes = Buffer.from(await response.arrayBuffer());
        if (bytes.length !== file.bytes || sha256(bytes) !== file.sha256) throw new Error(`Cesium live integrity mismatch: ${context}`);
    }
    return manifest;
}

module.exports = { MANIFEST, CESIUM_MINIMIZER_OPTIONS, sha256, listFiles, getCesiumRelease, CesiumAssetManifestPlugin, readManifest, verifyBuild, verifyLive };
if (require.main === module) {
    const [command, directory, origin, ...extra] = process.argv.slice(2);
    (async () => {
        if (extra.length || !directory || !["--verify", "--verify-live"].includes(command)
            || (command === "--verify-live") !== Boolean(origin)) {
            throw new Error("Usage: node scripts/cesium-assets.cjs --verify <build-dir> | --verify-live <build-dir> <site-origin>");
        }
        const manifest = command === "--verify" ? verifyBuild(directory) : await verifyLive(directory, origin);
        console.info(`Verified ${manifest.files.length} Cesium assets: ${manifest.baseUrl}`);
    })().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
