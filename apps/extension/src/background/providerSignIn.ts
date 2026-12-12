// Google, Apple and Facebook sign-in, the same in every browser: a tab opens the API's start
// page, which sends it to the provider; the provider sends it back to the API, which shows its
// done page. This watches the tab reach that page, then trades the flow for a session with a
// verifier only this extension knows plus the one-time code in that page's URL (see
// apps/api/src/auth.ts).
import { browser } from "wxt/browser";

import type { AccountProvider } from "../domain/account/model";
import { API_URL, ApiError, publicApi, type AccountSession } from "../infrastructure/api/client";

const TIMEOUT_MS = 5 * 60_000;
const KEEP_ALIVE_MS = 20_000;
let active = false;

const toBase64Url = (bytes: Uint8Array): string =>
    btoa(String.fromCharCode(...bytes))
        .replace(/\+/g, "-")
        .replace(/\//g, "_")
        .replace(/=+$/, "");

const randomToken = (): string => toBase64Url(crypto.getRandomValues(new Uint8Array(32)));

async function sha256(text: string): Promise<string> {
    return toBase64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))));
}

/** Resolves with the done page's URL, which carries the one-time code the exchange needs. */
function waitForDonePage(tabId: number): Promise<URL> {
    const done = `${API_URL}/auth/done`;
    return new Promise((resolve, reject) => {
        const finish = (settle: () => void): void => {
            clearTimeout(timer);
            browser.tabs.onUpdated.removeListener(onUpdated);
            browser.tabs.onRemoved.removeListener(onRemoved);
            settle();
        };
        const onUpdated = (id: number, change: { status?: string }, tab: { url?: string }): void => {
            const url = tab.url;
            if (id === tabId && change.status === "complete" && url?.startsWith(done))
                finish(() => resolve(new URL(url)));
        };
        const onRemoved = (id: number): void => {
            if (id === tabId) finish(() => reject(new Error("The sign-in tab was closed before sign-in finished.")));
        };
        const timer = setTimeout(
            () => finish(() => reject(new Error("Sign-in timed out. Please try again."))),
            TIMEOUT_MS,
        );
        browser.tabs.onUpdated.addListener(onUpdated);
        browser.tabs.onRemoved.addListener(onRemoved);
    });
}

export async function signInWithProvider(provider: AccountProvider): Promise<AccountSession> {
    if (active) throw new Error("Another login is already in progress.");
    active = true;
    const state = randomToken();
    const verifier = randomToken();
    const start = new URL(`${API_URL}/auth/start`);
    start.searchParams.set("provider", provider);
    start.searchParams.set("state", state);
    start.searchParams.set("challenge", await sha256(verifier));

    const tab = await browser.tabs.create({ url: start.href });
    // Chromium stops an idle service worker after 30 seconds; an API call every 20 keeps this
    // one waiting for as long as the sign-in takes.
    const keepAlive = setInterval(() => void browser.runtime.getPlatformInfo(), KEEP_ALIVE_MS);
    try {
        if (tab.id === undefined) throw new Error("The sign-in tab didn't open.");
        const code = (await waitForDonePage(tab.id)).searchParams.get("code") ?? "";
        const session = await publicApi<AccountSession>("POST", "/auth/exchange", { state, verifier, code });
        await browser.tabs.remove(tab.id).catch(() => undefined);
        return session;
    } catch (error) {
        // A failed provider sign-in leaves its reason on the done page; keep the tab open to show it.
        if (error instanceof ApiError && error.code === "PROVIDER_FAILED") throw error;
        if (tab.id !== undefined) await browser.tabs.remove(tab.id).catch(() => undefined);
        throw error;
    } finally {
        clearInterval(keepAlive);
        active = false;
    }
}
