export type AccountProvider = "apple" | "facebook" | "google";

interface AccountCapabilities {
    apple: boolean;
    emailPassword: boolean;
    facebook: boolean;
    google: boolean;
}

export interface AccountProfile {
    displayName?: string;
    email?: string;
    emailVerified: boolean;
    photoUrl?: string;
    providers: Array<AccountProvider | "email">;
    uid: string;
}

export interface AccountState {
    capabilities: AccountCapabilities;
    configured: boolean;
    profile?: AccountProfile;
    status: "signed-in" | "signed-out" | "unavailable";
}

// Every method works in every browser: email through the API, providers through a tab.
// Facebook only lets the app's own team sign in until Meta has verified a business for it
// (docs/authentication.md). Turn it on here once the app is published there.
export const CAPABILITIES: AccountCapabilities = { apple: true, emailPassword: true, facebook: false, google: true };
