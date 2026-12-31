import test from "node:test";
import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { EventEmitter } from "node:events";
import { Writable } from "node:stream";
import express from "express";
import { newsletterRouter, newsletterSettings, newsletterUnsubscribeUrl, sendConfirmation } from "../src/routes.newsletter.js";
import { sendAccountLink } from "../src/routes.accounts.js";
import { audienceTemplates, renderAudienceMail, renderTransactionalMail } from "../src/stratops-audience-mail.js";
import { sendStratOpsMail } from "../src/stratops-mail.js";

const marketing = "https://stratops.space";
const portal = "https://app.stratops.space";

async function serve(t, options) {
    const app = express();
    app.use(newsletterRouter(options));
    const server = app.listen(0, "127.0.0.1");
    t.after(() => server.close());
    await new Promise((resolve, reject) => server.once("listening", resolve).once("error", reject));
    const base = `http://127.0.0.1:${server.address().port}`;
    return (path, body, origin = marketing) => fetch(base + path, {
        headers: { Origin: origin, ...(body ? { "Content-Type": "application/json" } : {}) },
        ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
    });
}

test("signup requires explicit SES authorization, a verified StratOps sender, and STARTTLS on 587", () => {
    const env = {
        SUPABASE_URL: "https://fixture.invalid",
        SUPABASE_SERVICE_ROLE_KEY: "test",
        STRATOPS_NEWSLETTER_TOKEN_KEY: "f".repeat(64),
        STRATOPS_NEWSLETTER_ENABLED: "true",
        STRATOPS_NEWSLETTER_SMTP_URL: "smtp://email-smtp.us-east-1.amazonaws.com:587",
        STRATOPS_NEWSLETTER_FROM: "noreply@stratops.space",
        STRATOPS_NEWSLETTER_MAILING_ADDRESS: "Fixture mailing address",
        STRATOPS_NEWSLETTER_SENDER_IDENTITY: "Fixture sender",
        STRATOPS_NEWSLETTER_SMTP_USER: "test",
        STRATOPS_NEWSLETTER_SMTP_PASSWORD: "test",
    };
    assert.equal(newsletterSettings(env).enabled, false);
    env.STRATOPS_NEWSLETTER_SES_ENABLED = "true";
    assert.equal(newsletterSettings(env).enabled, false);
    env.STRATOPS_NEWSLETTER_SENDER_VERIFIED = "true";
    assert.equal(newsletterSettings(env).enabled, true);
    for (const address of [undefined, "", "123 Main Street, 00000", "[Your mailing address]"]) {
        const settings = newsletterSettings({ ...env, STRATOPS_NEWSLETTER_MAILING_ADDRESS: address });
        assert.equal(settings.enabled, true);
        assert.equal(settings.mailReady, true);
    }
    for (const overrides of [
        { STRATOPS_NEWSLETTER_ENABLED: "false" },
        { STRATOPS_NEWSLETTER_SENDER_IDENTITY: "Other sender <private@example.com>" },
        { STRATOPS_NEWSLETTER_FROM: "other@stratops.space" },
        { STRATOPS_NEWSLETTER_SMTP_URL: "smtps://email-smtp.us-east-1.amazonaws.com:465" },
        { STRATOPS_NEWSLETTER_SMTP_URL: "smtp://email-smtp.us-east-1.amazonaws.com:25" },
        { STRATOPS_NEWSLETTER_SMTP_URL: "smtp://email-smtp.us-east-1.amazonaws.com.invalid:587" },
    ]) assert.equal(newsletterSettings({ ...env, ...overrides }).enabled, false);
});

test("the confirmation uses mandatory verified STARTTLS and only the StratOps public sender", async () => {
    const settings = {
        smtp: "smtp://email-smtp.us-east-1.amazonaws.com:587",
        username: "fixture-smtp-user", password: "fixture-smtp-password",
        senderIdentity: "Fixture legal identity", mailingAddress: "Fixture mailing address",
        secret: Buffer.alloc(32, 7),
    };
    const email = "subscriber@example.com";
    let message = "";
    await sendConfirmation(settings, {
        email, id: "6cfb7b5d-a17d-41ec-8702-3ab3d0f853e7", confirmation: "fixture-confirmation",
    }, (_binary, args, options) => {
        assert.equal(args[args.indexOf("--url") + 1], settings.smtp);
        assert.equal(args[args.indexOf("--proto") + 1], "=smtp");
        assert.equal(args[args.indexOf("--mail-from") + 1], "noreply@stratops.space");
        assert.ok(args.includes("--ssl-reqd"));
        assert.ok(args.includes("--tlsv1.2"));
        assert.ok(!args.includes("--insecure"));
        assert.doesNotMatch(args.join(" "), /fixture-smtp|subscriber@example/);
        assert.equal(options.env.STRATOPS_MAIL_AUTH, `${settings.username}:${settings.password}`);
        assert.deepEqual(options.stdio, ["pipe", "ignore", "ignore"]);
        const process = new EventEmitter();
        process.stdin = new Writable({ write(chunk, _encoding, done) { message += chunk.toString(); done(); } });
        process.stdin.on("finish", () => process.emit("close", 0));
        return process;
    });
    const { headers, body, html } = decodeAlternative(message);
    assert.match(headers, /^From: StratOps <noreply@stratops\.space>\r?$/m);
    assert.doesNotMatch(headers, /^Reply-To:/im);
    assert.doesNotMatch(html + body, /Fixture legal identity|Fixture mailing address/);
    assert.match(body, /© \d{4} StratOps/);
    assert.match(body, /Please do not reply to this automated email\./);
    const cancel = newsletterUnsubscribeUrl("6cfb7b5d-a17d-41ec-8702-3ab3d0f853e7", settings.secret);
    for (const content of [body, html]) {
        assert.ok(content.includes(`${marketing}/about/#newsletter-confirm=fixture-confirmation`));
        assert.ok(content.includes(cancel));
    }
    assert.match(html, /Unsubscribe or cancel request/);
    assertBranded(html);
    assert.doesNotMatch(message + body, /fixture-smtp|@battlespacex\./);
});

function decodeAlternative(message) {
    const boundary = message.match(/multipart\/alternative; boundary="([^"]+)"/)[1];
    const [headers, plain, rich, close] = message.split(`--${boundary}`);
    assert.match(plain, /Content-Type: text\/plain; charset=UTF-8/);
    assert.match(rich, /Content-Type: text\/html; charset=UTF-8/);
    assert.equal(close.trim(), "--");
    const decode = part => Buffer.from(part.split("\r\n\r\n")[1].trim(), "base64").toString("utf8");
    return { headers, body: decode(plain), html: decode(rich) };
}

function assertBranded(html) {
    assert.match(html, /<table role="presentation"/);
    assert.match(html, /\[if mso\]/);
    assert.match(html, /name="color-scheme" content="dark"/);
    assert.match(html, /name="supported-color-schemes" content="dark"/);
    assert.match(html, /@media \(prefers-color-scheme: dark\)/);
    assert.match(html, /\[data-ogsb\] \.email-panel/);
    assert.match(html, /\[data-ogsc\] \.email-link/);
    assert.match(html, /u \+ \.email-canvas \.gmail-difference/);
    assert.match(html, /bgcolor="#0a1117"/);
    assert.match(html, /bgcolor="#101a22"/);
    assert.match(html, /bgcolor="#78d5df"/);
    assert.match(html, /stratops-full-logo\.png" alt="StratOps"[^>]+background-image:linear-gradient\(#101a22,#101a22\)/);
    assert.match(html, /<h1 class="email-heading"\s+style="[^"]*color:#ffffff;/);
    assert.match(html, /<a class="email-button-link"/);
    assert.doesNotMatch(html, /\{\{\w+\}\}/);
}

const previewNotice = '<p class="email-copy" style="color:#dbe5eb;">Preview only. Recipient links are added at delivery.</p>';

async function capture(send) {
    let message;
    await send(() => {
        const child = new EventEmitter();
        child.stdin = new Writable({ write(chunk, _encoding, done) { message = chunk.toString(); done(); } });
        child.stdin.on("finish", () => child.emit("close", 0));
        return child;
    });
    return decodeAlternative(message);
}

test("verification and reset MIME use the same address-free layout as their Composer previews", async () => {
    const settings = { senderIdentity: "Fixture sender", mailingAddress: "Fixture mailing address" };
    for (const purpose of ["verify", "reset"]) {
        const token = purpose === "verify" ? "v".repeat(43) : "r".repeat(43);
        const url = `${marketing}/#stratops-account-${purpose}=${token}`;
        const email = `${purpose}@example.test`;
        const { headers, body, html } = await capture(mailer => sendAccountLink(settings, { email, purpose, token }, mailer));
        assert.ok(headers.includes(`To: <${email}>`));
        assertBranded(html);
        assert.ok(html.includes(`href="${url}"`) && body.includes(url));
        assert.match(body, /30 minutes and can be used once/);
        assert.doesNotMatch(html + body, /Fixture sender|Fixture mailing address|newsletter-unsubscribe/);
        const template = audienceTemplates.find(({ id }) => id === `account-${purpose}`);
        const preview = renderAudienceMail({ ...template, template: template.id }, { ...settings, preview: true });
        assertBranded(preview.html);
        assert.equal(html.replace(` href="${url}"`, ""), preview.html.replace(previewNotice, ""));
        assert.doesNotMatch(preview.body + preview.html, /#stratops-account-|href="https:\/\/stratops\.space\/about\/"/);
    }
});

const mailingDetails = { senderIdentity: "Fixture legal identity", mailingAddress: "Fixture mailing address" };

test("administrator-initiated confirmation retains validated mailing details", async () => {
    const settings = { ...mailingDetails, secret: Buffer.alloc(32) };
    const recipient = { email: "reader@example.test", confirmation: "c".repeat(43),
        id: "6cfb7b5d-a17d-41ec-8702-3ab3d0f853e7" };
    const policy = { requireMailingAddress: true };
    const { body, html } = await capture(mailer => sendConfirmation(settings, recipient, mailer, policy));
    for (const version of [body, html]) {
        assert.ok(version.includes(mailingDetails.mailingAddress));
        assert.ok(version.includes(newsletterUnsubscribeUrl(recipient.id, settings.secret)));
    }
    assert.throws(() => sendConfirmation({ ...settings, mailingAddress: "" }, recipient,
        () => assert.fail("SMTP must not start without the required address"), policy), /required sender mailing details/);
});

test("campaign MIME requires sender details and keeps its recipient-specific unsubscribe URL", async () => {
    for (const template of audienceTemplates.filter(({ campaign }) => campaign)) {
        const unsubscribeUrl = newsletterUnsubscribeUrl("6cfb7b5d-a17d-41ec-8702-3ab3d0f853e7", Buffer.alloc(32));
        const content = { ...template, template: template.id };
        assert.throws(() => renderAudienceMail(content, { unsubscribeUrl }), /required sender mailing details/);
        const invalid = { ...mailingDetails, mailingAddress: "123 Main Street, 00000", unsubscribeUrl };
        assert.throws(() => renderAudienceMail(content, invalid), /required sender mailing details/);
        const preview = renderAudienceMail(content, { ...invalid, preview: true }).html;
        assertBranded(preview);
        assert.doesNotMatch(preview, /123 Main Street/);
        const payload = renderAudienceMail(content, { ...mailingDetails, unsubscribeUrl });
        const { body, html } = await capture(mailer => sendStratOpsMail({}, { ...payload, email: "reader@example.test" }, mailer));
        assertBranded(html);
        assert.equal(html, payload.html);
        assert.equal(body, payload.body);
        assert.ok(html.includes(mailingDetails.mailingAddress) && body.includes(mailingDetails.mailingAddress));
        assert.ok(html.includes(`href="${unsubscribeUrl}"`) && body.includes(unsubscribeUrl));
        assert.ok(html.includes(`href="${template.url}"`) && body.includes(template.url));
    }
});

test("subscription receipt templates share the named layouts and keep their distinct footers", async () => {
    const unsubscribeUrl = newsletterUnsubscribeUrl("6cfb7b5d-a17d-41ec-8702-3ab3d0f853e7", Buffer.alloc(32));
    for (const id of ["subscribed", "unsubscribe"]) {
        const links = id === "subscribed" ? { unsubscribeUrl } : {};
        const { body, html } = await capture(mailer => sendStratOpsMail({}, {
            email: "reader@example.test", ...renderTransactionalMail(id, mailingDetails, links),
        }, mailer));
        assertBranded(html);
        assert.match(html, /width="220"/);
        const definition = audienceTemplates.find(template => template.id === id);
        const preview = renderAudienceMail({ ...definition, template: id }, { ...mailingDetails, preview: true }).html;
        assertBranded(preview);
        if (id === "subscribed") {
            assert.match(html, /You requested StratOps email updates/);
            assert.ok(html.includes(unsubscribeUrl) && body.includes(unsubscribeUrl));
            assert.ok(!preview.includes(unsubscribeUrl));
        } else {
            assert.match(html, /Your subscription is cancelled\./);
            assert.equal(preview.replace(previewNotice, ""), html);
        }
    }
});

test("disabled signup is explicit and avoids database access", async (t) => {
    const settings = newsletterSettings({});
    const request = await serve(t, { settings, getDb: () => assert.fail("disabled signup accessed storage") });
    const status = await request("/availability");
    assert.deepEqual(await status.json(), { available: false });
    assert.equal(status.headers.get("access-control-allow-origin"), marketing);
    assert.equal(status.headers.get("cache-control"), "no-store");
    assert.equal((await request("/subscribe", {})).status, 503);
    const denied = await request("/availability", null, "https://battlespacex.com");
    assert.equal(denied.status, 403);
    assert.equal(denied.headers.get("access-control-allow-origin"), null);
});

test("both sites share a normalized consent record and duplicate requests receive the same answer", async (t) => {
    const queries = [];
    const deliveries = [];
    const settings = { enabled: true, secret: Buffer.alloc(32, 7) };
    const id = "6cfb7b5d-a17d-41ec-8702-3ab3d0f853e7";
    const request = await serve(t, {
        settings,
        getDb: () => ({
            rpc(name, args) {
                queries.push({ name, args });
                return { abortSignal: async () => ({ data: queries.length === 1 ? id : null }) };
            },
        }),
        send: async (payload) => { deliveries.push(payload); },
    });
    const signup = { email: "  MEMBER@EXAMPLE.COM ", consent: true, website: "" };
    assert.equal((await request("/subscribe", { ...signup, consent: false })).status, 400);
    assert.equal((await request("/subscribe", { ...signup, email: "not-an-email" })).status, 400);
    assert.equal((await request("/subscribe", { ...signup, website: "bot" })).status, 202);
    assert.equal(queries.length, 0);
    const first = await request("/subscribe", signup, portal);
    const duplicate = await request("/subscribe", signup);
    assert.equal(first.status, 202);
    assert.equal(duplicate.status, 202);
    assert.equal(await first.text(), await duplicate.text());
    assert.deepEqual(queries.map(({ args }) => [args.p_email, args.p_source]), [
        ["member@example.com", "app"], ["member@example.com", "marketing"],
    ]);
    assert.equal(deliveries.length, 1);
    assert.equal(queries[0].args.p_digest, createHash("sha256").update(deliveries[0].confirmation).digest("hex"));
    assert.notEqual(queries[0].args.p_digest, deliveries[0].confirmation);
});

test("confirmation and unsubscribe use different tokens and require a POST", async (t) => {
    const secret = Buffer.alloc(32, 7);
    const queries = [];
    const request = await serve(t, {
        settings: { enabled: false, secret },
        getDb: () => ({
            rpc(name, args) {
                queries.push({ name, args });
                return { abortSignal: async () => ({ data: true }) };
            },
        }),
    });
    const id = "6cfb7b5d-a17d-41ec-8702-3ab3d0f853e7";
    const signature = createHmac("sha256", secret).update(`stratops-newsletter:unsubscribe:${id}`).digest("base64url");
    const unsubscribe = `${id}.${signature}`;
    const confirm = Buffer.alloc(32, 6).toString("base64url");
    assert.equal((await request("/unsubscribe")).status, 404);
    assert.equal((await request("/confirm", { token: unsubscribe })).status, 400);
    assert.equal((await request("/unsubscribe", { token: confirm })).status, 400);
    assert.equal(queries.length, 0);
    assert.equal((await request("/confirm", { token: confirm })).status, 204);
    assert.equal((await request("/unsubscribe", { token: unsubscribe })).status, 204);
    assert.deepEqual(queries.map(({ args }) => args), [
        { p_action: "confirm", p_value: createHash("sha256").update(confirm).digest("hex") },
        { p_action: "unsubscribe", p_value: id },
    ]);
});

test("oversized input and repeated anonymous traffic are bounded before storage", async (t) => {
    const request = await serve(t, { settings: { enabled: true }, getDb: () => assert.fail("unexpected storage access") });
    assert.equal((await request("/subscribe", { email: "x".repeat(3000) })).status, 413);
    for (let index = 0; index < 8; index++) assert.equal((await request("/availability")).status, 200);
    assert.equal((await request("/availability")).status, 429);
    assert.equal((await request("/unsubscribe", { token: "invalid" })).status, 503);
});
