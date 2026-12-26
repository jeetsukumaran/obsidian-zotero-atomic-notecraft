import { expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

/** Verify persisted settings and real table order against the isolated Zotero fixture. */
export async function verifyWorkbenchSorting({ page, context, pluginID, vault, artifacts, checks, records }) {
  const record = key => records.find(item => item.key === key).data;
  // Lexical order differs from chronological order across these offsets.
  record('ANNOT001').dateAdded = '2024-05-02T00:30:00+02:00';
  record('ANNOT002').dateAdded = '2024-05-01T23:00:00Z';
  record('PARENT01').dateAdded = '2024-05-01T10:00:00Z';
  record('NOANNOT1').dateAdded = '2024-05-03T10:00:00Z';
  record('PARENT01').dateModified = '2024-05-04T10:00:00Z';
  record('NOANNOT1').dateModified = '2024-05-06T10:00:00Z';
  records.push({ ...structuredClone(records[0]), key: 'UNDATED1', data: { itemType: 'book', title: 'Undated reference', tags: [], collections: [] } });
  const execute = command => page.evaluate(command => window.app.commands.executeCommandById(command), `${pluginID}:${command}`);
  const workbench = page.locator('.zan-workbench:visible').last();
  const order = () => page.evaluate(() => {
    const view = window.app.workspace.getMostRecentLeaf().view;
    return view.table?.getData('active').map(row => { const context = view.contexts.get(row.id); return context.zt.itemKey ?? context.zt.referenceKey; });
  });
  const expectOrder = keys => expect.poll(order).toEqual(keys);
  const refresh = async () => {
    const header = await workbench.locator('.tabulator-header').elementHandle();
    await workbench.getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect.poll(() => header.evaluate(element => element.isConnected)).toBe(false);
    await expect.poll(() => page.evaluate(id => window.app.workspace.getMostRecentLeaf().view.valid
      && !window.app.plugins.plugins[id].session.refreshing, pluginID)).toBe(true);
    await header.dispose();
  };
  const checkTimestamp = async (key, instant) => {
    const expected = await page.evaluate(instant => new Intl.DateTimeFormat('sv-SE', {
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    }).format(new Date(instant)).replace(' ', 'T'), instant);
    const title = key.startsWith('zotero-') ? 'Created' : 'Date added';
    const field = await workbench.locator('.tabulator-col:visible').filter({ has: page.locator('.tabulator-col-title').getByText(title, { exact: true }) }).getAttribute('tabulator-field');
    const cell = workbench.locator('.tabulator-row').filter({ has: page.locator(`.zan-flag-toggle[aria-label$="${key}"]`) }).locator(`.tabulator-cell[tabulator-field="${field}"]`);
    await cell.scrollIntoViewIfNeeded();
    await expect(cell).toHaveText(expected);
    const sizing = await cell.evaluate(element => {
      const range = element.ownerDocument.createRange(); range.selectNodeContents(element);
      const style = getComputedStyle(element);
      const inset = ['paddingLeft', 'paddingRight', 'borderLeftWidth', 'borderRightWidth']
        .reduce((total, property) => total + parseFloat(style[property]), 0);
      return { width: element.getBoundingClientRect().width, required: Math.ceil(range.getBoundingClientRect().width + inset) };
    });
    expect(sizing.width).toBe(sizing.required);
    expect(await cell.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    return sizing.width;
  };
  const closeWorkbenches = () => page.evaluate(() => {
    for (const type of ['zotero-atomic-notecraft-annotation-workbench', 'zotero-atomic-notecraft-reference-workbench']) {
      for (const leaf of window.app.workspace.getLeavesOfType(type)) leaf.detach();
    }
  });
  const saved = async () => {
    await page.evaluate(async id => { await window.app.plugins.plugins[id].saveQueue; }, pluginID);
    return JSON.parse(await readFile(join(vault, `.obsidian/plugins/${pluginID}/data.json`), 'utf8'));
  };
  const settings = async action => {
    await page.evaluate(id => { window.app.setting.open(); window.app.setting.openTabById(id); }, pluginID);
    let settingsPage;
    await expect.poll(async () => {
      for (const candidate of context.pages()) if (await candidate.locator('.zan-settings').isVisible()) { settingsPage = candidate; return true; }
      return false;
    }).toBe(true);
    await settingsPage.setViewportSize({ width: 1300, height: 1000 });
    const row = name => settingsPage.locator('.setting-item:visible').filter({ has: settingsPage.locator('.setting-item-name').getByText(name, { exact: true }) });
    const navigate = async name => {
      await settingsPage.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => {}))));
      await page.evaluate(id => { window.app.setting.openTabById(id); }, pluginID);
      await row(name).click();
      await settingsPage.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => {}))));
    };
    try { await action({ settingsPage, row, navigate }); }
    finally {
      if (settingsPage === page) await page.evaluate(() => window.app.setting.close());
      else if (!settingsPage.isClosed()) await settingsPage.close();
    }
  };

  await execute('open-annotations-workbench');
  await expectOrder(['ANNOT001', 'ANNOT002']);
  await page.setViewportSize({ width: 2400, height: 1000 });
  await expect(workbench.locator('.tabulator-col:visible .tabulator-col-title')).toHaveText(['Flag', 'Reference', 'Annotation', 'Annotation tags', 'Reference tags', 'Created', 'Modified', 'Order']);
  const initialWidth = await checkTimestamp('zotero-user-12345-ANNOT001', '2024-05-02T00:30:00+02:00');
  await workbench.evaluate(element => element.style.setProperty('--font-ui-small', '18px'));
  await refresh();
  await expectOrder(['ANNOT001', 'ANNOT002']);
  expect(await checkTimestamp('zotero-user-12345-ANNOT001', '2024-05-02T00:30:00+02:00')).toBeGreaterThan(initialWidth);
  await workbench.evaluate(element => element.style.removeProperty('--font-ui-small'));
  await refresh();
  await expectOrder(['ANNOT001', 'ANNOT002']);
  expect(await checkTimestamp('zotero-user-12345-ANNOT001', '2024-05-02T00:30:00+02:00')).toBe(initialWidth);
  checks.push(`Short columns fit the timestamp text, padding, and border exactly (${initialWidth} px with the default font), and resize to match a larger font after refresh.`);
  await workbench.screenshot({ path: join(artifacts, 'annotations-local-timestamps.png') });
  await workbench.locator('.tabulator-col[tabulator-field="c4"]').click();
  await expectOrder(['ANNOT001', 'ANNOT002']);
  await workbench.locator('.tabulator-col[tabulator-field="c4"]').click();
  await expectOrder(['ANNOT002', 'ANNOT001']);
  await workbench.getByLabel('Search Zotero', { exact: true }).fill('island');
  await expect(workbench.locator('.zan-workbench-status')).toContainText('2 baseline matches');
  await expectOrder(['ANNOT002', 'ANNOT001']);
  await workbench.getByLabel('Search Zotero', { exact: true }).fill('');
  await refresh();
  await expectOrder(['ANNOT001', 'ANNOT002']);
  await workbench.getByLabel('Group annotations').selectOption('reference');
  await expect(workbench.locator('.tabulator-group')).toHaveCount(1);
  await expectOrder(['ANNOT001', 'ANNOT002']);
  await workbench.getByLabel('Group annotations').selectOption('none');
  checks.push('Annotations default to document position, first to last; date header sorting compares timezone offsets and survives filtering, refresh restores position order, and grouping retains it.');

  await execute('open-references-workbench');
  await expectOrder(['NOANNOT1', 'PARENT01', 'UNDATED1']);
  await checkTimestamp('user-12345:PARENT01', '2024-05-01T10:00:00Z');
  await expect(workbench.locator('.tabulator-row').first()).toContainText('Lewis');
  await page.setViewportSize({ width: 2300, height: 1000 });
  await workbench.screenshot({ path: join(artifacts, 'references-default-sort.png') });
  checks.push('References default to newest added first using reference dates and place undated records last.');
  await workbench.locator('[data-zotero-item="user-12345:PARENT01"]').getByRole('button', { name: 'Expand children', exact: true }).click();
  await workbench.getByRole('tab', { name: /^Annotations \(/ }).click();
  const childAnnotations = workbench.locator('.zan-reference-annotations .tabulator-row');
  await expect.poll(() => childAnnotations.evaluateAll(rows => rows.map(row => row.dataset.zoteroItem.split('-').at(-1)))).toEqual(['ANNOT001', 'ANNOT002']);
  await workbench.screenshot({ path: join(artifacts, 'annotation-children-position-sort.png') });
  await workbench.getByRole('button', { name: 'Collapse children', exact: true }).click();
  checks.push('Embedded annotation tables also default to document position independently of the Reference table order.');

  await settings(async ({ settingsPage, row, navigate }) => {
    for (const name of ['Annotations workbench', 'References workbench']) {
      await navigate(name);
      const annotations = name === 'Annotations workbench';
      await expect(row('Default sort field').getByRole('combobox')).toHaveValue(annotations ? 'column.Order' : 'dateAdded');
      await expect(row('Default sort direction').getByRole('combobox')).toHaveValue(annotations ? 'asc' : 'desc');
      await settingsPage.screenshot({ path: join(artifacts, name === 'Annotations workbench' ? 'annotation-sort-settings.png' : 'reference-sort-settings.png') });
      await row('Default sort field').getByRole('combobox').selectOption(annotations ? 'dateAdded' : 'dateModified');
      await row('Default sort direction').getByRole('combobox').selectOption(annotations ? 'desc' : 'asc');
    }
  });
  expect(await saved()).toMatchObject({ annotationWorkbenchDefaultSortField: 'dateAdded', annotationWorkbenchDefaultSortDirection: 'desc',
    referenceWorkbenchDefaultSortField: 'dateModified', referenceWorkbenchDefaultSortDirection: 'asc' });
  // New tabs must pick up settings even when the catalog snapshot is already loaded.
  await execute('open-annotations-workbench');
  await expectOrder(['ANNOT002', 'ANNOT001']);
  await execute('open-references-workbench');
  await expectOrder(['PARENT01', 'NOANNOT1', 'UNDATED1']);
  await closeWorkbenches();
  await page.evaluate(async id => {
    await window.app.plugins.disablePlugin(id);
    await window.app.plugins.enablePlugin(id);
  }, pluginID);
  await execute('open-annotations-workbench');
  await expectOrder(['ANNOT002', 'ANNOT001']);
  await execute('open-references-workbench');
  await expectOrder(['PARENT01', 'NOANNOT1', 'UNDATED1']);
  checks.push('Both native settings pages save independent field/direction choices; new tabs use them with a cached catalog and after reloading the plugin.');

  await settings(async ({ settingsPage, row, navigate }) => {
    await navigate('References workbench');
    await row('Default sort field').getByRole('combobox').selectOption('column.Title');
    const column = name => settingsPage.locator('.zan-settings-columns .zan-settings-entry:visible').filter({ has: settingsPage.locator('.setting-item-name').getByText(name, { exact: true }) });
    await column('Title').getByLabel('Delete column', { exact: true }).click();
    await expect(row('Default sort field').getByRole('combobox')).toHaveValue('dateAdded');
    await expect(row('Default sort direction').getByRole('combobox')).toHaveValue('desc');
    for (const name of ['Date added', 'Date modified']) await column(name).getByLabel('Delete column', { exact: true }).click();
  });
  await refresh();
  await expectOrder(['NOANNOT1', 'PARENT01', 'UNDATED1']);
  await expect(workbench.locator('.tabulator-col:visible:not([tabulator-field="children"]) .tabulator-col-title')).toHaveText(['Flag', 'Key', 'Authors', 'Year', 'Tags']);
  await execute('open-annotations-workbench');
  await expectOrder(['ANNOT002', 'ANNOT001']);
  checks.push('Deleting the selected reference column restores newest-added sorting; it works without date columns and leaves the annotation preference unchanged.');
}
