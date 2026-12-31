// The API sends its own account emails, over SMTP. Firebase's would link to its own page, which
// needs a public API key, and Google has locked changing that link on this project.
import { getAuth } from "firebase-admin/auth";
import { createTransport } from "nodemailer";

import { rateLimit } from "./http.js";

export interface MailSettings {
    apiUrl: string;
    /** smtps://<login>:<password>@<host>, both URL-encoded. */
    smtpUrl: string;
}

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const TIMEOUT_MS = 10_000; // the function itself stops after 30 seconds
const SITE = "https://extradomainfilters.com";

const EMAILS = {
    resetPassword: {
        dailyLimit: 60,
        subject: "Reset your Extra Domain Filters password",
        heading: "Reset your password",
        text: "Someone asked to reset the password of your Extra Domain Filters account. If that was you, choose a new one below.",
        button: "Choose a new password",
        note: "The link works once. If it has expired, ask for a new one from the extension.",
        ignore: "Wasn't you? Ignore this email. Your password stays the same.",
        link: (email: string) => getAuth().generatePasswordResetLink(email),
    },
    verifyEmail: {
        dailyLimit: 40,
        subject: "Verify your email for Extra Domain Filters",
        heading: "Verify your email",
        text: "Thanks for creating an Extra Domain Filters account. Confirm that this email address is yours.",
        button: "Verify email",
        note: "The link works once.",
        ignore: "Didn't create an account? Ignore this email.",
        link: (email: string) => getAuth().generateEmailVerificationLink(email),
    },
};

/** The email around a link. Tables and inline styles, because Outlook and Gmail ignore much of the rest. */
function emailHtml(mode: keyof typeof EMAILS, link: string): string {
    const { subject, heading, text, button, note, ignore } = EMAILS[mode];
    const href = link.replaceAll("&", "&amp;");
    const table = 'role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"';
    const footerLink = (path: string, label: string) =>
        `<a class="muted" href="${SITE}${path}" style="color:#5b655a;text-decoration:underline">${label}</a>`;
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<meta name="color-scheme" content="light dark">
<title>${subject}</title>
<style>
@media (prefers-color-scheme: dark) {
.page { background: #101510 !important; }
.card { background: #1a211a !important; border-color: #00a400 #2f392f #2f392f !important; }
.rule { border-color: #2f392f !important; }
.strong { color: #f2f6f0 !important; }
.text { color: #ccd5ca !important; }
.muted { color: #a3ada1 !important; }
.link { color: #6fd46a !important; }
}
</style>
</head>
<body class="page" style="margin:0;padding:0;background:#f3f6f1">
<div style="display:none;max-height:0;overflow:hidden">${text}</div>
<table ${table} class="page" style="background:#f3f6f1;font-family:'Hanken Grotesk',system-ui,-apple-system,'Segoe UI',Arial,sans-serif">
<tr><td align="center" style="padding:32px 16px">
<table ${table} style="max-width:560px">
<tr><td class="card" style="background:#ffffff;border:1px solid #e2e5e0;border-top:4px solid #00a400;border-radius:12px">
<table ${table}>
<tr><td class="rule" style="padding:20px 32px;border-bottom:1px solid #e2e5e0">
<a class="strong" href="${SITE}/" style="color:#131212;font-size:17px;font-weight:700;text-decoration:none"><img src="${SITE}/email-logo.png" width="32" height="32" alt="" style="vertical-align:middle;border:0;margin-right:10px"><span style="vertical-align:middle">Extra Domain Filters</span></a>
</td></tr>
<tr><td style="padding:32px">
<h1 class="strong" style="margin:0 0 12px;color:#131212;font-size:26px;line-height:32px;font-weight:700">${heading}</h1>
<p class="text" style="margin:0 0 24px;color:#3c475b;font-size:16px;line-height:24px">${text}</p>
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="#087f00" style="border-radius:8px">
<a href="${href}" style="display:inline-block;padding:14px 28px;color:#ffffff;font-size:16px;line-height:20px;font-weight:700;text-decoration:none">${button}</a>
</td></tr></table>
<p class="muted" style="margin:16px 0 0;color:#5b655a;font-size:14px;line-height:20px">${note}</p>
</td></tr>
<tr><td class="rule" style="padding:20px 32px 24px;border-top:1px solid #e2e5e0">
<p class="strong" style="margin:0 0 12px;color:#131212;font-size:14px;line-height:20px;font-weight:600">${ignore}</p>
<p class="muted" style="margin:0;color:#5b655a;font-size:13px;line-height:19px">Button not working? Copy this link into your browser:<br><a class="link" href="${href}" style="color:#087f00;word-break:break-all">${href}</a></p>
</td></tr>
</table>
</td></tr>
<tr><td class="muted" align="center" style="padding:20px 16px 0;color:#5b655a;font-size:13px;line-height:20px">
${footerLink("/", "Website")} &nbsp; ${footerLink("/support/", "Support")} &nbsp; ${footerLink("/privacy/", "Privacy")}<br>
An independent project, not affiliated with Domain.
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
}

/**
 * Emails a link to our own page (see emailAction) to an account's stored address. Never throws:
 * a failure is logged by its code alone, as mail errors carry the address and the login.
 */
export async function sendAccountEmail(mode: keyof typeof EMAILS, to: string, settings: MailSettings): Promise<void> {
    try {
        await send(mode, to, settings);
    } catch (error) {
        const { code, responseCode } = error as { code?: string; responseCode?: number };
        console.error("Account email failed", mode, code, responseCode);
    }
}

async function send(mode: keyof typeof EMAILS, to: string, { apiUrl, smtpUrl }: MailSettings): Promise<void> {
    const email = EMAILS[mode];
    // Nobody can flood one person from many addresses. Counted by the stored address, which every
    // spelling of it leads to, and first, so a flood doesn't use up everyone's daily emails.
    await rateLimit(`mail:${mode}:${to}`, 3, HOUR);
    await rateLimit(`mail-day:${mode}:${to}`, 10, DAY);
    // 100 a day keeps to the 3,000 a month in Cloudflare's plan. Counted apart, so a flood of
    // sign-ups can't use up the password resets.
    await rateLimit(`mail:${mode}`, email.dailyLimit, DAY);
    const oobCode = new URL(await email.link(to)).searchParams.get("oobCode");
    if (!oobCode) throw new Error("Firebase returned a link without a code.");
    const link = `${apiUrl}/auth/action?${new URLSearchParams({ mode, oobCode })}`;

    // Cloudflare's login is just "api_token"; a mailbox's login is its address, and must be the sender.
    const login = decodeURIComponent(new URL(smtpUrl).username);
    const sender = login.includes("@") ? login : "noreply@extradomainfilters.com";
    const transport = createTransport({
        url: smtpUrl,
        connectionTimeout: TIMEOUT_MS,
        greetingTimeout: TIMEOUT_MS,
        socketTimeout: TIMEOUT_MS,
    });
    // Nothing a stranger typed goes in the text, so sign-up can't be used to send someone a message.
    await transport.sendMail({
        from: { name: "Extra Domain Filters", address: sender },
        to: { name: "", address: to },
        subject: email.subject,
        text: `${email.text}\n\n${link}\n\n${email.note}\n\n${email.ignore}\n\nExtra Domain Filters\n${SITE}/support/\n`,
        html: emailHtml(mode, link),
    });
}
