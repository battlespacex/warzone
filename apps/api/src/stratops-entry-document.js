import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const maxBytes = 1024 * 1024;
const cacheMs = 10_000;
const bucket = "warzone.battlespacex.com";
const key = "pages/index.html";

// Use the EC2 instance profile, rather than inheriting a workstation profile or static keys.
function instanceProfileEnvironment() {
    const emptyConfig = process.platform === "win32" ? "NUL" : "/dev/null";
    return {
        ...Object.fromEntries(Object.entries(process.env).filter(([name]) =>
            !/^(?:AWS_|HTTP_PROXY$|HTTPS_PROXY$|ALL_PROXY$|NO_PROXY$)/i.test(name))),
        AWS_CONFIG_FILE: emptyConfig,
        AWS_SHARED_CREDENTIALS_FILE: emptyConfig,
        BOTO_CONFIG: emptyConfig,
        AWS_MAX_ATTEMPTS: "1",
    };
}

async function download(owner) {
    const directory = await mkdtemp(join(tmpdir(), "stratops-entry-"));
    const file = join(directory, "entry.html");
    try {
        // Request one byte beyond the limit to distinguish a complete document from a truncated one.
        const { stdout } = await run("aws", [
            "--region", "us-east-1", "--no-cli-pager", "--cli-connect-timeout", "2", "--cli-read-timeout", "3",
            "s3api", "get-object", "--bucket", bucket, "--key", key, "--expected-bucket-owner", owner,
            "--range", "bytes=0-" + maxBytes, "--output", "json", file,
        ], { env: instanceProfileEnvironment(), timeout: 6500, windowsHide: true, maxBuffer: 64 * 1024 });
        if (!/^text\/html(?:\s*;|$)/i.test(JSON.parse(stdout).ContentType || "")) {
            throw new Error("Unexpected entry document content type");
        }
        return await readFile(file);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}

export function createS3EntryDocumentReader({ owner, load = download, now = Date.now }) {
    if (!/^\d{12}$/.test(owner || "")) throw new Error("Invalid entry bucket owner");
    let cached;
    let expires = 0;
    let pending;
    return async function readDocument() {
        if (cached && now() < expires) return cached;
        if (!pending) {
            pending = Promise.resolve().then(() => load(owner)).then(bytes => {
                if (!Buffer.isBuffer(bytes) || bytes.length > maxBytes ||
                    !/<html[\s>]/i.test(bytes.toString("utf8")) ||
                    !bytes.includes('id="wz-intro-accept"')) {
                    throw new Error("Unexpected entry document");
                }
                cached = bytes;
                expires = now() + cacheMs;
                return cached;
            }).finally(() => { pending = undefined; });
        }
        return pending;
    };
}
