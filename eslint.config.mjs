import obsidianmd from 'eslint-plugin-obsidianmd';

export default [
  { ignores: ['node_modules/**', 'dist/**', 'main.js', 'styles.css', 'verification/**', 'coverage/**', 'tests/**', 'scripts/**', 'packages/query-filters/test/**', '**/*.mjs'] },
  ...obsidianmd.configs.recommended,
  { files: ['**/*.ts'], languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } } },
  {
    files: ['**/*.ts'],
    rules: {
      '@typescript-eslint/no-require-imports': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      'obsidianmd/prefer-window-timers': 'error',
      'obsidianmd/no-global-this': 'error',
      'no-restricted-syntax': ['error',
        { selector: "CallExpression[callee.property.name='createElement']", message: 'Use Obsidian createEl/createDiv/createSpan helpers.' },
        { selector: "CallExpression[callee.property.name='createDocumentFragment']", message: 'Use Obsidian createFragment.' },
      ],
    },
  },
];
