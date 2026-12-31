import { TextReader, Uint8ArrayReader, Uint8ArrayWriter, ZipReader, ZipWriter } from "@zip.js/zip.js";
import sax from "sax";
import { SOURCE_LIMIT, SOURCE_SCHEMA } from "../../shared/managed-source-registry.js";

export const WORKBOOK_LIMIT = 2 * 1024 * 1024;
export const sourceFields = [
    ["id", "Source ID"], ["publisher", "Publisher Name", true], ["name", "Source Name", true],
    ["family", "Source Family", true], ["endpoint", "Source URL", true], ["type", "Source Type", true],
    ["job", "Collection Pipeline", true], ["category", "Category", true], ["region", "Region", true],
    ["country", "Country", true], ["language", "Language", true], ["enabled", "Enabled", true],
    ["contextOnly", "Context Only"], ["mapEligible", "Map Eligibility"], ["official", "Official Source"],
    ["permission", "Permission Status"], ["reuseDocumentation", "Permission Documentation URL", true],
    ["attributionRequirements", "Attribution Requirements", true], ["validationStatus", "Validation Status"],
    ["disabledReason", "Disabled Reason"], ["interval", "Collection Interval"],
    ["lastSuccessAt", "Last Successful Collection"], ["latestPublication", "Last Publication"],
    ["fetched", "Reports Fetched"], ["reports24h", "Reports Retained (24h)"], ["reports72h", "Reports Retained (72h)"],
    ["availability", "Health Status"], ["lastFailure", "Last Error"], ["origin", "Configuration Origin"],
    ["notes", "Notes", true], ["articlePath", "Article Path Pattern", true], ["productivity", "Productivity"],
    ["freshness", "Freshness"], ["collectionMetrics", "Latest Collection Metrics"], ["editable", "Editable Configuration"],
];

const spreadsheet = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const officeRels = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const packageRels = "http://schemas.openxmlformats.org/package/2006/relationships";
const typesNs = "http://schemas.openxmlformats.org/package/2006/content-types";
const sheetNames = ["Sources", "Regional Coverage", "Summary", "Instructions"];
const namespace = (tag) => tag.toLowerCase().split(":").at(-1);
const xml = value => String(value ?? "").replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "")
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const documentXml = value => '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + value;
const colName = (index) => (index >= 26 ? colName(Math.floor(index / 26) - 1) : "") + String.fromCharCode(65 + index % 26);
const colIndex = (name) => [...name].reduce((value, char) => value * 26 + char.charCodeAt(0) - 64, 0) - 1;

function worksheet(rows, editable) {
    const columns = rows[0].map((header, index) =>
        `<col min="${index + 1}" max="${index + 1}" width="${Math.max(18, Math.min(42, String(header).length + 3))}" customWidth="1"/>`).join("");
    const cells = rows.map((row, r) => `<row r="${r + 1}">${row.map((value, c) => {
        const ref = colName(c) + (r + 1);
        if (typeof value === "number" && Number.isFinite(value)) return `<c r="${ref}"><v>${value}</v></c>`;
        if (typeof value === "boolean") return `<c r="${ref}" t="b"><v>${Number(value)}</v></c>`;
        return `<c r="${ref}"${r === 0 ? ` s="${editable?.[c] ? 2 : 1}"` : ""} t="inlineStr"><is><t xml:space="preserve">${xml(value)}</t></is></c>`;
    }).join("")}</row>`).join("");
    return documentXml(`<worksheet xmlns="${spreadsheet}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${columns}</cols><sheetData>${cells}</sheetData><autoFilter ref="A1:${colName(rows[0].length - 1)}${rows.length}"/></worksheet>`);
}

export async function writeSourceWorkbook(inventory, { template = false } = {}) {
    const rows = template ? [] : inventory.sources;
    const regions = [["Region", "Configured", "Enabled", "Disabled", "Healthy", "Productive"]];
    const byRegion = new Map();
    const byPipeline = new Map();
    for (const row of rows) {
        const region = row.region || "Unspecified";
        const stats = byRegion.get(region) || [region, 0, 0, 0, 0, 0];
        stats[1]++;
        stats[row.enabled ? 2 : 3]++;
        if (row.availability === "healthy") stats[4]++;
        if (row.productivity === "productive") stats[5]++;
        byRegion.set(region, stats);
        byPipeline.set(row.job, (byPipeline.get(row.job) || 0) + 1);
    }
    regions.push(...[...byRegion.values()].sort((a, b) => a[0].localeCompare(b[0])));
    const summary = [["Metric", "Value"], ["Schema version", SOURCE_SCHEMA], ["Exported UTC", inventory.asOf],
        ["Registry revision", inventory.revision], ["Configured", rows.length], ["Enabled", rows.filter(row => row.enabled).length],
        ["Disabled", rows.filter(row => !row.enabled).length], ["Healthy", rows.filter(row => row.availability === "healthy").length],
        ["Productive", rows.filter(row => row.productivity === "productive").length],
        ...[...byPipeline].map(([job, total]) => [`Pipeline ${job}`, total])];
    const instructions = [["Field or step", "Guidance"],
        ["Add", "Insert a Sources row. Leave Source ID blank. Supply a publisher, name, public URL and type."],
        ["Edit", "Keep Source ID and Collection Pipeline on existing rows. Blue headers identify editable configuration."],
        ["Adapters", "New public RSS and Atom feeds use the conflict context-only adapter. Other candidates are retained disabled."],
        ["Enabled", "Use TRUE or FALSE. Activation needs a permitted configuration and a successful current test."],
        ["Permissions", "Permission Status is read-only. Record authorization in the dashboard, with evidence and attribution requirements."],
        ["Article Path Pattern", "For contextual collection, enter a reviewed publisher path, such as /news/:year/:month/:slug."],
        ["Read-only fields", "System health, history, attribution flags and credentials are managed outside the workbook."],
        ["Import", "Upload .xlsx, inspect the preview, test eligible rows and confirm selected changes. Missing rows remain in the registry."],
        ["Workbook security", "Use literal values. Formulas, macros and external workbook links are rejected."]];
    const sheets = [
        [sourceFields.map(([, header]) => header), ...rows.map(row => sourceFields.map(([field]) => row[field]))],
        regions, summary, instructions,
    ];
    const names = sheetNames.map((name, i) => `<sheet name="${name}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("");
    const links = sheetNames.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${officeRels}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("");
    const style = `<styleSheet xmlns="${spreadsheet}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF334155"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FF155E98"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFill="1" applyFont="1"/><xf numFmtId="0" fontId="1" fillId="3" borderId="0" xfId="0" applyFill="1" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
    const main = "application/vnd.openxmlformats-officedocument.spreadsheetml";
    const parts = {
        "[Content_Types].xml": `<Types xmlns="${typesNs}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${main}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${main}.styles+xml"/>${sheetNames.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${main}.worksheet+xml"/>`).join("")}</Types>`,
        "_rels/.rels": `<Relationships xmlns="${packageRels}"><Relationship Id="rId1" Type="${officeRels}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
        "xl/workbook.xml": `<workbook xmlns="${spreadsheet}" xmlns:r="${officeRels}"><sheets>${names}</sheets></workbook>`,
        "xl/_rels/workbook.xml.rels": `<Relationships xmlns="${packageRels}">${links}<Relationship Id="rId5" Type="${officeRels}/styles" Target="styles.xml"/></Relationships>`,
        "xl/styles.xml": style,
    };
    const zip = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false });
    for (const [path, value] of Object.entries(parts)) await zip.add(path, new TextReader(documentXml(value)));
    for (const [i, data] of sheets.entries()) {
        await zip.add(`xl/worksheets/sheet${i + 1}.xml`, new TextReader(worksheet(data, i === 0 && sourceFields.map(field => field[2]))));
    }
    return Buffer.from(await zip.close());
}

function scanXml(text, hooks = {}) {
    const parser = sax.parser(true);
    let depth = 0;
    let definedName = null;
    parser.ondoctype = () => { throw new Error("Workbook XML declarations are not permitted"); };
    parser.onopentag = ({ name, attributes }) => {
        const tag = namespace(name);
        if (++depth > 40 || ["f", "formula", "formula1", "formula2", "externalreference", "oleobject", "ddelink"].includes(tag) ||
            (tag === "relationship" && (String(attributes.TargetMode).toLowerCase() === "external" ||
                /^(?:[a-z]+:|\/\/)/i.test(attributes.Target || ""))) ||
            (tag === "definedname" && !/^_xlnm\._FilterDatabase$/i.test(attributes.name || ""))) {
            throw new Error("Workbook contains a formula, external link or unsupported XML");
        }
        if (tag === "definedname") definedName = "";
        hooks.open?.(tag, attributes);
    };
    parser.onclosetag = (name) => {
        const tag = namespace(name);
        if (tag === "definedname") {
            if (!/^(?:'[\w ]+'|[\w ]+)!\$[A-Z]{1,3}\$\d+:\$[A-Z]{1,3}\$\d+$/.test(definedName || "")) {
                throw new Error("Workbook contains an unsupported defined name");
            }
            definedName = null;
        }
        hooks.close?.(tag);
        depth--;
    };
    parser.ontext = parser.oncdata = (text) => {
        if (definedName !== null) definedName += text;
        hooks.text?.(text);
    };
    parser.write(text).close();
}

async function readParts(bytes) {
    if (bytes.length > WORKBOOK_LIMIT || bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new Error("Upload a valid .xlsx workbook up to 2 MiB");
    const zip = new ZipReader(new Uint8ArrayReader(bytes), { useWebWorkers: false });
    const parts = new Map();
    let total = 0;
    try {
        const entries = await zip.getEntries();
        if (entries.length > 80) throw new Error("Workbook has too many parts");
        for (const entry of entries) {
            const { filename, uncompressedSize } = entry;
            if (entry.directory) continue;
            if (entry.encrypted || parts.has(filename) || !/^(?:[\w.\[\]-]+\/)*(?:[\w.\[\]-]+\.xml|[\w.\[\]-]*\.rels)$/.test(filename) ||
                filename.split("/").some(part => part === ".." || part === ".") ||
                /(?:externalLinks|macrosheets|embeddings|activeX|vbaProject|connections)/i.test(filename) ||
                uncompressedSize > 8 * 1024 * 1024 || total + uncompressedSize > 12 * 1024 * 1024) {
                throw new Error("Workbook has an unsafe or oversized part");
            }
            const chunks = [];
            let size = 0;
            await entry.getData(new WritableStream({
                write(chunk) {
                    size += chunk.byteLength;
                    if (size > uncompressedSize || total + size > 12 * 1024 * 1024) throw new Error("Workbook exceeds its expansion limit");
                    chunks.push(Buffer.from(chunk));
                },
            }), { checkSignature: true, checkOverlappingEntry: true, useWebWorkers: false });
            total += size;
            const content = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
            scanXml(content);
            parts.set(filename, content);
        }
        return parts;
    } finally { await zip.close(); }
}

export async function readSourceWorkbook(bytes) {
    const parts = await readParts(bytes);
    const workbook = parts.get("xl/workbook.xml");
    const relationships = parts.get("xl/_rels/workbook.xml.rels");
    const types = parts.get("[Content_Types].xml");
    if (!workbook || !relationships || !types?.includes("spreadsheetml.sheet.main+xml")) throw new Error("Workbook structure is invalid");
    let sourcesId;
    scanXml(workbook, { open(tag, a) { if (tag === "sheet" && a.name === "Sources") sourcesId = a["r:id"]; } });
    let target;
    scanXml(relationships, { open(tag, a) {
        if (tag === "relationship" && sourcesId && a.Id === sourcesId && a.Type.endsWith("/worksheet")) target = a.Target;
    } });
    const sourceSheet = /^\/?(?:xl\/)?worksheets\/[\w-]+\.xml$/.test(target || "") ?
        parts.get("xl/" + target.replace(/^\/?(?:xl\/)?/, "")) : null;
    if (!sourceSheet) throw new Error("The Sources worksheet is missing");
    const shared = [];
    let content = "";
    let inText = false;
    if (parts.has("xl/sharedStrings.xml")) scanXml(parts.get("xl/sharedStrings.xml"), {
        open(tag) { if (tag === "si") content = ""; if (tag === "t") inText = true; },
        text(value) { if (inText) content += value; },
        close(tag) {
            if (tag === "t") inText = false;
            if (tag === "si") {
                if (shared.length > 100_000 || content.length > 8192) throw new Error("Workbook text limit exceeded");
                shared.push(content);
            }
        },
    });
    const rows = [];
    let row;
    let line = 0;
    let cell;
    scanXml(sourceSheet, {
        open(tag, a) {
            if (tag === "row") {
                row = [];
                const next = Number(a.r || line + 1);
                if (!Number.isSafeInteger(next) || next <= line || next > 1_048_576) throw new Error("Invalid worksheet row number");
                line = next;
                row.rowNumber = line;
            }
            if (tag === "c") {
                const ref = String(a.r || "").match(/^([A-Z]{1,3})[1-9][0-9]*$/);
                if (!row || !ref || colIndex(ref[1]) >= 80) throw new Error("Invalid worksheet cell");
                cell = { column: colIndex(ref[1]), type: a.t, text: "" };
            }
            if ((tag === "t" || tag === "v") && cell) inText = true;
        },
        text(value) { if (cell && inText) cell.text += value; },
        close(tag) {
            if (tag === "v" || tag === "t") inText = false;
            if (tag === "c") {
                if (cell.text.length > 8192 || row[cell.column] !== undefined) throw new Error("Invalid worksheet value");
                if (cell.type === "s" && (!/^\d+$/.test(cell.text) || shared[Number(cell.text)] === undefined)) throw new Error("Invalid workbook string");
                row[cell.column] = cell.type === "s" ? shared[Number(cell.text)] : cell.type === "b" ? cell.text === "1" : cell.text;
                cell = null;
            }
            if (tag === "row" && row.some(value => value !== "" && value != null)) {
                if (rows.length >= SOURCE_LIMIT + 1) throw new Error("Workbook row limit exceeded");
                rows.push(row);
            }
        },
    });
    return sourceInputs(rows);
}

function sourceInputs(rows) {
    const fields = new Map(sourceFields.map(([key, header, editable]) => [header, editable || key === "id" ? key : null]));
    const header = rows.shift();
    if (!header || !header.includes("Source ID") || !header.includes("Source URL") || !header.includes("Publisher Name") ||
        new Set(header.filter(Boolean)).size !== header.filter(Boolean).length) throw new Error("Use the StratOps Sources worksheet headers");
    const columns = header.map(value => fields.get(value));
    return rows.map(row => ({ rowNumber: row.rowNumber,
        ...Object.fromEntries(columns.flatMap((field, i) => field && row[i] !== undefined ? [[field, row[i]]] : [])) }));
}

export function readSourceCsv(bytes) {
    if (bytes.length > WORKBOOK_LIMIT) throw new Error("CSV exceeds the upload limit");
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const rows = [];
    let row = [];
    let value = "";
    let quoted = false;
    let closed = false;
    let line = 1;
    let startLine = 1;
    for (let i = 0; i <= text.length; i++) {
        const ch = text[i] ?? "\n";
        if (quoted) {
            if (ch === '"' && text[i + 1] === '"') { value += '"'; i++; }
            else if (ch === '"') { quoted = false; closed = true; }
            else { value += ch; if (ch === "\n") line++; }
        } else if (ch === '"' && !value && !closed) {
            quoted = true;
        } else if ([",", "\n", "\r"].includes(ch)) {
            if (/^\s*[=+@-]/.test(value) || value.length > 8192) throw new Error("CSV contains an unsafe value");
            row.push(value);
            value = "";
            closed = false;
            if (row.length > 80) throw new Error("CSV has too many columns");
            if (ch === ",") continue;
            if (ch === "\r" && text[i + 1] === "\n") i++;
            if (row.some(Boolean)) {
                row.rowNumber = startLine;
                rows.push(row);
                if (rows.length > SOURCE_LIMIT + 1) throw new Error("CSV row limit exceeded");
            }
            startLine = ++line;
            row = [];
        } else {
            if (closed || ch === '"') throw new Error("Invalid CSV quoting");
            value += ch;
        }
    }
    if (quoted) throw new Error("Unclosed CSV column");
    return sourceInputs(rows);
}
