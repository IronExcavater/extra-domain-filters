import { join, resolve } from "node:path";
import { fileURLToPath, URL } from "node:url";
import { getApiUrl } from "@extra-domain-filters/shared/config/api";
import { loadEnv } from "vite";
import { defineConfig, type UserManifest } from "wxt";

const DOMAIN_MATCH_PATTERNS = ["*://domain.com.au/*", "*://www.domain.com.au/*"];
const appRoot = fileURLToPath(new URL(".", import.meta.url));
const repositoryRoot = resolve(appRoot, "../..");

const name = "Extra Domain Filters";
const description = "Extra filters, a blacklist and better saved searches for house hunting on domain.com.au.";
// Auto Icons draws each size from the brand SVG into icons/<size>.png (grey in dev builds).
const iconSizes = [16, 32, 48, 128];
const icons = Object.fromEntries(iconSizes.map(size => [size, `icons/${size}.png`]));
const permissions = ["storage", "alarms", "unlimitedStorage"];

// Store builds always use the hosted API; a dev build can point VITE_API_URL at the emulator.
function apiUrl(mode: string): string {
    return getApiUrl(mode === "development" ? loadEnv(mode, repositoryRoot, "VITE_").VITE_API_URL : undefined);
}

const chromium: UserManifest = { minimum_chrome_version: "116", permissions };

// Firefox needs a fixed ID and a data-collection declaration. Nothing is required: signing in asks
// for the account types (platform/dataConsent.ts), and Firefox has its own switch for usage data.
const firefox: UserManifest = {
    permissions,
    browser_specific_settings: {
        gecko: {
            id: "extra-domain-filters@extension",
            strict_min_version: "142.0",
            data_collection_permissions: {
                required: ["none"],
                optional: [
                    "authenticationInfo",
                    "personallyIdentifyingInfo",
                    "browsingActivity",
                    "technicalAndInteraction",
                ],
            },
        },
    },
};

// Safari: package the build with Xcode's safari-web-extension-converter.
const safari: UserManifest = { permissions };

const browserManifests: Record<string, UserManifest> = {
    chrome: chromium,
    edge: chromium,
    firefox,
    opera: chromium,
    safari,
};

// Dev mode finds Chrome and Firefox itself, but needs Edge's and Opera's install paths.
const binaries: Record<string, Record<string, string>> = {
    win32: {
        edge: "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
        opera: join(process.env.LOCALAPPDATA ?? "", "Programs/Opera/opera.exe"),
    },
    darwin: {
        edge: "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
        opera: "/Applications/Opera.app/Contents/MacOS/Opera",
    },
    linux: { edge: "/usr/bin/microsoft-edge", opera: "/usr/bin/opera" },
};

export default defineConfig({
    modules: ["@wxt-dev/auto-icons"],
    autoIcons: { baseIconPath: resolve(repositoryRoot, "packages/assets/icons/brand/icon.svg"), sizes: iconSizes },
    srcDir: "src",
    publicDir: resolve(repositoryRoot, "packages/assets"),
    imports: false,
    manifestVersion: 3,
    // A fixed port: when a second dev server picked 3001 the loaded extension kept listening
    // to the first and never reloaded.
    dev: { server: { port: 3000 } },
    // The Firefox sources zip WXT writes holds only this app; `pnpm zip:sources` replaces it.
    zip: { name: "extra-domain-filters" },
    webExt: {
        binaries: binaries[process.platform] ?? {},
        // Edge on Windows relaunches itself and drops the debug pipe without this switch.
        chromiumArgs: ["--edge-skip-compat-layer-relaunch"],
    },
    manifest: ({ browser, mode }) => ({
        name,
        description,
        action: { default_icon: icons },
        // The extension's own backend is its only other host: Firebase is reached through it.
        host_permissions: [
            ...DOMAIN_MATCH_PATTERNS,
            "https://auth.domain.com.au/*",
            `${new URL(apiUrl(mode)).origin}/*`,
        ],
        web_accessible_resources: [{ resources: ["fonts/F37Bolton-VF.ttf"], matches: DOMAIN_MATCH_PATTERNS }],
        ...(browserManifests[browser] ?? chromium),
    }),
    vite: ({ mode }) => ({
        envDir: repositoryRoot,
        define: { __API_URL__: JSON.stringify(apiUrl(mode)) },
    }),
});
