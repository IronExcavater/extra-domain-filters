import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, URL } from "node:url";
import { defineConfig, type Plugin } from "vite";

import { SITE_URL } from "../../packages/shared/src/config/links";

const appRoot = fileURLToPath(new URL(".", import.meta.url));
const repositoryRoot = resolve(appRoot, "../..");
const PAGES = ["/", "/support/", "/privacy/", "/terms/", "/data-deletion/"];

/** The root files, written with the build: sitemap.xml (linked from the footer), robots.txt
 * pointing at it, the link-preview image index.html names, and the pictures in the API's emails. */
function rootFiles(): Plugin {
    return {
        name: "site-root-files",
        generateBundle() {
            this.emitFile({
                fileName: "preview.png",
                source: readFileSync(resolve(repositoryRoot, "docs/store/promo-marquee-1400x560.png")),
                type: "asset",
            });
            for (const fileName of ["email-logo.png", "email-hero.jpg"]) {
                this.emitFile({ fileName, source: readFileSync(resolve(appRoot, "src", fileName)), type: "asset" });
            }
            const urls = PAGES.map(page => `  <url><loc>${SITE_URL}${page}</loc></url>`).join("\n");
            this.emitFile({
                fileName: "sitemap.xml",
                source: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`,
                type: "asset",
            });
            this.emitFile({
                fileName: "robots.txt",
                source: `User-agent: *\nAllow: /\nSitemap: ${SITE_URL}/sitemap.xml\n`,
                type: "asset",
            });
        },
    };
}

export default defineConfig({
    root: appRoot,
    publicDir: resolve(repositoryRoot, "packages/assets"),
    plugins: [
        rootFiles(),
        {
            // Vite rebuilds the entry's script tag without blocking="render"; put it back, so
            // a page is drawn (and cross-faded into) only once its content is in.
            name: "site-render-blocking-entry",
            transformIndexHtml: {
                handler: html =>
                    html.replace(/<script type="module"(?![^>]*blocking)/, '<script type="module" blocking="render"'),
                order: "post",
            },
        },
    ],
    server: {
        host: "127.0.0.1",
        port: 5175,
        strictPort: true,
    },
    build: {
        // The site is all that's deployed: clear what an old build left, like the retired /auth/ page.
        emptyOutDir: true,
        outDir: resolve(repositoryRoot, "hosting"),
        sourcemap: false,
    },
});
