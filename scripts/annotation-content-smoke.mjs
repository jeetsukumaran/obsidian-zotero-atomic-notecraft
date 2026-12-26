import { expect } from '@playwright/test';
import { readFile, writeFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';

export async function verifyAnnotationContent({ page, context, pluginID, vault, data, artifacts, checks, records, png }) {
  const settings = await page.evaluate(id => structuredClone(window.app.plugins.plugins[id].settings), pluginID);
  const originalRecords = structuredClone(records);
  const refresh = options => page.evaluate(({ id, options }) => window.app.plugins.plugins[id].session.refresh(options), { id: pluginID, options });
  const configure = patch => page.evaluate(async ({ id, patch }) => {
    const plugin = window.app.plugins.plugins[id]; Object.assign(plugin.settings, patch);
    await plugin.saveSettings(); await plugin.session.refresh();
  }, { id: pluginID, patch });
  const row = key => page.locator('.zan-workbench .tabulator-row:not(.tabulator-group)').filter({ has: page.locator(`.zan-flag-toggle[aria-label$="${key}"]`) });
  const cell = key => row(key).locator('.tabulator-cell[tabulator-field=c1]');
  const imagePath = join(data, 'cache/library/ANNOT002.png');
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.evaluate(id => window.app.commands.executeCommandById(`${id}:open-annotations-workbench`), pluginID);
  await expect(page.locator('.zan-workbench-status')).toContainText('2 filtered');
  await expect(page.locator('.tabulator-col:visible .tabulator-col-title')).toHaveText(['Flag', 'Reference', 'Annotation', 'Annotation tags', 'Reference tags', 'Created', 'Modified', 'Order']);
  await expect(cell('ANNOT001').locator('.zan-annotation-label')).toHaveText(['Comment']);
  await expect(cell('ANNOT001').locator('blockquote')).toContainText('Diversity depends on isolation.');
  await expect(cell('ANNOT001').locator('.zan-annotation-text').last()).toHaveText('Connect this to dispersal models.');
  await expect(cell('ANNOT002').locator('.zan-annotation-label')).toHaveText(['Comment']);
  await expect(cell('ANNOT002').locator('img')).toBeVisible();
  await expect(cell('ANNOT002').locator('.zan-annotation-text')).toHaveText('Species richness across islands');
  expect((await cell('ANNOT002').locator('.zan-image-thumbnail').boundingBox()).height).toBe(96);
  await row('ANNOT001').locator('.tabulator-cell[tabulator-field=c0]').click();
  await expect(page.locator('.zan-workbench-preview > h4')).toHaveText(['Comment']);
  checks.push('Annotation cells and previews label only Comment, quote highlights, and display images alongside comments.');

  const mixed = records.find(record => record.key === 'ANNOT002');
  await configure({ renderMarkdown: false });
  mixed.data.annotationText = '<b>Literal highlight</b>\n' + 'Long quoted evidence. '.repeat(15);
  mixed.data.annotationComment = '<i>Literal comment</i>\n' + 'An independent interpretation. '.repeat(12);
  await refresh();
  await expect(cell('ANNOT002').locator('.zan-annotation-label')).toHaveText(['Comment']);
  await expect(cell('ANNOT002').locator('b, i, script')).toHaveCount(0);
  await expect(cell('ANNOT002').locator('blockquote')).toHaveText(mixed.data.annotationText);
  await expect(cell('ANNOT002').locator('.zan-annotation-text').first()).toHaveCSS('white-space', 'nowrap');

  await page.evaluate(id => { window.app.setting.open(); window.app.setting.openTabById(id); }, pluginID);
  let settingsPage;
  await expect.poll(async () => {
    for (const candidate of context.pages()) if (await candidate.locator('.zan-settings').isVisible()) { settingsPage = candidate; return true; }
    return false;
  }).toBe(true);
  await settingsPage.setViewportSize({ width: 1300, height: 1000 });
  const setting = name => settingsPage.locator('.setting-item:visible').filter({ has: settingsPage.locator('.setting-item-name').getByText(name, { exact: true }) });
  await setting('Annotations workbench').click();
  await settingsPage.locator('.zan-settings-columns .zan-settings-entry:visible').filter({ has: settingsPage.getByText('Annotation', { exact: true }) }).getByLabel('Edit column', { exact: true }).click();
  const editor = settingsPage.locator('.zan-settings-editor:visible');
  await expect(editor.getByLabel('Content', { exact: true })).toHaveValue('text-or-image');
  await expect(editor.getByLabel('Content', { exact: true }).locator('option')).toHaveText(['Text', 'List', 'Annotation image', 'Highlight or image', 'Text or image', 'Has image']);
  await expect(editor.getByLabel('LiquidJS template')).toHaveValue('{{ annotation.combinedHighlightImageComment }}');
  await editor.getByLabel('Content', { exact: true }).selectOption('highlight-or-image');
  await expect(editor.getByLabel('LiquidJS template')).toBeHidden();
  await editor.getByLabel('Content', { exact: true }).selectOption('text-or-image');
  await expect(editor.getByLabel('LiquidJS template')).toBeVisible();
  await editor.getByLabel('Wrap text').click();
  await editor.getByLabel('Width preference').selectOption('long');
  await editor.getByRole('button', { name: 'Save', exact: true }).click();
  await page.evaluate(async id => { await window.app.plugins.plugins[id].saveQueue; }, pluginID);
  expect(JSON.parse(await readFile(join(vault, `.obsidian/plugins/${pluginID}/data.json`), 'utf8')).annotationWorkbenchColumns[1])
    .toMatchObject({ content: 'text-or-image', wrap: true, widthPreference: 'long' });
  if (settingsPage === page) await page.evaluate(() => window.app.setting.close()); else await settingsPage.close();
  await page.bringToFront();
  await refresh();
  await expect(cell('ANNOT002').locator('.zan-annotation-text').first()).toHaveCSS('white-space', 'pre-wrap');
  const fits = () => cell('ANNOT002').evaluate(cell => {
    const bounds = cell.getBoundingClientRect();
    return [...cell.querySelectorAll('.zan-annotation-label, .zan-annotation-text, .zan-image-thumbnail')].every(element => {
      const rect = element.getBoundingClientRect();
      return rect.bottom <= bounds.bottom + 1 && rect.right <= bounds.right + 1 && element.scrollWidth <= element.clientWidth + 1;
    });
  });
  await expect.poll(fits).toBe(true);
  const originalHeight = (await cell('ANNOT002').boundingBox()).height;
  const handle = page.locator('.zan-workbench .tabulator-col[tabulator-field=c1] + .tabulator-col-resize-handle');
  const bounds = await handle.boundingBox();
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await page.mouse.down(); await page.mouse.move(bounds.x - 80, bounds.y + bounds.height / 2, { steps: 8 }); await page.mouse.up();
  await expect.poll(async () => (await cell('ANNOT002').boundingBox()).height).toBeGreaterThan(originalHeight);
  await expect.poll(fits).toBe(true);
  for (const theme of ['theme-dark', 'theme-light']) {
    await page.evaluate(theme => { document.body.classList.remove('theme-dark', 'theme-light'); document.body.classList.add(theme); }, theme);
    await page.screenshot({ path: join(artifacts, `combined-annotation-${theme}.png`) });
  }
  checks.push('The settings editor retains both content options. Mixed literal text wraps independently, and row heights adjust after resizing without clipping labels, images, or comments.');

  await unlink(imagePath);
  mixed.data.annotationComment += ' Updated after refresh.';
  await refresh({ preserveView: true });
  await expect(cell('ANNOT002')).toContainText('Image unavailable');
  await expect(cell('ANNOT002').locator('blockquote')).toHaveText(mixed.data.annotationText);
  await expect(cell('ANNOT002').locator('.zan-annotation-text').last()).toHaveText(mixed.data.annotationComment);
  await writeFile(imagePath, png);
  await configure({ importImages: false });
  await expect(cell('ANNOT002').locator('img')).toBeVisible();
  checks.push('Unavailable image files leave highlight and comment visible; refresh restores thumbnails even when note image importing is disabled.');

  await configure({ annotationWorkbenchColumns: [settings.annotationWorkbenchColumns[0],
    { name: 'Highlight', content: 'highlight-or-image', template: '{{ invalid | invalid_filter }}', imageSize: 96 },
    settings.annotationWorkbenchColumns[1]] });
  await expect(cell('ANNOT002').locator('img')).toBeVisible();
  await expect(cell('ANNOT002')).not.toContainText('Literal comment');
  await expect(cell('ANNOT001')).toHaveText(records.find(record => record.key === 'ANNOT001').data.annotationText);
  await expect(row('ANNOT002').locator('.tabulator-cell[tabulator-field=c2]')).toContainText('Literal comment');
  checks.push('Highlight or image still ignores its template and suppresses image-associated text, while a neighboring Text or image column displays all sections.');

  for (let index = 0; index < 80; index++) {
    const record = structuredClone(mixed);
    record.key = record.data.key = `MIXED${String(index).padStart(3, '0')}`;
    record.data.annotationText = `Evidence ${index}`; record.data.annotationComment = `Comment ${index}`;
    records.push(record);
  }
  await writeFile(join(data, 'cache/library/MIXED030.png'), png);
  await configure({ annotationWorkbenchColumns: [settings.annotationWorkbenchColumns[0],
    { name: 'Wide', template: '{{ reference.title }}', widthPreference: 'extra-long' },
    { name: 'Wide again', template: '{{ reference.title }}', widthPreference: 'extra-long' }, settings.annotationWorkbenchColumns[1]] });
  const scrollTo = key => page.evaluate(key => window.app.workspace.getMostRecentLeaf().view.table.scrollToRow(`zotero-user-12345-${key}`, 'top', false), key);
  await expect(page.locator('.zan-workbench-status')).toContainText('82 filtered');
  const recycled = row('MIXED030').locator('.tabulator-cell[tabulator-field=c3]');
  await scrollTo('MIXED030');
  await expect(recycled).toContainText('Loading image');
  await expect(recycled.locator('img')).toHaveCount(0);
  await scrollTo('ANNOT001');
  await expect(recycled).toHaveCount(0);
  await scrollTo('MIXED030');
  await recycled.scrollIntoViewIfNeeded();
  await expect(recycled.locator('img')).toBeVisible();
  await expect(recycled.locator('.zan-annotation-text')).toHaveText(['Evidence 30', 'Comment 30']);
  await page.screenshot({ path: join(artifacts, 'combined-annotation-scrolling.png') });
  checks.push('Combined cells retain their labels and text through virtual scrolling, and image reads remain deferred until the image enters the viewport.');
  records.splice(0, records.length, ...originalRecords);
  await configure(settings);
}
