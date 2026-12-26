// Deletes build output and caches, but keeps the dependencies.
import { globSync, rmSync } from "node:fs";

const generated = globSync([
    ".turbo",
    "hosting",
    "{apps,packages}/*/{.turbo,.output,.wxt,dist}",
    "{apps,packages}/*/node_modules/{.cache,.vite}",
]);

for (const path of generated) rmSync(path, { recursive: true, force: true });
