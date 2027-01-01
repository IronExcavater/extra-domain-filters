// The API sends its own account emails, over SMTP. Firebase's would link to its own page, which
// needs a public API key, and Google has locked changing that link on this project.
import { getAuth } from "firebase-admin/auth";
import type { Request } from "firebase-functions/https";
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

interface Email {
    /** For everyone together: with a notice for every reset, at most 145 of the 200 a day Cloudflare allows. */
    dailyLimit?: number;
    subject: string;
    /** The line an inbox shows after the subject. */
    preview: string;
    heading: string;
    /** {email} becomes the account's address. */
    text: string;
    action?: { label: string; link(email: string): Promise<string> };
    note: string;
    /** Names the time in the facts under the text: "Requested", "Changed". */
    when: string;
    /** What to do if the person didn't do this. */
    doubt: { title: string; text: string };
    /** A picture of the extension under the heading. Security notices go without. */
    picture?: boolean;
}

const EMAILS = {
    resetPassword: {
        dailyLimit: 45,
        subject: "Reset your Extra Domain Filters password",
        preview: "The link works once and expires in an hour.",
        heading: "Reset your password",
        text: "Use the button to choose a new password for {email}.",
        action: { label: "Choose a new password", link: email => getAuth().generatePasswordResetLink(email) },
        note: "The link works once and expires in an hour. Saving a new password logs you out everywhere, so you'll need to log in again in each browser.",
        when: "Requested",
        doubt: {
            title: "Didn't ask for this?",
            text: "You can delete this email. Your password hasn't changed, and it can't be changed without the link above.",
        },
    },
    verifyEmail: {
        dailyLimit: 30,
        subject: "Verify your email for Extra Domain Filters",
        preview: "One click confirms this address is yours.",
        heading: "Verify your email address",
        text: "{email} was used to create an Extra Domain Filters account. Confirm it's yours, so you can always get back in if you forget your password.",
        action: { label: "Verify email address", link: email => getAuth().generateEmailVerificationLink(email) },
        note: "The link works once and expires in 3 days. Your filters, blacklist and saved searches already sync in the meantime.",
        when: "Requested",
        doubt: {
            title: "Didn't create an account?",
            text: "Someone probably mistyped their own address. Don't use the button, and contact support if you'd like the account removed.",
        },
        picture: true,
    },
    passwordChanged: {
        // No daily limit, which others could use up to hide a break-in: each one takes a reset link.
        subject: "Your Extra Domain Filters password was changed",
        preview: "If this was you, there's nothing to do.",
        heading: "Your password was changed",
        text: "The password for {email} was changed. We logged the account out everywhere, so log in again with the new one.",
        note: "If this was you, there's nothing else to do.",
        when: "Changed",
        doubt: {
            title: "Wasn't you?",
            text: "Someone may be able to read your email. Secure your email account first, then choose Forgot password in the extension to take this account back. Contact support if you'd like it locked.",
        },
    },
    accountDeleted: {
        dailyLimit: 25,
        subject: "Your Extra Domain Filters account was deleted",
        preview: "Your account and everything synced to it are gone.",
        heading: "Your account was deleted",
        text: "The account for {email} is gone, along with its synced settings, saved searches, blacklist and share links. This can't be undone.",
        note: "Anything saved in your browser stays there until you remove the extension.",
        when: "Deleted",
        doubt: {
            title: "Wasn't you?",
            text: "Someone may have used a browser you were logged in on. Contact support and we'll look into it.",
        },
    },
} satisfies Record<string, Email>;

const escape = (text: string): string =>
    text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

const NAMES: Record<"browser" | "system", ReadonlyArray<readonly [RegExp, string]>> = {
    browser: [
        [/Edg\//, "Edge"],
        [/OPR\//, "Opera"],
        [/Firefox\//, "Firefox"],
        [/Chrome\//, "Chrome"],
        [/Safari\//, "Safari"],
    ],
    system: [
        [/iPhone|iPad/, "iOS"],
        [/Android/, "Android"],
        [/Windows/, "Windows"],
        [/Mac OS X/, "Mac"],
        [/CrOS/, "ChromeOS"],
        [/Linux/, "Linux"],
    ],
};

/** "Chrome on Windows". Only ever our own words: the header is the sender's to write. */
function device(request: Request): string {
    const agent = request.headers["user-agent"] ?? "";
    const name = (kind: keyof typeof NAMES) => NAMES[kind].find(([pattern]) => pattern.test(agent))?.[1];
    const browser = name("browser");
    const system = name("system");
    return browser && system ? `${browser} on ${system}` : (browser ?? system ?? "Unknown browser");
}

const TIME = new Intl.DateTimeFormat("en-AU", {
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    month: "long",
    timeZone: "Australia/Sydney",
    timeZoneName: "short",
    year: "numeric",
});

/** Tables and inline styles, because Outlook and Gmail ignore much of the rest. */
function emailHtml(email: Email, to: string, facts: ReadonlyArray<readonly [string, string]>, link?: string): string {
    const table = 'role="presentation" cellpadding="0" cellspacing="0" border="0"';
    const href = link && escape(link);
    const text = escape(email.text).replace(
        "{email}",
        `<strong class="strong" style="color:#131212;font-weight:600">${escape(to)}</strong>`,
    );
    const rows = facts
        .map(
            ([label, value]) =>
                `<tr><td class="muted" style="padding:0 24px 6px 0;color:#646463;font-size:15px;line-height:22px;white-space:nowrap">${label}</td>` +
                `<td class="text" style="padding:0 0 6px;color:#3c475b;font-size:15px;line-height:22px">${value}</td></tr>`,
        )
        .join("");
    const button =
        href &&
        `<tr><td class="side" style="padding:0 40px 20px"><table ${table}><tr><td bgcolor="#087f00" style="border-radius:8px"><a href="${href}" style="display:inline-block;padding:15px 26px;color:#ffffff;font-size:17px;line-height:22px;font-weight:700;text-decoration:none">${email.action?.label}</a></td></tr></table></td></tr>`;
    const fallback =
        href &&
        `<tr><td class="side" style="padding:0 40px 28px"><p class="muted" style="margin:0;color:#646463;font-size:14px;line-height:21px">If the button doesn't work, open this link:<br><a class="link" href="${href}" style="color:#087f00;word-break:break-all">${href}</a></p></td></tr>`;
    const footerLink = (path: string, label: string) =>
        `<a class="muted" href="${SITE}${path}" style="color:#646463;text-decoration:underline">${label}</a>`;
    return `<!doctype html>
<html lang="en" dir="ltr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<meta name="color-scheme" content="light dark">
<title>${email.subject}</title>
<style>
@media (max-width: 480px) {
.side { padding-left: 24px !important; padding-right: 24px !important; }
.title { font-size: 30px !important; line-height: 35px !important; }
}
@media (prefers-color-scheme: dark) {
.page { background: #151b15 !important; }
.rule { border-color: #344034 !important; }
.strong { color: #f2f6f0 !important; }
.text { color: #ccd5ca !important; }
.muted { color: #a3ada1 !important; }
.link { color: #6fd46a !important; }
}
</style>
</head>
<body class="page" style="margin:0;padding:0;background:#ffffff">
<div style="display:none;max-height:0;overflow:hidden">${email.preview}</div>
<table ${table} lang="en" dir="ltr" width="100%" class="page" style="background:#ffffff;font-family:'Hanken Grotesk','Segoe UI',Helvetica,Arial,sans-serif">
<tr><td align="center">
<table ${table} width="100%" style="max-width:600px;text-align:left">
<tr><td class="side" bgcolor="#087f00" style="padding:28px 40px ${email.picture ? 24 : 36}px;background:#087f00">
<a href="${SITE}/" style="color:#ffffff;font-size:17px;line-height:28px;font-weight:600;text-decoration:none"><img src="${SITE}/email-logo.png" width="28" height="28" alt="" style="vertical-align:middle;border:1px solid #ffffff;border-radius:7px;margin-right:10px"><span style="vertical-align:middle">Extra Domain Filters</span></a>
<h1 class="title" style="margin:32px 0 0;color:#ffffff;font-size:36px;line-height:41px;font-weight:700;letter-spacing:-0.5px">${email.heading}</h1>
</td></tr>
${email.picture ? `<tr><td bgcolor="#087f00" style="background:#087f00;font-size:0;line-height:0"><img src="${SITE}/email-hero.jpg" width="600" alt="" style="display:block;width:100%;height:auto;border:0"></td></tr>` : ""}
<tr><td class="side" style="padding:36px 40px 24px"><p class="text" style="margin:0;color:#3c475b;font-size:18px;line-height:28px">${text}</p></td></tr>
${button ?? ""}
<tr><td class="side" style="padding:0 40px 28px"><p class="text" style="margin:0;color:#3c475b;font-size:16px;line-height:25px">${email.note}</p></td></tr>
<tr><td class="side" style="padding:0 40px 22px"><table ${table}>${rows}</table></td></tr>
${fallback ?? ""}
<tr><td class="side" style="padding:0 40px"><table ${table} width="100%"><tr><td class="rule" style="padding:24px 0 28px;border-top:1px solid #d9ddd6">
<h2 class="strong" style="margin:0 0 4px;color:#131212;font-size:16px;line-height:24px;font-weight:700">${email.doubt.title}</h2>
<p class="text" style="margin:0;color:#3c475b;font-size:16px;line-height:25px">${email.doubt.text}</p>
</td></tr><tr><td class="rule muted" style="padding:24px 0 40px;border-top:1px solid #d9ddd6;color:#646463;font-size:14px;line-height:22px">
We only email you about your account. This address can't receive replies, so for help use ${footerLink("/support/#contact", "support")}. Here's how we handle your data: ${footerLink("/privacy/", "privacy policy")}.<br>
Extra Domain Filters is independent and not affiliated with Domain.
</td></tr></table></td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
}

/**
 * Emails an account's stored address, about something asked for in `request`. Links go to our own
 * page (see emailAction). Never throws, but says whether it was sent: a failure is logged by its
 * code alone, as mail errors carry the address and the login.
 */
export async function sendAccountEmail(
    mode: keyof typeof EMAILS,
    to: string,
    settings: MailSettings,
    request: Request,
): Promise<boolean> {
    try {
        await send(mode, to, settings, request);
        return true;
    } catch (error) {
        const { code, responseCode } = error as { code?: string; responseCode?: number };
        console.error("Account email failed", mode, code, responseCode);
        return false;
    }
}

async function send(
    mode: keyof typeof EMAILS,
    to: string,
    { apiUrl, smtpUrl }: MailSettings,
    request: Request,
): Promise<void> {
    const email: Email = EMAILS[mode];
    // Nobody can flood one person from many addresses. Counted by the stored address, which every
    // spelling of it leads to, and first, so a flood doesn't use up everyone's daily emails.
    await rateLimit(`mail:${mode}:${to}`, 3, HOUR);
    await rateLimit(`mail-day:${mode}:${to}`, 10, DAY);
    // Counted apart, so a flood of sign-ups can't use up the password resets.
    if (email.dailyLimit) await rateLimit(`mail:${mode}`, email.dailyLimit, DAY);
    let link: string | undefined;
    if (email.action) {
        const oobCode = new URL(await email.action.link(to)).searchParams.get("oobCode");
        if (!oobCode) throw new Error("Firebase returned a link without a code.");
        link = `${apiUrl}/auth/action?${new URLSearchParams({ mode, oobCode })}`;
    }
    const facts = [
        [email.when, TIME.format(new Date())],
        ["Browser", device(request)],
    ] as const;

    // Cloudflare's login is just "api_token"; a mailbox's login is its address, and must be the sender.
    const login = decodeURIComponent(new URL(smtpUrl).username);
    const sender = login.includes("@") ? login : "noreply@extradomainfilters.com";
    const transport = createTransport({
        url: smtpUrl,
        connectionTimeout: TIMEOUT_MS,
        greetingTimeout: TIMEOUT_MS,
        socketTimeout: TIMEOUT_MS,
    });
    // Nothing a stranger typed goes in the text, besides the recipient's own address, so sign-up
    // can't be used to send someone a message.
    await transport.sendMail({
        from: { name: "Extra Domain Filters", address: sender },
        to: { name: "", address: to },
        subject: email.subject,
        // Keeps out-of-office replies from answering.
        headers: { "Auto-Submitted": "auto-generated" },
        text: [
            email.heading,
            email.text.replace("{email}", () => to),
            ...(link ? [`${email.action?.label}:\n${link}`] : []),
            email.note,
            facts.map(([label, value]) => `${label}: ${value}`).join("\n"),
            `${email.doubt.title}\n${email.doubt.text}`,
            `Support: ${SITE}/support/\nPrivacy: ${SITE}/privacy/`,
            "Extra Domain Filters is independent and not affiliated with Domain.\n",
        ].join("\n\n"),
        html: emailHtml(email, to, facts, link),
    });
}
