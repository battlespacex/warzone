import test from "node:test";
import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { EventEmitter } from "node:events";
import { Writable } from "node:stream";
import express from "express";
import { newsletterRouter, newsletterSettings, sendConfirmation } from "../src/routes.newsletter.js";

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
    for (const overrides of [
        { STRATOPS_NEWSLETTER_ENABLED: "false" },
        { STRATOPS_NEWSLETTER_MAILING_ADDRESS: "" },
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
    const [headers, payload] = message.split("\r\n\r\n");
    const body = Buffer.from(payload, "base64").toString("utf8");
    assert.match(headers, /^From: StratOps <noreply@stratops\.space>\r?$/m);
    assert.doesNotMatch(headers, /^Reply-To:/im);
    assert.match(body, /Fixture legal identity\r\nFixture mailing address\r\nContact StratOps: https:\/\/stratops\.space\/contact\//);
    assert.match(body, /#newsletter-confirm=fixture-confirmation/);
    assert.match(body, /#newsletter-unsubscribe=/);
    assert.doesNotMatch(message + body, /fixture-smtp|@battlespacex\./);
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
