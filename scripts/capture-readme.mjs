/** Capture the plugin in an isolated Obsidian vault using an approved library snapshot.
 * Run after npm run build. See docs/assets/README.md for input and theme settings.
 * The capture API accepts GET requests only; it never writes to a live Zotero library.
 */
import { chromium, expect } from '@playwright/test';
import { build } from 'esbuild';
import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { cp, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { revealWorkbenchAction } from './workbench-menu-helper.mjs';

const executable = process.env.OBSIDIAN_EXECUTABLE;
const snapshotPath = process.env.README_CAPTURE_DATA;
const themeDirectory = process.env.README_CAPTURE_THEME;
if (!executable || !snapshotPath || !themeDirectory) throw new Error('Set OBSIDIAN_EXECUTABLE, README_CAPTURE_DATA, and README_CAPTURE_THEME.');
const capture = JSON.parse(await readFile(snapshotPath, 'utf8'));
const theme = JSON.parse(await readFile(join(themeDirectory, 'manifest.json'), 'utf8'));
if (theme.name !== 'Gruvbox Calm') throw new Error('README captures require the Gruvbox Calm theme.');
const { records, collections, schema } = capture;
if (!Array.isArray(records) || !Array.isArray(collections) || !schema?.itemTypes || !capture.flowKeys?.length) throw new Error('Invalid capture snapshot.');
for (const key of [capture.referenceKey, capture.attachmentKey, capture.childNoteKey, capture.annotationKey, capture.imageAnnotationKey, ...capture.flowKeys]) {
  if (!records.some(record => record.key === key)) throw new Error(`Capture record ${key} is missing.`);
}
const temporary = await mkdtemp(join(tmpdir(), 'notecraft-readme-'));
const vault = join(temporary, 'Research demonstration');
const profile = join(temporary, 'profile');
const output = resolve(process.env.README_CAPTURE_OUTPUT || 'docs/assets');
const staged = join(temporary, 'assets');
const frames = join(temporary, 'frames');
const pluginID = 'zotero-atomic-notecraft';
const pluginDirectory = join(vault, '.obsidian/plugins', pluginID);
await Promise.all([mkdir(pluginDirectory, { recursive: true }), mkdir(profile), mkdir(staged), mkdir(frames)]);
await build({ stdin: { contents: "export { defaultSettings } from './src/defaults'; export { defaultNoteLinkMapping } from './src/note-links';", resolveDir: process.cwd() },
  outfile: join(temporary, 'defaults.cjs'), bundle: true, platform: 'node', format: 'cjs' });
const { defaultSettings, defaultNoteLinkMapping } = createRequire(import.meta.url)(join(temporary, 'defaults.cjs'));
const settings = defaultSettings();
const referenceCount = records.filter(record => !record.data.parentItem && record.data.itemType !== 'annotation').length;
const server = createServer((request, response) => {
  if (request.method !== 'GET') { response.writeHead(405); response.end('Documentation capture is read-only.'); return; }
  const url = new URL(request.url, 'http://localhost');
  response.setHeader('Content-Type', 'application/json');
  response.setHeader('Last-Modified-Version', '1');
  if (url.pathname.endsWith('/file/view/url')) {
    const key = url.pathname.split('/').at(-4);
    const file = capture.files[key];
    response.setHeader('Content-Type', 'text/plain');
    if (!file) { response.statusCode = 404; response.end('Attachment not in capture snapshot.'); return; }
    response.end(pathToFileURL(file).href); return;
  }
  let result;
  if (url.pathname === '/api/') result = {};
  else if (url.pathname.endsWith('/schema')) result = schema;
  else if (url.pathname.endsWith('/settings/tagColors')) result = capture.tagColors;
  else if (url.pathname.endsWith('/collections')) result = collections;
  else if (url.pathname.endsWith('/tags')) result = [...new Set(records.flatMap(r => (r.data.tags || []).map(t => t.tag)))].map(tag => ({ tag }));
  else if (url.pathname.endsWith('/items')) {
    let matches = records;
    if (url.searchParams.has('itemKey')) matches = matches.filter(r => url.searchParams.get('itemKey').split(',').includes(r.key));
    response.setHeader('Total-Results', String(matches.length));
    const start = Number(url.searchParams.get('start') || 0), limit = Number(url.searchParams.get('limit') || 100);
    result = matches.slice(start, start + limit);
  } else result = records.find(r => url.pathname.endsWith(`/items/${r.key}`));
  if (result === undefined) { response.statusCode = 404; result = {}; }
  response.end(JSON.stringify(result));
});
await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
Object.assign(settings, { connectionMethod: 'http', endpoint: `http://127.0.0.1:${server.address().port}`, libraryID: String(capture.libraryID),
  zoteroDataDirectory: capture.dataDirectory, maximumDefaultSidebarWidth: 260 });
settings.referenceWorkbenchColumns = settings.referenceWorkbenchColumns.filter(c => ['Authors', 'Year', 'Title', 'Tags'].includes(c.name));
settings.referenceWorkbenchColumns[0].widthPreference = 'short';
settings.referenceWorkbenchColumns[2].widthPreference = 'long';
settings.referenceWorkbenchColumns[2].wrap = true;
settings.referenceWorkbenchColumns[3].wrap = true;
settings.annotationWorkbenchColumns = settings.annotationWorkbenchColumns.filter(c => ['Reference', 'Annotation', 'Annotation tags'].includes(c.name));
settings.annotationWorkbenchColumns[0].wrap = true;
settings.annotationWorkbenchColumns[1].widthPreference = 'long';
settings.annotationWorkbenchColumns[1].wrap = true;
settings.annotationWorkbenchColumns[1].imageSize = 180;
settings.annotationWorkbenchColumns[2].wrap = true;
settings.commentWorkbenchColumns = settings.commentWorkbenchColumns.slice(0, 2);
settings.commentTitleTemplate = "{{ comment.note | split: '</h1>' | first | strip_html }}";
settings.commentWorkbenchColumns.forEach(column => { column.wrap = true; });
settings.attachmentWorkbenchColumns = settings.attachmentWorkbenchColumns.slice(0, 3);
settings.attachmentWorkbenchColumns.forEach(column => { column.wrap = true; });
settings.tagWorkbenchColumns[0].widthPreference = 'long';
settings.tagWorkbenchColumns[0].wrap = true;
settings.headingTemplate = "{% if annotation.tags.list.size > 0 %}{{ annotation.tags.list | first | split: ' > ' | last | split: ' :' | first | capitalize }}{% else %}{{ annotation.annotationComment | default: annotation.annotationText | strip_html | single_line | truncate: 80 }}{% endif %}";
settings.filenameTemplate = '{{ reference.citationKey }}/{{ annotation.heading | sanitizeFilepath }}';
settings.properties = settings.properties.filter(property => ['reference-bibliographic-note', 'annotation-key', 'annotation-page-label'].includes(property.name));
const concepts = defaultNoteLinkMapping('annotation-tags');
Object.assign(concepts, { propertyName: 'concepts', baseDirectory: 'Concepts', inclusionPatterns: ['^~Concept > '],
  pathTemplate: "{{ tag.name | split: ' > ' | last | split: ' :' | first }}" });
Object.assign(concepts.linkedNote, { create: true, update: true });
settings.annotationNoteLinks = [concepts];
for (const asset of ['main.js', 'manifest.json', 'styles.css']) await cp(join('dist', pluginID, asset), join(pluginDirectory, asset));
await writeFile(join(pluginDirectory, 'data.json'), JSON.stringify(settings));
await writeFile(join(vault, '.obsidian/community-plugins.json'), JSON.stringify([pluginID]));
await writeFile(join(vault, '.obsidian/app.json'), JSON.stringify({ showInlineTitle: true, propertiesInDocument: 'visible' }));
await cp(themeDirectory, join(vault, '.obsidian/themes/Gruvbox Calm'), { recursive: true });
await writeFile(join(vault, '.obsidian/appearance.json'), JSON.stringify({ theme: 'obsidian', cssTheme: 'Gruvbox Calm', accentColor: '' }));
await writeFile(join(profile, 'obsidian.json'), JSON.stringify({ vaults: { demo: { path: vault, ts: Date.now(), open: true } } }));
const child = spawn(executable, ['--no-sandbox', '--disable-gpu', '--ozone-platform=headless', '--remote-debugging-port=0', `--user-data-dir=${profile}`]);
let browser, page;
const errors = [];
try {
  const debug = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Obsidian debugging endpoint timed out.')), 20000);
    child.stderr.on('data', data => { const match = /DevTools listening on (ws:\/\/\S+)/.exec(String(data)); if (match) { clearTimeout(timeout); resolve(match[1]); } });
    child.once('error', reject);
    child.once('exit', code => { clearTimeout(timeout); reject(new Error(`Obsidian exited: ${code}`)); });
  });
  browser = await chromium.connectOverCDP(debug);
  const context = browser.contexts()[0];
  page = context.pages()[0] || await context.waitForEvent('page');
  await page.setViewportSize({ width: 1600, height: 940 });
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error' && message.text().includes('Zotero Atomic')) console.error(message.text()); });
  await page.waitForFunction(() => !!window.app?.plugins);
  await page.getByText('Trust author and enable plugins', { exact: true }).click();
  await page.waitForFunction(id => !!window.app.plugins.plugins[id], pluginID);
  await page.waitForFunction(() => document.body.classList.contains('theme-dark') && getComputedStyle(document.body).getPropertyValue('--gb-bg0').trim() === '#282828');
  await page.waitForTimeout(500);
  for (const candidate of context.pages()) if (candidate !== page) await candidate.close();
  await page.bringToFront();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.evaluate(() => { window.app.workspace.leftSplit.collapse(); window.app.workspace.rightSplit.collapse(); });
  const open = async kind => {
    await page.evaluate(async ({ id, kind }) => {
      await window.app.plugins.plugins[id].openWorkbench({}, 'tab', kind);
      window.__readmeView = window.app.workspace.getMostRecentLeaf().view;
    }, { id: pluginID, kind });
    await page.waitForFunction(() => window.__readmeView.available?.() || window.__readmeView.rowActionsAvailable?.());
    await page.waitForTimeout(400);
    return page.locator('.zan-workbench:visible').last();
  };
  const selectRecord = async (key, modifiers = [], column = 'c0') => {
    const id = await page.evaluate(key => {
      const entry = [...window.__readmeView.contexts].find(([, context]) => (context.zt.itemKey || context.zt.referenceKey) === key);
      if (!entry) throw new Error(`Workbench record ${key} is missing.`);
      return entry[0];
    }, key);
    await page.evaluate(async id => { await window.__readmeView.table.scrollToRow(id, 'top', true); }, id);
    const cell = await page.evaluateHandle(({ id, column }) => window.__readmeView.table.getRow(id).getCell(column).getElement(), { id, column });
    await cell.asElement().click({ modifiers, position: { x: 12, y: 12 } });
    await cell.dispose();
  };
  const shot = async name => { await page.mouse.move(1100, 60); await page.waitForTimeout(600); await page.screenshot({ path: join(staged, `${name}.png`) }); };
  const frame = async (name, park = true) => { if (park) await page.mouse.move(1100, 60); await page.waitForTimeout(350); const path = join(frames, `${name}.png`); await page.screenshot({ path }); return path; };
  const tour = [];
  let workbench = await open('references');
  await expect(workbench.locator('.zan-workbench-status')).toContainText(`${referenceCount} references`);
  await selectRecord(capture.referenceKey, [], 'c2');
  tour.push([await frame('tour-references'), 2]);
  await workbench.locator(`[data-zotero-item="user-${capture.libraryID}:${capture.referenceKey}"]`).getByRole('button', { name: 'Expand children', exact: true }).click();
  if (records.some(record => record.data.itemType === 'note' && record.data.parentItem === capture.referenceKey)) {
    await workbench.locator('.zan-reference-details').getByLabel('Compact view', { exact: true }).first().check();
  }
  await shot('references');
  tour.push([await frame('tour-expanded'), 3]);
  for (const [kind, file] of [['comments', 'child-notes'], ['attachments', 'attachments'], ['annotations', 'annotations']]) {
    workbench = await open(kind);
    if (kind === 'attachments') await selectRecord(capture.attachmentKey);
    else if (kind === 'annotations') await selectRecord(capture.annotationKey);
    else await selectRecord(capture.childNoteKey, [], 'c1');
    await shot(file);
    tour.push([await frame(`tour-${kind}`), 3]);
  }
  await selectRecord(capture.imageAnnotationKey);
  await expect(workbench.locator('img').first()).toBeVisible();
  tour.push([await frame('tour-image-annotation'), 3]);
  workbench = await open('tags');
  const evidence = workbench.locator('.zan-tags-table > .tabulator-tableholder > .tabulator-table > .tabulator-row').filter({ has: page.locator('[tabulator-field="c0"]', { hasText: capture.tagName }) });
  await evidence.locator('[tabulator-field="c0"]').click();
  await evidence.getByRole('button', { name: 'Expand assigned records', exact: true }).click();
  await evidence.evaluate(element => {
    const holder = element.closest('.tabulator-tableholder');
    holder.scrollTop += element.getBoundingClientRect().top - holder.getBoundingClientRect().top;
  });
  await shot('tags');
  tour.push([await frame('tour-tags'), 3]);
  workbench = await open('annotations');
  const flow = [[await frame('flow-all'), 2]];
  const query = workbench.getByLabel('Search Zotero', { exact: true });
  await query.fill(capture.query); await query.press('Enter');
  await page.waitForFunction(query => window.__readmeView.appliedText === query && window.__readmeView.valid, capture.query);
  flow.push([await frame('flow-filtered'), 3]);
  for (const [index, key] of capture.flowKeys.entries()) await selectRecord(key, index ? ['Control'] : []);
  await page.waitForFunction(count => window.__readmeView.mouseSelected.size === count, capture.flowKeys.length);
  await workbench.getByLabel('Action target', { exact: true }).selectOption('mouse-selected');
  await workbench.getByRole('button', { name: 'Actions…', exact: true }).click();
  await revealWorkbenchAction(page, 'Generate atomic annotation notes');
  const generateAction = page.locator('.menu-item:visible').filter({ has: page.getByText('Generate atomic annotation notes', { exact: true }) });
  await generateAction.hover();
  flow.push([await frame('flow-menu', false), 2]);
  await generateAction.click();
  const modal = page.locator('.modal:visible').last();
  await expect(modal).toContainText(`${capture.flowKeys.length} annotations`);
  const corresponding = modal.getByLabel('Create or update corresponding bibliographic notes', { exact: true });
  if (!await corresponding.evaluate(element => element.classList.contains('is-enabled'))) await corresponding.click();
  await shot('generate-notes');
  flow.push([await frame('flow-generate'), 3]);
  await modal.getByRole('button', { name: 'Generate', exact: true }).click();
  await expect(page.locator('.modal:visible')).toHaveCount(0);
  const generated = await page.evaluate(async ({ key, excerpt, count }) => {
    const files = window.app.vault.getMarkdownFiles();
    const annotations = files.filter(f => f.path.startsWith('References/Annotations/'));
    if (annotations.length !== count) throw new Error('Unexpected number of generated Annotation notes.');
    let note;
    for (const file of annotations) if ((await window.app.vault.read(file)).includes(key)) { note = file; break; }
    if (!note) throw new Error('Generated annotation note not found.');
    const body = await window.app.vault.read(note);
    if (!body.includes(excerpt) || !body.includes('zotero://') || !body.includes('[[Concepts/')) throw new Error('Generated note is missing its passage or links.');
    const topics = files.filter(f => f.path.startsWith('Concepts/'));
    if (!topics.length) throw new Error('Mapped concept notes were not created.');
    for (const topic of topics) if (!(await window.app.vault.read(topic)).includes('reference-annotations:')) throw new Error('A concept note is missing its backlinks.');
    window.app.vault.setConfig('showInlineTitle', true);
    window.app.workspace.updateOptions();
    await window.app.workspace.getMostRecentLeaf().openFile(note, { state: { mode: 'preview' } });
    return files.map(f => f.path);
  }, { key: capture.generatedKey, excerpt: capture.expectedExcerpt, count: capture.flowKeys.length });
  await page.waitForTimeout(1000);
  await shot('generated-note');
  flow.push([await frame('flow-result'), 4]);
  for (const [name, sequence] of [['workbench-tour', tour], ['annotation-to-notes', flow]]) {
    const list = join(frames, `${name}.txt`);
    await writeFile(list, sequence.map(([path, seconds]) => `file '${path}'\nduration ${seconds}\n`).join('') + `file '${sequence.at(-1)[0]}'\n`);
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list,
      '-filter_complex', '[0:v]fps=4,scale=1200:-1:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=3',
      '-loop', '0', join(staged, `${name}.gif`)]);
  }
  const failures = errors.filter(e => !e.includes('ResizeObserver loop'));
  if (failures.length) throw new Error(failures.join('\n'));
  await mkdir(output, { recursive: true });
  for (const name of ['references', 'child-notes', 'attachments', 'annotations', 'tags', 'generate-notes', 'generated-note']) await cp(join(staged, `${name}.png`), join(output, `${name}.png`));
  for (const name of ['workbench-tour', 'annotation-to-notes']) await cp(join(staged, `${name}.gif`), join(output, `${name}.gif`));
  await writeFile(join(temporary, 'capture.json'), JSON.stringify({ output, theme: theme.name, mode: 'dark', generated, errors }, null, 2));
  console.log(JSON.stringify({ output, temporary, generatedNotes: generated.length, screenshots: 7, animations: 2 }, null, 2));
} catch (error) {
  if (page) await page.screenshot({ path: join(temporary, 'failure.png') }).catch(() => {});
  console.error(`Capture artifacts: ${temporary}`);
  console.error(JSON.stringify({ errors }));
  console.error('Windows', browser?.contexts()[0].pages().map(candidate => candidate.url()));
  throw error;
} finally {
  await browser?.close();
  child.kill();
  await new Promise(resolve => server.close(resolve));
}
