import { expect } from '@playwright/test';
import { join } from 'node:path';

/** Exercise child filtering and table state through the real shared sidebar and headers. */
export async function verifyReferenceChildFilters({ page, context, pluginID, artifacts, checks, records }) {
  const tag = 'Shannon entropy', library = records[0].library;
  records.find(item => item.key === 'ANNOT001').data.tags.push({ tag });
  Object.assign(records.find(item => item.key === 'ATTACH01').data, { tags: [{ tag }], dateAdded: '2024-01-01T00:00:00Z' });
  records.push(
    { key: 'SUPPL001', version: 1, library, data: { itemType: 'attachment', parentItem: 'PARENT01', title: 'Supplement', tags: [], dateAdded: '2024-01-02T00:00:00Z' } },
    { key: 'COMMENT1', version: 1, library, data: { itemType: 'note', parentItem: 'PARENT01', note: '<p>Entropy comment</p>', tags: [{ tag }], dateModified: '2024-02-01T00:00:00Z' } },
    { key: 'COMMENT2', version: 1, library, data: { itemType: 'note', parentItem: 'PARENT01', note: '<p>Other comment</p>', tags: [], dateModified: '2024-02-02T00:00:00Z' } },
  );
  await page.evaluate(id => {
    const settings = window.app.plugins.plugins[id].settings;
    settings.annotationWorkbenchDefaultSortField = 'dateAdded';
    settings.annotationWorkbenchDefaultSortDirection = 'asc';
    settings.attachmentWorkbenchDefaultSortDirection = 'desc';
    settings.commentWorkbenchDefaultSortField = 'dateModified';
    settings.commentWorkbenchDefaultSortDirection = 'asc';
  }, pluginID);
  const execute = command => page.evaluate(({ command, pluginID }) => {
    const match = /^open-(references|annotations|comments|attachments)-workbench(-window)?$/.exec(command);
    return match ? window.app.plugins.plugins[pluginID].openWorkbench({}, match[2] ? 'window' : 'tab', match[1])
      : window.app.commands.executeCommandById(`${pluginID}:${command}`);
  }, { command, pluginID });
  await execute('open-references-workbench');
  await page.evaluate(() => { window.__childrenLeaf = window.app.workspace.getMostRecentLeaf(); });
  await page.setViewportSize({ width: 2400, height: 1300 });
  const view = page.locator('.zan-workbench:visible').last(), status = view.locator('.zan-workbench-status');
  const children = view.locator('.zan-reference-details');
  const section = kind => children.locator(`.zan-reference-${kind}`);
  const title = kind => ({ comments: 'Child notes', attachments: 'Attachments', annotations: 'Annotations' })[kind];
  const tab = kind => children.getByRole('tab', { name: new RegExp(`^${title(kind)} \\(`) });
  const select = kind => tab(kind).click();
  const rows = kind => section(kind).locator('.tabulator-row');
  const order = kind => rows(kind).evaluateAll(elements => elements.map(element => element.dataset.zoteroItem.split(/[:-]/).at(-1)));
  const expectOrder = async (kind, keys) => { await select(kind); await expect.poll(() => order(kind)).toEqual(keys); };
  const sidebarSection = name => view.locator('.zan-sidebar-subsection').filter({ has: page.locator(':scope > summary').getByText(name, { exact: true }) });
  const scope = sidebarSection('Filter scope'), sources = sidebarSection('Tag sources');
  const toggleParent = expanded => view.locator('[data-zotero-item="user-12345:PARENT01"]').getByRole('button', { name: expanded ? 'Collapse children' : 'Expand children', exact: true }).click();
  const condition = async (name, value) => {
    const button = view.getByLabel(`Condition for ${name}`, { exact: true });
    for (let count = 0; count < 4 && await button.getAttribute('data-condition') !== value; count++) await button.click();
    await expect(button).toHaveAttribute('data-condition', value);
    await expect.poll(() => page.evaluate(() => window.__childrenLeaf.view.rowActionsAvailable())).toBe(true);
  };
  await expect(status).toContainText('2 references shown out of 2 references available');
  expect(await page.evaluate(() => window.__childrenLeaf.view.getDisplayText())).toBe('Zotero Atomic: References');
  await expect(scope.getByRole('checkbox', { name: 'Reference tags', exact: true })).toBeChecked();
  await expect(sources.getByRole('checkbox', { name: 'Reference tags', exact: true })).toBeChecked();
  await toggleParent(false);
  await expectOrder('annotations', ['ANNOT001', 'ANNOT002']);
  await expectOrder('attachments', ['SUPPL001', 'ATTACH01']);
  await expectOrder('comments', ['COMMENT1', 'COMMENT2']);
  await select('annotations');
  await section('annotations').locator('.tabulator-col:visible').filter({ has: page.getByText('Created', { exact: true }) }).click();
  await expectOrder('annotations', ['ANNOT002', 'ANNOT001']);
  await select('attachments');
  await section('attachments').locator('.tabulator-col:visible').filter({ has: page.getByText('Date added', { exact: true }) }).click();
  await expectOrder('attachments', ['ATTACH01', 'SUPPL001']);
  await select('comments');
  await section('comments').locator('.tabulator-col:visible').filter({ has: page.getByText('Date modified', { exact: true }) }).click();
  await expectOrder('comments', ['COMMENT2', 'COMMENT1']);
  await expect(children.getByRole('tabpanel')).toHaveCount(1);
  await tab('comments').focus();
  await page.keyboard.press('End');
  await expect(tab('annotations')).toBeFocused();
  await expect(tab('comments')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Enter');
  await expect(tab('annotations')).toHaveAttribute('aria-selected', 'true');
  await expect(section('comments')).toBeHidden();
  await toggleParent(true); await toggleParent(false);
  await expect(tab('annotations')).toHaveAttribute('aria-selected', 'true');
  await expectOrder('annotations', ['ANNOT002', 'ANNOT001']);
  await expectOrder('attachments', ['ATTACH01', 'SUPPL001']);
  await expectOrder('comments', ['COMMENT2', 'COMMENT1']);
  checks.push('Fixed tabs show one panel, support manual keyboard activation, and retain selected tabs and independent header sorts after remounting.');

  await select('annotations');
  const untagged = rows('annotations').filter({ hasText: 'Species richness across islands' });
  await untagged.locator('.tabulator-cell[tabulator-field="c0"]').click();
  await untagged.locator('.zan-flag-toggle').click();
  await expect(section('annotations').locator('.zan-embedded-status')).toContainText('1 selected · 1 flagged');
  for (const syntax of ['text', 'filters']) {
    await view.getByLabel('Search mode', { exact: true }).selectOption(syntax);
    await condition(tag, 'include');
    await expect(status).toContainText('1 reference shown out of 2 references available');
    for (const kind of ['annotations', 'attachments', 'comments']) {
      await select(kind);
      await expect(rows(kind)).toHaveCount(1);
      await expect(tab(kind)).toHaveText(`${title(kind)} (1/2)`);
      await expect(section(kind).locator('.zan-embedded-status')).toContainText('1 shown out of 2');
    }
    await select('annotations');
    await expect(section('annotations').locator('.zan-embedded-status')).toContainText('0 selected · 0 flagged');
    for (const [kind, name] of [['annotations', 'Annotations'], ['attachments', 'Attachments'], ['comments', 'Child notes']]) {
      await select(kind);
      await scope.getByRole('checkbox', { name, exact: true }).uncheck();
      await expect(rows(kind)).toHaveCount(2);
      await scope.getByRole('checkbox', { name, exact: true }).check();
      await expect(rows(kind)).toHaveCount(1);
    }
    await select('annotations');
    await sources.getByRole('checkbox', { name: 'Reference tags', exact: true }).uncheck();
    await expect(view.locator('.zan-tag-name').getByText('islands', { exact: true })).toHaveCount(0);
    await expect(rows('annotations')).toHaveCount(1);
    await sources.getByRole('checkbox', { name: 'Reference tags', exact: true }).check();
    await expect(view.locator('.zan-tag-name').getByText('islands', { exact: true })).toBeVisible();
    await condition(tag, 'neutral');
    await condition('islands', 'include');
    for (const kind of ['annotations', 'attachments', 'comments']) { await select(kind); await expect(rows(kind)).toHaveCount(2); }
    await condition(tag, 'include');
    await scope.getByRole('checkbox', { name: 'Reference tags', exact: true }).uncheck();
    for (const kind of ['annotations', 'attachments', 'comments']) { await select(kind); await expect(rows(kind)).toHaveCount(1); }
    await scope.getByRole('checkbox', { name: 'Reference tags', exact: true }).check();
    await condition('islands', 'neutral');
    await condition(tag, 'neutral');
    await condition('theory', 'require');
    await select('annotations');
    await expect(rows('annotations')).toHaveCount(1);
    for (const kind of ['attachments', 'comments']) {
      await select(kind);
      await expect(rows(kind)).toHaveCount(0);
      await expect(tab(kind)).toHaveText(`${title(kind)} (0/2)`);
      await expect(section(kind)).toContainText('match the sidebar tag filters (2 available)');
      await expect(section(kind).locator('.zan-embedded-grid')).toHaveCount(0);
    }
    await page.screenshot({ path: join(artifacts, `record-tabs-filtered-empty-${syntax}.png`) });
    await view.getByLabel('Search Zotero', { exact: true }).fill(syntax === 'filters' ? 'title:evolution' : 'evolution');
    await expect(status).toContainText('1 filtered');
    await expect(tab('comments')).toHaveAttribute('aria-selected', 'true');
    await expect(section('comments')).toContainText('sidebar tag filters');
    await expect(section('comments')).not.toContainText('query filter');
    await view.getByLabel('Search Zotero', { exact: true }).fill('');
    await condition('theory', 'neutral');
    await expectOrder('annotations', ['ANNOT002', 'ANNOT001']);
    await expect(section('annotations').locator('.zan-embedded-status')).toContainText('1 selected · 1 flagged');
  }
  await condition(tag, 'include');
  await page.screenshot({ path: join(artifacts, 'reference-child-tag-filter.png') });
  await condition(tag, 'neutral');
  await view.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__childrenLeaf.view.rowActionsAvailable())).toBe(true);
  await expectOrder('annotations', ['ANNOT002', 'ANNOT001']);
  await expectOrder('attachments', ['ATTACH01', 'SUPPL001']);
  await expectOrder('comments', ['COMMENT2', 'COMMENT1']);
  await page.screenshot({ path: join(artifacts, 'reference-child-sort-retained.png') });
  await page.setViewportSize({ width: 1000, height: 950 });
  for (const theme of ['theme-dark', 'theme-light']) {
    await page.evaluate(theme => { document.body.classList.remove('theme-dark', 'theme-light'); document.body.classList.add(theme); }, theme);
    await expect.poll(() => children.locator('.zan-record-tabs').evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    await expect(children.getByRole('tabpanel')).toHaveCount(1);
    await page.screenshot({ path: join(artifacts, `record-tabs-narrow-${theme}.png`) });
  }
  await page.setViewportSize({ width: 2400, height: 1300 });
  await page.evaluate(() => { document.body.classList.remove('theme-light'); document.body.classList.add('theme-dark'); });
  checks.push('Both search modes filter enabled child classes by individual native tags, inherit Reference tags only when enabled, preserve zero-result sections and counts, separate tag discovery from filtering, and retain sorts through filtering and refresh.');

  const opened = context.waitForEvent('page'); await execute('open-references-workbench-window');
  const popout = await opened;
  await popout.setViewportSize({ width: 1600, height: 1200 });
  await popout.locator('[data-zotero-item="user-12345:PARENT01"]').getByRole('button', { name: 'Expand children', exact: true }).click();
  await popout.getByRole('tab', { name: 'Annotations (2/2)', exact: true }).click();
  await expect.poll(() => popout.locator('.zan-reference-annotations .tabulator-row').evaluateAll(elements => elements.map(element => element.dataset.zoteroItem.split('-').at(-1))))
    .toEqual(['ANNOT001', 'ANNOT002']);
  await expect(popout.locator('.zan-reference-annotations')).toBeVisible();
  await popout.screenshot({ path: join(artifacts, 'reference-child-popout-defaults.png') });
  await page.evaluate(() => {
    for (const leaf of window.app.workspace.getLeavesOfType('zotero-atomic-notecraft-reference-workbench')) if (leaf.view.containerEl.ownerDocument !== document) leaf.detach();
  });
  if (!popout.isClosed()) await popout.close();
  for (const [kind, label] of [['annotations', 'Annotations'], ['attachments', 'Attachments'], ['comments', 'Child notes']]) {
    await execute(`open-${kind}-workbench`);
    await expect(status).toContainText('filtered');
    await expect(scope.getByRole('checkbox', { name: 'Reference tags', exact: true })).toBeChecked();
    await expect(sources.getByRole('checkbox', { name: 'Reference tags', exact: true })).toBeChecked();
    expect(await page.evaluate(() => window.app.workspace.getMostRecentLeaf().view.getDisplayText())).toBe(`Zotero Atomic: ${label}`);
    const ready = () => expect.poll(() => page.evaluate(() => window.app.workspace.getMostRecentLeaf().view.rowActionsAvailable())).toBe(true);
    const keys = () => page.evaluate(() => window.app.workspace.getMostRecentLeaf().view.targets().map(context => context.zt.itemKey));
    const expectedKey = kind === 'annotations' ? 'ANNOT001' : kind === 'attachments' ? 'ATTACH01' : 'COMMENT1';
    for (const syntax of ['text', 'filters']) {
      await view.getByLabel('Search mode', { exact: true }).selectOption(syntax);
      await condition(tag, 'include'); await ready();
      await expect(status).toContainText('1 filtered');
      await expect.poll(keys).toEqual([expectedKey]);
      const itemScope = scope.getByRole('checkbox', { name: kind === 'comments' ? 'Child notes' : label, exact: true });
      await itemScope.uncheck(); await ready();
      await expect(status).toContainText('2 filtered');
      await itemScope.check(); await ready();
      await expect(status).toContainText('1 filtered');
      await view.getByRole('button', { name: 'Refresh', exact: true }).click(); await ready();
      await expect.poll(keys).toEqual([expectedKey]);
      await page.screenshot({ path: join(artifacts, `individual-tags-${kind}-${syntax}.png`) });
      await condition(tag, 'neutral'); await ready();
    }
  }
  checks.push('A separate native window starts with default child sorting and expansion. All three item workbenches filter matching rows and action targets in both search modes, skip individual checks for disabled types, and retain filtering after refresh.');

  records.push(
    { key: 'SOLOFILE', version: 1, library, data: { itemType: 'attachment', title: 'Standalone report', tags: [] } },
    { ...structuredClone(records.find(item => item.key === 'ANNOT001')), key: 'SOLOANN1', data: {
      ...structuredClone(records.find(item => item.key === 'ANNOT001').data), key: 'SOLOANN1', parentItem: 'SOLOFILE',
    } },
  );
  await execute('refresh-workbenches');
  await expect.poll(() => page.evaluate(() => window.app.plugins.plugins['zotero-atomic-notecraft'].session.refreshing)).toBe(false);
  await execute('open-attachments-workbench');
  await condition('theory', 'include');
  await expect(status).toContainText('0 filtered');
  await scope.getByRole('checkbox', { name: 'Attachments', exact: true }).uncheck();
  await expect(status).toContainText('3 filtered');
  await scope.getByRole('checkbox', { name: 'Attachments', exact: true }).check();
  await expect(status).toContainText('0 filtered');
  await execute('open-references-workbench');
  await condition('theory', 'include');
  await expect(status).toContainText('2 filtered');
  await page.screenshot({ path: join(artifacts, 'standalone-attachment-reference-tags.png') });
  checks.push('An annotation tag qualifies a standalone attachment as a Reference, but does not qualify its attachment row when Attachments is enabled.');
}
