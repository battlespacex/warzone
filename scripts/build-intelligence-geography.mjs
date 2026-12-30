import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { geographyNameKey } from "../apps/worker/src/geography-name-key.js";

const [input, output = "apps/worker/data"] = process.argv.slice(2);
if (!input) throw new Error("Provide the directory containing cities1000.txt, administrativeNames and boundaries");

const files = ["cities1000.txt", "administrativeNames", "boundaries"];
const [cityData, administrativeData, boundaryData] = await Promise.all(
    files.map(name => readFile(join(input, name), "utf8"))
);
const version = createHash("sha256").update(cityData).update(administrativeData).update(boundaryData)
    .digest("hex").slice(0, 16);
const distinctNames = values => [...new Set(values.map(name => name?.trim()).filter(name => name && name !== "-99"))];
const aliases = new Map();
const cities = [];
for (const line of cityData.trimEnd().split(/\r?\n/)) {
    const [id, name, ascii, alternate, lat, lon, feature, type, country, , admin] = line.split("\t");
    if (feature !== "P" || !/^\d+$/.test(id) || !/^[A-Z]{2}$/.test(country) ||
        !Number.isFinite(Number(lat)) || !Number.isFinite(Number(lon))) continue;
    const city = cities.length;
    cities.push([Number(id), country, admin || "", Number(lat), Number(lon), name, type]);
    for (const key of new Set(distinctNames([name, ascii, ...alternate.split(",")]).map(geographyNameKey))) {
        if (key.length < 2 || key.length > 100 || /^\d+$/.test(key)) continue;
        const rows = aliases.get(key) || [];
        rows.push(city);
        aliases.set(key, rows);
    }
}
const keys = [...aliases.keys()].map(key => [key, Buffer.from(key)]).sort((a, b) => Buffer.compare(a[1], b[1]));
const size = keys.length + 1;
const keyOffsets = Buffer.alloc(size * 4);
const rowOffsets = Buffer.alloc(size * 4);
const rows = Buffer.alloc([...aliases.values()].reduce((total, value) => total + value.length, 0) * 4);
const header = Buffer.alloc(24);
header.write(version, 0, 16, "ascii");
header.writeUInt32LE(size, 16);
header.writeUInt32LE(rows.length, 20);
let keyOffset = 0;
let rowOffset = 0;
for (const [index, [key, bytes]] of keys.entries()) {
    keyOffsets.writeUInt32LE(keyOffset, index * 4);
    rowOffsets.writeUInt32LE(rowOffset, index * 4);
    keyOffset += bytes.length;
    for (const city of aliases.get(key)) {
        rows.writeUInt32LE(city, rowOffset);
        rowOffset += 4;
    }
}
keyOffsets.writeUInt32LE(keyOffset, keys.length * 4);
rowOffsets.writeUInt32LE(rowOffset, keys.length * 4);

const divisions = new Map(administrativeData.trimEnd().split(/\r?\n/).map(line => {
    const [code, name, ascii, id] = line.split("\t");
    return [code, [code, Number(id) || null, distinctNames([name, ascii]), null, null]];
}));
const byId = new Map([...divisions.values()].filter(row => row[1]).map(row => [row[1], row]));
const shapes = [];
for (const feature of JSON.parse(boundaryData).features) {
    const p = feature.properties;
    if (!/^[A-Z]{2}$/.test(p.iso_a2) || !feature.geometry) continue;
    const polygons = feature.geometry.type === "Polygon" ? [feature.geometry.coordinates]
        : feature.geometry.type === "MultiPolygon" ? feature.geometry.coordinates : [];
    if (!polygons.length) continue;
    const code = String(p.gn_a1_code || "").startsWith(p.iso_a2 + ".") ? p.gn_a1_code : null;
    const match = divisions.get(code) || byId.get(p.gn_id);
    const existing = match?.[0].startsWith(p.iso_a2 + ".") ? match : null;
    const key = existing?.[0] || p.iso_a2 + ".ne-" + p.adm1_code;
    const names = distinctNames([...(existing?.[2] || []), p.name, p.name_en, p.gn_name,
        ...String(p.name_alt || "").split("|")]);
    const region = existing || [key, p.gn_id > 0 ? p.gn_id : null, [], null, null];
    region[2] = names;
    const bounds = [180, 90, -180, -90];
    const geometry = polygons.map(polygon => polygon.map(ring => ring.map(([lon, lat]) => {
        bounds[0] = Math.min(bounds[0], lon);
        bounds[1] = Math.min(bounds[1], lat);
        bounds[2] = Math.max(bounds[2], lon);
        bounds[3] = Math.max(bounds[3], lat);
        return [Math.round(lon * 10000) / 10000, Math.round(lat * 10000) / 10000];
    })));
    // A single west/east envelope is unsuitable for a division that crosses the date line.
    region[3] = bounds[2] - bounds[0] <= 180 ? bounds.map(value => Number(value.toFixed(4))) : null;
    region[4] = p.adm1_code;
    divisions.set(key, region);
    shapes.push([key, p.adm1_code, geometry]);
}
await mkdir(output, { recursive: true });
await Promise.all([
    writeFile(join(output, "intelligence-geography.json.gz"),
        gzipSync(JSON.stringify({ version, cities, divisions: [...divisions.values()] }), { level: 9 })),
    writeFile(join(output, "intelligence-city-aliases.bin.gz"),
        gzipSync(Buffer.concat([header, keyOffsets, rowOffsets, rows, ...keys.map(([, bytes]) => bytes)]), { level: 9 })),
    writeFile(join(output, "intelligence-admin1-boundaries.json.gz"),
        gzipSync(JSON.stringify({ version, shapes }), { level: 9 })),
]);
console.log(JSON.stringify({ version, cities: cities.length, cityCountries: new Set(cities.map(row => row[1])).size,
    aliases: keys.length, divisions: divisions.size, boundaries: shapes.length }));
