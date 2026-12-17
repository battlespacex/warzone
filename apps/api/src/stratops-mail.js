import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";

export const stratopsSender = "noreply@stratops.space";

function encodeBody(body) {
    return Buffer.from(body, "utf8").toString("base64").match(/.{1,76}/g) || [];
}

export function sendStratOpsMail(settings, { email, subject, body, html }, startMailer = spawn) {
    const boundary = html ? `stratops-${randomBytes(18).toString("hex")}` : null;
    const textPart = ["Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "", ...encodeBody(body)];
    const content = boundary ? [
        `Content-Type: multipart/alternative; boundary="${boundary}"`, "", `--${boundary}`, ...textPart,
        `--${boundary}`, "Content-Type: text/html; charset=UTF-8", "Content-Transfer-Encoding: base64", "",
        ...encodeBody(html), `--${boundary}--`,
    ] : textPart;
    // Encode non-ASCII subjects in bounded RFC 2047 words without accepting header line breaks.
    if (/[\r\n\u0000]/.test(subject) || /[\r\n\u0000<>]/.test(email)) return Promise.reject(new Error("Invalid mail header"));
    const headerSubject = /^[\x20-\x7e]*$/.test(subject) ? subject : Array.from(Buffer.from(subject))
        .reduce((parts, byte) => {
            if (!parts.length || (parts.at(-1).length >= 42 && (byte & 0xc0) !== 0x80)) parts.push([]);
            parts.at(-1).push(byte);
            return parts;
        }, []).map(part => `=?UTF-8?B?${Buffer.from(part).toString("base64")}?=`).join("\r\n ");
    const message = [
        `Date: ${new Date().toUTCString()}`,
        `From: StratOps <${stratopsSender}>`, `To: <${email}>`, `Subject: ${headerSubject}`,
        "MIME-Version: 1.0", ...content, "",
    ].join("\r\n");
    return new Promise((resolve, reject) => {
        const mailer = startMailer(process.platform === "win32" ? "curl.exe" : "curl", [
            "--disable", "--silent", "--proto", "=smtp", "--ssl-reqd", "--tlsv1.2", "--noproxy", "*",
            "--connect-timeout", "5", "--max-time", "12",
            "--url", settings.smtp, "--variable", "%STRATOPS_MAIL_AUTH",
            "--expand-user", "{{STRATOPS_MAIL_AUTH}}", "--mail-from", stratopsSender,
            "--variable", "%STRATOPS_MAIL_TO", "--expand-mail-rcpt", "{{STRATOPS_MAIL_TO}}", "--upload-file", "-",
        ], {
            windowsHide: true,
            stdio: ["pipe", "ignore", "ignore"],
            env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot,
                STRATOPS_MAIL_AUTH: `${settings.username}:${settings.password}`, STRATOPS_MAIL_TO: email },
        });
        mailer.once("error", reject);
        mailer.once("close", (code) => code === 0 ? resolve() : reject(new Error("SMTP unavailable")));
        mailer.stdin.on("error", reject);
        mailer.stdin.end(message);
    });
}
