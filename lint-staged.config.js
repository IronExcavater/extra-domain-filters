export default {
    // Types cross files, so the typecheck runs on the whole workspace, once.
    '*.ts': ['oxlint --fix', () => 'pnpm typecheck'],
    '*.css': ['stylelint --fix'],
};
