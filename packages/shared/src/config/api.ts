declare global {
    /** The API's base URL, fixed per build in wxt.config.ts. */
    const __API_URL__: string;
}

const PRODUCTION_API_URL = "https://extra-domain-filters.web.app/api";

/**
 * Store builds use the hosted API. Dev builds do too, unless VITE_API_URL points them at the
 * emulator (`pnpm emulators`): http://127.0.0.1:5001/extra-domain-filters/australia-southeast1/api.
 */
export function getApiUrl(override?: string): string {
    return (override || PRODUCTION_API_URL).replace(/\/$/, "");
}
