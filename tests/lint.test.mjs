import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { ESLint } from 'eslint';
import stylelint from 'stylelint';
import cssConfig from '../stylelint.config.mjs';
import { vendorStyles } from '../scripts/build-styles.mjs';

const eslint = new ESLint();

test('source lint rejects every source-warning category from the directory review', async () => {
  const [result] = await eslint.lintText(`import { ButtonComponent } from 'obsidian';
    const desktop = require('@electron/remote') as unknown;
    const timer = setTimeout(() => {}, 1); clearTimeout(timer);
    const host = globalThis;
    const element = document.createElement('span');
    [1].forEach(() => new ButtonComponent(element));
    export { desktop, host, element };`, { filePath: 'src/ui/library-tag-operations.ts' });
  const rules = result.messages.map(message => message.ruleId);
  for (const rule of ['@typescript-eslint/no-require-imports', 'obsidianmd/prefer-window-timers',
    'obsidianmd/no-global-this', 'no-restricted-syntax', '@typescript-eslint/no-misused-promises']) {
    assert.ok(rules.includes(rule), `Missing review check: ${rule}`);
  }
  assert.equal(rules.filter(rule => rule === 'obsidianmd/prefer-window-timers').length, 2);
});

test('timer and worker checks cannot disappear under directory-wide exemptions', async () => {
  const [service] = await eslint.lintText('export const timer = setTimeout(() => {}, 1);', { filePath: 'src/templates.ts' });
  assert.ok(service.messages.some(message => message.ruleId === 'obsidianmd/prefer-window-timers'));
  const [worker] = await eslint.lintText('export const worker = globalThis;', { filePath: 'src/workbench/name-search-worker.ts' });
  assert.ok(worker.messages.some(message => message.ruleId === 'obsidianmd/no-global-this'));
});

test('CSS lint rejects dependency and plugin mistakes reported by the directory', async () => {
  const result = await stylelint.lint({ config: cssConfig, code: `
    .tabulator-page:not(disabled):hover { color: red !important; width: 1px; width: 2px; }
    .preview:has(img) { clip-path: inset(50%); }
  ` });
  const rules = new Set(result.results[0].warnings.map(warning => warning.rule));
  for (const rule of ['declaration-no-important', 'declaration-block-no-duplicate-properties',
    'selector-type-no-unknown', 'selector-pseudo-class-disallowed-list', 'color-named',
    'plugin/no-unsupported-browser-features']) assert.ok(rules.has(rule), `Missing CSS review check: ${rule}`);
});

test('vendor adaptation retains math accessibility and fixes disabled pagination', async () => {
  const math = vendorStyles(await readFile('node_modules/katex/dist/katex.min.css', 'utf8'), 'katex');
  const table = vendorStyles(await readFile('node_modules/tabulator-tables/dist/css/tabulator.css', 'utf8'), 'tabulator');
  assert.match(table, /\.tabulator-page:not\(:disabled\):hover/);
  const mathml = math.match(/\.katex \.katex-mathml\{([^}]+)\}/)?.[1];
  assert.ok(mathml);
  assert.match(mathml, /opacity:0/);
  assert.match(mathml, /position:absolute/);
  assert.doesNotMatch(mathml, /display:none|visibility:hidden|clip-path/);
  assert.doesNotMatch(math + table, /!important|width:-(?:webkit|moz)-min-content/);
});
