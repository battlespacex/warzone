import { readFileSync } from "node:fs";

const source = new URL("../../../dev/marketing/email-tools/templates/", import.meta.url);
const catalog = JSON.parse(readFileSync(new URL("catalog.json", source), "utf8"));
const layout = readFileSync(new URL("layout.html", source), "utf8");
const templates = new Map(catalog.map(({ id, ...definition }) => {
    const [message, footer = ""] = readFileSync(new URL(`${id}.html`, source), "utf8").split(/\r?\n<!-- footer -->\r?\n/);
    return [id, { ...definition, message: message.trim(), footer: footer.trim() }];
}));
const site = "https://stratops.space";
const assets = `${site}/assets/images/email/`;
const contact = `${site}/contact/`;
const escapeHtml = (value) => value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);

export function validSenderDetail(value, maxLength) {
    if (!value || value.length > maxLength || /[@\p{Cc}]|\{\{|\[[^\]]*\]/u.test(value)) return false;
    const words = value.replace(/[_-]+/g, " ");
    return !/\b(?:placeholder|replace (?:me|with)|todo|your (?:business |physical |mailing )?address|address line [12]|address (?:on file|pending|to be supplied)|123 (?:main|example|sample|test)|example address|00000)\b|^(?:n\/?a|none|tbd|test|unknown)$/i.test(words);
}

export function hasMailingDetails({ senderIdentity, mailingAddress } = {}) {
    return validSenderDetail(senderIdentity, 160) && validSenderDetail(mailingAddress, 400);
}

export const audienceTemplates = catalog.map(({ id, subject, heading, body, cta, url, hero, category, campaign }) => ({
    id, subject, heading, body, cta, url: url.startsWith("https://") ? url : `${site}/about/`, hero, category,
    campaign: campaign === true,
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
    return templates.get(content.template)?.campaign === true;
}

export function requiresMailingAddress(content) {
    return templates.get(content.template)?.addressOptional !== true;
}

function fillTemplate(markup, tokens) {
    return markup.replace(/\{\{#([a-z_]+)\}\}([\s\S]*?)\{\{\/\1\}\}/g,
        (_match, key, section) => tokens[key] ? section : "")
        .replace(/\{\{([a-z_]+)\}\}/g, (_match, key) => tokens[key] ?? "");
}

export function renderAudienceMail(content, { senderIdentity = "", mailingAddress = "", unsubscribeUrl = "", preview = false, recipientUrl = "", requireMailingAddress = false } = {}) {
    const template = templates.get(content.template);
    const needsRecipientLink = template.url.startsWith("{{");
    if (needsRecipientLink && !preview && !recipientUrl) throw new Error("Missing recipient link");
    const ctaUrl = needsRecipientLink ? recipientUrl : content.url;
    const copy = [content.intro, content.body].filter(Boolean).join("\n\n");
    const includeMailingDetails = requireMailingAddress || requiresMailingAddress(content);
    const validMailingDetails = hasMailingDetails({ senderIdentity, mailingAddress });
    if (includeMailingDetails && !preview && !validMailingDetails) throw new Error("Missing required sender mailing details");
    const details = includeMailingDetails && validMailingDetails ? [senderIdentity, mailingAddress] : [];
    const tokens = {
        subject: escapeHtml(content.subject), heading: escapeHtml(content.heading),
        body: escapeHtml(copy).replace(/\n/g, "<br>"), cta_href: ctaUrl ? ` href="${escapeHtml(ctaUrl)}"` : "", cta_label: escapeHtml(content.cta),
        category: escapeHtml(template.category), logo_url: `${assets}stratops-full-logo.png`, logo_width: template.logoWidth ?? 220,
        hero: content.hero, hero_url: `${assets}header-${content.hero}.jpg`,
        unsubscribe: Boolean(unsubscribeUrl), unsubscribe_url: escapeHtml(unsubscribeUrl),
        preview: preview && !unsubscribeUrl, mailing: details.length, sender_details: details.map(escapeHtml).join("<br>"),
        year: String(new Date().getUTCFullYear()),
    };
    const html = fillTemplate(layout, { ...tokens, message: fillTemplate(template.message, tokens), footer: fillTemplate(template.footer, tokens) });
    const body = [content.heading, copy, ...(ctaUrl ? [`${content.cta}: ${ctaUrl}`] : []),
        ...(unsubscribeUrl ? [`Unsubscribe: ${unsubscribeUrl}`] : []), `© ${tokens.year} StratOps`,
        `Website: ${site}/\r\nContact: ${contact}\r\nPrivacy: ${site}/about/#audience-privacy`,
        ...details, "Please do not reply to this automated email."].join("\r\n\r\n");
    return { subject: content.subject, html, body };
}

export function renderTransactionalMail(templateId, settings, { recipientUrl, unsubscribeUrl } = {}) {
    const template = audienceTemplates.find(({ id }) => id === templateId);
    return renderAudienceMail({ ...template, template: templateId }, { ...settings, recipientUrl, unsubscribeUrl });
}
