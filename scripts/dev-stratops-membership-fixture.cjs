"use strict";

const { createHash, randomBytes, scryptSync } = require("node:crypto");
const { pathToFileURL } = require("node:url");

const members = new Map();
const challenges = new Map();
const sessions = new Map();
const salt = randomBytes(16);
const originKey = randomBytes(32).toString("hex");
const hashPassword = password => scryptSync(password, salt, 32).toString("hex");
const cookieName = "__Host-stratops-member";

function respondWithDevelopmentSession(req, res) {
    const cookies = (req.get("Cookie") || "").split(/;\s*/).filter(cookie => cookie.startsWith(cookieName + "="));
    if (cookies.length > 1) return false;
    const digest = token => createHash("sha256").update(token).digest("hex");
    const existing = cookies.length ? sessions.get(digest(cookies[0].slice(cookieName.length + 1))) : null;
    if (existing && !existing.developmentFixture) return false;
    let member = existing;
    if (!member || Date.parse(member.expiresAt) <= Date.now()) {
        if (member) revokeSession(member);
        const token = randomBytes(32).toString("base64url");
        const maxAge = 8 * 60 * 60_000;
        member = { name: "Local Developer", expiresAt: new Date(Date.now() + maxAge).toISOString(),
            session: digest(token), developmentFixture: true };
        sessions.set(member.session, member);
        res.cookie(cookieName, token, { httpOnly: true, secure: true, sameSite: "strict", path: "/", maxAge });
    }
    res.json({ member: { name: member.name, expiresAt: member.expiresAt, developmentFixture: true } });
    return true;
}

function revokeSession(member) {
    sessions.delete(member.session);
    member.session = null;
}

function fixtureRpc(name, args) {
    switch (name) {
        case "stratops_member_request": {
            const { p_email: email, p_purpose: purpose, p_name: displayName, p_digest: digest } = args;
            if (!email.endsWith(".test")) return false;
            let member = members.get(email);
            if (purpose === "verify" && !member) {
                member = { name: displayName };
                members.set(email, member);
            }
            if (!member || Boolean(member.passwordHash) !== (purpose === "recover")) return false;
            challenges.delete(member[purpose]);
            member[purpose] = digest;
            challenges.set(digest, { member, purpose, expires: Date.now() + 30 * 60_000 });
            return true;
        }
        case "stratops_member_redeem": {
            const challenge = challenges.get(args.p_digest);
            if (!challenge || challenge.purpose !== args.p_purpose || challenge.expires <= Date.now()) return false;
            challenges.delete(args.p_digest);
            challenge.member.passwordHash = hashPassword(args.p_password);
            revokeSession(challenge.member);
            return true;
        }
        case "stratops_member_verify_session": {
            const member = challenges.get(args.p_digest)?.member;
            if (!fixtureRpc("stratops_member_redeem", { ...args, p_purpose: "verify" })) return null;
            const expiresAt = new Date(Date.now() + 7 * 86_400_000).toISOString();
            sessions.set(args.p_session, member);
            member.session = args.p_session;
            member.expiresAt = expiresAt;
            return { name: member.name, expiresAt };
        }
        case "stratops_member_login": {
            const member = members.get(args.p_email);
            if (!member?.passwordHash || member.passwordHash !== hashPassword(args.p_password)) return null;
            revokeSession(member);
            sessions.set(args.p_session, member);
            member.session = args.p_session;
            member.expiresAt = new Date(Date.now() + 7 * 86_400_000).toISOString();
            return { name: member.name };
        }
        case "stratops_member_session": {
            const member = sessions.get(args.p_session);
            if (!member || Date.parse(member.expiresAt) <= Date.now()) return null;
            if (args.p_logout) revokeSession(member);
            return { name: member.name, expiresAt: member.expiresAt };
        }
        default:
            throw new Error("Unknown local membership fixture operation");
    }
}

async function createMembershipFixture() {
    const { accountsRouter } = await import(pathToFileURL(require.resolve("../apps/api/src/routes.accounts.js")).href);
    return accountsRouter({
        settings: { enabled: true, originKey, mail: { mailReady: true } },
        getDb: () => ({ rpc: (name, args) => ({ abortSignal: async () => ({ data: fixtureRpc(name, args) }) }) }),
        send: async ({ purpose, token }) => {
            const action = purpose === "verify" ? "verify" : "reset";
            console.info(`[StratOps local fixture] http://localhost:4173/#stratops-account-${action}=${token}`);
        },
    });
}

module.exports = { createMembershipFixture, originKey, respondWithDevelopmentSession };
