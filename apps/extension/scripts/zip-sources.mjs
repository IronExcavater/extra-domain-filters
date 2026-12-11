// Firefox's reviewers rebuild the extension from this zip, so it holds the workspace the
// extension builds from (packages/shared and packages/assets too): the committed files only,
// so .env and local test pages never get in. Commit before running it.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const output = `.output/extra-domain-filters-${version}-sources.zip`;
execFileSync("git", [
    "archive", "--format=zip", "-o", output, "HEAD", "--",
    "../..", ":(exclude,top)apps/site", ":(exclude,top)apps/auth", ":(exclude,top)docs", ":(exclude,top)firebase",
], { stdio: "inherit" });
console.log(`Wrote ${output}`);
