declare global {
    /** The API's base URL, fixed per build in wxt.config.ts. */
    const __API_URL__: string;
}

// The function's own URL, not a Hosting rewrite: there the caller's address can be trusted for
// rate limits (see apps/api/src/http.ts). Change PUBLIC_API_URL in apps/api with it.
const PRODUCTION_API_URL = "https://api-545632371936.australia-southeast1.run.app";

/**
 * Store builds use the hosted API. Dev builds do too, unless VITE_API_URL points them at the
 * emulator (`pnpm emulators`): http://127.0.0.1:5001/extra-domain-filters/australia-southeast1/api.
 */
export function getApiUrl(override?: string): string {
    return (override || PRODUCTION_API_URL).replace(/\/$/, "");
}
