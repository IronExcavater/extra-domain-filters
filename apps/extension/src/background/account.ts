import type { AccountProvider, AccountState } from "../domain/account/model";
import { api, ApiError, getSession, publicApi, saveSession, type AccountSession } from "../infrastructure/api/client";
import { signInWithProvider } from "./providerSignIn";

// Every method works in every browser: email through the API, providers through a tab.
const CAPABILITIES: AccountState["capabilities"] = { apple: true, emailPassword: true, facebook: true, google: true };

function toState(session: AccountSession | undefined): AccountState {
    return session
        ? { capabilities: CAPABILITIES, configured: true, status: "signed-in", profile: session.profile }
        : { capabilities: CAPABILITIES, configured: true, status: "signed-out" };
}

async function start(session: Promise<AccountSession>): Promise<AccountState> {
    const next = await session;
    await saveSession(next);
    return toState(next);
}

/** The API's messages are written for people; anything else becomes a plain retry message. */
function readable(error: unknown): Error {
    return error instanceof ApiError || error instanceof Error
        ? error
        : new Error("Login did not complete. Please try again.");
}

export async function getAccountState(): Promise<AccountState> {
    const session = await getSession();
    if (!session) return toState(undefined);
    // Pick up changes made elsewhere, like a newly verified email; offline, keep what we have.
    try {
        const { profile } = await api<{ profile: AccountSession["profile"] }>("GET", "/account");
        const current = await getSession();
        if (!current) return toState(undefined);
        await saveSession({ ...current, profile });
        return toState({ ...current, profile });
    } catch (error) {
        if (error instanceof ApiError && error.status === 401) return toState(await getSession());
        return toState(session);
    }
}

export async function loginWithProvider(provider: AccountProvider): Promise<AccountState> {
    try {
        return await start(signInWithProvider(provider));
    } catch (error) {
        throw readable(error);
    }
}

export async function signInWithEmail(email: string, password: string): Promise<AccountState> {
    try {
        return await start(publicApi("POST", "/auth/sign-in", { email: email.trim(), password }));
    } catch (error) {
        throw readable(error);
    }
}

export async function signUpWithEmail(email: string, password: string, displayName?: string): Promise<AccountState> {
    try {
        return await start(
            publicApi("POST", "/auth/sign-up", { email: email.trim(), password, displayName: displayName?.trim() }),
        );
    } catch (error) {
        throw readable(error);
    }
}

export async function resetPassword(email: string): Promise<void> {
    try {
        await publicApi("POST", "/auth/reset", { email: email.trim() });
    } catch (error) {
        throw readable(error);
    }
}

/** Deletes the account and its synced data on the server. What's on this browser stays. */
export async function deleteAccount(): Promise<AccountState> {
    await api("DELETE", "/account");
    await saveSession(undefined);
    return toState(undefined);
}

export async function signOut(): Promise<AccountState> {
    // Revoke on the server too, so a copied refresh token stops working; offline, sign out anyway.
    await api("POST", "/auth/sign-out").catch(() => undefined);
    await saveSession(undefined);
    return toState(undefined);
}
