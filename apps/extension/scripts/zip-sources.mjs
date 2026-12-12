// Firefox's reviewers rebuild the extension from this zip, so it holds the workspace the
// extension builds from (packages/shared and packages/assets too): the committed files only,
// so .env and local test pages never get in. Commit before running it.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const app = fileURLToPath(new URL("..", import.meta.url));
const { version } = JSON.parse(readFileSync(`${app}/package.json`, "utf8"));
const output = `${app}/.output/extra-domain-filters-${version}-sources.zip`;
execFileSync(
    "git",
    [
        "archive",
        "--format=zip",
        "-o",
        output,
        "HEAD",
        "--",
        ".",
        ":(exclude)apps/site",
        ":(exclude)apps/auth",
        ":(exclude)docs",
        ":(exclude)firebase",
    ],
    { cwd: fileURLToPath(new URL("../../..", import.meta.url)), stdio: "inherit" },
);
console.log(`Wrote ${output}`);
