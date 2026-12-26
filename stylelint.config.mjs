import obsidian from 'stylelint-config-obsidianmd';

// Use the directory's review rules. The preset's base config adds formatting
// preferences that do not belong to the submission checks, including vendor CSS.
export default {
  plugins: obsidian.plugins,
  rules: {
    ...obsidian.rules,
    // Match the conservative Obsidian 1.11.4 baseline used in the supplied review.
    'plugin/no-unsupported-browser-features': [true, {
      ...obsidian.rules['plugin/no-unsupported-browser-features'][1],
      browsers: ['electron >= 39'],
    }],
  },
  ignoreFiles: ['node_modules/**', 'dist/**', 'coverage/**', 'verification/**'],
};
