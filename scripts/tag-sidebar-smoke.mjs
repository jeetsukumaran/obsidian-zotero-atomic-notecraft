import { expect } from '@playwright/test';
import { join } from 'node:path';

/** Exercise selection, bulk conditions, and selected-name writes in real Obsidian windows. */
export async function verifyTagSidebar({ page, context, pluginID, artifacts, checks, records, mutations }) {
  const library = records[0].library, tags = ['Batch/A', 'Batch/B', 'Batch/C'];
  records.find(item => item.key === 'PARENT01').data.tags = [...tags, 'Unselected', '__proto__', '<b>literal</b>'].map(tag => ({ tag }));
  records.find(item => item.key === 'ATTACH01').data.tags = [{ tag: tags[0] }];
  records.find(item => item.key === 'ANNOT001').data.tags = [{ tag: tags[1] }];
  records.push(
    { key: 'COMMENT1', version: 1, library, data: { itemType: 'note', parentItem: 'PARENT01', note: '<p>Comment</p>', tags: tags.slice(0, 2).map(tag => ({ tag })) } },
    { key: 'GROUPREF', version: 1, library: { type: 'group', id: 9876, name: 'Multihierarchical Structuring of Selection in Coevolutionary Systems' },
      data: { itemType: 'book', title: 'Other library', tags: tags.map(tag => ({ tag })), collections: [] } },
  );
  // Commands start this asynchronous operation without returning its promise.
  // Await it here so interactions cannot race the view's initial setState.
  const open = (kind, location = 'tab') => page.evaluate(({ pluginID, kind, location }) =>
    window.app.plugins.plugins[pluginID].openWorkbench({}, location, kind), { pluginID, kind, location });
  const sidebarFor = target => target.locator('.zan-workbench:visible').last().getByRole('navigation', { name: 'Zotero scope filters' });
  const nameCell = (sidebar, name) => sidebar.locator('.zan-tag-name').getByText(name, { exact: true });
  const selected = sidebar => sidebar.locator('.zan-sidebar-tag-row[aria-selected=true] .zan-tag-name');
  const menuFor = target => target.locator('.menu:visible').last();
  const choose = async (sidebar, name, action, target = page) => {
    await nameCell(sidebar, name).click({ button: 'right' });
    await menuFor(target).getByText(action, { exact: true }).click();
  };
  await page.setViewportSize({ width: 1450, height: 1100 });
  for (const kind of ['references', 'annotations', 'comments', 'attachments']) {
    await open(kind);
    await expect.poll(() => page.evaluate(() => window.app.workspace.getMostRecentLeaf().view.rowActionsAvailable())).toBe(true);
    const sidebar = sidebarFor(page), view = page.locator('.zan-workbench:visible').last();
    await expect(sidebar.getByRole('grid', { name: 'Tag filters', exact: true })).toHaveAttribute('aria-multiselectable', 'true');
    await sidebar.getByRole('checkbox', { name: /Multihierarchical/ }).uncheck();
    await sidebar.getByLabel('Find tags', { exact: true }).fill('Batch/');
    await expect(sidebar.locator('.zan-tag-name')).toHaveText(tags);
    await nameCell(sidebar, tags[0]).click();
    await nameCell(sidebar, tags[2]).click({ modifiers: ['Shift'] });
    await expect(selected(sidebar)).toHaveText(tags);
    await nameCell(sidebar, tags[1]).click({ modifiers: ['Control'] });
    await expect(selected(sidebar)).toHaveText([tags[0], tags[2]]);
    await nameCell(sidebar, tags[1]).click({ modifiers: ['Meta'] });
    await expect(selected(sidebar)).toHaveText(tags);
    await expect(sidebar.locator('.zan-tag-actions')).toContainText('0 active · 3 selected');
    await nameCell(sidebar, tags[1]).click({ button: 'right' });
    await expect(selected(sidebar)).toHaveText(tags);
    await expect(menuFor(page).locator('.menu-item-title')).toHaveText(['Unconstrained', 'Include', 'Require', 'Exclude', 'Rename']);
    expect(await menuFor(page).evaluate(menu => [...menu.querySelectorAll('.menu-item,.menu-separator')].map(el => el.matches('.menu-separator') ? '---' : el.querySelector('.menu-item-title')?.textContent))).toEqual(['Unconstrained', 'Include', 'Require', 'Exclude', '---', 'Rename']);
    if (kind === 'references') await page.screenshot({ path: join(artifacts, 'tag-multiselect-menu.png') });
    await menuFor(page).getByText('Include', { exact: true }).click();
    for (const name of tags) await expect(sidebar.getByLabel(`Condition for ${name}`, { exact: true })).toHaveAttribute('data-condition', 'include');
    await expect(view.locator('.zan-workbench-status')).toContainText(`${kind === 'annotations' ? 2 : 1} filtered`);
    await choose(sidebar, tags[0], 'Require');
    for (const name of tags) await expect(sidebar.getByLabel(`Condition for ${name}`, { exact: true })).toHaveAttribute('data-condition', 'require');
    await choose(sidebar, tags[2], 'Exclude');
    for (const name of tags) await expect(sidebar.getByLabel(`Condition for ${name}`, { exact: true })).toHaveAttribute('data-condition', 'exclude');
    await expect(view.locator('.zan-workbench-status')).toContainText(`${kind === 'references' ? 1 : 0} filtered`);
    await choose(sidebar, tags[1], 'Unconstrained');
    for (const name of tags) await expect(sidebar.getByLabel(`Condition for ${name}`, { exact: true })).toHaveAttribute('data-condition', 'neutral');
    // Cycling remains local to its icon, independent of row selection.
    await sidebar.getByLabel(`Condition for ${tags[0]}`, { exact: true }).click();
    await expect(sidebar.getByLabel(`Condition for ${tags[1]}`, { exact: true })).toHaveAttribute('data-condition', 'neutral');
    await sidebar.getByLabel(`Condition for ${tags[0]}`, { exact: true }).press('Delete');
    // Right-clicking outside the selection targets just that row.
    await nameCell(sidebar, tags[0]).click();
    await choose(sidebar, tags[2], 'Include');
    await expect(selected(sidebar)).toHaveText([tags[2]]);
    await expect(sidebar.getByLabel(`Condition for ${tags[0]}`, { exact: true })).toHaveAttribute('data-condition', 'neutral');
    await choose(sidebar, tags[2], 'Unconstrained');
    await nameCell(sidebar, tags[0]).click();
    await nameCell(sidebar, tags[1]).click({ modifiers: ['Control'] });
    await choose(sidebar, tags[0], 'Rename');
    const preview = page.locator('.zan-tag-replacement-modal');
    await expect(preview.locator('.zan-tag-replacement-scope')).toContainText('Only the selected tag names');
    await expect(preview.locator('.zan-review-summary')).toContainText('2 of 2 tags matched; 0 unmatched. 0 of 2 tags will be changed');
    await expect(preview.locator('tbody tr td:first-child')).toHaveText(tags.slice(0, 2));
    await expect(preview.getByRole('button', { name: 'Apply' })).toBeDisabled();
    // A broad pattern, All tags, and Refresh cannot widen the selected-name boundary.
    await preview.getByLabel('Find', { exact: true }).fill('^(.*)$');
    await preview.getByLabel('Replace', { exact: true }).fill('Renamed/$1');
    await preview.getByLabel('Show tags').selectOption('all');
    await preview.getByRole('button', { name: 'Refresh tags' }).click();
    await expect(preview.locator('.zan-review-summary')).toContainText('2 of 2 tags will be changed. 0 tags unchanged. 4 records will change.');
    await expect(preview.locator('tbody tr td:last-child')).toHaveText(tags.slice(0, 2).map(tag => `Renamed/${tag}`));
    expect(mutations).toHaveLength(0);
    if (kind === 'attachments') {
      await page.screenshot({ path: join(artifacts, 'tag-selected-rename-preview.png') });
      const review = page.locator('.zan-review-modal');
      await expect(review.getByRole('button', { name: 'Apply' })).toBeEnabled();
      expect(mutations).toHaveLength(0);
      await review.getByRole('button', { name: 'Apply' }).click();
      await expect(review.locator('.zan-review-summary')).toContainText('4 changed; 0 failed');
      await review.getByRole('button', { name: 'Close', exact: true }).click();
    } else await preview.getByRole('button', { name: 'Cancel', exact: true }).click();
  }
  expect(mutations.map(mutation => mutation.key).sort()).toEqual(['ANNOT001', 'ATTACH01', 'COMMENT1', 'PARENT01']);
  expect(records.find(item => item.key === 'GROUPREF').data.tags.map(tag => tag.tag)).toEqual(tags);
  expect(records.find(item => item.key === 'PARENT01').data.tags.map(tag => tag.tag)).toEqual(['Renamed/Batch/A', 'Renamed/Batch/B', 'Batch/C', 'Unselected', '__proto__', '<b>literal</b>']);
  checks.push('All four workbenches support Ctrl/Cmd and range selection, ordered bulk condition menus, single-icon cycling, and batch rename restricted to selected names and libraries through refresh, preview, review, and writes.');

  await open('references');
  await expect.poll(() => page.evaluate(() => window.app.workspace.getMostRecentLeaf().view.rowActionsAvailable())).toBe(true);
  const sidebar = sidebarFor(page);
  await sidebar.getByLabel('Find tags', { exact: true }).fill('');
  await expect(nameCell(sidebar, '__proto__')).toBeVisible();
  await nameCell(sidebar, '__proto__').click();
  await expect(selected(sidebar)).toHaveText(['__proto__']);
  await nameCell(sidebar, '<b>literal</b>').click({ modifiers: ['Control'] });
  await expect(selected(sidebar)).toHaveText(['__proto__', '<b>literal</b>']);
  await choose(sidebar, '__proto__', 'Require');
  for (const name of ['__proto__', '<b>literal</b>']) await expect(sidebar.getByLabel(`Condition for ${name}`, { exact: true })).toHaveAttribute('data-condition', 'require');
  await choose(sidebar, '__proto__', 'Unconstrained');
  const allNames = await sidebar.locator('.zan-tag-name').allTextContents();
  await nameCell(sidebar, allNames[0]).click();
  await page.keyboard.press('Shift+ArrowDown');
  await expect(selected(sidebar)).toHaveText(allNames.slice(0, 2));
  await page.keyboard.press('Control+a');
  await expect(selected(sidebar)).toHaveText(allNames);
  await page.keyboard.press('Shift+F10');
  await menuFor(page).getByText('Include', { exact: true }).click();
  await sidebar.locator('.zan-sidebar-tag-row').first().focus();
  await page.keyboard.press('Delete');
  await expect(sidebar.locator('.zan-tag-actions')).toContainText(`0 active · ${allNames.length} selected`);
  await page.keyboard.press('Escape');
  await expect(selected(sidebar)).toHaveCount(0);
  await nameCell(sidebar, 'Batch/C').click();
  await nameCell(sidebar, 'Unselected').click({ modifiers: ['Control'] });
  await sidebar.getByLabel('Find tags', { exact: true }).fill('/^Batch/');
  await expect(selected(sidebar)).toHaveText(['Batch/C']);
  await choose(sidebar, 'Batch/C', 'Include');
  await sidebar.getByLabel('Find tags', { exact: true }).fill('Unselected');
  await expect(selected(sidebar)).toHaveText(['Batch/C']); // Active conditions stay visible.
  await choose(sidebar, 'Unselected', 'Require');
  await expect(selected(sidebar)).toHaveText(['Unselected']);
  await sidebar.getByRole('button', { name: 'Clear tag conditions' }).click();
  checks.push('Keyboard selection and context menus, exact literal tag names, independent selection/condition counts, and removal of hidden selections work in Obsidian.');

  await open('references', 'window');
  await expect.poll(() => context.pages().find(candidate => candidate !== page)).not.toBeUndefined();
  const popup = context.pages().find(candidate => candidate !== page);
  await popup.setViewportSize({ width: 1400, height: 1000 }); await popup.bringToFront();
  await popup.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect.poll(() => page.evaluate(() => window.app.workspace.getMostRecentLeaf().view.rowActionsAvailable())).toBe(true);
  const popupSidebar = sidebarFor(popup);
  await popupSidebar.getByLabel('Find tags', { exact: true }).fill('Renamed/');
  await expect(popupSidebar.locator('.zan-tag-name')).toHaveCount(2);
  await nameCell(popupSidebar, 'Renamed/Batch/A').click();
  await nameCell(popupSidebar, 'Renamed/Batch/B').click({ modifiers: ['Shift'] });
  await choose(popupSidebar, 'Renamed/Batch/A', 'Require', popup);
  await choose(popupSidebar, 'Renamed/Batch/B', 'Rename', popup);
  await expect(popup.locator('.zan-tag-replacement-modal tbody tr')).toHaveCount(2);
  await popup.screenshot({ path: join(artifacts, 'tag-selected-rename-popout.png') });
  await popup.getByRole('button', { name: 'Cancel', exact: true }).click();
  await popup.close();
  checks.push('Popout windows keep bulk context menus and selected-tag rename dialogs in their owning window.');
}
