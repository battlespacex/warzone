import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { BlockList } from "node:net";
import { publicSourceUrl } from "../../shared/managed-source-registry.js";

const special = new BlockList();
for (const [network, prefix] of [
    ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
    ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
    ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15],
    ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
]) special.addSubnet(network, prefix, "ipv4");
const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");
for (const [network, prefix] of [["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20]]) {
    special.addSubnet(network, prefix, "ipv6");
}
const publicAddress = ({ address, family }) => family === 4 ? !special.check(address, "ipv4") :
    family === 6 && globalV6.check(address, "ipv6") && !special.check(address, "ipv6");

export function createPublicSourceFetch({ resolve = lookup, connect = request } = {}) {
    return async (input, options = {}) => {
        const url = publicSourceUrl(String(input), { httpsOnly: true });
        if (!url || (options.method && options.method !== "GET")) throw new Error("Blocked source URL");
        const signal = options.signal || AbortSignal.timeout(8000);
        signal.throwIfAborted();
        const addresses = await resolve(new URL(url).hostname, { all: true, verbatim: true });
        signal.throwIfAborted();
        if (!addresses.length || !addresses.every(publicAddress)) throw new Error("Blocked source address");
        const pinned = addresses[0];
        // Pin the checked address while preserving the original TLS hostname and Host header.
        return new Promise((resolveResponse, reject) => {
            const headers = new Headers(options.headers);
            headers.set("accept-encoding", "identity");
            const req = connect(url, {
                signal, agent: false, method: "GET", headers: Object.fromEntries(headers),
                lookup: (_host, lookupOptions, done) => lookupOptions.all ? done(null, [pinned]) :
                    done(null, pinned.address, pinned.family),
            }, res => {
                if (res.statusCode >= 300 && res.statusCode < 400 && res.statusCode !== 304) {
                    res.destroy();
                    return reject(Object.assign(new Error("Source redirect blocked"), { status: res.statusCode }));
                }
                let size = 0;
                const parts = [];
                res.on("error", reject);
                res.on("data", chunk => {
                    size += chunk.length;
                    if (size > 1_048_576) req.destroy(new Error("Source response exceeds limit"));
                    else parts.push(chunk);
                });
                res.on("end", () => {
                    const empty = [204, 205, 304].includes(res.statusCode);
                    resolveResponse(new Response(empty ? null : Buffer.concat(parts), {
                        status: res.statusCode, headers: res.headers,
                    }));
                });
            });
            req.on("error", reject);
            req.end();
        });
    };
}

export const publicSourceFetch = createPublicSourceFetch();
