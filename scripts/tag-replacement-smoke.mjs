import { expect } from '@playwright/test';
import { join } from 'node:path';

export async function verifyTagReplacement({ page, context, pluginID, artifacts, checks, records, mutations, writeControls }) {
  const library = records[0].library, literal = 'Topic/[a.b]+($1)';
  for (const key of ['PARENT01', 'ATTACH01', 'ANNOT001']) {
    const record = records.find(item => item.key === key);
    record.data.tags = [...(record.data.tags ?? []), { tag: literal, type: 1 }];
  }
  records[0].data.tags.push({ tag: 'Topic/one' }, { tag: 'topic/two' },
    ...Array.from({ length: 105 }, (_, i) => ({ tag: `Unchanged ${String(i).padStart(3, '0')}` })));
  records.push(
    { key: 'COMMENT1', version: 1, library, data: { itemType: 'note', parentItem: 'PARENT01', note: '<p>A comment</p>', tags: [{ tag: literal }] } },
    { key: 'GROUPREF', version: 1, library: { type: 'group', id: 9876, name: 'Research group' }, data: { itemType: 'book', title: 'Group reference', tags: [{ tag: literal }], collections: [] } },
  );
  const execute = (command, target = page) => target.evaluate(command => window.app.commands.executeCommandById(command), `${pluginID}:${command}`);
  const dialog = target => target.locator('.zan-tag-replacement-modal');
  const modal = page.locator('.zan-review-modal');
  await execute('find-and-replace-zotero-tags');
  const preview = dialog(page);
  await expect(preview.locator('.zan-review-summary')).toHaveText('0 of 111 tags matched; 111 unmatched. 0 of 111 tags will be changed. 111 tags unchanged.');
  await expect(preview.getByLabel('Show tags')).toHaveValue('matched');
  await expect(preview.getByLabel('Show tags').locator('option')).toHaveText(['Matched tags', 'Changed tags', 'Unmatched tags', 'Unchanged tags', 'All tags']);
  await expect(preview.locator('tbody tr')).toHaveCount(0);
  await expect(preview.getByLabel('Regex flags')).toHaveValue('g');
  await expect(preview.getByRole('button', { name: 'Apply' })).toBeDisabled();
  await preview.getByLabel('Find', { exact: true }).fill('^topic/(?<name>one|two)$');
  await preview.getByLabel('Replace', { exact: true }).fill('Topic/$1');
  await preview.getByLabel('Regex flags').fill('gi');
  await expect(preview.locator('tbody tr')).toHaveCount(2);
  await expect(preview.locator('.zan-review-summary')).toHaveText('2 of 111 tags matched; 109 unmatched. 1 of 111 tags will be changed. 110 tags unchanged. 1 records will change.');
  await expect(preview.locator('tbody tr td:first-child')).toHaveText(['Topic/one', 'topic/two']);
  await expect(preview.locator('tbody tr td:last-child')).toHaveText(['Topic/one', 'Topic/two']);
  await preview.getByLabel('Show tags').selectOption('changed');
  await expect(preview.locator('tbody tr')).toHaveCount(1);
  await expect(preview.locator('tbody tr td:first-child')).toHaveText(['topic/two']);
  await preview.getByLabel('Show tags').selectOption('unchanged');
  await expect(preview.locator('tbody tr')).toHaveCount(100);
  await expect(preview.locator('.zan-review-pagination')).toContainText('of 110 tags');
  await expect(preview.getByRole('cell', { name: 'Topic/one', exact: true })).toHaveCount(2);
  await preview.getByLabel('Show tags').selectOption('unmatched');
  await expect(preview.locator('tbody tr')).toHaveCount(100);
  await expect(preview.locator('.zan-review-pagination')).toContainText('of 109 tags');
  await expect(preview.getByRole('cell', { name: 'Topic/one', exact: true })).toHaveCount(0);
  await preview.getByLabel('Show tags').selectOption('all');
  await expect(preview.locator('.zan-review-pagination')).toContainText('of 111 tags');
  await preview.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(preview.locator('tbody tr')).toHaveCount(11);
  await expect(preview.locator('.zan-review-summary')).toContainText('2 of 111 tags matched; 109 unmatched. 1 of 111 tags will be changed');
  await preview.getByLabel('Show tags').selectOption('matched');
  await expect(preview.locator('tbody tr')).toHaveCount(2);
  await page.screenshot({ path: join(artifacts, 'tag-replacement-preview.png') });
  await page.setViewportSize({ width: 780, height: 720 });
  await page.screenshot({ path: join(artifacts, 'tag-replacement-narrow.png') });
  const bounds = await preview.getByRole('button', { name: 'Apply' }).boundingBox();
  expect(bounds.y + bounds.height).toBeLessThan(720);
  await page.setViewportSize({ width: 1400, height: 1000 });
  await preview.getByLabel('Replace', { exact: true }).fill('Subject/$<name> ($1)');
  await expect(preview.locator('tbody tr td:last-child')).toHaveText(['Subject/one (one)', 'Subject/two (two)']);
  await expect(preview.locator('.zan-review-summary')).toContainText('2 of 111 tags will be changed. 109 tags unchanged. 1 records will change.');
  await preview.getByLabel('Find', { exact: true }).fill('[');
  await expect(preview.locator('.zan-operation-status')).toContainText('Invalid regular expression');
  await expect(preview.getByRole('button', { name: 'Apply' })).toBeDisabled();
  await expect(preview.locator('tbody tr')).toHaveCount(0);
  await preview.getByLabel('Find', { exact: true }).fill('^Topic/one$');
  await preview.getByLabel('Regex flags').fill('gg');
  await expect(preview.locator('.zan-operation-status')).toContainText('Invalid regular expression');
  await preview.getByLabel('Regex flags').fill('g');
  await preview.getByLabel('Replace', { exact: true }).fill('');
  await expect(preview.locator('.zan-operation-status')).toContainText('empty');
  const pathological = 'a'.repeat(10000) + '!';
  records[0].data.tags.push({ tag: pathological });
  await preview.getByRole('button', { name: 'Refresh tags', exact: true }).click();
  await preview.getByLabel('Find', { exact: true }).fill('(a+)+$');
  await expect(preview.locator('.zan-operation-status')).toContainText('exceeded 3 seconds', { timeout: 10000 });
  await expect(preview.getByRole('button', { name: 'Apply' })).toBeDisabled();
  records[0].data.tags = records[0].data.tags.filter(tag => tag.tag !== pathological);
  await preview.getByLabel('Find', { exact: true }).fill('^Topic/one$');
  await preview.getByLabel('Replace', { exact: true }).fill('Subject/one');
  await preview.getByRole('button', { name: 'Refresh tags', exact: true }).click();
  await expect(preview.getByRole('button', { name: 'Apply' })).toBeEnabled();
  expect(mutations).toHaveLength(0);
  await modal.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect(mutations).toHaveLength(0);
  checks.push('The command defaults to matched tags, distinguishes matches from changes across all five filters and summary counts, previews captures and flags, pages without changing totals, rejects invalid input, recovers from a pathological regex timeout, and cancels without writes.');

  // Every sidebar offers the same exact-name rename, and respects its library checkboxes.
  for (const kind of ['references', 'annotations', 'comments', 'attachments']) {
    await execute(`open-${kind}-workbench`);
    const view = page.locator('.zan-workbench:visible').last();
    await expect.poll(() => page.evaluate(() => window.app.workspace.getMostRecentLeaf().view.rowActionsAvailable())).toBe(true);
    const sidebar = view.getByRole('navigation', { name: 'Zotero scope filters' });
    await sidebar.getByRole('checkbox', { name: /Research group|Multihierarchical/ }).uncheck();
    await sidebar.getByLabel('Find tags', { exact: true }).fill('Topic/');
    await sidebar.locator('.zan-tag-name').getByText(literal, { exact: true }).click({ button: 'right' });
    await expect(page.getByText('Rename', { exact: true })).toBeVisible();
    if (kind === 'references') await page.screenshot({ path: join(artifacts, 'tag-rename-menu.png') });
    await page.getByText('Rename', { exact: true }).click();
    await expect(preview.getByLabel('Find', { exact: true })).toHaveValue('^Topic/\\[a\\.b\\]\\+\\(\\$1\\)$');
    await expect(preview.getByLabel('Replace', { exact: true })).toHaveValue('Topic/[a.b]+($$1)');
    await expect(preview.getByLabel('Regex flags')).toHaveValue('');
    await expect(preview.getByLabel('Regex flags')).toHaveAttribute('placeholder', '');
    await expect(preview.getByLabel('Show tags')).toHaveValue('matched');
    await expect(preview.locator('.zan-review-summary')).toHaveText('1 of 1 tags matched; 0 unmatched. 0 of 1 tags will be changed. 1 tags unchanged.');
    await expect(preview.locator('tbody tr')).toHaveCount(1);
    await expect(preview.locator('tbody td')).toHaveText([literal, literal]);
    await expect(preview.getByRole('button', { name: 'Apply' })).toBeDisabled();
    if (kind === 'references') await page.screenshot({ path: join(artifacts, 'tag-rename-matched-unchanged.png') });
    await preview.getByLabel('Replace', { exact: true }).fill('Renamed tag');
    await expect(preview.locator('.zan-review-summary')).toContainText('1 of 1 tags will be changed. 0 tags unchanged. 4 records will change.');
    await expect(preview.locator('tbody tr')).toHaveCount(1);
    if (kind !== 'attachments') { await preview.getByRole('button', { name: 'Cancel', exact: true }).click(); continue; }
    // Viewing unchanged tags must still submit all changed tags.
    await preview.getByLabel('Show tags').selectOption('unchanged');
    await expect(preview.getByRole('button', { name: 'Apply' })).toBeEnabled();
    expect(mutations).toHaveLength(0);
    writeControls.remember = false; writeControls.rejectAuthorizations = 1;
    await modal.getByRole('button', { name: 'Apply' }).click();
    await expect(modal.locator('.zan-operation-status')).toContainText('HTTP 429');
    await page.screenshot({ path: join(artifacts, 'tag-batch-retry-countdown.png') });
    await expect(modal.locator('.zan-review-summary')).toContainText('4 changed; 0 failed');
    expect(writeControls.authorizationRequests).toBe(2);
    expect(writeControls.batches).toHaveLength(1);
    expect(writeControls.batches[0].keys).toHaveLength(4);
    expect(mutations.map(mutation => mutation.key).sort()).toEqual(['ANNOT001', 'ATTACH01', 'COMMENT1', 'PARENT01']);
    expect(records.find(record => record.key === 'GROUPREF').data.tags).toEqual([{ tag: literal }]);
    await page.screenshot({ path: join(artifacts, 'tag-replacement-results.png') });
    await modal.getByRole('button', { name: 'Close', exact: true }).click();
    await sidebar.getByLabel('Find tags', { exact: true }).fill('Renamed');
    await expect(sidebar.locator('.zan-tag-name')).toHaveText(['Renamed tag']);
  }
  checks.push('All four sidebar tag menus show the prefilled exact match as one matched, unchanged tag with empty flags. Applying from the unchanged view updates References, Child notes, Attachments, and Annotations only in the selected library, then refreshes the sidebar.');

  records.push(...Array.from({ length: 51 }, (_, i) => ({ key: `B${String(i).padStart(7, '0')}`, version: 1, library,
    data: { itemType: 'book', title: `Batch example ${i + 1}`, tags: [{ tag: 'Batch old' }], collections: [] } })));
  await page.evaluate(id => { window.app.plugins.plugins[id].settings.zoteroWriteIntervalSeconds = 25; }, pluginID);
  await execute('find-and-replace-zotero-tags');
  await preview.getByLabel('Find', { exact: true }).fill('^Batch old$');
  await preview.getByLabel('Replace', { exact: true }).fill('Batch new');
  await expect(preview.getByRole('button', { name: 'Apply' })).toBeEnabled();
  await modal.getByRole('button', { name: 'Apply' }).click();
  await expect(modal.locator('.zan-operation-status')).toContainText('Batch 2 of 2', { timeout: 35000 });
  await expect(modal.locator('.zan-operation-status')).toContainText('waiting');
  await page.screenshot({ path: join(artifacts, 'tag-batch-pacing.png') });
  await modal.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(modal.locator('.zan-review-summary')).toContainText('50 changed; 1 failed, unconfirmed, or not attempted');
  expect(writeControls.batches.map(batch => batch.keys.length)).toEqual([4, 50]);
  expect(writeControls.authorizationRequests).toBe(3);
  await modal.getByRole('button', { name: 'Close', exact: true }).click();
  checks.push('One ordinary grant covers a whole batch; HTTP 429 displays a Retry-After countdown and recovers. A 51-item operation sends 50, displays its 25-second pacing delay, and Stop leaves the last item untouched.');

  await execute('open-references-workbench-window');
  await expect.poll(() => context.pages().find(candidate => candidate !== page)).not.toBeUndefined();
  const popup = context.pages().find(candidate => candidate !== page);
  await popup.setViewportSize({ width: 1400, height: 1000 });
  await popup.bringToFront();
  // Headless Electron does not emit the native focus event used by Obsidian's activeWindow.
  await popup.evaluate(() => window.dispatchEvent(new Event('focus')));
  const popupSidebar = popup.getByRole('navigation', { name: 'Zotero scope filters' });
  await popupSidebar.getByLabel('Find tags', { exact: true }).fill('Renamed');
  await popupSidebar.locator('.zan-tag-name').getByText('Renamed tag', { exact: true }).click({ button: 'right' });
  await popup.getByText('Rename', { exact: true }).click();
  await expect(dialog(popup)).toBeVisible();
  await expect(dialog(popup).getByLabel('Find', { exact: true })).toHaveValue('^Renamed tag$');
  await dialog(popup).getByRole('button', { name: 'Cancel', exact: true }).click();
  await popup.close();
  checks.push('The tag context menu opens the rename dialog in the workbench popout window.');


}
