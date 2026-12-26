import { expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export async function verifyGlobalFilters({ page, context, pluginID, vault, artifacts, checks, records }) {
  records.push({ key: 'CHILD001', version: 1, library: records[0].library, data: { itemType: 'note', parentItem: 'PARENT01', note: 'Private child' } });
  const ready = () => expect.poll(() => page.evaluate(id => { const s = window.app.plugins.plugins[id].session; return !!s.snapshot && !s.busy && !s.refreshing && !s.needsRefresh; }, pluginID)).toBe(true);
  const execute = async command => {
    await page.evaluate(command => window.app.commands.executeCommandById(command), `${pluginID}:${command}`);
    await ready();
  };
  await execute('open-annotations-workbench');
  const state = () => page.evaluate(id => {
    const plugin = window.app.plugins.plugins[id], catalog = plugin.session.snapshot.catalog;
    return { items: catalog.items.map(item => item.key), annotations: catalog.annotations.map(item => item.zt.itemKey),
      tags: catalog.items.flatMap(item => (item.data.tags ?? []).map(tag => tag.tag)), filters: plugin.settings.globalFilters };
  }, pluginID);
  const original = await state();
  await page.evaluate(id => { window.app.setting.open(); window.app.setting.openTabById(id); }, pluginID);
  let settingsPage;
  await expect.poll(async () => { for (const candidate of context.pages()) if (await candidate.locator('.zan-settings').isVisible()) { settingsPage = candidate; return true; } return false; }).toBe(true);
  settingsPage.on('pageerror', error => { throw error; });
  await settingsPage.setViewportSize({ width: 1200, height: 1100 });
  const row = name => settingsPage.locator('.setting-item:visible').filter({ has: settingsPage.locator('.setting-item-name').getByText(name, { exact: true }) });
  await expect(settingsPage.getByText('Policies', { exact: true })).toBeVisible();
  const globalBox = await row('Global filters').boundingBox(), errorBox = await row('Error handling').boundingBox();
  expect(globalBox.y).toBeLessThan(errorBox.y);
  await row('Error handling').getByRole('combobox').selectOption('skip-warn');
  await expect.poll(() => page.evaluate(id => window.app.plugins.plugins[id].settings.propertyErrorPolicy, pluginID)).toBe('skip-warn');
  await settingsPage.screenshot({ path: join(artifacts, 'settings-policies.png') });
  await row('Global filters').click();
  const editor = settingsPage.locator('.zan-settings-editor:visible');
  const group = kind => settingsPage.locator(`.zan-filters-${kind}:visible`);
  const add = (kind, mode) => group(kind).locator(`.zan-${mode}-header`).getByLabel('Add filter', { exact: true }).click();
  const save = async () => { await editor.getByRole('button', { name: 'Save', exact: true }).click(); await expect(editor).toHaveCount(0); };
  const textRule = async (kind, mode, value, field) => {
    await add(kind, mode);
    if (field) await editor.getByLabel('Field', { exact: true }).selectOption(field);
    await editor.getByLabel('Value', { exact: true }).fill(value); await save();
  };
  for (const [kind, name] of Object.entries({ references: 'Reference', comments: 'Child notes', annotations: 'Annotations', tags: 'Tags' })) {
    await expect(group(kind).getByText(name, { exact: true })).toBeVisible();
    for (const mode of ['Inclusion', 'Exclusion']) await expect(group(kind).getByRole('checkbox', { name: `${name} ${mode.toLowerCase()} filters enabled`, exact: true })).toBeChecked();
  }
  await settingsPage.screenshot({ path: join(artifacts, 'global-filters-empty.png') });
  await add('tags', 'inclusions');
  await editor.getByLabel('Value', { exact: true }).fill('/[/');
  await expect(editor.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
  await editor.getByLabel('Value', { exact: true }).fill('/^(theory|islands)$/i'); await save();
  expect([...(await state()).tags].sort()).toEqual(['islands', 'theory']);
  expect((await state()).items).toEqual(original.items);
  await textRule('tags', 'exclusions', '/^THEORY$/i');
  expect((await state()).tags).toEqual(['islands']);
  const tagInclusions = group('tags').getByRole('checkbox', { name: 'Tags inclusion filters enabled', exact: true });
  await tagInclusions.uncheck(); await ready();
  expect((await state()).tags).toContain('evolution');
  expect((await state()).tags).not.toContain('theory');
  await tagInclusions.check(); await ready();
  expect((await state()).tags).toEqual(['islands']);
  await page.evaluate(id => { window.filterPreviousSnapshot = window.app.plugins.plugins[id].session.snapshot; }, pluginID);
  await add('annotations', 'inclusions');
  await editor.getByLabel('Field', { exact: true }).selectOption('annotationColor');
  await expect(editor.getByRole('checkbox')).toHaveCount(8);
  for (const name of ['Yellow', 'Red']) await editor.getByRole('checkbox', { name, exact: true }).check();
  await settingsPage.screenshot({ path: join(artifacts, 'global-filters-colors.png') });
  await settingsPage.setViewportSize({ width: 780, height: 720 });
  expect(await editor.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  await settingsPage.screenshot({ path: join(artifacts, 'global-filters-colors-narrow.png') });
  await save();
  await settingsPage.setViewportSize({ width: 1200, height: 1100 });
  expect((await state()).annotations).toEqual(['ANNOT001']);
  const stale = await page.evaluate(id => { try { window.app.plugins.plugins[id].session.assertGlobalFilters(window.filterPreviousSnapshot.settings); } catch (error) { return error.message; } }, pluginID);
  expect(stale).toContain('Global filters changed');
  await textRule('annotations', 'exclusions', 'ANNOT001', 'key');
  expect((await state()).annotations).toEqual([]);
  await group('annotations').locator('.zan-exclusions-rule').getByLabel('Delete filter', { exact: true }).click(); await ready();
  expect((await state()).annotations).toEqual(['ANNOT001']);
  await textRule('comments', 'inclusions', '/private/i');
  expect((await state()).items).toContain('CHILD001');
  await textRule('comments', 'exclusions', '/private/i');
  expect((await state()).items).not.toContain('CHILD001');
  await textRule('references', 'inclusions', '/island/i');
  expect((await state()).items).not.toContain('NOANNOT1');
  await textRule('references', 'exclusions', '/island/i');
  expect((await state()).items).toEqual([]);
  await settingsPage.setViewportSize({ width: 1200, height: 1400 });
  await settingsPage.screenshot({ path: join(artifacts, 'global-filters-settings.png') });
  await settingsPage.setViewportSize({ width: 780, height: 900 });
  for (const kind of ['references', 'comments', 'annotations', 'tags']) {
    expect(await group(kind).evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  }
  await settingsPage.screenshot({ path: join(artifacts, 'global-filters-settings-narrow.png') });
  await execute('disable-references-filters');
  expect((await state()).items).toContain('PARENT01');
  expect((await state()).items).not.toContain('CHILD001');
  await execute('disable-all-filters');
  expect((await state()).items).toEqual(original.items);
  expect((await state()).tags).toContain('theory');
  await execute('enable-all-filters');
  expect((await state()).filters.references.inclusions.enabled).toBe(false);
  expect((await state()).filters.references.exclusions.enabled).toBe(false);
  await execute('disable-annotations-filters');
  expect((await state()).annotations).toEqual(original.annotations);
  expect((await state()).tags).not.toContain('theory');
  await execute('toggle-tags-filters');
  expect((await state()).tags).toContain('theory');
  await execute('disable-comments-filters');
  expect((await state()).items).toContain('CHILD001');
  const saved = JSON.parse(await readFile(join(vault, `.obsidian/plugins/${pluginID}/data.json`), 'utf8'));
  expect(saved.globalFilters).toEqual((await state()).filters);
  await page.evaluate(() => window.app.setting.close());
  const failedRefresh = await page.evaluate(async id => {
    const plugin = window.app.plugins.plugins[id], session = plugin.session, load = session.load;
    session.load = async () => { throw new Error('Fixture connection unavailable'); };
    try {
      await plugin.setGlobalFilters({ ...structuredClone(plugin.settings.globalFilters), enabled: false });
      return { saved: plugin.settings.globalFilters.enabled === false, cleared: !session.snapshot, blocked: session.needsRefresh };
    } finally { session.load = load; }
  }, pluginID);
  expect(failedRefresh).toEqual({ saved: true, cleared: true, blocked: true });
  await expect(page.locator('.zan-workbench .tabulator-row')).toHaveCount(0);
  await expect(page.locator('.zan-workbench-status')).toContainText('Refresh required');
  await execute('refresh-workbenches');
  expect((await state()).items).toEqual(original.items);
  checks.push('Policies contains Global filters followed by functioning Error handling; four target sections each have compact inclusion/exclusion controls.');
  checks.push('Both sets validate rules and refresh source records; any inclusion admits, exclusions win, independent checkboxes work, and annotation colors support multiple selection.');
  checks.push('Global and per-target commands persist the shared policy and reject stale actions; failed refresh clears old rows and recovers on retry.');
}
