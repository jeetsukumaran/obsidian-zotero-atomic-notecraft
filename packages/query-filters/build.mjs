import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
const root = fileURLToPath(new URL('.', import.meta.url));
const license = await readFile(new URL('LICENSE', import.meta.url), 'utf8');
for (const [format, extension] of [['esm', 'mjs'], ['iife', 'js']]) {
  await build({ absWorkingDir: root, entryPoints: ['src/index.ts'], bundle: true,
    platform: 'neutral', format, ...(format === 'iife' ? { globalName: 'QueryFilters' } : {}),
    target: 'es2022', outfile: `dist/query-filters.${extension}`,
    banner: { js: `/*! Query Filters — Copyright (c) 2026 Jeet Sukumaran\nSPDX-License-Identifier: AGPL-3.0-or-later\n${license}\n*/` } });
}
