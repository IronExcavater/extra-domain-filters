// Checks the built CSS against .browserslistrc and fails on a feature a listed browser lacks.
// Run it after a build: pnpm check:css
import { globSync, readFileSync } from "node:fs";
import browserslist from "browserslist";
import doiuse from "doiuse";
import postcss from "postcss";

// Enhancements that a browser without them skips, so the page still works there.
const IGNORED_FEATURES = [
    // Desktop Safari has no touch screen.
    "css-touch-action",
];

const browsers = browserslist();
const files = globSync(".output/*/**/*.css");
const problems = new Set();

if (files.length === 0) {
    console.error("No CSS in .output. Build the extension first.");
    process.exit(1);
}

for (const file of files) {
    const check = doiuse({
        browsers,
        ignore: IGNORED_FEATURES,
        // Caniuse calls small gaps partial, so only a browser with no support fails.
        onFeatureUsage: ({ feature, featureData, message }) => {
            if (featureData?.missing) problems.add(`${feature}: ${message}`);
        },
    });
    // PostCSS reads each file whole; the doiuse CLI reads chunks and breaks minified CSS.
    await postcss([check]).process(readFileSync(file, "utf8"), { from: file });
}

for (const problem of problems) console.error(problem);
console.log(`Checked ${files.length} CSS files for ${browsers.length} browser versions: ${problems.size} problems.`);
process.exitCode = problems.size > 0 ? 1 : 0;
