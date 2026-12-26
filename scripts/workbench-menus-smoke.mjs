import { expect } from '@playwright/test';
import { join } from 'node:path';

/** Real Obsidian menus and editors; all writes go to the isolated local API fixture. */
export async function verifyWorkbenchMenus({ page, pluginID, artifacts, checks, records, mutations, editorReads, holdTags }) {
  const library = records[0].library;
  records.push({ key: 'COMMENT1', version: 1, library, data: { itemType: 'note', parentItem: 'PARENT01', note: '<p>Research question</p>', tags: [{ tag: 'shared' }] } });
  records.find(record => record.key === 'PARENT01').data.tags.push({ tag: 'shared' });
  records.find(record => record.key === 'ANNOT001').data.tags.push({ tag: 'shared' });
  await page.evaluate(async id => { await window.app.plugins.plugins[id].session.refresh(); }, pluginID);
  const menu = name => page.locator('.menu-item:visible').filter({ has: page.getByText(name, { exact: true }) });
  const modal = () => page.locator('.modal:visible').last();
  const open = async kind => {
    await page.evaluate(async ({ id, kind }) => {
      const plugin = window.app.plugins.plugins[id]; await plugin.openWorkbench({}, 'tab', kind);
      window.__menuLeaf = window.app.workspace.getMostRecentLeaf();
    }, { id: pluginID, kind });
    await page.waitForFunction(kind => kind === 'tags' ? window.__menuLeaf.view.available() : window.__menuLeaf.view.rowActionsAvailable(), kind);
    return page.locator('.zan-workbench:visible').last();
  };
  let workbench;
  const rowMenu = async key => {
    const index = await page.evaluate(key => window.__menuLeaf.view.table.getRows('active').findIndex(row => row.getData().id.endsWith(key)), key);
    await workbench.locator('.tabulator-row').nth(index).locator('.tabulator-cell[tabulator-field="c0"]').click({ button: 'right' });
  };
  const rowAction = async (key, group, label) => { await rowMenu(key); await menu(group).hover(); await menu(label).click(); };
  const cases = [
    ['references', 'PARENT01', ['Bibliographic notes', 'Associated comment notes', 'Associated annotation notes'], 'Title'],
    ['comments', 'COMMENT1', ['Comment notes', 'Associated bibliographic notes', 'Associated annotation notes'], 'Note (HTML)'],
    ['attachments', 'ATTACH01', ['Associated bibliographic notes', 'Associated annotation notes', 'Associated comment notes'], 'Title'],
    ['annotations', 'ANNOT001', ['Annotation notes', 'Associated bibliographic notes'], 'Annotation text'],
  ];
  for (const [kind, key, groups, field] of cases) {
    workbench = await open(kind); await rowMenu(key);
    for (const group of groups) await expect(menu(group)).toBeVisible();
    await expect(menu('Open annotation notes')).toHaveCount(0);
    await expect(menu('Open bibliographic notes')).toHaveCount(0);
    await expect(menu('Add tags in Zotero…')).toHaveCount(0);
    await expect(menu('Open Zotero workbench for')).toBeVisible();
    await expect(menu('Associated References')).toHaveCount(0);
    expect(await page.locator('.menu:visible').last().locator('.menu-item').count()).toBeLessThanOrEqual(12);
    if (kind === 'references') await expect(menu('Citations and bibliography')).toBeVisible();
    if (kind === 'attachments') await expect(menu('Files and links')).toBeVisible();
    await page.screenshot({ path: join(artifacts, `${kind}-action-menu.png`) });
    for (const group of groups) {
      await menu(group).hover();
      const expected = group.toLowerCase().includes('bibliographic')
        ? ['Open bibliographic notes', 'Generate bibliographic notes']
        : group.toLowerCase().includes('annotation')
          ? ['Open annotation notes', 'Generate atomic annotation notes', 'Generate aggregate annotations note', 'Generate annotation notes to clipboard']
          : ['Open comment notes', 'Generate comment notes', 'Copy comment notes to clipboard', 'Generate aggregate comment note'];
      await expect.poll(() => page.locator('.menu:visible').last().locator('.menu-item-title').allTextContents()).toEqual(expected);
      await page.screenshot({ path: join(artifacts, `${kind}-${group.toLowerCase().replaceAll(' ', '-')}.png`) });
    }
    await menu('Open Zotero workbench for').hover();
    await expect(menu(kind === 'references' ? 'Associated Annotations' : 'Associated References')).toBeVisible();
    await menu('Zotero').hover();
    await expect(menu('Edit fields…')).toBeVisible();
    expect((await page.locator('.menu:visible').last().locator('.menu-item-title').allTextContents()).slice(0, 2)).toEqual(['Edit fields…', 'Edit tags…']);
    await menu('Edit fields…').click();
    await expect(modal()).toContainText('Edit Zotero fields');
    await expect(modal().getByLabel(field, { exact: true })).toBeVisible();
    await expect(modal().getByRole('button', { name: 'Review changes', exact: true })).toBeDisabled();
    await modal().getByLabel(field, { exact: true }).fill(kind === 'comments' ? '<p>Revised question</p>' : 'Revised value');
    await expect(modal().getByRole('button', { name: 'Review changes', exact: true })).toBeEnabled();
    await page.screenshot({ path: join(artifacts, `${kind}-field-editor.png`) });
    await modal().getByRole('button', { name: 'Cancel', exact: true }).click();
    expect(mutations).toHaveLength(0);
    await rowAction(key, groups.find(group => group.toLowerCase().includes('annotation')) ?? 'Annotation notes', 'Generate atomic annotation notes');
    await expect(modal()).toContainText(kind === 'annotations' ? '1 annotation' : '2 annotations');
    await modal().getByRole('button', { name: 'Cancel', exact: true }).click();
    const bibliography = groups.find(group => group.toLowerCase().includes('bibliographic'));
    await rowAction(key, bibliography, 'Generate bibliographic notes');
    await expect(modal()).toContainText('1 reference');
    await modal().getByRole('button', { name: 'Cancel', exact: true }).click();
    const beforeTags = editorReads.length;
    await rowAction(key, 'Zotero', 'Edit tags…');
    await expect(modal().locator('.zan-tag-editor-columns')).toBeVisible();
    expect(editorReads.slice(beforeTags).filter(value => { const url = new URL(value); return url.pathname.endsWith('/items') && !url.searchParams.has('itemKey'); })).toEqual([]);
    await modal().getByRole('button', { name: 'Cancel', exact: true }).click();
  }
  checks.push('All four row menus group note operations and start Zotero with the same field/tag editors; associated note actions capture the expected records.');

  workbench = await open('tags');
  await workbench.getByLabel('Action target', { exact: true }).selectOption('all-filtered');
  await workbench.getByRole('button', { name: 'Actions…', exact: true }).click();
  for (const [group, expected] of [
    ['Associated bibliographic notes', ['Open bibliographic notes', 'Generate bibliographic notes']],
    ['Associated comment notes', ['Open comment notes', 'Generate comment notes', 'Copy comment notes to clipboard']],
    ['Associated annotation notes', ['Open annotation notes', 'Generate atomic annotation notes', 'Generate aggregate annotations note', 'Generate annotation notes to clipboard']],
  ]) {
    await menu(group).hover();
    await expect.poll(() => page.locator('.menu:visible').last().locator('.menu-item-title').allTextContents()).toEqual(expected);
    await page.screenshot({ path: join(artifacts, `tags-${group.toLowerCase().replaceAll(' ', '-')}.png`) });
  }
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
  checks.push('Tags exposes the same supported note actions for its assigned records and owning References.');
  workbench = await open('annotations');

  const releaseTags = holdTags();
  await rowAction('ANNOT001', 'Zotero', 'Edit tags…');
  await expect(modal()).toContainText('Loading tag names');
  await modal().getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.waitForFunction(() => window.__menuLeaf.view.rowActionsAvailable(), { timeout: 2000 });
  releaseTags();
  await expect(page.locator('.zan-tag-editor-modal:visible')).toHaveCount(0);
  checks.push('Tag loading reads only selected items and tag names; cancellation releases the workbench before a delayed response returns.');

  await rowAction('ANNOT001', 'Zotero', 'Edit fields…');
  await modal().getByLabel('Annotation color', { exact: true }).fill('red');
  await expect(modal()).toContainText('six-digit hex color');
  await expect(modal().getByRole('button', { name: 'Review changes', exact: true })).toBeDisabled();
  await modal().getByLabel('Change Annotation color', { exact: true }).uncheck();
  await modal().getByLabel('Annotation comment', { exact: true }).fill('Edited through shared fields');
  await modal().getByRole('button', { name: 'Review changes', exact: true }).click();
  await expect(modal()).toContainText('Edited through shared fields');
  expect(mutations).toHaveLength(0);
  await modal().getByRole('button', { name: 'Apply changes', exact: true }).click();
  await expect(modal()).toContainText('1 changed');
  await modal().getByRole('button', { name: 'Close', exact: true }).click();
  await page.waitForFunction(() => window.__menuLeaf.view.rowActionsAvailable());
  expect(records.find(record => record.key === 'ANNOT001').data.annotationComment).toBe('Edited through shared fields');
  checks.push('Field editing reviews and writes only the selected native annotation field, then refreshes the workbench.');

  await rowAction('ANNOT001', 'Zotero', 'Edit tags…');
  let editor = page.locator('.zan-tag-editor-modal:visible');
  const existing = () => editor.getByRole('list', { name: 'Existing tag list', exact: true });
  const assigned = () => editor.getByRole('list', { name: 'Assigned tag list', exact: true });
  await expect(existing().getByRole('button', { name: 'theory', exact: true })).toHaveAttribute('aria-disabled', 'true');
  await existing().getByRole('button', { name: 'islands', exact: true }).dblclick();
  await expect(assigned().getByRole('button', { name: 'islands', exact: true })).toBeVisible();
  await assigned().getByRole('button', { name: 'theory', exact: true }).dblclick();
  await expect(existing().getByRole('button', { name: 'theory', exact: true })).toHaveAttribute('aria-disabled', 'false');
  await editor.getByLabel('New tag name', { exact: true }).fill('new-tag');
  await editor.getByRole('button', { name: 'Create and assign', exact: true }).click();
  await editor.getByLabel('Hide fully assigned tags', { exact: true }).check();
  await expect(existing().getByRole('button', { name: 'new-tag', exact: true })).toHaveCount(0);
  await editor.getByLabel('Filter assigned tags', { exact: true }).fill('shared');
  await assigned().getByRole('button', { name: 'shared', exact: true }).click({ button: 'right' });
  await menu('Rename tag…').click();
  await expect(modal().getByRole('button', { name: 'Apply across all (3)', exact: true })).toBeDisabled();
  await modal().getByLabel('Tag name', { exact: true }).fill('renamed-selection');
  await expect(modal().getByRole('button', { name: 'Apply across all (3)', exact: true })).toBeEnabled();
  await modal().getByRole('button', { name: 'Apply to 1 selected', exact: true }).click();
  await editor.getByLabel('Filter assigned tags', { exact: true }).fill('');
  await editor.getByLabel('Sort existing tags', { exact: true }).selectOption('match');
  await editor.getByLabel('Filter existing tags', { exact: true }).fill('sh');
  await expect(existing().getByRole('button', { name: 'shared', exact: true })).toBeVisible();
  await editor.getByLabel('Existing sort direction', { exact: true }).click();
  await editor.getByLabel('Filter existing tags', { exact: true }).fill('');
  await page.evaluate(() => { document.body.removeClass('theme-dark'); document.body.addClass('theme-light'); });
  await page.screenshot({ path: join(artifacts, 'tag-editor.png') });
  await page.evaluate(() => { document.body.removeClass('theme-light'); document.body.addClass('theme-dark'); });
  await page.screenshot({ path: join(artifacts, 'tag-editor-dark.png') });
  await page.evaluate(() => { document.body.removeClass('theme-dark'); document.body.addClass('theme-light'); });
  await page.setViewportSize({ width: 560, height: 900 });
  await expect(editor.getByRole('button', { name: 'Review changes', exact: true })).toBeVisible();
  expect(await editor.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  await page.screenshot({ path: join(artifacts, 'tag-editor-narrow.png') });
  await page.setViewportSize({ width: 1400, height: 1000 });
  expect(mutations).toHaveLength(1);
  await editor.getByRole('button', { name: 'Review changes', exact: true }).click();
  await expect(modal()).toContainText('renamed-selection');
  await modal().getByRole('button', { name: 'Apply changes', exact: true }).click();
  await expect(modal()).toContainText('1 changed');
  await modal().getByRole('button', { name: 'Close', exact: true }).click();
  await page.waitForFunction(() => window.__menuLeaf.view.rowActionsAvailable());
  expect(records.find(record => record.key === 'ANNOT001').data.tags.map(tag => tag.tag).sort()).toEqual(['islands', 'new-tag', 'renamed-selection']);
  expect(records.find(record => record.key === 'PARENT01').data.tags.some(tag => tag.tag === 'shared')).toBe(true);
  checks.push('The two-column tag editor supports assignment, unassignment, creation, fuzzy filtering, sorting, and counted selection-only rename in one reviewed operation.');

  await rowAction('ANNOT001', 'Zotero', 'Edit tags…');
  editor = page.locator('.zan-tag-editor-modal:visible');
  await expect(editor.getByLabel('Hide fully assigned tags', { exact: true })).toBeChecked();
  await existing().getByRole('button', { name: 'shared', exact: true }).click({ button: 'right' });
  await menu('Delete tag…').click();
  await expect(modal().getByRole('button', { name: 'Apply to 0 selected', exact: true })).toBeDisabled();
  await modal().getByRole('button', { name: 'Apply across all (2)', exact: true }).click();
  await editor.getByRole('button', { name: 'Review changes', exact: true }).click();
  await expect(modal()).toContainText('2 items will change');
  await expect(modal()).toContainText('COMMENT1'); await expect(modal()).toContainText('PARENT01');
  await modal().getByRole('button', { name: 'Apply changes', exact: true }).click();
  await expect(modal()).toContainText('2 changed');
  await modal().getByRole('button', { name: 'Close', exact: true }).click();
  await page.waitForFunction(() => window.__menuLeaf.view.rowActionsAvailable());
  expect(records.some(record => record.data.tags?.some(tag => tag.tag === 'shared'))).toBe(false);
  checks.push('Delete offers both counted scopes, disables the empty selection scope, reviews all affected library items, and preserves the remembered hide-assigned preference.');

  workbench = await open('references');
  await workbench.getByLabel('Action target', { exact: true }).selectOption('all-filtered');
  await workbench.getByRole('button', { name: 'Actions…', exact: true }).click();
  await menu('Bibliographic notes').hover(); await expect.poll(() => page.locator('.menu:visible').last().locator('.menu-item-title').allTextContents()).toEqual(['Open bibliographic notes', 'Generate bibliographic notes']);
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
  await workbench.locator('.tabulator-row[data-zotero-item$="PARENT01"]').getByRole('button', { name: 'Expand children', exact: true }).click();
  const child = workbench.locator('.zan-reference-comments .tabulator-row').first();
  await child.locator('.tabulator-cell[tabulator-field="c0"]').click({ button: 'right' });
  await expect(menu('Comment notes')).toBeVisible(); await menu('Zotero').hover(); await expect(menu('Edit tags…')).toBeVisible();
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
  checks.push('Toolbar actions and embedded child workbenches use the same grouped menus.');
}
