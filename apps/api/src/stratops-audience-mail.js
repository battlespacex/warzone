import { readFileSync } from "node:fs";

const source = new URL("../../../dev/marketing/email-tools/templates/", import.meta.url);
const catalog = JSON.parse(readFileSync(new URL("catalog.json", source), "utf8"));
const layout = readFileSync(new URL("layout.html", source), "utf8");
const commercial = new Set(["briefing", "update", "editorial"]);
const site = "https://stratops.space";
const assets = `${site}/assets/images/email/`;
const contact = `${site}/contact/`;
const escapeHtml = (value) => value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);

export const audienceTemplates = catalog.map(({ id, subject, heading, body, cta, url, hero, category }) => ({
    id, subject, heading, body, cta, url: url.startsWith("https://") ? url : `${site}/about/`, hero, category,
    campaign: commercial.has(id),
}));

export function readAudienceMessage(value) {
    if (!value || !audienceTemplates.some(({ id }) => id === value.template)) return null;
    const content = { template: value.template };
    for (const [field, max, multiline] of [
        ["subject", 150, false], ["heading", 160, false], ["intro", 1500, true],
        ["body", 6000, true], ["cta", 70, false], ["url", 500, false],
    ]) {
        if (typeof value[field] !== "string") return null;
        const text = value[field].normalize("NFC").replace(/\r\n/g, "\n").trim();
        const lineSafe = multiline ? text.replace(/\n/g, "") : text;
        if ((field !== "intro" && !text) || text.length > max || /[\p{Cc}\p{Cf}]/u.test(lineSafe)) return null;
        content[field] = text;
    }
    try {
        const url = new URL(content.url);
        if (url.protocol !== "https:" || url.username || url.password) return null;
        content.url = url.href;
    } catch { return null; }
    if (![0, 1, 2, 3].includes(value.hero)) return null;
    content.hero = value.hero;
    return content;
}

export function isCampaignTemplate(content) {
    return commercial.has(content.template);
}

export function renderAudienceMail(content, { senderIdentity = "", mailingAddress = "", unsubscribeUrl = "", preview = false } = {}) {
    const template = audienceTemplates.find(({ id }) => id === content.template);
    const copy = [content.intro, content.body].filter(Boolean).join("\n\n");
    const footer = unsubscribeUrl
        ? `<p><a style="color:#a3e5eb;" href="${escapeHtml(unsubscribeUrl)}">Unsubscribe</a></p>`
        : (preview ? "<p>Preview only. Recipient links are added at delivery.</p>" : "");
    const details = [senderIdentity, mailingAddress].filter(Boolean);
    const tokens = {
        subject: escapeHtml(content.subject), heading: escapeHtml(content.heading),
        body: escapeHtml(copy).replace(/\n/g, "<br>"), cta_url: escapeHtml(content.url), cta_label: escapeHtml(content.cta),
        category: escapeHtml(template.category), logo_url: `${assets}stratops-full-logo.png`, logo_width: "180",
        hero: content.hero ? `<tr><td><img src="${assets}header-${content.hero}.jpg" alt="" width="640" style="display:block;width:100%;height:auto;border:0;"></td></tr>` : "",
        footer_notice: footer, mailing_block: details.length ? `<p>${details.map(escapeHtml).join("<br>")}</p>` : "",
        year: String(new Date().getUTCFullYear()),
    };
    const html = layout.replace(/\{\{([a-z_]+)\}\}/g, (_whole, key) => tokens[key] ?? "");
    const body = [content.heading, copy, `${content.cta}: ${content.url}`,
        ...(unsubscribeUrl ? [`Unsubscribe: ${unsubscribeUrl}`] : []), "StratOps", ...details, contact].join("\r\n\r\n");
    return { subject: content.subject, html, body };
}
