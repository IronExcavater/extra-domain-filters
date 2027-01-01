export const CHROME_WEB_STORE_URL =
    "https://chromewebstore.google.com/detail/extra-domain-filters/opblibcobnkicpdjkinngfcbjjnjldkg";
export const GITHUB_URL = "https://github.com/IronExcavater/extra-domain-filters";
export const SITE_URL = "https://extradomainfilters.com";
export const SUPPORT_EMAIL = "niclas.rogulski@gmail.com";

export type StoreBrowser = "chrome" | "edge" | "firefox" | "opera" | "safari";

/**
 * Where to get the extension in each browser. Edge, Opera and the App Store point at a
 * store search until their listings are live: swap in the listing URL then.
 */
export const STORE_LINKS: Readonly<Record<StoreBrowser, string>> = {
    chrome: CHROME_WEB_STORE_URL,
    edge: "https://microsoftedge.microsoft.com/addons/search/extra%20domain%20filters",
    firefox: "https://addons.mozilla.org/firefox/addon/extra-domain-filters/",
    opera: "https://addons.opera.com/en/search/?query=extra%20domain%20filters",
    safari: "https://apps.apple.com/au/mac/search?term=extra%20domain%20filters",
};
