import { expect } from '@playwright/test';
import { join } from 'node:path';

export async function verifyWorkbenchToolbars({ page, context, pluginID, artifacts, checks, records }) {
  page.setDefaultTimeout(15000);
  const library = records[0].library;
  records.push(
    { key: 'COMMENT1', version: 1, library, data: { itemType: 'note', parentItem: 'PARENT01', note: '<p>First child note</p>', tags: [{ tag: 'ecology' }] } },
    { key: 'COMMENT2', version: 1, library, data: { itemType: 'note', parentItem: 'NOANNOT1', note: '<p>Second child note</p>', tags: [] } },
  );
  for (const record of records.slice(0, 4)) record.data.tags = [{ tag: 'ecology' }, { tag: 'research', type: 1 }];
  const ready = () => page.waitForFunction(() => {
    const view = window.__toolbarView;
    return view.valid && (view.ready ?? true) && !view.owner.session.refreshing;
  });
  const snapshot = () => page.evaluate(() => {
    const view = window.__toolbarView;
    return { ids: view.targets('all-filtered').map(row => row.id ?? row.zt.stableID ?? `${row.zt.libraryType}-${row.zt.libraryID}:${row.zt.referenceKey}`),
      flags: [...view.flags.flaggedIDs], selected: view.table.getSelectedData().map(row => row.id) };
  });
  const flagAction = async (root, label) => {
    await root.getByRole('button', { name: 'Flags…', exact: true }).click();
    await page.locator('.menu:visible').last().getByText(label, { exact: true }).click(); await ready();
  };
  const layout = async root => {
    const body = await root.locator('.zan-workbench-body').boundingBox();
    const top = await root.locator('.zan-workbench-search-toolbar').boundingBox();
    const bottom = await root.locator('.zan-workbench-action-toolbar').boundingBox();
    for (const box of [top, bottom]) {
      expect(Math.abs(box.x - body.x)).toBeLessThan(2);
      expect(Math.abs(box.width - body.width)).toBeLessThan(2);
      expect(box.y + box.height).toBeLessThanOrEqual(body.y);
    }
    expect(top.y + top.height).toBeLessThanOrEqual(bottom.y);
    const overflow = await root.locator('.zan-workbench-toolbar').evaluateAll(rows => rows.flatMap(row => {
      const bounds = row.getBoundingClientRect();
      return [...row.querySelectorAll('button, select, input')].filter(control => {
        if (control.getAttribute('aria-hidden') === 'true' || !control.checkVisibility({ visibilityProperty: true })) return false;
        const rect = control.getBoundingClientRect();
        return rect.left < bounds.left - 1 || rect.right > bounds.right + 1;
      }).map(control => control.getAttribute('aria-label') ?? control.textContent);
    }));
    expect(overflow).toEqual([]);
  };
  for (const kind of ['references', 'comments', 'attachments', 'annotations', 'tags']) {
    await page.setViewportSize({ width: 1800, height: 1050 });
    await page.evaluate(async ({ id, kind }) => {
      await window.app.plugins.plugins[id].openWorkbench({}, 'tab', kind);
      window.__toolbarView = window.app.workspace.getMostRecentLeaf().view;
    }, { id: pluginID, kind });
    await ready();
    const root = page.locator('.zan-workbench:visible').last();
    const top = root.locator('.zan-workbench-search-toolbar'), bottom = root.locator('.zan-workbench-action-toolbar');
    for (const name of ['Clear search', 'Clear filters', 'Search help', 'Search settings']) await expect(top.getByRole('button', { name, exact: true })).toBeVisible();
    const order = await top.evaluate(element => [...element.querySelectorAll('select, input, button')]
      .filter(child => child.getAttribute('aria-hidden') !== 'true' && child.checkVisibility({ visibilityProperty: true }))
      .map(child => child.getAttribute('aria-label') ?? child.textContent));
    const settingsIndex = order.indexOf('Search settings');
    if (kind === 'tags') {
      expect(order.slice(0, 4)).toEqual(['Search mode', 'Tag assignment types', 'Search help', 'Search Zotero']);
      expect(order.slice(settingsIndex + 1)).toEqual(['Group tags', 'Conflate tags']);
    } else if (kind !== 'references') {
      expect(order.slice(0, 3)).toEqual(['Search mode', 'Search help', 'Search Zotero']);
      expect(order[settingsIndex + 1]).toBe(`Group ${kind === 'comments' ? 'child notes' : kind}`);
    } else {
      expect(order.slice(0, 3)).toEqual(['Search mode', 'Search help', 'Search Zotero']);
      expect(order.slice(settingsIndex + 1)).toEqual([]);
    }
    for (const name of ['Toggle left sidebar', 'Toggle right sidebar']) {
      await expect(top.getByRole('button', { name, exact: true })).toHaveCount(0);
      await expect(bottom.getByRole('button', { name, exact: true })).toHaveText('');
      await expect(bottom.getByRole('button', { name, exact: true })).toHaveAttribute('aria-pressed', 'true');
      await expect(bottom.getByRole('button', { name, exact: true }).locator('svg')).toHaveCount(1);
    }
    for (const name of ['Actions…', 'Refresh']) await expect(bottom.locator('.zan-workbench-toolbar-end').getByRole('button', { name, exact: true })).toBeVisible();
    for (const name of ['Flags…']) await expect(bottom.locator('.zan-workbench-toolbar-start').getByRole('button', { name, exact: true })).toBeVisible();
    await expect(bottom.locator('.zan-expansion-toggle')).toHaveCount(1);
    expect(await bottom.locator('.zan-workbench-toolbar-start button').evaluateAll(buttons => buttons.slice(0, 5).map(button => button.getAttribute('aria-label') ?? button.textContent))).toEqual(['Toggle left sidebar', 'Toggle right sidebar', 'Flags…', expect.stringMatching(/^Flag visibility:/), expect.stringMatching(/^(Expand|Collapse) all$/)]);
    await expect(bottom.getByRole('button', { name: 'Refresh', exact: true })).not.toHaveClass(/mod-cta/);
    expect(await bottom.getByRole('button', { name: 'Refresh', exact: true }).evaluate(element => getComputedStyle(element).color))
      .not.toBe(await bottom.getByRole('button', { name: 'Flags…', exact: true }).evaluate(element => getComputedStyle(element).color));
    await layout(root);

    await top.getByRole('button', { name: 'Search settings', exact: true }).click();
    const dialog = page.locator('.zan-search-settings:visible');
    await expect(dialog).toBeVisible();
    if (kind === 'tags') {
      await dialog.getByLabel('Tag assignment types', { exact: true }).selectOption('manual');
      await expect(top.getByLabel('Tag assignment types', { exact: true })).toHaveValue('manual');
    }
    await dialog.getByRole('button', { name: 'Done', exact: true }).click();
    await top.getByRole('button', { name: 'Clear filters', exact: true }).click(); await ready();
    const originalIDs = (await snapshot()).ids;
    expect(originalIDs.length).toBeGreaterThan(0);
    await flagAction(root, 'Flag all');
    expect((await snapshot()).flags).toHaveLength(originalIDs.length);
    const visibility = root.locator('.zan-flag-visibility');
    await expect(visibility).toHaveAttribute('data-visibility', 'all');
    await visibility.press('Space'); await ready();
    await expect(visibility).toHaveAttribute('data-visibility', 'flagged');
    await expect(visibility).toHaveAttribute('aria-description', /Flagged only/);
    expect((await snapshot()).ids).toEqual(originalIDs);
    await visibility.click(); await ready();
    await expect(visibility).toHaveAttribute('data-visibility', 'unflagged');
    expect((await snapshot()).ids).toEqual([]);
    await page.evaluate(async () => { const view = window.__toolbarView; await view.setState(JSON.parse(JSON.stringify(view.getState())), { history: true }); });
    await ready();
    await expect(visibility).toHaveAttribute('data-visibility', 'unflagged');
    await visibility.click(); await ready();
    await expect(visibility).toHaveAttribute('data-visibility', 'all');
    expect((await snapshot()).ids).toEqual(originalIDs);
    await visibility.click(); await ready();
    await root.getByRole('button', { name: 'Clear filters', exact: true }).click(); await ready();
    expect((await snapshot()).ids).toEqual(originalIDs);
    expect((await snapshot()).flags).toHaveLength(originalIDs.length);
    await expect(visibility).toHaveAttribute('data-visibility', 'all');
    await expect(visibility).toHaveAttribute('aria-pressed', 'false');
    await flagAction(root, 'Invert flags'); expect((await snapshot()).flags).toEqual([]);
    await flagAction(root, 'Flag all'); await flagAction(root, 'Unflag all'); expect((await snapshot()).flags).toEqual([]);

    await root.getByLabel('Search Zotero', { exact: true }).fill('no-such-record-987654'); await ready();
    await expect.poll(async () => (await snapshot()).ids.length).toBe(0);
    await root.getByRole('button', { name: 'Clear search', exact: true }).click(); await ready();
    await expect(root.getByLabel('Search Zotero', { exact: true })).toBeFocused();
    expect((await snapshot()).ids).toEqual(originalIDs);
    if (!['references', 'tags'].includes(kind)) {
      await root.getByLabel(`Group ${kind === 'comments' ? 'child notes' : kind}`, { exact: true }).selectOption('reference');
      await expect.poll(() => page.evaluate(() => window.__toolbarView.table.getGroups().length)).toBeGreaterThan(0);
    }
    const firstRow = root.locator('.zan-workbench-grid .tabulator-row:not(.tabulator-group)').first();
    await firstRow.locator('.zan-flag-toggle').first().click(); await ready();
    await firstRow.locator('.tabulator-cell[tabulator-field="c0"]').first().click();
    const beforeExpansion = await snapshot();
    expect(beforeExpansion.flags).toHaveLength(1);
    expect(beforeExpansion.selected).toHaveLength(1);
    const expansion = root.locator('.zan-expansion-toggle');
    if (await expansion.getAttribute('aria-expanded') !== 'true') await expansion.click();
    await expect(expansion).toHaveAttribute('aria-label', 'Collapse all');
    if (kind === 'references') await expect(root.locator('.zan-reference-details').first()).toBeVisible();
    if (kind === 'tags') await expect(root.locator('.zan-tag-details').first()).toBeVisible();
    await root.getByRole('button', { name: 'Collapse all', exact: true }).click();
    if (kind === 'references') await expect(root.locator('.zan-reference-details')).toHaveCount(0);
    else if (kind === 'tags') await expect(root.locator('.zan-tag-details')).toHaveCount(0);
    else expect(await page.evaluate(() => window.__toolbarView.table.getGroups().every(group => !group.isVisible()))).toBe(true);
    expect(await snapshot()).toEqual(beforeExpansion);
    await root.getByRole('button', { name: 'Expand all', exact: true }).click();
    if (!['references', 'tags'].includes(kind)) expect(await page.evaluate(() => window.__toolbarView.table.getGroups().every(group => group.isVisible()))).toBe(true);
    expect(await snapshot()).toEqual(beforeExpansion);
    // A single-row/group change must update the bulk toggle without a reload.
    if (kind === 'references') await root.locator('.zan-workbench-grid').getByRole('button', { name: 'Collapse children', exact: true }).first().click();
    else if (kind === 'tags') await root.locator('.zan-tags-table').getByRole('button', { name: 'Collapse assigned records', exact: true }).first().click();
    else await root.locator('.zan-workbench-grid > .tabulator-tableholder .tabulator-group').first().click();
    await expect(expansion).toHaveAttribute('aria-label', 'Expand all');
    await expansion.click();
    await expect(expansion).toHaveAttribute('aria-label', 'Collapse all');
    expect(await snapshot()).toEqual(beforeExpansion);
    await root.screenshot({ path: join(artifacts, `toolbar-${kind}.png`) });
    await page.setViewportSize({ width: 800, height: 1000 }); await layout(root);
    await root.screenshot({ path: join(artifacts, `toolbar-${kind}-narrow.png`) });
    await page.setViewportSize({ width: 1800, height: 1050 });
    await root.getByRole('button', { name: 'Refresh', exact: true }).click(); await ready();
    await expect(root.getByRole('button', { name: 'Refresh', exact: true })).toBeEnabled();
    checks.push(`${kind}: shared toolbar order and placement, settings, bulk flags, keyboard visibility toggles, restored state, clear filters/search, expand/collapse preserving targets, refresh, and wide/narrow screenshots.`);
  }
  await page.evaluate(() => { document.body.classList.remove('theme-dark'); document.body.classList.add('theme-light'); });
  await page.locator('.zan-workbench:visible').last().screenshot({ path: join(artifacts, 'toolbar-tags-light.png') });
  await page.evaluate(async id => { await window.app.plugins.plugins[id].openWorkbench({}, 'window', 'annotations'); }, pluginID);
  await expect.poll(() => context.pages().length).toBeGreaterThan(1);
  const windowPage = context.pages().find(candidate => candidate !== page);
  await windowPage.waitForFunction(() => !!document.querySelector('.zan-workbench-action-toolbar'));
  const windowRoot = windowPage.locator('.zan-workbench');
  for (const name of ['Search settings', 'Clear filters', 'Expand all', 'Refresh']) await expect(windowRoot.getByRole('button', { name, exact: true })).toBeVisible();
  await windowRoot.screenshot({ path: join(artifacts, 'toolbar-popout.png') });
  await windowPage.close();
  checks.push('Shared controls render in a native Obsidian popout and the light theme.');
}
