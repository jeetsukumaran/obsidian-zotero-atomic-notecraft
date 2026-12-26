import { expect } from '@playwright/test';
import { join } from 'node:path';

export async function verifyWorkbenchPresentation({ page, context, pluginID, artifacts, checks, records }) {
  const tag = 'Topic/Δé-２０２６:+$👩‍🔬 <b>literal</b>';
  const library = records[0].library;
  records.find(record => record.key === 'PARENT01').data.tags = [{ tag }];
  records.find(record => record.key === 'ANNOT001').data.tags = [{ tag }, { tag: 'second' }, { tag: 'third' }];
  records.push({ key: 'COMMENT1', version: 1, library, data: { itemType: 'note', parentItem: 'PARENT01',
    note: '<h2>Research question</h2><p>First paragraph with <strong>emphasis</strong>.</p><p>Second paragraph stays in the preview.</p>', tags: [{ tag }] } });
  await page.evaluate(id => {
    const plugin = window.app.plugins.plugins[id];
    plugin.settings.commentWorkbenchColumns.push({ name: 'Tags', template: '{{ comment.tags.list }}', content: 'list', wrap: true });
  }, pluginID);
  await page.setViewportSize({ width: 1900, height: 1000 });
  const open = async kind => {
    await page.evaluate(async ({ id, kind }) => {
      await window.app.plugins.plugins[id].openWorkbench({}, 'tab', kind);
      window.__presentationView = window.app.workspace.getMostRecentLeaf().view;
    }, { id: pluginID, kind });
    await page.waitForFunction(() => window.__presentationView.valid);
    return page.locator('.zan-workbench:visible').last();
  };
  const verifyTag = async locator => {
    await expect(locator).toHaveText(tag);
    for (const kind of ['letter', 'number', 'punctuation', 'special']) await expect(locator.locator(`.zan-tag-${kind}`).first()).toBeAttached();
    await expect(locator.locator('b, img, script')).toHaveCount(0);
    await expect(locator.locator('.zan-tag-special').filter({ hasText: '👩‍🔬' })).toHaveText('+$👩‍🔬');
  };
  for (const kind of ['comments', 'annotations']) {
    const view = await open(kind);
    const grid = view.locator('.zan-workbench-grid');
    const rows = grid.locator('.tabulator-row:not(.tabulator-group)');
    await verifyTag(view.locator('.zan-tag-name').filter({ hasText: tag }));
    await verifyTag(grid.locator('li.zan-tag-text').filter({ hasText: tag }).first());
    const tallHeight = await rows.evaluateAll(rows => Math.max(...rows.map(row => row.getBoundingClientRect().height)));
    expect(tallHeight).toBeGreaterThan(36);
    await rows.first().locator('.zan-flag-toggle').click();
    await rows.first().locator('.tabulator-cell[tabulator-field="c0"]').click();
    const before = await page.evaluate(() => {
      const view = window.__presentationView;
      view.table.getColumn('c0').setWidth(180);
      return { selected: view.table.getSelectedData().map(row => row.id), flagged: view.getState().flagged,
        ids: view.table.getData('active').map(row => row.id) };
    });
    const toggle = view.getByRole('checkbox', { name: 'Compact view', exact: true });
    await expect(toggle).not.toBeChecked(); await toggle.check();
    await expect.poll(() => rows.evaluateAll(rows => rows.every(row => Math.abs(row.getBoundingClientRect().height - 32) < 1))).toBe(true);
    expect(await page.evaluate(() => {
      const view = window.__presentationView;
      return { selected: view.table.getSelectedData().map(row => row.id), flagged: view.getState().flagged,
        ids: view.table.getData('active').map(row => row.id) };
    })).toEqual(before);
    expect(await page.evaluate(() => window.__presentationView.table.getColumn('c0').getWidth())).toBe(180);
    if (kind === 'comments') await expect(view.locator('.zan-workbench-preview')).toContainText('Second paragraph stays in the preview.');
    await toggle.uncheck();
    await expect.poll(() => rows.evaluateAll(rows => Math.max(...rows.map(row => row.getBoundingClientRect().height)))).toBeGreaterThan(36);
    await toggle.check();
    await page.evaluate(async () => {
      const view = window.__presentationView;
      await view.setState(JSON.parse(JSON.stringify(view.getState())), { history: true });
    });
    await expect(toggle).toBeChecked();
    await expect.poll(() => rows.evaluateAll(rows => rows.every(row => Math.abs(row.getBoundingClientRect().height - 32) < 1))).toBe(true);
    await view.getByRole('button', { name: 'Refresh', exact: true }).click();
    await page.waitForFunction(() => window.__presentationView.rowActionsAvailable());
    await expect(toggle).toBeChecked();
    if (kind === 'annotations') {
      for (const theme of ['light', 'dark']) {
        await page.evaluate(theme => { document.body.classList.toggle('theme-dark', theme === 'dark'); document.body.classList.toggle('theme-light', theme === 'light'); }, theme);
        const colors = await grid.locator('li.zan-tag-text').filter({ hasText: tag }).first().evaluate(element =>
          ['letter', 'number', 'punctuation', 'special'].map(kind => getComputedStyle(element.querySelector(`.zan-tag-${kind}`)).color));
        expect(new Set(colors).size).toBe(4);
        await view.screenshot({ path: join(artifacts, `compact-annotations-${theme}.png`) });
      }
    } else await view.screenshot({ path: join(artifacts, 'compact-child-notes.png') });
    checks.push(`${kind}: compact rows measure 32px, full previews remain readable, toggle restores rich rows, selection/flags/order/widths survive, and serialized state and refresh retain compact mode.`);
  }
  let view = await open('references');
  await expect(view.getByRole('checkbox', { name: 'Compact view', exact: true })).toHaveCount(0);
  await verifyTag(view.locator('.zan-workbench-grid li.zan-tag-text').first());
  const reference = view.locator('.tabulator-row[data-zotero-item="user-12345:PARENT01"]');
  await reference.getByRole('button', { name: 'Expand children', exact: true }).click();
  for (const kind of ['comments', 'annotations']) {
    await view.getByRole('tab', { name: new RegExp(`^${kind === 'comments' ? 'Child notes' : 'Annotations'} \\(`) }).click();
    const section = view.locator(`.zan-reference-${kind}`);
    const toggle = section.getByRole('checkbox', { name: 'Compact view', exact: true });
    await toggle.check();
    await expect.poll(() => section.locator('.tabulator-row').evaluateAll(rows => rows.length > 0 && rows.every(row => Math.abs(row.getBoundingClientRect().height - 32) < 1))).toBe(true);
  }
  await reference.getByRole('button', { name: 'Collapse children', exact: true }).click();
  await reference.getByRole('button', { name: 'Expand children', exact: true }).click();
  await view.getByRole('tab', { name: /^Child notes \(/ }).click();
  await expect(view.locator('.zan-reference-comments').getByRole('checkbox', { name: 'Compact view', exact: true })).toBeChecked();
  checks.push('Embedded Child notes and Annotations have independent compact toggles retained across collapsing their Reference.');

  view = await open('tags');
  const name = view.locator('.zan-tags-table .tabulator-cell[tabulator-field="c0"] .zan-tag-text').filter({ hasText: tag });
  await verifyTag(name); await name.click();
  await verifyTag(view.locator('.zan-tag-preview-name'));
  await view.screenshot({ path: join(artifacts, 'syntax-colored-tags.png') });
  checks.push('Tag names retain literal markup and intact Unicode/emoji in sidebars, record columns, the Tags table, and tag previews; all four character classes have distinct colors in both themes.');

  for (let index = 2; index <= 80; index++) records.push({ key: `NOTE${String(index).padStart(4, '0')}`, version: 1, library,
    data: { itemType: 'note', parentItem: 'PARENT01', note: `<p>Note ${index}</p><p>Full content in the second paragraph.</p>`, tags: [] } });
  view = await open('comments');
  await view.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(view.locator('.zan-workbench-status')).toContainText('80 child notes');
  const toggle = view.getByRole('checkbox', { name: 'Compact view', exact: true });
  await toggle.check();
  await page.evaluate(async () => {
    const table = window.__presentationView.table;
    await table.scrollToRow(table.getRows('active').at(-1), 'bottom', true);
  });
  const last = view.locator('.zan-workbench-grid .tabulator-row:not(.tabulator-group)').last();
  await expect(last).toBeInViewport();
  await toggle.uncheck(); await toggle.check();
  await expect(last).toBeInViewport();
  await expect.poll(() => last.evaluate(row => row.getBoundingClientRect().height)).toBe(32);
  await last.locator('.tabulator-cell[tabulator-field="c0"]').click();
  await expect(view.locator('.zan-workbench-preview')).toContainText('Full content in the second paragraph.');
  checks.push('Virtual scrolling reaches the final row of an 80-note list after repeated compact toggles, with the full note still available in preview.');
  const grid = view.locator('.zan-workbench-grid');
  const holder = grid.locator('.tabulator-tableholder');
  await grid.focus(); await page.keyboard.press('Home');
  await expect.poll(() => holder.evaluate(element => element.scrollTop)).toBe(0);
  await page.keyboard.press('End');
  await expect(last).toBeInViewport();
  const header = grid.locator('.tabulator-col[tabulator-field="c0"]');
  const originalWidth = (await header.boundingBox()).width;
  const handle = await grid.locator('.tabulator-col[tabulator-field="c0"] + .tabulator-col-resize-handle').boundingBox();
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + handle.width / 2 + 60, handle.y + handle.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await header.boundingBox()).width).toBeGreaterThan(originalWidth + 40);
  checks.push('Home and End scroll the table, and dragging a column divider changes its width.');
  const opened = context.waitForEvent('page');
  const opening = page.evaluate(id => window.app.plugins.plugins[id].openWorkbench({}, 'window', 'comments'), pluginID);
  const popout = await opened;
  await opening;
  await popout.setViewportSize({ width: 1400, height: 1000 }); await popout.bringToFront();
  await popout.evaluate(() => window.dispatchEvent(new Event('focus')));
  const popupView = popout.locator('.zan-workbench');
  await expect(popupView.locator('.zan-workbench-status')).toContainText('80 child notes');
  await popupView.getByRole('checkbox', { name: 'Compact view', exact: true }).check();
  await popupView.screenshot({ path: join(artifacts, 'compact-child-notes-popout.png') });
  await expect.poll(async () => {
    const heights = await popupView.locator('.tabulator-row:not(.tabulator-group)').evaluateAll(rows => rows.map(row => row.getBoundingClientRect().height));
    return [...new Set(heights)];
  }).toEqual([32]);
  await verifyTag(popupView.locator('.zan-tag-name').filter({ hasText: tag }));
  await popupView.screenshot({ path: join(artifacts, 'compact-child-notes-popout.png') });
  checks.push('Native Obsidian windows support compact rows and syntax-colored tag names.');
  await page.evaluate(() => {
    for (const leaf of window.app.workspace.getLeavesOfType('zotero-atomic-notecraft-comment-workbench')) if (leaf.view.containerEl.ownerDocument !== document) leaf.detach();
  });
  if (!popout.isClosed()) await popout.close();
}
