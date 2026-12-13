import { spawn } from "node:child_process";

export const stratopsSender = "noreply@stratops.space";

export function sendStratOpsMail(settings, { email, subject, body }, startMailer = spawn) {
    const encoded = Buffer.from(body, "utf8").toString("base64").match(/.{1,76}/g);
    const message = [
        `Date: ${new Date().toUTCString()}`,
        `From: StratOps <${stratopsSender}>`, `To: <${email}>`, `Subject: ${subject}`,
        "MIME-Version: 1.0", "Content-Type: text/plain; charset=UTF-8",
        "Content-Transfer-Encoding: base64", "", ...encoded, "",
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
