import esbuild from 'esbuild';
import { mkdir, copyFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import { buildStyles, katexStyles } from './scripts/build-styles.mjs';

const embeddedKatexCSS = await katexStyles();
const development = process.argv.includes('--watch');

await mkdir('dist/zotero-atomic-notecraft', { recursive: true });
const pluginLicense = await readFile('LICENSE', 'utf8');
const thirdPartyNotices = await readFile('THIRD_PARTY_NOTICES.md', 'utf8');
const lockfile = JSON.parse(await readFile('package-lock.json', 'utf8'));
for (const [path, dependency] of Object.entries(lockfile.packages)) {
  if (!path.startsWith('node_modules/') || dependency.dev) continue;
  const name = path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length);
  if (!thirdPartyNotices.includes(`## ${name} ${dependency.version}\n`)) {
    throw new Error(`Update THIRD_PARTY_NOTICES.md for ${name}@${dependency.version} before building.`);
  }
}
const pluginNotice = 'Zotero Atomic Notecraft\nCopyright (c) 2026 Jeet Sukumaran\nSPDX-License-Identifier: AGPL-3.0-or-later';
const options = {
  entryPoints: ['src/main.ts'],
  bundle: true,
  external: ['obsidian', 'electron', '@electron/remote'],
  platform: 'node',
  format: 'cjs',
  target: 'es2022',
  outfile: 'main.js',
  sourcemap: development ? 'inline' : false,
  minify: !development,
  legalComments: 'inline',
  logLevel: 'info',
  banner: { js: `/*! ${pluginNotice}\n\n${pluginLicense}\n\n${thirdPartyNotices}\n*/` },
  plugins: [{
    name: 'inline-assets',
    setup(build) {
      build.onResolve({ filter: /\?(worker|text|raw)$/ }, args => ({ path: resolve(args.resolveDir, args.path.split('?')[0]), namespace: args.path.endsWith('?worker') ? 'worker' : 'text' }));
      build.onLoad({ filter: /.*/, namespace: 'worker' }, async args => {
        const result = await esbuild.build({ entryPoints: [args.path], bundle: true, write: false, platform: 'browser', format: 'iife', target: 'es2022', metafile: true, minify: !development });
        return { contents: result.outputFiles[0].text, loader: 'text', watchFiles: Object.keys(result.metafile.inputs) };
      });
      build.onLoad({ filter: /.*/, namespace: 'text' }, async args => ({ contents: args.path === resolve('node_modules/katex/dist/katex.min.css')
        ? embeddedKatexCSS : await readFile(args.path, 'utf8'), loader: 'text', watchFiles: [args.path] }));
    },
  }, {
    name: 'copy-installation-files',
    setup(build) {
      build.onEnd(async (result) => {
        if (result.errors.length > 0) return;
        for (const file of ['main.js', 'manifest.json', 'LICENSE', 'THIRD_PARTY_NOTICES.md']) {
          await copyFile(file, `dist/zotero-atomic-notecraft/${file}`);
        }
        await buildStyles();
        await copyFile('styles.css', 'dist/zotero-atomic-notecraft/styles.css');
      });
    },
  }],
};
if (development) {
  const context = await esbuild.context(options);
  await context.watch();
} else {
  await esbuild.build(options);
}
