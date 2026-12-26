import { expect } from '@playwright/test';
import { join } from 'node:path';

export async function verifyWorkbenchSidebars({ page, context, pluginID, artifacts, checks, records }) {
  page.setDefaultTimeout(15000);
  const library = records[0].library;
  records.push(
    { key: 'COMMENT1', version: 1, library, data: { itemType: 'note', parentItem: 'PARENT01', note: '<p>Sidebar research question</p><p>Full child-note content.</p>', tags: [{ tag: 'ecology' }] } },
    { key: 'SOLOFILE', version: 1, library, data: { itemType: 'attachment', title: 'Standalone file', filename: 'missing.pdf', linkMode: 'imported_file', tags: [] } },
  );
  for (const record of records.slice(0, 4)) record.data.tags = [{ tag: 'ecology' }];
  await page.setViewportSize({ width: 1800, height: 1050 });
  const open = async kind => {
    await page.evaluate(async ({ id, kind }) => {
      await window.app.plugins.plugins[id].openWorkbench({}, 'tab', kind);
      window.__sidebarView = window.app.workspace.getMostRecentLeaf().view;
    }, { id: pluginID, kind });
    await page.waitForFunction(() => window.__sidebarView.valid);
    return page.locator('.zan-workbench:visible').last();
  };
  const pick = async (root, kind) => {
    const row = kind === 'references' ? root.locator('.tabulator-row[data-zotero-item="user-12345:PARENT01"]')
      : kind === 'attachments' ? root.locator('.zan-workbench-grid .tabulator-row').filter({ hasText: 'Article PDF' })
      : root.locator('.zan-workbench-grid .tabulator-row:not(.tabulator-group)').first();
    await row.locator('.tabulator-cell[tabulator-field="c0"]').click();
    return row;
  };
  const verifyCard = async (root, kind) => {
    const preview = root.locator('.zan-workbench-preview'), card = preview.locator('.zan-preview-card');
    await expect(card).toHaveCount(1);
    expect(await preview.evaluate(element => element.firstElementChild.classList.contains('zan-preview-card'))).toBe(true);
    expect(await card.locator('.zan-preview-action-label').allTextContents()).toEqual(['Zotero', 'Obsidian', 'Workbenches']);
    await expect(card).toContainText('Library');
    await expect(card.getByRole('button', { name: 'Show Reference workbench', exact: true })).toBeVisible();
    if (kind !== 'tags') {
      await expect(card).toContainText('user-12345:PARENT01');
      await expect(card).toContainText('The evolution of island diversity');
      await expect(card).toContainText('Citation key');
      await expect(card.getByRole('button', { name: 'Open bibliographic note', exact: true })).toBeVisible();
    }
    if (kind === 'comments') {
      await expect(card).toContainText('user-12345:COMMENT1');
      await expect(preview).toContainText('Full child-note content.');
    }
    if (kind === 'attachments') await expect(card).toContainText('user-12345:ATTACH01');
    if (kind === 'annotations') await expect(card).toContainText(/user-12345:ANNOT00[12]/);
    if (kind === 'tags') await expect(preview.getByRole('button', { name: 'Show more References', exact: true, includeHidden: true })).toBeHidden();
    // All card content remains inside the sidebar, including long IDs and buttons.
    expect(await card.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  };
  for (const kind of ['references', 'comments', 'attachments', 'annotations', 'tags']) {
    const root = await open(kind);
    await pick(root, kind); await verifyCard(root, kind);
    const previewText = await root.locator('.zan-workbench-preview').textContent();
    await root.getByRole('separator', { name: 'Resize filters pane' }).press('ArrowRight');
    await root.getByLabel('Find tags', { exact: true }).fill('ecology');
    const state = await page.evaluate(() => window.__sidebarView.getState());
    const tableBefore = await page.evaluate(() => {
      const table = window.__sidebarView.table;
      return { rows: table.getData('active').map(row => row.id), selected: table.getSelectedData().map(row => row.id) };
    });
    const grid = root.locator('.zan-workbench-grid');
    const initialWidth = (await grid.boundingBox()).width;
    await root.getByRole('button', { name: 'Toggle left sidebar', exact: true }).click();
    await expect(root.locator('.zan-workbench-collections')).toBeHidden();
    await expect(root.getByRole('button', { name: 'Toggle left sidebar', exact: true })).toHaveAttribute('aria-pressed', 'false');
    await expect(root.locator('.zan-collection-divider')).toBeHidden();
    await expect.poll(async () => (await grid.boundingBox()).width).toBeGreaterThan(initialWidth + 150);
    await root.getByRole('button', { name: 'Toggle right sidebar', exact: true }).press('Enter');
    await expect(root.locator('.zan-workbench-preview')).toBeHidden();
    await expect(root.getByRole('button', { name: 'Toggle right sidebar', exact: true })).toHaveAttribute('aria-pressed', 'false');
    await expect.poll(async () => (await grid.boundingBox()).width).toBeGreaterThan(initialWidth + 400);
    expect(await page.evaluate(() => {
      const table = window.__sidebarView.table;
      return { rows: table.getData('active').map(row => row.id), selected: table.getSelectedData().map(row => row.id) };
    })).toEqual(tableBefore);
    await root.getByRole('button', { name: 'Toggle right sidebar', exact: true }).press('Space');
    await expect(root.locator('.zan-workbench-preview')).toHaveText(previewText);
    await root.getByRole('button', { name: 'Toggle left sidebar', exact: true }).click();
    await expect(root.getByLabel('Find tags', { exact: true })).toHaveValue('ecology');
    expect(await page.evaluate(() => {
      const state = window.__sidebarView.getState(); return state.collectionWidth ?? state.width;
    })).toBe(state.collectionWidth ?? state.width);
    await root.getByRole('button', { name: 'Toggle left sidebar', exact: true }).click();
    await root.getByRole('button', { name: 'Toggle right sidebar', exact: true }).click();
    await page.evaluate(async () => {
      const view = window.__sidebarView;
      await view.setState(JSON.parse(JSON.stringify(view.getState())), { history: true });
    });
    await expect(root.getByRole('button', { name: 'Toggle left sidebar', exact: true })).toHaveAttribute('aria-expanded', 'false');
    await expect(root.getByRole('button', { name: 'Toggle right sidebar', exact: true })).toHaveAttribute('aria-expanded', 'false');
    await expect(root.locator('.zan-workbench-collections')).toBeHidden();
    await expect(root.getByRole('button', { name: 'Toggle left sidebar', exact: true })).toHaveAttribute('aria-pressed', 'false');
    await expect(root.locator('.zan-workbench-preview')).toBeHidden();
    await expect(root.getByRole('button', { name: 'Toggle right sidebar', exact: true })).toHaveAttribute('aria-pressed', 'false');
    await root.getByRole('button', { name: 'Refresh', exact: true }).click();
    await page.waitForFunction(() => window.__sidebarView.valid);
    await expect(root.locator('.zan-workbench-preview')).toBeHidden();
    await expect(root.getByRole('button', { name: 'Toggle right sidebar', exact: true })).toHaveAttribute('aria-pressed', 'false');
    await root.getByRole('button', { name: 'Toggle left sidebar', exact: true }).click();
    await root.getByRole('button', { name: 'Toggle right sidebar', exact: true }).click();
    await pick(root, kind); await verifyCard(root, kind);
    await root.screenshot({ path: join(artifacts, `sidebars-${kind}.png`) });
    if (kind === 'annotations') {
      await page.evaluate(() => { document.body.classList.remove('theme-dark'); document.body.classList.add('theme-light'); });
      await verifyCard(root, kind);
      await root.screenshot({ path: join(artifacts, 'sidebars-annotations-light.png') });
      await page.evaluate(() => { document.body.classList.remove('theme-light'); document.body.classList.add('theme-dark'); });
    }
    checks.push(`${kind}: identity card, Reference navigation, independent mouse/keyboard collapse, reclaimed table width, preserved preview/selection/filter/width, serialized state, and refresh.`);
  }

  // Every navigation button dispatches the focal record or its associated Reference.
  let root = await open('annotations'); await pick(root, 'annotations');
  await page.evaluate(id => {
    const plugin = window.app.plugins.plugins[id]; window.__sidebarCalls = [];
    window.__sidebarOriginals = [plugin.openZoteroTargets, plugin.openAnnotationNotes, plugin.referenceOperations.openBibliographicNotes, plugin.openWorkbench];
    plugin.openZoteroTargets = async (items, kind) => window.__sidebarCalls.push([kind, items[0].zt.referenceKey, items[0].zt.itemKey]);
    plugin.openAnnotationNotes = async items => window.__sidebarCalls.push(['note', items[0].zt.itemKey]);
    plugin.referenceOperations.openBibliographicNotes = async items => window.__sidebarCalls.push(['bibliographic', items[0].zt.referenceKey]);
    plugin.openWorkbench = async (state, location, kind) => window.__sidebarCalls.push([kind, state.pool]);
  }, pluginID);
  for (const name of ['Open annotation in Zotero', 'Open Reference in Zotero', 'Open Annotation note', 'Open bibliographic note', 'Show Reference workbench']) {
    await root.getByRole('button', { name, exact: true }).click();
  }
  const calls = await page.evaluate(id => {
    const plugin = window.app.plugins.plugins[id];
    [plugin.openZoteroTargets, plugin.openAnnotationNotes, plugin.referenceOperations.openBibliographicNotes, plugin.openWorkbench] = window.__sidebarOriginals;
    return window.__sidebarCalls;
  }, pluginID);
  expect(calls[0][0]).toBe('annotations'); expect(calls[0][1]).toBe('PARENT01');
  expect(calls[1].slice(0, 2)).toEqual(['references', 'PARENT01']);
  expect(calls[2]).toEqual(['note', calls[0][2]]);
  expect(calls[3]).toEqual(['bibliographic', 'PARENT01']);
  expect(calls[4]).toEqual(['references', ['user-12345:PARENT01']]);
  checks.push('Identity-card navigation targets the focal annotation and its associated Reference and local notes.');

  root = await open('references');
  await root.locator('.tabulator-row[data-zotero-item="user-12345:PARENT01"]').getByRole('button', { name: 'Expand children', exact: true }).click();
  for (const kind of ['comments', 'attachments', 'annotations']) {
    await root.getByRole('tab', { name: new RegExp(`^${kind === 'comments' ? 'Child notes' : kind === 'attachments' ? 'Attachments' : 'Annotations'} \\(`) }).click();
    await root.locator(`.zan-reference-${kind} .tabulator-cell[tabulator-field="c0"]`).first().click();
    await verifyCard(root, kind);
  }
  checks.push('Expanded Reference child tables use the same complete identity cards.');
  root = await open('tags');
  await root.locator('.zan-tags-table .tabulator-row:not(.tabulator-group)').filter({ hasText: 'ecology' }).getByRole('button', { name: 'Expand assigned records', exact: true }).click();
  for (const [kind, title] of [['references', 'References'], ['comments', 'Child notes'], ['attachments', 'Attachments'], ['annotations', 'Annotations']]) {
    await root.getByRole('tab', { name: new RegExp(`^${title} \\(`) }).click();
    const section = root.locator(`.zan-tag-details .zan-reference-${kind}`);
    await section.locator('.tabulator-cell[tabulator-field="c0"]').first().click();
    await verifyCard(root, kind);
  }
  checks.push('All four record types expanded inside Tags use the shared card, including Annotation notes and Reference IDs.');
  root = await open('attachments');
  await root.locator('.zan-workbench-grid .tabulator-row').filter({ hasText: 'Standalone file' }).locator('.tabulator-cell[tabulator-field="c0"]').click();
  await expect(root.locator('.zan-preview-reference')).toContainText('user-12345:SOLOFILE');
  await expect(root.locator('.zan-preview-reference')).toContainText('Standalone file');
  checks.push('Standalone attachments identify themselves as their associated Reference.');

  await page.setViewportSize({ width: 840, height: 1050 });
  await root.getByRole('button', { name: 'Toggle left sidebar', exact: true }).click();
  const grid = root.locator('.zan-workbench-grid');
  const shortHeight = (await grid.boundingBox()).height;
  await root.getByRole('button', { name: 'Toggle right sidebar', exact: true }).click();
  await expect.poll(async () => (await grid.boundingBox()).height).toBeGreaterThan(shortHeight + 100);
  await root.getByRole('button', { name: 'Toggle right sidebar', exact: true }).click();
  expect(await root.locator('.zan-preview-card').evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  await root.screenshot({ path: join(artifacts, 'sidebars-narrow.png') });
  checks.push('Narrow tabs reclaim the stacked right sidebar height and keep the card readable.');

  const opened = context.waitForEvent('page');
  const opening = page.evaluate(id => window.app.plugins.plugins[id].openWorkbench({}, 'window', 'comments'), pluginID);
  const popout = await opened; await opening;
  popout.setDefaultTimeout(15000);
  await popout.setViewportSize({ width: 1400, height: 1000 }); await popout.bringToFront();
  await popout.evaluate(() => window.dispatchEvent(new Event('focus')));
  const popup = popout.locator('.zan-workbench');
  await expect(popup.locator('.tabulator-row:not(.tabulator-group)')).toHaveCount(1);
  await popup.locator('.tabulator-cell[tabulator-field="c0"]').click(); await verifyCard(popup, 'comments');
  await popup.getByRole('button', { name: 'Toggle right sidebar', exact: true }).click();
  await expect(popup.locator('.zan-workbench-preview')).toBeHidden();
  await popup.getByRole('button', { name: 'Toggle right sidebar', exact: true }).click();
  await verifyCard(popup, 'comments');
  await popup.screenshot({ path: join(artifacts, 'sidebars-popout.png') });
  checks.push('Native Obsidian windows display the shared card and collapse/expand controls.');
  await page.evaluate(() => {
    for (const leaf of window.app.workspace.getLeavesOfType('zotero-atomic-notecraft-comment-workbench')) if (leaf.view.containerEl.ownerDocument !== document) leaf.detach();
  });
  if (!popout.isClosed()) await popout.close();
}
