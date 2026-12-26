// Firebase Auth's REST API (Identity Toolkit and Secure Token), called with the web API key,
// which only this server holds. The emulator serves the same paths under its own host.
import { ApiError } from "./http.js";

const emulator = process.env.FIREBASE_AUTH_EMULATOR_HOST;
const IDENTITY_URL = emulator
    ? `http://${emulator}/identitytoolkit.googleapis.com/v1`
    : "https://identitytoolkit.googleapis.com/v1";
const TOKEN_URL = emulator
    ? `http://${emulator}/securetoken.googleapis.com/v1/token`
    : "https://securetoken.googleapis.com/v1/token";

export interface Tokens {
    expiresAt: number;
    idToken: string;
    refreshToken: string;
    uid: string;
}

// Identity Toolkit answers with codes like "WEAK_PASSWORD : Password should be…".
const MESSAGES: Record<string, [status: number, message: string]> = {
    EMAIL_EXISTS: [409, "An account already exists for this email. Try logging in instead."],
    INVALID_LOGIN_CREDENTIALS: [401, "The email or password is incorrect."],
    INVALID_PASSWORD: [401, "The email or password is incorrect."],
    EMAIL_NOT_FOUND: [401, "The email or password is incorrect."],
    INVALID_EMAIL: [400, "Enter a valid email address."],
    WEAK_PASSWORD: [400, "Choose a stronger password with at least 8 characters."],
    USER_DISABLED: [403, "This account has been disabled."],
    TOO_MANY_ATTEMPTS_TRY_LATER: [429, "Too many attempts. Wait a moment, then try again."],
    OPERATION_NOT_ALLOWED: [403, "This sign-in method isn't enabled yet."],
    EXPIRED_OOB_CODE: [400, "This link has expired. Ask for a new one from the extension."],
    INVALID_OOB_CODE: [400, "This link was already used or has expired. Ask for a new one from the extension."],
    TOKEN_EXPIRED: [401, "Your session expired. Log in again."],
    INVALID_REFRESH_TOKEN: [401, "Your session expired. Log in again."],
    USER_NOT_FOUND: [401, "Your session expired. Log in again."],
    INVALID_IDP_RESPONSE: [400, "The provider sign-in didn't complete. Please try again."],
    FEDERATED_USER_ID_ALREADY_LINKED: [409, "This provider account is already linked to another account."],
};

function toError(raw: unknown): ApiError {
    const code = (typeof raw === "string" ? raw : "").split(/[\s:]/)[0] || "AUTH_ERROR";
    const known = MESSAGES[code];
    if (known) return new ApiError(known[0], code, known[1]);
    // A blocked or wrong key is our setup, not the user's input.
    console.error("Identity Toolkit error", raw);
    return new ApiError(502, "AUTH_UNAVAILABLE", "Sign-in isn't available right now. Please try again later.");
}

async function post(url: string, body: unknown, form = false): Promise<Record<string, unknown>> {
    const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": form ? "application/x-www-form-urlencoded" : "application/json" },
        body: form ? new URLSearchParams(body as Record<string, string>) : JSON.stringify(body),
    });
    const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok) {
        const error = data.error as { message?: unknown } | string | undefined;
        throw toError(typeof error === "object" ? error?.message : error);
    }
    return data;
}

export function identity(key: string, method: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    return post(`${IDENTITY_URL}/accounts:${method}?key=${encodeURIComponent(key)}`, body);
}

export function readTokens(data: Record<string, unknown>): Tokens {
    const { idToken, refreshToken, expiresIn, localId } = data;
    if (typeof idToken !== "string" || typeof refreshToken !== "string" || typeof localId !== "string") {
        throw toError(undefined);
    }
    return { idToken, refreshToken, uid: localId, expiresAt: Date.now() + Number(expiresIn ?? 3600) * 1000 };
}

export async function refresh(key: string, refreshToken: string): Promise<Tokens> {
    const data = await post(
        `${TOKEN_URL}?key=${encodeURIComponent(key)}`,
        { grant_type: "refresh_token", refresh_token: refreshToken },
        true,
    );
    return readTokens({
        idToken: data.id_token,
        refreshToken: data.refresh_token,
        expiresIn: data.expires_in,
        localId: data.user_id,
    });
}
