import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { isProductionSeedEndpoint } from "../src/env.js";

test("worker bootstraps production configuration before importing runtime consumers", () => {
    const main = readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
    assert.match(main, /^\/\/[^\n]*\r?\nimport "\.\/env-bootstrap\.js";/);
    const loader = readFileSync(new URL("../src/env.js", import.meta.url), "utf8");
    const options = [];
    const load = runInNewContext(loader.slice(loader.indexOf("let envLoaded")).replaceAll("export function", "function") +
        "\nloadWorkerEnv", {
        workerRoot: "/worker", process: { env: { NODE_ENV: "production" } },
        path: { join: (...parts) => parts.join("/") },
        dotenv: { config: config => { options.push(config); return {}; } },
    });
    load();
    load();
    assert.equal(options.length, 1);
    assert.equal(options[0].path, "/worker/.env.production");
    assert.equal(options[0].override, false);
});

test("production does not ingest localhost seed fixtures", () => {
    for (const url of ["", "http://localhost:4173/seed.json", "https://127.0.0.2/seed.json",
        "https://[::ffff:127.0.0.1]/seed.json", "https://user@example.test/seed.json"]) {
        assert.equal(isProductionSeedEndpoint(url), false);
    }
    assert.equal(isProductionSeedEndpoint("https://example.test/approved-seed.json"), true);
});
