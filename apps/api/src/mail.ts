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

const EMAILS = {
    resetPassword: {
        dailyLimit: 60,
        subject: "Reset your Extra Domain Filters password",
        text: "Someone asked to reset the password of your Extra Domain Filters account. To choose a new one:",
        button: "Choose a new password",
        ignore: "If it wasn't you, ignore this email. Your password stays the same.",
        link: (email: string) => getAuth().generatePasswordResetLink(email),
    },
    verifyEmail: {
        dailyLimit: 40,
        subject: "Verify your email for Extra Domain Filters",
        text: "Thanks for creating an Extra Domain Filters account. To verify this email address:",
        button: "Verify email",
        ignore: "If you didn't create an account, ignore this email.",
        link: (email: string) => getAuth().generateEmailVerificationLink(email),
    },
};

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
        text: `${email.text}\n\n${link}\n\n${email.ignore}\n`,
        html:
            `<div style="font:16px/1.5 system-ui,sans-serif;max-width:32rem">` +
            `<p>${email.text}</p>` +
            `<p><a href="${link.replaceAll("&", "&amp;")}" style="display:inline-block;padding:.7rem 1.25rem;border-radius:.5rem;background:#1f7a34;color:#fff;font-weight:600;text-decoration:none">${email.button}</a></p>` +
            `<p>${email.ignore}</p></div>`,
    });
}
