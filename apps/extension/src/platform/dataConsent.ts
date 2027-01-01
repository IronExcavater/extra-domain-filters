// Firefox asks people about data itself: the types wxt.config.ts lists as optional are off until
// the extension asks from a click, or they're switched on in about:addons. Other browsers have no
// such setting, so there the answer is always yes.
import { browser, type Browser } from "wxt/browser";

const ACCOUNT_DATA = ["authenticationInfo", "personallyIdentifyingInfo", "browsingActivity"];

// Not in the shared browser types, which follow Chrome.
type DataPermissions = Browser.permissions.Permissions & { data_collection?: string[] };

/** What signing in sends. Call it straight from the click: Firefox ignores a request made later. */
export async function requestAccountData(): Promise<void> {
    if (!import.meta.env.FIREFOX) return;
    const request: DataPermissions = { data_collection: ACCOUNT_DATA };
    if (await browser.permissions.request(request)) return;
    throw new Error("An account needs that permission to sync. Everything else works without one.");
}

/** Whether Firefox's own "technical and interaction data" switch is on. */
export async function canShareUsage(): Promise<boolean> {
    if (!import.meta.env.FIREFOX) return true;
    const granted: DataPermissions = await browser.permissions.getAll();
    return granted.data_collection?.includes("technicalAndInteraction") ?? false;
}

export function onAccountDataWithdrawn(handler: () => void): void {
    if (!import.meta.env.FIREFOX) return;
    browser.permissions.onRemoved.addListener((removed: DataPermissions) => {
        if (removed.data_collection?.some(type => ACCOUNT_DATA.includes(type))) handler();
    });
}
