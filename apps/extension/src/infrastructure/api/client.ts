// The extension's only way to its backend (apps/api), which holds every Firebase credential.
// The extension keeps just the signed-in user's own tokens, in local storage.
import type { AccountProfile } from "../../domain/account/model";
import { getFromStorage, onStorageChange, removeLocalStorage, setInStorage } from "../../platform/storage";

export const API_URL = __API_URL__;
const SESSION_KEY = "accountSession";
// Refresh a minute early, so a token never expires on the way.
const REFRESH_MARGIN_MS = 60_000;

export interface AccountSession {
    expiresAt: number;
    idToken: string;
    profile: AccountProfile;
    refreshToken: string;
}

export class ApiError extends Error {
    constructor(
        message: string,
        readonly status: number,
        readonly code?: string,
    ) {
        super(message);
        this.name = "ApiError";
    }
}

export const getSession = (): Promise<AccountSession | undefined> => getFromStorage<AccountSession>(SESSION_KEY);
// Writing undefined leaves the old value in place, so signing out removes the key.
export const saveSession = (session: AccountSession | undefined): Promise<void> =>
    session ? setInStorage(SESSION_KEY, session) : removeLocalStorage(SESSION_KEY);

async function send<T>(method: string, path: string, body?: unknown, idToken?: string): Promise<T> {
    let response: Response;
    try {
        response = await fetch(`${API_URL}${path}`, {
            method,
            headers: {
                ...(body === undefined ? {} : { "Content-Type": "application/json" }),
                ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
            },
            body: body === undefined ? undefined : JSON.stringify(body),
        });
    } catch {
        throw new ApiError("Couldn't reach the server. Check your connection and try again.", 0);
    }
    if (response.status === 204) return undefined as T;
    const data = (await response.json().catch(() => undefined)) as { error?: { code?: string; message?: string } };
    if (!response.ok) {
        throw new ApiError(
            data?.error?.message ?? "Something went wrong. Please try again.",
            response.status,
            data?.error?.code,
        );
    }
    return data as T;
}

/** For calls that need no account: sign-in itself, and opening share links. */
export const publicApi = <T>(method: string, path: string, body?: unknown): Promise<T> => send<T>(method, path, body);

let refreshing: Promise<AccountSession | undefined> | undefined;

/** The session with a usable ID token, refreshed if it is about to expire; undefined when signed out. */
function freshSession(force = false): Promise<AccountSession | undefined> {
    refreshing ??= (async () => {
        const session = await getSession();
        if (!session || (!force && session.expiresAt - REFRESH_MARGIN_MS > Date.now())) return session;
        try {
            const next = await send<AccountSession>("POST", "/auth/refresh", { refreshToken: session.refreshToken });
            await saveSession(next);
            return next;
        } catch (error) {
            // A refused refresh token means the session is over (signed out elsewhere, or revoked).
            if (error instanceof ApiError && error.status === 401) {
                await saveSession(undefined);
                return undefined;
            }
            throw error;
        }
    })().finally(() => {
        refreshing = undefined;
    });
    return refreshing;
}

/** For the signed-in user's own data. Throws a 401 ApiError when nobody is signed in. */
export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
    const session = await freshSession();
    if (!session) throw new ApiError("Log in first.", 401, "UNAUTHENTICATED");
    try {
        return await send<T>(method, path, body, session.idToken);
    } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 401) throw error;
        // The token was refused early (clock skew, or revoked); one refresh, then give up.
        const retried = await freshSession(true);
        if (!retried) throw error;
        return send<T>(method, path, body, retried.idToken);
    }
}

export async function isSignedIn(): Promise<boolean> {
    return (await getSession()) !== undefined;
}

/** Runs now if someone is signed in, and again each time someone signs in. */
export function onSignedIn(handler: () => void): void {
    void getSession().then(session => {
        if (session) handler();
    });
    onStorageChange<AccountSession>(SESSION_KEY, (next, previous) => {
        if (next && next.profile.uid !== previous?.profile.uid) handler();
    });
}
