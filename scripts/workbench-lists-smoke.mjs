import { searchSettings } from './search-settings-smoke.mjs';
import { expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

/** Verify list settings and rendered rows in the isolated Obsidian vault. */
export async function verifyWorkbenchLists({ page, context, pluginID, vault, artifacts, checks, records }) {
  const long = 'a-long-tag-with-enough-unbroken-characters-to-wrap-across-several-lines-in-a-narrow-column';
  const referenceTags = ['reference', 'one, two', '<b>literal</b>', long];
  const annotationTags = ['annotation', 'one, two', 'one, two', '<img src=x onerror=alert(1)>', long];
  records.find(record => record.key === 'PARENT01').data.tags = referenceTags.map(tag => ({ tag }));
  records.find(record => record.key === 'ANNOT001').data.tags = annotationTags.map(tag => ({ tag }));
  const execute = command => page.evaluate(command => window.app.commands.executeCommandById(command), `${pluginID}:${command}`);
  const workbench = page.locator('.zan-workbench:visible').last();
  const refresh = () => workbench.getByRole('button', { name: 'Refresh', exact: true }).click();
  const saved = async () => {
    await page.evaluate(async id => { await window.app.plugins.plugins[id].saveQueue; }, pluginID);
    return JSON.parse(await readFile(join(vault, `.obsidian/plugins/${pluginID}/data.json`), 'utf8'));
  };

  for (const kind of ['annotations', 'references']) {
    const annotations = kind === 'annotations';
    const name = annotations ? 'Annotation tags' : 'Tags';
    const columnIndex = annotations ? 2 : 4;
    const id = annotations ? 'zotero-user-12345-ANNOT001' : 'user-12345:PARENT01';
    const emptyID = annotations ? 'zotero-user-12345-ANNOT002' : 'user-12345:NOANNOT1';
    const settingsKey = annotations ? 'annotationWorkbenchColumns' : 'referenceWorkbenchColumns';
    const scope = annotations ? 'annotation' : 'reference';
    await page.setViewportSize({ width: 2400, height: 1000 });
    await execute(annotations ? 'open-annotations-workbench' : 'open-references-workbench');
    const row = workbench.locator('.tabulator-row').filter({ has: page.locator(`.zan-flag-toggle[aria-label$="${id}"]`) });
    const cell = row.locator(`.tabulator-cell[tabulator-field="c${columnIndex}"]`);
    await expect(cell.locator('li')).toHaveText(annotations ? annotationTags : referenceTags);
    await expect(cell.locator('b, img, script')).toHaveCount(0);
    checks.push(`${kind}: the default tag column renders separate list items and displays markup literally.`);

    await page.evaluate(id => { window.app.setting.open(); window.app.setting.openTabById(id); }, pluginID);
    let settingsPage;
    await expect.poll(async () => {
      for (const candidate of context.pages()) if (await candidate.locator('.zan-settings').isVisible()) { settingsPage = candidate; return true; }
      return false;
    }).toBe(true);
    await settingsPage.setViewportSize({ width: 1300, height: 1000 });
    const setting = name => settingsPage.locator('.setting-item:visible').filter({ has: settingsPage.locator('.setting-item-name').getByText(name, { exact: true }) });
    await expect(setting('Workbench')).toHaveCount(0);
    await expect(setting('Annotations workbench')).toBeVisible();
    await setting(annotations ? 'Annotations workbench' : 'References workbench').click();
    await setting('Note').screenshot({ path: join(artifacts, `${kind}-refresh-note.png`) });
    const column = settingsPage.locator('.zan-settings-columns .zan-settings-entry:visible').filter({ has: settingsPage.locator('.setting-item-name').getByText(name, { exact: true }) });
    const editor = settingsPage.locator('.zan-settings-editor:visible');
    await column.getByLabel('Edit column', { exact: true }).click();
    await expect(editor.getByLabel('Content', { exact: true })).toHaveValue('list');
    await expect(editor.getByLabel('Content', { exact: true }).locator('option')).toHaveText(annotations
      ? ['Text', 'List', 'Annotation image', 'Highlight or image', 'Text or image', 'Has image'] : ['Text', 'List']);
    await editor.getByLabel('Content', { exact: true }).selectOption('text');
    await editor.getByLabel('LiquidJS template').fill(`{{ ${scope}.tags.string }}`);
    await editor.getByRole('button', { name: 'Save', exact: true }).click();
    expect((await saved())[settingsKey][columnIndex].content).toBe('text');
    await column.getByLabel('Edit column', { exact: true }).click();
    await editor.getByLabel('Content', { exact: true }).selectOption('list');
    await expect(editor.getByLabel('LiquidJS template')).toBeVisible();
    await editor.getByLabel('LiquidJS template').fill(`{{ ${scope}.tags.list }}`);
    await editor.getByLabel('Width preference').selectOption('short');
    await editor.getByLabel('Wrap text').click();
    await settingsPage.screenshot({ path: join(artifacts, `${kind}-list-settings.png`) });
    await editor.getByRole('button', { name: 'Save', exact: true }).click();
    expect((await saved())[settingsKey][columnIndex]).toMatchObject({ content: 'list', wrap: true, template: `{{ ${scope}.tags.list }}` });
    if (settingsPage === page) await page.evaluate(() => window.app.setting.close());
    else await settingsPage.close();
    await page.bringToFront();
    await page.setViewportSize({ width: 2400, height: 1000 });
    await refresh();
    await expect(cell.locator('li')).toHaveText(annotations ? annotationTags : referenceTags);
    const empty = workbench.locator('.tabulator-row').filter({ has: page.locator(`.zan-flag-toggle[aria-label$="${emptyID}"]`) });
    await expect(empty.locator(`.tabulator-cell[tabulator-field="c${columnIndex}"] li`)).toHaveCount(0);
    await expect(cell.locator('li').last()).toHaveCSS('white-space', 'pre-wrap');
    const fits = () => cell.evaluate(cell => {
      const bounds = cell.getBoundingClientRect();
      return [...cell.querySelectorAll('li')].every(item => {
        const rect = item.getBoundingClientRect();
        return rect.bottom <= bounds.bottom + 1 && rect.right <= bounds.right + 1 && item.scrollWidth <= item.clientWidth + 1;
      });
    });
    await expect.poll(fits).toBe(true);
    const height = (await cell.boundingBox()).height;
    const width = (await cell.boundingBox()).width;
    await cell.scrollIntoViewIfNeeded();
    const handle = workbench.locator(`.tabulator-col[tabulator-field="c${columnIndex}"] + .tabulator-col-resize-handle`);
    await handle.hover();
    const box = await handle.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 - 80, box.y + box.height / 2, { steps: 8 });
    await page.mouse.up();
    await expect.poll(async () => (await cell.boundingBox()).width).toBeCloseTo(Math.max(40, width - 80), 0);
    await expect.poll(async () => (await cell.boundingBox()).height).toBeGreaterThan(height);
    await expect.poll(fits).toBe(true);
    await cell.click();
    await expect(workbench.getByLabel('Action target')).toBeVisible();
    await page.setViewportSize({ width: 1100, height: 900 });
    await cell.scrollIntoViewIfNeeded();
    await cell.locator('li').first().hover();
    await expect(cell).toBeInViewport();
    await expect.poll(fits).toBe(true);
    await workbench.screenshot({ path: join(artifacts, `${kind}-list-column.png`) });
    await searchSettings(workbench, dialog => dialog.getByLabel('Search target', { exact: true }).selectOption('custom'));
    await workbench.getByLabel('Search Zotero', { exact: true }).fill(annotations ? 'annotation' : 'literal');
    await expect(workbench.locator('.tabulator-row:not(.tabulator-group)')).toHaveCount(1);
    await expect(cell.locator('li')).toHaveCount(annotations ? annotationTags.length : referenceTags.length);
    await workbench.getByLabel('Search Zotero', { exact: true }).fill('');
    await expect(workbench.locator('.tabulator-row:not(.tabulator-group)')).toHaveCount(2);
    await workbench.locator(`.tabulator-col[tabulator-field="c${columnIndex}"]`).click();
    await expect.poll(() => page.evaluate(() => window.app.workspace.getMostRecentLeaf().view.table.getData('active')[0].id)).toBe(emptyID);
    checks.push(`${kind}: List saves through the column editor, preserves duplicate items, wraps without clipping after resizing, supports empty lists, search, selection, and sorting.`);
  }
  await page.evaluate(async id => { await window.app.plugins.disablePlugin(id); await window.app.plugins.enablePlugin(id); }, pluginID);
  const persisted = await saved();
  expect(persisted.annotationWorkbenchColumns[2]).toMatchObject({ content: 'list', wrap: true });
  expect(persisted.referenceWorkbenchColumns[4]).toMatchObject({ content: 'list', wrap: true });
  checks.push('Both list column configurations persist after reloading the plugin.');
}
