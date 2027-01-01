import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { getAuth, type UserRecord } from "firebase-admin/auth";
import { getFirestore, Timestamp } from "firebase-admin/firestore";
import type { Request, Response } from "firebase-functions/https";

import { ApiError, badRequest, clientIp, rateLimit, readString, requireToken, requireUser } from "./http.js";
import { identity, readTokens, refresh, type Tokens } from "./identity.js";
import { sendAccountEmail, type MailSettings } from "./mail.js";
import { audit, eraseAccount, exportAccount } from "./privacy.js";

const HOUR = 60 * 60_000;
const FLOW_LIFETIME_MS = 10 * 60_000;
const RECENT_SIGN_IN_S = 15 * 60;
const PROVIDERS = {
    apple: { id: "apple.com", scope: "email name" },
    facebook: { id: "facebook.com", scope: "email" },
    google: { id: "google.com", scope: "email profile" },
} as const;
const PROVIDER_IDS: Record<string, string> = {
    "apple.com": "apple",
    "facebook.com": "facebook",
    "google.com": "google",
    password: "email",
};
const FLOW_COOKIE = "__session";

function profile(user: UserRecord) {
    return {
        uid: user.uid,
        displayName: user.displayName,
        email: user.email,
        emailVerified: user.emailVerified,
        photoUrl: user.photoURL,
        providers: [...new Set(user.providerData.map(info => PROVIDER_IDS[info.providerId]).filter(Boolean))],
    };
}

/** What the extension keeps: the tokens it sends back here, and who is signed in. */
async function session(tokens: Tokens) {
    return {
        idToken: tokens.idToken,
        refreshToken: tokens.refreshToken,
        expiresAt: tokens.expiresAt,
        profile: profile(await getAuth().getUser(tokens.uid)),
    };
}

function readCredentials(body: unknown): { email: string; password: string } {
    return { email: readString(body, "email", 254).trim(), password: readString(body, "password", 4096) };
}

// Admin SDK errors, for the sign-up that goes through it.
const ADMIN_ERRORS: Record<string, [status: number, code: string, message: string]> = {
    "auth/email-already-exists": [
        409,
        "EMAIL_EXISTS",
        "An account already exists for this email. Try logging in instead.",
    ],
    "auth/invalid-email": [400, "INVALID_EMAIL", "Enter a valid email address."],
    "auth/invalid-password": [400, "WEAK_PASSWORD", "Choose a stronger password with at least 8 characters."],
    "auth/invalid-display-name": [400, "BAD_REQUEST", "That name can't be used."],
};

/** The answer for an Admin SDK error a person can act on; anything else is thrown as it is. */
function toAdminError(error: unknown): unknown {
    const known = ADMIN_ERRORS[(error as { code?: string }).code ?? ""];
    return known ? new ApiError(...known) : error;
}

export async function signUp(request: Request, key: string, mail: MailSettings) {
    const { email, password } = readCredentials(request.body);
    if (password.length < 8) throw badRequest("Choose a stronger password with at least 8 characters.");
    const displayName = (request.body as { displayName?: unknown }).displayName;
    await rateLimit(`sign-up:${clientIp(request)}`, 5, HOUR);
    await rateLimit(`sign-up-day:${clientIp(request)}`, 10, 24 * HOUR);
    // Each sign-up sends an email; a cap for everyone bounds abuse that rotates addresses.
    await rateLimit("sign-up", 300, HOUR);

    // Through the Admin SDK: Identity Toolkit's own sign-up allows 100 accounts an hour per
    // address, and every sign-up comes from this server's address.
    let created: UserRecord;
    try {
        created = await getAuth().createUser({
            email,
            password,
            ...(typeof displayName === "string" && displayName.trim()
                ? { displayName: displayName.trim().slice(0, 100) }
                : {}),
        });
    } catch (error) {
        throw toAdminError(error);
    }
    const tokens = readTokens(await identity(key, "signInWithPassword", { email, password, returnSecureToken: true }));
    await audit("account.created", created.uid);
    // The account exists by now; a lost verification email doesn't fail the sign-up.
    await sendAccountEmail("verifyEmail", created.email ?? email, mail, request);
    return session(tokens);
}

export async function signIn(request: Request, key: string) {
    const { email, password } = readCredentials(request.body);
    await rateLimit(`sign-in:${clientIp(request)}`, 20, 10 * 60_000);
    // ponytail: per address only. A per-account limit would let anyone lock a person out; Identity
    // Toolkit's own brute-force protection covers each account (TOO_MANY_ATTEMPTS_TRY_LATER).
    const result = await identity(key, "signInWithPassword", { email, password, returnSecureToken: true }).catch(
        async (error: unknown) => {
            // Counted without saying whose, to show a wave of guesses in the owner's report.
            if (error instanceof ApiError) await audit("sign_in.failed");
            throw error;
        },
    );
    const tokens = readTokens(result);
    await audit("sign_in", tokens.uid);
    return session(tokens);
}

/** Sends the signed-in person their verification email again. */
export async function resendVerification(request: Request, mail: MailSettings): Promise<void> {
    const user = await getAuth().getUser(await requireUser(request));
    if (!user.email || user.emailVerified) return;
    // With the one from signing up, this stays under the 3 an hour per inbox (mail.ts), which
    // drops emails without saying so.
    await rateLimit(`verify:${user.uid}`, 2, HOUR);
    // And one address with many accounts can't use up everyone's.
    await rateLimit(`verify-day:${clientIp(request)}`, 5, 24 * HOUR);
    if (!(await sendAccountEmail("verifyEmail", user.email, mail, request))) {
        throw new ApiError(503, "MAIL_FAILED", "The email couldn't be sent. Try again later.");
    }
}

export async function resetPassword(request: Request, mail: MailSettings): Promise<void> {
    const email = readString(request.body, "email", 254).trim();
    // Under the daily limits per inbox and overall (mail.ts), so one address can't use up either.
    await rateLimit(`reset-day:${clientIp(request)}`, 5, 24 * HOUR);
    await rateLimit("reset", 300, HOUR);
    const user = await getAuth()
        .getUserByEmail(email)
        .catch((error: { code?: string }) => {
            if (error.code === "auth/user-not-found") return undefined;
            throw toAdminError(error);
        });
    // To the address on the account, never the one typed: look-alike letters can match both.
    // The answer is the same with no account or a failed send, so it doesn't say which emails
    // have one. (Its timing might; sign-up tells anyway, under the same limit per address.)
    if (user?.email && !user.disabled) {
        await audit("password.reset_requested", user.uid);
        await sendAccountEmail("resetPassword", user.email, mail, request);
    }
}

export async function refreshSession(request: Request, key: string) {
    const tokens = await refresh(key, readString(request.body, "refreshToken", 4096));
    // Sign-out revokes the user's refresh tokens; this refuses one minted from a revoked token.
    await getAuth()
        .verifyIdToken(tokens.idToken, true)
        .catch(() => {
            throw new ApiError(401, "TOKEN_EXPIRED", "Your session expired. Log in again.");
        });
    return session(tokens);
}

export async function signOut(request: Request): Promise<void> {
    const uid = await requireUser(request);
    await getAuth().revokeRefreshTokens(uid);
    await audit("sessions.revoked", uid);
}

/**
 * Deletes the account and everything stored for it. Needs a sign-in from the last 15 minutes,
 * so a copied session can't do it.
 */
export async function deleteAccount(request: Request, mail: MailSettings): Promise<void> {
    const token = await requireToken(request);
    if (Date.now() / 1000 - token.auth_time > RECENT_SIGN_IN_S) {
        throw new ApiError(403, "REAUTH_REQUIRED", "For your safety, log out and back in, then delete your account.");
    }
    const { email, emailVerified } = await getAuth().getUser(token.uid);
    await eraseAccount(token.uid);
    // Not to an address nobody confirmed: it may be a stranger's, and throwaway accounts could use up the day's.
    if (email && emailVerified) await sendAccountEmail("accountDeleted", email, mail, request);
}

/** A copy of everything stored for the signed-in person, for them to keep or take elsewhere. */
export async function downloadData(request: Request) {
    const uid = await requireUser(request);
    await rateLimit(`export:${uid}`, 5, HOUR);
    await audit("data.exported", uid);
    return exportAccount(uid);
}

export async function account(request: Request) {
    return { profile: profile(await getAuth().getUser(await requireUser(request))) };
}

// Provider sign-in, in a tab the extension opens:
// 1. start: the extension sends a random `state` and the SHA-256 of a secret `verifier`; this
//    asks Identity Toolkit for the provider's sign-in page and remembers the flow.
// 2. callback: the provider sends the browser back here; this finishes the sign-in and keeps
//    the tokens with the flow, then shows the done page.
// 3. exchange: the extension, which watches the tab reach the done page, trades `state` and
//    `verifier` for the tokens. Only the extension knows the verifier, so a leaked URL is useless.

const flows = () => getFirestore().collection("authFlows");
const STATE = /^[A-Za-z0-9_-]{16,128}$/;
const CHALLENGE = /^[A-Za-z0-9_-]{43}$/;

const sha256 = (value: string): Buffer => createHash("sha256").update(value).digest();

function readCookie(request: Request, name: string): string | undefined {
    for (const part of (request.headers.cookie ?? "").split(";")) {
        const [key, ...value] = part.trim().split("=");
        if (key === name) return decodeURIComponent(value.join("="));
    }
    return undefined;
}

export async function startProviderSignIn(request: Request, response: Response, key: string, apiUrl: string) {
    const provider = PROVIDERS[String(request.query.provider) as keyof typeof PROVIDERS];
    const state = String(request.query.state ?? "");
    const challenge = String(request.query.challenge ?? "");
    if (!provider || !STATE.test(state) || !CHALLENGE.test(challenge)) throw badRequest("This sign-in link is broken.");
    await rateLimit(`start:${clientIp(request)}`, 10, HOUR);
    // Identity Toolkit allows 120 provider starts an hour per address, and they all come from
    // this server; stopping short keeps it from blocking this server for everyone.
    await rateLimit("start", 100, HOUR);

    const { authUri, sessionId } = await identity(key, "createAuthUri", {
        providerId: provider.id,
        continueUri: `${apiUrl}/auth/callback`,
        oauthScope: provider.scope,
    });
    if (typeof authUri !== "string" || typeof sessionId !== "string") throw badRequest("The provider isn't set up.");
    // create() fails if the state was used before (gRPC 6, ALREADY_EXISTS).
    await flows()
        .doc(state)
        .create({
            challenge,
            sessionId,
            status: "pending",
            expiresAt: Timestamp.fromMillis(Date.now() + FLOW_LIFETIME_MS),
        })
        .catch((error: { code?: number }) => {
            throw error.code === 6 ? badRequest("This sign-in link was already used. Start again.") : error;
        });
    // SameSite=None: Apple posts the callback from its own site.
    response.setHeader(
        "Set-Cookie",
        `${FLOW_COOKIE}=${state}; Path=/; Max-Age=${FLOW_LIFETIME_MS / 1000}; HttpOnly; Secure; SameSite=None`,
    );
    response.redirect(302, authUri);
}

export async function finishProviderSignIn(request: Request, response: Response, key: string, apiUrl: string) {
    const state = readCookie(request, FLOW_COOKIE) ?? "";
    const done = new URL(`${apiUrl}/auth/done`);
    done.searchParams.set("state", state);
    response.setHeader("Set-Cookie", `${FLOW_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=None`);

    const reference = STATE.test(state) ? flows().doc(state) : undefined;
    const flow = reference ? await reference.get() : undefined;
    if (
        !reference ||
        !flow?.exists ||
        flow.get("status") !== "pending" ||
        flow.get("expiresAt").toMillis() < Date.now()
    ) {
        done.searchParams.set("error", "FLOW_EXPIRED");
        response.redirect(303, done.href);
        return;
    }
    try {
        const query = request.originalUrl.includes("?")
            ? request.originalUrl.slice(request.originalUrl.indexOf("?"))
            : "";
        const result = await identity(key, "signInWithIdp", {
            requestUri: `${apiUrl}/auth/callback${request.method === "GET" ? query : ""}`,
            ...(request.method === "POST" ? { postBody: request.rawBody.toString("utf8") } : {}),
            sessionId: flow.get("sessionId"),
            returnSecureToken: true,
            returnIdpCredential: true,
        });
        if (result.needConfirmation) {
            throw new ApiError(
                409,
                "ACCOUNT_EXISTS",
                "An account already exists for this email. Log in with its original method first.",
            );
        }
        // The verifier alone isn't enough: anyone can make a start link and send it to someone.
        // This code only shows up in the address bar of the browser that signed in, where the
        // extension that opened the tab reads it.
        const code = randomBytes(32).toString("base64url");
        await reference.update({
            status: "done",
            code: sha256(code).toString("base64url"),
            tokens: readTokens(result),
        });
        done.searchParams.set("code", code);
    } catch (error) {
        const message = error instanceof ApiError ? error.message : "The provider sign-in didn't complete.";
        if (!(error instanceof ApiError)) console.error("Provider sign-in failed", error);
        await reference.update({ status: "failed", message });
        done.searchParams.set("error", error instanceof ApiError ? error.code : "PROVIDER_FAILED");
    }
    response.redirect(303, done.href);
}

// Codes, not text, in the URL: a link can't put its own words on this page.
const DONE_ERRORS: Record<string, string> = {
    ACCOUNT_EXISTS: "An account already exists for this email. Log in with its original method first.",
    FLOW_EXPIRED: "This sign-in expired. Start again from the extension.",
    FEDERATED_USER_ID_ALREADY_LINKED: "This provider account is already linked to another account.",
    OPERATION_NOT_ALLOWED: "This sign-in method isn't enabled yet.",
    USER_DISABLED: "This account has been disabled.",
};

export function donePage(request: Request, response: Response): void {
    const error = typeof request.query.error === "string" ? request.query.error : "";
    const message = error
        ? (DONE_ERRORS[error] ?? "The provider sign-in didn't complete. Close this tab and try again.")
        : "You're signed in to Extra Domain Filters. This tab closes by itself.";
    page(response, error ? "Sign-in didn't finish" : "Signed in", `<p>${message}</p>`);
}

/** A small page of ours. `body` is HTML: only pass text from this file or checked values. */
function page(response: Response, title: string, body: string, status = 200): void {
    response.setHeader(
        "Content-Security-Policy",
        "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    );
    response
        .status(status)
        .type("html")
        .send(
            `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">` +
                `<title>${title} - Extra Domain Filters</title><style>${PAGE_STYLE}</style>` +
                `<header>Extra Domain Filters</header><main><h1>${title}</h1>${body}</main></html>`,
        );
}

const PAGE_STYLE =
    ":root{color-scheme:light dark}" +
    "body{font:16px/1.5 system-ui,sans-serif;margin:0;color:light-dark(#3c475b,#ccd5ca);background:light-dark(#fff,#151b15)}" +
    "header{background:#087f00;color:#fff;font-weight:700;padding:1.1rem 1.5rem}" +
    "main{max-width:26rem;margin:10vh auto;padding:0 1.5rem}h1{font-size:1.75rem;line-height:1.2;color:light-dark(#131212,#f2f6f0)}label{display:block;font-weight:600}" +
    "input,button{box-sizing:border-box;width:100%;min-height:2.75rem;font:inherit;border-radius:.5rem}" +
    "#hint{margin:0 0 1.25rem}input{margin:.35rem 0 .35rem;padding:0 .75rem;border:1px solid #7a867a;background:transparent;color:inherit}" +
    "button{border:0;background:#087f00;color:#fff;font-weight:600;cursor:pointer}" +
    ":focus-visible{outline:3px solid #5aa86c;outline-offset:2px}[role=alert]{color:light-dark(#b3261e,#ffb4ab)}";

// The links in our account emails (mail.ts) open here.
const OOB_CODE = /^[\w-]{10,512}$/;
const EMAIL_ACTIONS: Record<string, { title: string; form: string; done: string }> = {
    resetPassword: {
        title: "Choose a new password",
        form:
            `<label for="password">New password</label><input id="password" name="password" type="password"` +
            ` autocomplete="new-password" minlength="8" maxlength="4096" required aria-describedby="hint">` +
            `<p id="hint">Use at least 8 characters.</p><button>Save password</button>`,
        done: "Your password is changed. Log in from the extension with the new one.",
    },
    // A button, not on load: mail scanners open links and would use the code up.
    verifyEmail: {
        title: "Verify your email",
        form: "<button>Verify email</button>",
        done: "Your email is verified. You can close this tab.",
    },
    recoverEmail: {
        title: "Restore your old email",
        form: "<p>This puts back the email your account used before.</p><button>Restore email</button>",
        done: "Your old email is back. If you didn't change it, reset your password too.",
    },
};

/** GET shows the form for an emailed link; POST does what it says. */
export async function emailAction(
    request: Request,
    response: Response,
    key: string,
    mail: MailSettings,
): Promise<void> {
    const source = (request.method === "POST" ? request.body : request.query) as Record<string, unknown> | undefined;
    const mode = String(source?.mode);
    const code = String(source?.oobCode);
    const action = Object.hasOwn(EMAIL_ACTIONS, mode) ? EMAIL_ACTIONS[mode] : undefined;
    if (!action || !OOB_CODE.test(code)) {
        return page(response, "This link is broken", "<p>Open it again from the email, or ask for a new one.</p>", 400);
    }
    const form = (error = "") =>
        `${error && `<p role="alert">${error}</p>`}<form method="post" action="?">` +
        `<input type="hidden" name="mode" value="${mode}"><input type="hidden" name="oobCode" value="${code}">` +
        `${action.form}</form>`;
    if (request.method !== "POST") return page(response, action.title, form());

    try {
        await rateLimit(`email-action:${clientIp(request)}`, 20, 10 * 60_000);
        if (mode === "resetPassword") {
            const newPassword = readString(source, "password", 4096);
            if (newPassword.length < 8) throw badRequest("Choose a stronger password with at least 8 characters.");
            const { email } = await identity(key, "resetPassword", { oobCode: code, newPassword });
            await passwordChanged(String(email), request, mail);
        } else {
            const { localId } = await identity(key, "update", { oobCode: code });
            await audit(mode === "verifyEmail" ? "email.verified" : "email.restored", localId as string | undefined);
        }
    } catch (error) {
        if (!(error instanceof ApiError)) throw error;
        return page(response, action.title, form(error.message), error.status);
    }
    page(response, "Done", `<p>${action.done}</p>`);
}

/** Signs every browser out and tells the person, in case it wasn't them. */
async function passwordChanged(email: string, request: Request, mail: MailSettings): Promise<void> {
    const user = await getAuth().getUserByEmail(email);
    await getAuth().revokeRefreshTokens(user.uid);
    await audit("password.changed", user.uid);
    await sendAccountEmail("passwordChanged", user.email ?? email, mail, request);
}

function matches(hash: unknown, value: string): boolean {
    if (typeof hash !== "string") return false;
    const expected = Buffer.from(hash, "base64url");
    const actual = sha256(value);
    return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export async function exchangeProviderSignIn(request: Request) {
    const state = readString(request.body, "state", 128, 16);
    const verifier = readString(request.body, "verifier", 128, 43);
    const code = typeof request.body?.code === "string" ? request.body.code : "";
    const reference = flows().doc(state);
    // Read and delete together, so a flow pays out once.
    const flow = await getFirestore().runTransaction(async transaction => {
        const snapshot = await transaction.get(reference);
        if (!snapshot.exists) return undefined;
        if (!matches(snapshot.get("challenge"), verifier)) return undefined;
        if (snapshot.get("status") === "pending") return snapshot.data();
        transaction.delete(reference);
        // A wrong code burns the flow too.
        return snapshot.get("status") === "done" && !matches(snapshot.get("code"), code) ? undefined : snapshot.data();
    });
    if (!flow) throw new ApiError(404, "FLOW_NOT_FOUND", "This sign-in expired. Start again from the extension.");
    if (flow.status === "pending") throw new ApiError(409, "FLOW_PENDING", "Sign-in hasn't finished yet.");
    if (flow.status === "failed") throw new ApiError(400, "PROVIDER_FAILED", flow.message as string);
    const tokens = flow.tokens as Tokens;
    await audit("sign_in", tokens.uid);
    return session(tokens);
}
