import { join, resolve } from "node:path";
import { fileURLToPath, URL } from "node:url";
import { getAuthRuntime } from "@extra-domain-filters/shared/config/auth";
import { defineConfig, type UserManifest } from "wxt";

const DOMAIN_MATCH_PATTERNS = ["*://domain.com.au/*", "*://www.domain.com.au/*"];
const appRoot = fileURLToPath(new URL(".", import.meta.url));
const repositoryRoot = resolve(appRoot, "../..");

const name = "Extra Domain Filters";
const description = "Extra filters, a blacklist and better saved searches for house hunting on domain.com.au.";
// Auto Icons draws each size from the brand SVG into icons/<size>.png (grey in dev builds).
const iconSizes = [16, 32, 48, 128];
const icons = Object.fromEntries(iconSizes.map(size => [size, `icons/${size}.png`]));
const permissions = ["storage", "alarms", "unlimitedStorage", "activeTab"];

// Chromium (Chrome, Edge, Opera) signs in to Google, Apple and Facebook through an offscreen
// document that frames the hosted sign-in page.
const chromium: UserManifest = {
    minimum_chrome_version: "116",
    permissions: [...permissions, "offscreen"],
};

// Firefox has no offscreen documents (its users sign in by email) and needs a fixed ID and a
// data-collection declaration: nothing is required; sync, its sign-in and the anonymous
// analytics only run once someone signs in.
const firefox: UserManifest = {
    permissions,
    browser_specific_settings: {
        gecko: {
            id: "extra-domain-filters@extension",
            strict_min_version: "142.0",
            data_collection_permissions: {
                required: ["none"],
                optional: ["authenticationInfo", "personallyIdentifyingInfo", "technicalAndInteraction"],
            },
        },
    },
};

// Safari: as Firefox, without offscreen documents. Package the build with Xcode's
// safari-web-extension-converter.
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
    manifest: ({ browser, mode }) => {
        const authRuntime = getAuthRuntime(mode);

        return {
            name,
            description,
            action: { default_icon: icons },
            content_security_policy: {
                extension_pages: `script-src 'self'; object-src 'self'; frame-src ${authRuntime.bridgeOrigin}`,
            },
            host_permissions: [
                ...DOMAIN_MATCH_PATTERNS,
                "https://auth.domain.com.au/*",
                "https://firestore.googleapis.com/*",
                "https://identitytoolkit.googleapis.com/*",
                "https://securetoken.googleapis.com/*",
                `${authRuntime.bridgeOrigin}/*`,
            ],
            web_accessible_resources: [
                {
                    resources: ["fonts/F37Bolton-VF.ttf", "offscreen.html"],
                    matches: DOMAIN_MATCH_PATTERNS,
                },
            ],
            ...(browserManifests[browser] ?? chromium),
        };
    },
    hooks: {
        // The sign-in page's content script (entrypoints/auth-bridge.content.ts) matches the
        // production page; dev builds talk to the local one instead.
        "build:manifestGenerated": (wxt, manifest) => {
            const { bridgeOrigin } = getAuthRuntime(wxt.config.mode);
            for (const script of manifest.content_scripts ?? []) {
                script.matches = script.matches?.map(match =>
                    match.startsWith("https://extra-domain-filters.web.app/auth/") ? `${bridgeOrigin}/auth/*` : match,
                );
            }
        },
    },
    vite: ({ mode }) => {
        const authRuntime = getAuthRuntime(mode);
        return {
            envDir: repositoryRoot,
            define: {
                __AUTH_BRIDGE_URL__: JSON.stringify(authRuntime.bridgeUrl),
                __AUTH_BRIDGE_MODE__: JSON.stringify(authRuntime.mode),
            },
        };
    },
});
