import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import postcss from 'postcss';

/** Exported documents use KaTeX's original rules with self-contained fonts. */
export async function katexStyles() {
  const directory = resolve('node_modules/katex/dist');
  const css = await readFile(resolve(directory, 'katex.min.css'), 'utf8');
  const replacements = await Promise.all([...css.matchAll(/src:url\(([^)]+\.woff2)\)[^}]+/g)].map(async match =>
    [match[0], `src:url(data:font/woff2;base64,${(await readFile(resolve(directory, match[1]))).toString('base64')}) format("woff2")`]));
  return replacements.reduce((text, [original, embedded]) => text.replace(original, embedded), css);
}

/** Adapt dependency CSS for the supported Electron renderer and plugin cascade. */
export function vendorStyles(css, kind) {
  const root = postcss.parse(css);
  root.walkDecls(declaration => {
    // Vendor rules occupy a lower cascade layer; plugin rules supply theme values.
    declaration.important = false;
    if (kind === 'katex' && (['-ms-high-contrast-adjust', 'text-indent', '-webkit-clip-path', 'clip-path'].includes(declaration.prop)
      || declaration.prop === 'width' && ['-webkit-min-content', '-moz-min-content'].includes(declaration.value))) declaration.remove();
  });
  root.walkRules(rule => {
    if (kind === 'tabulator') rule.selector = rule.selector.replaceAll(':not(disabled)', ':not(:disabled)');
    if (kind === 'katex' && rule.selector === '.katex .katex-mathml') {
      // Keep MathML in the accessibility tree without painting it over the visual math.
      rule.append({ prop: 'opacity', value: '0' }, { prop: 'pointer-events', value: 'none' });
    }
  });
  return root.toString();
}

export async function buildStyles() {
  const [tabulator, license, math, plugin, content] = await Promise.all([
    readFile('node_modules/tabulator-tables/dist/css/tabulator.css', 'utf8'),
    readFile('node_modules/tabulator-tables/LICENSE', 'utf8'), katexStyles(),
    readFile('src/styles.css', 'utf8'), readFile('src/rich-content.css', 'utf8'),
  ]);
  const fonts = [];
  const mathRules = vendorStyles(math, 'katex').replace(/\bKaTeX_/g, 'ZanKaTeX_')
    .replace(/@font-face\{[^}]+\}/g, rule => { fonts.push(rule); return ''; });
  const vendor = await esbuild.transform(`@layer zan-vendor {\n.zan-workbench {\n${vendorStyles(tabulator, 'tabulator')}\n}\n.zan-rich-content {\n${mathRules}\n}\n}`, { loader: 'css', target: 'chrome100' });
  const notice = `/* Zotero Atomic Notecraft\nCopyright (c) 2026 Jeet Sukumaran\nSPDX-License-Identifier: AGPL-3.0-or-later\nFull license and dependency notices are included in main.js.\n\nTabulator\n${license}\n*/`;
  await writeFile('styles.css', `${notice}\n${fonts.join('\n')}\n${vendor.code}\n${plugin}\n${content}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await buildStyles();
