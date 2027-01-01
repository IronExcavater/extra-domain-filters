// Each file matches one pattern, so two tools never write the same file at once.
export default {
    // Types cross files, so the typecheck runs on the whole workspace, once.
    "*.{ts,js,mjs}": ["oxlint --fix", "prettier --write", () => "pnpm typecheck"],
    "*.css": ["stylelint --fix", "prettier --write"],
    "!*.{ts,js,mjs,css}": "prettier --write --ignore-unknown",
};
