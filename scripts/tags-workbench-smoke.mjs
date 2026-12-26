import { expect } from '@playwright/test';
import { join } from 'node:path';

export async function verifyTagsWorkbench({ page, pluginID, artifacts, checks, records, mutations, tagColors, writeControls }) {
  await page.setViewportSize({ width: 1600, height: 1100 });
  const open = () => page.evaluate(id => window.app.plugins.plugins[id].openWorkbench({}, 'tab', 'tags'), pluginID);
  const ready = () => expect.poll(() => page.evaluate(() => window.app.workspace.getMostRecentLeaf().view.available?.())).toBe(true);
  const root = page.locator('.zan-tags-workbench:visible').last();
  const tableRows = () => root.locator('.zan-tags-table > .tabulator-tableholder > .tabulator-table > .tabulator-row[data-zotero-tag]');
  const menu = () => page.locator('.menu:visible').last();
  const modal = () => page.locator('.modal:visible').last();
  const act = async title => { await root.getByRole('button', { name: 'Actions…', exact: true }).first().click(); await menu().getByText(title, { exact: true }).click(); };
  const closeResults = async () => { await expect(modal()).toContainText('Zotero tag change results'); await modal().getByRole('button', { name: 'Close', exact: true }).click(); await ready(); };
  const commit = async () => { await modal().getByRole('button', { name: 'Apply', exact: true }).click(); await closeResults(); };
  const applyExpression = async (operation, input) => {
    await root.getByRole('button', { name: `${operation} tags`, exact: true }).click();
    await modal().getByLabel('Expression type', { exact: true }).selectOption(input.mode);
    if (input.mode === 'regex') {
      await modal().getByLabel('Regex pattern', { exact: true }).fill(input.pattern);
      await modal().getByLabel('Replacement label', { exact: true }).fill(input.replacement);
      await modal().getByLabel('Regex flags', { exact: true }).fill(input.flags ?? '');
    } else await modal().getByLabel('LiquidJS template', { exact: true }).fill(input.template);
    await modal().getByRole('button', { name: 'Apply', exact: true }).click();
    await expect(modal()).toHaveCount(0); await ready();
  };
  const clearExpression = async operation => {
    await root.getByRole('button', { name: `${operation} tags`, exact: true }).click();
    await modal().getByRole('button', { name: 'Clear', exact: true }).click();
    await expect(modal()).toHaveCount(0); await ready();
  };
  const verifyToolbarBounds = async () => {
    const body = await root.locator('.zan-workbench-body').boundingBox();
    for (const selector of ['.zan-workbench-search-toolbar', '.zan-workbench-action-toolbar']) {
      const box = await root.locator(selector).boundingBox();
      expect(Math.abs(box.x - body.x)).toBeLessThan(2); expect(Math.abs(box.width - body.width)).toBeLessThan(2);
      expect(box.y + box.height).toBeLessThanOrEqual(body.y);
    }
    const refresh = await root.locator('.zan-workbench-action-toolbar').getByRole('button', { name: 'Refresh', exact: true }).boundingBox();
    expect(Math.abs(refresh.x + refresh.width - body.x - body.width)).toBeLessThan(2);
  };

  await open(); await ready();
  await expect(tableRows()).toHaveCount(2);
  await expect(root.locator('.zan-tags-table > .tabulator-header input')).toHaveCount(0);
  await verifyToolbarBounds();
  for (const field of ['c1', 'c2', 'c3', 'c4', 'c5']) {
    expect((await root.locator(`.zan-tags-table > .tabulator-header [tabulator-field="${field}"]`).boundingBox()).width).toBe(64);
  }
  expect((await root.locator('.zan-tags-table > .tabulator-header [tabulator-field="c0"]').boundingBox()).width).toBe(540);
  for (const [index, name, icon] of [[2, 'References', '📚'], [3, 'Child notes', '📝'], [4, 'Attachments', '📎'], [5, 'Annotations', '🖍️']]) {
    const header = root.locator(`.zan-tags-table > .tabulator-header [tabulator-field="c${index}"]`);
    await expect(header).toHaveAttribute('aria-label', name); await expect(header).toHaveAttribute('title', name);
    await expect(header.locator('.zan-column-heading')).toHaveText(icon);
    await expect(header.locator('.zan-column-heading-text')).toHaveCount(0);
  }
  await root.locator('.zan-tags-table > .tabulator-tableholder').evaluate(element => { element.scrollLeft = element.scrollWidth; });
  await page.screenshot({ path: join(artifacts, 'tags-header-icons.png') });
  await root.locator('.zan-tags-table > .tabulator-tableholder').evaluate(element => { element.scrollLeft = 0; });
  await page.screenshot({ path: join(artifacts, 'tags-toolbar.png') });
  await page.setViewportSize({ width: 1100, height: 1000 }); await verifyToolbarBounds();
  await page.screenshot({ path: join(artifacts, 'tags-toolbar-narrow.png') });
  await page.setViewportSize({ width: 1600, height: 1100 });
  const counts = await page.evaluate(() => window.app.workspace.getMostRecentLeaf().view.rows.map(row => ({ name: row.name, counts: row.counts })));
  expect(counts.find(row => row.name === 'Topic/A').counts).toEqual({ references: 2, comments: 1, attachments: 1, annotations: 2 });
  expect(await page.evaluate(id => Object.values(window.app.commands.commands).filter(command => command.id.startsWith(`${id}:open-`)).map(command => command.name), pluginID)).toEqual(expect.arrayContaining(['Zotero Atomic Notecraft: Open Zotero tags workbench']));
  checks.push('Tags is the fifth workbench; default direct counts include attachments and exclude trash.');

  await root.getByRole('button', { name: 'Actions…', exact: true }).first().click();
  await menu().getByText('Export to file', { exact: true }).hover();
  await page.locator('.menu:visible').getByText('CSV', { exact: true }).click();
  await expect(modal().getByRole('button', { name: 'Export', exact: true })).toBeVisible();
  await expect(modal().getByLabel('Document title', { exact: true })).toHaveValue('Zotero tags');
  await expect(modal().getByLabel('column.References', { exact: true })).toBeChecked();
  await modal().getByRole('button', { name: 'Cancel', exact: true }).click();
  checks.push('Tag CSV export uses the shared field-selection editor and keeps text column names despite icon-only headers.');

  const originalColumns = await page.evaluate(async id => {
    const owner = window.app.plugins.plugins[id], settings = owner.settings;
    const keys = ['referenceWorkbenchColumns', 'commentWorkbenchColumns', 'attachmentWorkbenchColumns', 'annotationWorkbenchColumns'];
    const original = structuredClone(Object.fromEntries(keys.map(key => [key, settings[key]])));
    Object.assign(settings.referenceWorkbenchColumns[0], { headerIcon: { kind: 'lucide', value: 'book-open' }, headerDisplay: 'both' });
    settings.referenceWorkbenchColumns.push(
      { name: 'Custom number', template: '{% if zt.referenceKey == "PARENT01" %}10{% else %}2{% endif %}', content: 'number', widthPreference: 'compact' },
      { name: 'Custom color', template: '#123456', content: 'color', widthPreference: 'compact' },
    );
    settings.commentWorkbenchColumns[0].headerDisplay = 'icon';
    Object.assign(settings.attachmentWorkbenchColumns[0], { headerIcon: undefined, headerDisplay: 'icon' });
    Object.assign(settings.annotationWorkbenchColumns[1], { headerIcon: { kind: 'lucide', value: 'highlighter' }, headerDisplay: 'icon' });
    settings.annotationWorkbenchColumns[2].headerDisplay = 'both';
    await owner.session.refresh(); return original;
  }, pluginID); await ready();

  const first = tableRows().filter({ has: page.locator('[tabulator-field="c0"]', { hasText: /^Topic\/A$/ }) });
  await first.getByRole('button', { name: 'Expand assigned records', exact: true }).click();
  await expect(first.getByRole('tab')).toHaveText(['References (2/2)', 'Child notes (1/1)', 'Attachments (1/1)', 'Annotations (2/2)']);
  await expect(first.locator('.zan-embedded-grid')).toHaveCount(1);
  const selectTab = title => first.getByRole('tab', { name: new RegExp(`^${title} \\(`) }).click();
  const childHeader = (table, field) => first.locator('.zan-embedded-grid').nth(table).locator(`.tabulator-header [tabulator-field="c${field}"]`);
  await expect(childHeader(0, 0).locator('.zan-column-heading svg')).toHaveCount(1);
  await expect(childHeader(0, 0).locator('.zan-column-heading-text')).toHaveText('Key');
  await selectTab('Child notes');
  await expect(childHeader(1, 0).locator('.zan-column-heading')).toHaveText('📝');
  await selectTab('Attachments');
  await expect(childHeader(2, 0).locator('.zan-column-heading')).toHaveText('Title');
  await selectTab('Annotations');
  await expect(childHeader(3, 0).locator('.zan-column-heading')).toHaveText('Reference');
  await expect(childHeader(3, 1).locator('.zan-column-heading svg')).toHaveCount(1);
  await expect(childHeader(3, 1).locator('.zan-column-heading-text')).toHaveCount(0);
  await expect(childHeader(3, 2).locator('.zan-column-heading')).toHaveText('🏷️Annotation tags');
  const numericIndex = originalColumns.referenceWorkbenchColumns.length;
  const embeddedReferences = first.locator('.zan-embedded-grid').first();
  await selectTab('References');
  await childHeader(0, numericIndex).click();
  await expect(embeddedReferences.locator(`[data-zotero-item] [tabulator-field="c${numericIndex}"]`)).toHaveText(['2', '10']);
  await expect(embeddedReferences.locator(`[data-zotero-item] [tabulator-field="c${numericIndex + 1}"] .zan-color-swatch`)).toHaveCount(2);
  await expect(embeddedReferences.locator(`[data-zotero-item] [tabulator-field="c${numericIndex + 1}"] .zan-color-swatch`).first()).toHaveAttribute('aria-label', '#123456');
  checks.push('Arbitrary Reference templates use the same Number and Color definitions as Tags: 2 sorts before 10 and colors render as accessible swatches.');
  checks.push('Header icons retain accessible text labels and render emoji/Lucide/text/both consistently across plain, Markdown, list and image columns in all four embedded workbenches; missing icons fall back to text.');
  await selectTab('Child notes');
  await first.locator('[data-zotero-item="user-12345:COMMENT1"] [tabulator-field="c0"]').click();
  await expect(root.locator('.zan-workbench-preview')).toContainText('Tagged research note');
  await page.screenshot({ path: join(artifacts, 'tags-expanded.png') });
  await expect(first.getByRole('tabpanel')).toHaveCount(1);
  checks.push('All four fixed tabs retain previews and actions, with only the selected table visible and tables loaded on demand.');

  const outside = records.find(record => record.key === 'HIDDEN01');
  outside.data.tags.push({ tag: 'outside-only' });
  await root.getByRole('button', { name: 'Refresh', exact: true }).click(); await ready();
  const outsideCondition = root.getByLabel('Condition for outside-only', { exact: true });
  await outsideCondition.click(); await expect(outsideCondition).toHaveAttribute('data-condition', 'include'); await ready();
  await expect(first.getByRole('tab')).toHaveText(['References (1/2)', 'Child notes (0/1)', 'Attachments (0/1)', 'Annotations (0/2)']);
  await expect(first.getByRole('tab', { name: 'Child notes (0/1)', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(first.getByRole('tabpanel')).toContainText('match the sidebar tag filters (1 available)');
  await expect(first.locator('.zan-embedded-grid')).toHaveCount(0);
  await selectTab('Attachments');
  await expect(first.getByRole('tabpanel')).toContainText('match the sidebar tag filters (1 available)');
  await page.screenshot({ path: join(artifacts, 'tags-tabs-filtered-empty.png') });
  await root.getByRole('button', { name: 'Clear tag conditions', exact: true }).click(); await ready();
  outside.data.tags.pop();
  await root.getByRole('button', { name: 'Refresh', exact: true }).click(); await ready();
  await expect(first.getByRole('tab', { name: 'Attachments (1/1)', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(first.getByRole('tabpanel').locator('[data-zotero-item]')).toHaveCount(1);
  const scope = root.getByRole('navigation', { name: 'Zotero scope filters' });
  await scope.getByRole('button', { name: 'Ecology', exact: true }).click(); await ready();
  await expect(first.getByRole('tab', { name: 'References (1/2)', exact: true })).toBeVisible();
  await scope.getByRole('button', { name: 'All collections', exact: true }).click(); await ready();
  checks.push('Tag tabs retain pre-scope available counts and selected empty tabs, explain sidebar tag exclusions, restore records after clearing filters, and report collection-filtered totals.');
  tagColors.value.push({ name: 'Unused test tag', color: '#123456' });
  await root.getByRole('button', { name: 'Refresh', exact: true }).click(); await ready();
  const unused = tableRows().filter({ has: page.locator('[tabulator-field="c0"]', { hasText: /^Unused test tag$/ }) });
  await unused.getByRole('button', { name: 'Expand assigned records', exact: true }).click();
  await expect(unused.getByRole('tab')).toHaveText(['References (0/0)', 'Child notes (0/0)', 'Attachments (0/0)', 'Annotations (0/0)']);
  await expect(unused.getByRole('tabpanel')).toHaveText('No references assigned to this tag.');
  await expect(unused.locator('.zan-embedded-grid')).toHaveCount(0);
  await unused.screenshot({ path: join(artifacts, 'tags-tabs-absent.png') });
  tagColors.value.pop();
  await root.getByRole('button', { name: 'Refresh', exact: true }).click(); await ready();
  await first.getByRole('button', { name: 'Collapse assigned records', exact: true }).click();
  await root.getByRole('button', { name: 'Expand all', exact: true }).click();
  await expect(tableRows().locator('.zan-tag-details')).toHaveCount(2);
  await root.getByRole('button', { name: 'Collapse all', exact: true }).click();
  await expect(tableRows().locator('.zan-tag-details')).toHaveCount(0);
  await page.evaluate(async ({ id, columns }) => { const owner = window.app.plugins.plugins[id]; Object.assign(owner.settings, columns); await owner.session.refresh(); }, { id: pluginID, columns: originalColumns }); await ready();
  checks.push('Both toolbars span the whole workbench above its body, targets stay right aligned, columns use the shared Compact/Extra long bins, and the single expand/collapse toggle follows row state.');

  const search = root.getByLabel('Search Zotero', { exact: true });
  await search.fill('references:>=2 childNotes:>0'); await expect(tableRows()).toHaveCount(1);
  await search.fill('notAField:1'); await expect(root.locator('.zan-workbench-status')).toContainText('Unknown or unavailable field');
  expect(await page.evaluate(() => window.app.workspace.getMostRecentLeaf().view.available())).toBe(false);
  await search.fill(''); await ready(); await expect(tableRows()).toHaveCount(2);
  await search.fill('ref'); await search.press('Tab'); await expect(search).toHaveValue('references:');
  await search.press('Escape'); await expect(search).toHaveValue(''); await ready();
  await root.getByLabel('Search mode', { exact: true }).selectOption('text');
  await search.fill('"Topic/A"'); await expect(tableRows()).toHaveCount(2);
  await search.fill('name:Topic'); await expect(tableRows()).toHaveCount(0);
  await root.getByRole('button', { name: 'Clear search', exact: true }).click(); await ready();
  await root.getByLabel('Search mode', { exact: true }).selectOption('filters'); await ready();
  await root.getByRole('button', { name: 'Search help', exact: true }).click();
  await expect(modal()).toContainText('references:>=3'); await page.keyboard.press('Escape');
  checks.push('Shared query/text modes, numeric tag fields, invalid-query protection, completion, clear shortcuts, and tag-specific help work without header filters.');

  await applyExpression('Group', { mode: 'regex', pattern: '^([^/]+).*$', replacement: '$1' });
  await expect(root.locator('.zan-tags-table .zan-group-title')).toHaveCount(2);
  await applyExpression('Conflate', { mode: 'regex', pattern: '^topic/a$', replacement: 'topic/a', flags: 'i' });
  await expect(tableRows()).toHaveCount(1);
  await clearExpression('Group'); await expect(tableRows()).toHaveCount(1);
  await expect(root.locator('.zan-tags-table .zan-group-title')).toHaveCount(0);
  await applyExpression('Group', { mode: 'template', template: '{{ tag.name | split: "/" | first }}' });
  await clearExpression('Conflate'); await expect(tableRows()).toHaveCount(2);
  await expect(root.locator('.zan-tags-table .zan-group-title')).toHaveCount(2);
  await applyExpression('Conflate', { mode: 'template', template: '{{ tag.name | downcase }}' });
  await root.getByRole('button', { name: 'Conflate tags', exact: true }).click();
  await modal().getByLabel('Expression type', { exact: true }).selectOption('regex');
  await modal().getByLabel('Regex pattern', { exact: true }).fill('[');
  await expect(modal().getByRole('button', { name: 'Apply', exact: true })).toBeDisabled();
  await expect(modal().getByRole('button', { name: 'Clear', exact: true })).toBeEnabled();
  await modal().getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(tableRows()).toHaveCount(1);
  expect(await page.evaluate(() => window.app.workspace.getMostRecentLeaf().view.rows[0].counts)).toEqual({ references: 2, comments: 1, attachments: 1, annotations: 2 });
  expect(mutations).toEqual([]);
  await tableRows().first().locator('[tabulator-field="c0"]').click();
  await expect(root.locator('.zan-workbench-preview')).toContainText('topic/a');
  await expect(root.locator('.zan-workbench-preview')).toContainText('Topic/A');
  await page.screenshot({ path: join(artifacts, 'tags-union.png') });
  checks.push('Separate Group and Conflate editors accept regex and template expressions, Apply/Clear independently, reject invalid regex, and perform no writes.');

  tagColors.value.push({ name: 'topic/a', color: '#00ff00' });
  await act('Find and replace tags…');
  await modal().getByLabel('Find', { exact: true }).fill('^topic/a$');
  await modal().getByLabel('Replace', { exact: true }).fill('Merged');
  await modal().getByLabel('Regex flags', { exact: true }).fill('i');
  const colorChoice = modal().getByLabel('Color for Merged in My library', { exact: true });
  await expect(colorChoice).toBeVisible();
  await expect(modal().getByRole('button', { name: 'Apply', exact: true })).toBeDisabled();
  await colorChoice.selectOption('#00ff00');
  await expect(modal().getByRole('button', { name: 'Apply', exact: true })).toBeEnabled();
  await page.screenshot({ path: join(artifacts, 'tags-color-conflict-preview.png') });
  expect(mutations).toHaveLength(0);
  await modal().getByRole('button', { name: 'Cancel', exact: true }).click();
  tagColors.value.pop();
  checks.push('Real merged-color conflicts appear in the single rename preview, and choosing a color enables Apply without another review.');

  await act('Set color…'); await modal().getByLabel('Color', { exact: true }).fill('#00ff00');
  await modal().getByRole('button', { name: 'Preview changes', exact: true }).click(); await commit();
  expect(tagColors.value).toEqual([{ name: 'Topic/A', color: '#00ff00' }, { name: 'topic/a', color: '#00ff00' }]);
  expect(mutations.every(mutation => mutation.key === 'tagColors')).toBe(true);
  await act('Clear color…'); await commit(); expect(tagColors.value).toEqual([]);
  await expect(root.locator('.zan-preview-card .zan-preview-fields').first().getByRole('img', { name: 'No color', exact: true })).toBeVisible();
  await root.locator('.zan-workbench-preview').screenshot({ path: join(artifacts, 'tags-preview-uncolored.png') });
  checks.push('Set and Clear color operate on the actual union members without changing item tags.');

  writeControls.colorsUnsupported = true;
  await act('Clear color…');
  await expect(modal()).toContainText('tag-color settings endpoint (HTTP 404)');
  await expect(modal()).not.toContainText('instance changed');
  await expect(modal().getByRole('button', { name: 'Apply', exact: true })).toBeDisabled();
  await modal().getByRole('button', { name: 'Cancel', exact: true }).click();

  await root.getByRole('navigation', { name: 'Zotero scope filters' }).getByRole('button', { name: 'Ecology', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.app.workspace.getMostRecentLeaf().view.rows[0]?.counts.references)).toBe(1);
  await ready();
  await act('Find and replace tags…');
  await modal().getByLabel('Find', { exact: true }).fill('^topic/a$'); await modal().getByLabel('Replace', { exact: true }).fill('Renamed');
  await modal().getByLabel('Regex flags', { exact: true }).fill('i');
  await expect(modal().getByRole('button', { name: 'Apply', exact: true })).toBeEnabled();
  await expect(modal()).toContainText('Topic/A'); await expect(modal()).toContainText('topic/a');
  await expect(modal()).toContainText('Only tag assignments will change');
  await expect(modal().locator('.zan-tag-color-choice')).toHaveCount(0);
  const gap = await modal().locator('.zan-dialog-actions').evaluate(el => getComputedStyle(el).gap); expect(parseFloat(gap)).toBeGreaterThanOrEqual(10);
  await expect(page.getByRole('button', { name: 'Review affected records', exact: true })).toHaveCount(0);
  await modal().getByText(/^Affected records \(/).click();
  await expect(modal()).toContainText('TRASH001 (trash)'); await expect(modal()).toContainText('HIDDEN01');
  await page.screenshot({ path: join(artifacts, 'tags-library-review.png') });
  await commit();
  for (const record of records.filter(record => record.key !== 'NOANNOT1')) expect(record.data.tags).toEqual([{ tag: 'Renamed' }]);
  checks.push('Union rename previews real names, merges duplicate assignments, and changes every item kind including out-of-collection and trashed records.');
  const beforeLiteralPreview = mutations.length;
  await act('Rename tags…');
  await expect(modal().getByLabel('New name', { exact: true })).toHaveValue('Renamed');
  await modal().getByLabel('New name', { exact: true }).fill('Literal $1');
  await expect(modal().getByRole('button', { name: 'Apply', exact: true })).toBeEnabled();
  await expect(modal().locator('tbody tr td:last-child')).toHaveText(['Literal $1']);
  await modal().getByRole('button', { name: 'Cancel', exact: true }).click();
  expect(mutations).toHaveLength(beforeLiteralPreview);
  checks.push('Single-tag rename uses a literal New name field, preserves dollar signs, and cancels without writes.');
  await act('Delete tags…'); await expect(modal()).toContainText('removes assignments, not records'); await commit();
  expect(records).toHaveLength(8); expect(records.every(record => !record.data.tags?.length)).toBe(true);
  await expect(tableRows()).toHaveCount(0);
  checks.push('Delete tags removes all library assignments while retaining all eight records; refreshed tables reflect the changes.');
  // Tag identities form the boundary of new subsets even after filters clear and refresh.
  records[0].data.tags = [{ tag: 'bounded' }, { tag: 'outside' }, { tag: 'a'.repeat(32) + '!' }];
  await page.evaluate(id => window.app.plugins.plugins[id].session.refresh(), pluginID); await ready();
  await search.fill('/^(a+)+$/');
  await expect(root.locator('.zan-workbench-status')).toContainText('exceeded 3 seconds', { timeout: 7000 });
  await search.fill(''); await ready(); await expect(tableRows()).toHaveCount(3);
  await root.getByRole('button', { name: 'Group tags', exact: true }).click();
  await modal().getByLabel('Expression type', { exact: true }).selectOption('regex');
  await modal().getByLabel('Regex pattern', { exact: true }).fill('^(a+)+$');
  await modal().getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(modal()).toContainText('exceeded 3 seconds', { timeout: 7000 });
  await modal().getByRole('button', { name: 'Cancel', exact: true }).click(); await ready();
  await expect(tableRows()).toHaveCount(3);
  expect(await page.evaluate(() => window.app.workspace.getMostRecentLeaf().view.getState().grouping.mode)).toBe('template');
  checks.push('A pathological tag-search regex times out in its worker and normal browsing recovers.');
  await page.evaluate(async id => {
    const owner = window.app.plugins.plugins[id]; await owner.session.refresh();
    const source = window.app.workspace.getMostRecentLeaf().view; await source.project();
    const bounded = source.rows.find(row => row.name === 'bounded');
    await owner.openWorkbench({ pool: bounded.members.map(tag => tag.id) }, 'tab', 'tags');
  }, pluginID);
  await ready(); await expect(tableRows()).toHaveCount(1); await expect(tableRows()).toContainText('bounded');
  await root.getByRole('button', { name: 'Clear filters', exact: true }).click(); await ready();
  await root.getByRole('button', { name: 'Refresh', exact: true }).click(); await ready();
  await expect(tableRows()).toHaveCount(1); await expect(tableRows()).toContainText('bounded');
  checks.push('Bounded Tags tabs retain their original tag pool through filter clearing and refresh.');
  await page.evaluate(async () => {
    const view = window.app.workspace.getMostRecentLeaf().view;
    await view.project(); await view.setState(view.getState(), { history: true });
  });
  await ready(); await expect(root.locator('.zan-tags-table')).toHaveCount(1); await expect(tableRows()).toHaveCount(1);
  await page.evaluate(async () => { const leaf = window.app.workspace.getMostRecentLeaf(); await leaf.view.project(); leaf.detach(); });
  await expect.poll(() => page.evaluate(() => window.app.workspace.getLeavesOfType('zotero-atomic-notecraft-tags-workbench').length)).toBe(1);
  await expect(tableRows()).toHaveCount(3); await page.waitForTimeout(100);
  checks.push('Replacing or closing a tag view before its table finishes building leaves no stale table or renderer errors.');
}
