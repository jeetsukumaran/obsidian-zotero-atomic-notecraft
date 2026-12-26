import { revealWorkbenchAction } from './workbench-menu-helper.mjs';
import { expect } from '@playwright/test';
import { join } from 'node:path';

export async function verifyReferenceDetails({ page, context, pluginID, artifacts, checks, records }) {
  const originalLength = records.length, attachment = records.find(item => item.key === 'ATTACH01');
  const originalNote = attachment.data.note;
  attachment.data.note = '<p>Attachment reading memo</p>';
  records.push(
    { key: 'CHNOTE01', version: 1, library: attachment.library, data: { itemType: 'note', parentItem: 'PARENT01', note: '<p>Research <em>questions</em> &amp; next steps</p>' } },
    { key: 'SUPPL001', version: 1, library: attachment.library, data: { itemType: 'attachment', parentItem: 'PARENT01', title: 'Supplementary data', contentType: 'text/plain' } },
  );
  const workbench = page.locator('.zan-workbench:visible').last();
  const status = workbench.locator('.zan-workbench-status');
  const row = key => workbench.locator(`.tabulator-row[data-zotero-item="user-12345:${key}"]`);
  const toggle = expanded => row('PARENT01').getByRole('button', { name: expanded ? 'Collapse children' : 'Expand children', exact: true });
  const details = workbench.locator('.zan-reference-details');
  const annotations = details.locator('.zan-reference-annotations');
  const search = workbench.getByLabel('Search Zotero', { exact: true });
  const refresh = async () => {
    await workbench.getByRole('button', { name: 'Refresh', exact: true }).click();
    await page.waitForFunction(() => window.__referenceSmokeLeaf.view.rowActionsAvailable());
  };
  await page.setViewportSize({ width: 2400, height: 1100 });
  await refresh();
  await row('NOANNOT1').getByRole('button', { name: 'Expand children', exact: true }).click();
  await expect(row('NOANNOT1').getByRole('tab')).toHaveText(['Child notes (0/0)', 'Attachments (0/0)', 'Annotations (0/0)']);
  await expect(row('NOANNOT1').getByRole('tabpanel')).toHaveText('No child notes available for this Reference.');
  await row('NOANNOT1').getByRole('button', { name: 'Collapse children', exact: true }).click();
  await page.evaluate(() => { const view = window.__referenceSmokeLeaf.view; view.table.deselectRow(); view.table.setSort('c3', 'desc'); });
  await toggle(false).click();
  await expect(details.getByRole('tab')).toHaveText(['Child notes (1/1)', 'Attachments (2/2)', 'Annotations (2/2)']);
  await expect(details.locator('.zan-embedded-grid')).toHaveCount(1);
  await expect(details.locator('.zan-reference-comments .tabulator-row')).toHaveCount(1);
  await expect(details.locator('.zan-reference-comments')).toContainText('Research questions & next steps');
  await expect(details.locator('.zan-reference-comments em')).toHaveText('questions');
  await details.getByRole('tab', { name: 'Attachments (2/2)', exact: true }).click();
  await expect(details.locator('.zan-reference-attachments .tabulator-row')).toHaveCount(2);
  await details.getByRole('tab', { name: 'Annotations (2/2)', exact: true }).click();
  await expect(annotations.locator('.tabulator-row')).toHaveCount(2);
  await expect(details.getByRole('tabpanel')).toHaveCount(1);
  await expect(annotations.locator('.tabulator-col:visible .tabulator-col-title')).toHaveText(['Flag', 'Reference', 'Annotation', 'Annotation tags', 'Reference tags', 'Created', 'Modified', 'Order']);
  await expect(annotations).toContainText('Diversity depends on isolation.');
  await expect(status).toContainText('2 filtered · 0 flagged · 2 unflagged · 0 mouse selected');
  const width = await workbench.locator('.zan-workbench-grid').boundingBox();
  const detailBox = await details.locator('.zan-reference-details-content').boundingBox();
  expect(detailBox.width).toBeGreaterThan(width.width - 10);
  expect(Math.abs(detailBox.x - width.x)).toBeLessThan(3);
  await workbench.screenshot({ path: join(artifacts, 'references-embedded-tables.png') });

  const highlight = annotations.locator('.tabulator-row').filter({ hasText: 'Diversity depends on isolation.' });
  await highlight.locator('.tabulator-cell[tabulator-field="c0"]').click();
  await expect(annotations.locator('.zan-embedded-status')).toContainText('1 selected');
  await expect(status).toContainText('0 mouse selected');
  await expect(workbench.locator('.zan-workbench-preview dt').filter({ hasText: /^Page$/ }).locator('+ dd')).toHaveText('12');
  await highlight.locator('.zan-flag-toggle').click();
  await expect(annotations.locator('.zan-embedded-status')).toContainText('1 flagged');
  await expect(highlight.locator('.zan-flag-toggle')).toHaveAttribute('aria-pressed', 'true');
  await expect(status).toContainText('0 flagged');
  await annotations.getByLabel('annotations action target').selectOption('mouse-selected');
  await annotations.getByRole('button', { name: 'Actions…', exact: true }).click();
  const menu = label => page.locator('.menu-item').filter({ has: page.getByText(label, { exact: true }) });
  await revealWorkbenchAction(page, 'Generate annotation notes to clipboard');
  await menu('Generate annotation notes to clipboard').click();
  await expect.poll(() => page.evaluate(() => require('@electron/remote').clipboard.readText())).toContain('Diversity depends on isolation.');
  expect(await page.evaluate(() => require('@electron/remote').clipboard.readText())).not.toContain('Species richness across islands');
  await row('PARENT01').locator(':scope > .tabulator-cell[tabulator-field="c0"]').click();
  await row('NOANNOT1').locator('.tabulator-cell[tabulator-field="c0"]').click({ modifiers: ['Shift'] });
  await expect(status).toContainText('2 mouse selected');
  await row('PARENT01').locator(':scope > .tabulator-cell .zan-flag-toggle').click();
  await expect(annotations.locator('.zan-embedded-status')).toContainText('1 selected · 1 flagged');
  await row('PARENT01').locator(':scope > .tabulator-cell .zan-flag-toggle').click();
  const childBottom = await details.boundingBox(), nextRow = await row('NOANNOT1').boundingBox();
  expect(nextRow.y).toBeGreaterThanOrEqual(childBottom.y + childBottom.height - 1);
  await toggle(true).click();
  await expect(details).toHaveCount(0);
  await toggle(false).press('Enter');
  await expect(annotations.locator('.zan-embedded-status')).toContainText('1 selected · 1 flagged');
  await expect(status).toContainText('2 mouse selected');
  await search.fill('lewis'); await expect(details).toHaveCount(0);
  await search.fill(''); await expect(annotations.locator('.zan-embedded-status')).toContainText('1 selected · 1 flagged');
  await refresh(); await expect(annotations.locator('.tabulator-row')).toHaveCount(2);
  // Exercise preserved-view refreshes as well as a full table rebuild.
  await page.evaluate(async id => { await window.app.plugins.plugins[id].session.refresh({ preserveView: true }); }, pluginID);
  await expect(annotations.locator('.tabulator-row')).toHaveCount(2);
  await toggle(true).click(); await expect(details).toHaveCount(0);
  await toggle(false).click(); await expect(annotations.locator('.tabulator-row')).toHaveCount(2);
  await page.evaluate(async () => { const view = window.__referenceSmokeLeaf.view; await view.setState(view.getState(), {}); });
  await expect(annotations.locator('.tabulator-row')).toHaveCount(2);
  checks.push('Full-width child tables share configured columns; annotation flags, selection, clipboard actions, and previews are independent of Reference actions. Expansion survives filtering, both refresh modes, state restoration, and keyboard activation.');

  const opened = context.waitForEvent('page');
  await page.evaluate(id => window.app.commands.executeCommandById(`${id}:open-references-workbench-window`), pluginID);
  const popout = await opened;
  await popout.setViewportSize({ width: 1600, height: 1000 });
  await popout.locator('.tabulator-row[data-zotero-item="user-12345:PARENT01"]').getByRole('button', { name: 'Expand children', exact: true }).click();
  await popout.getByRole('tab', { name: 'Annotations (2/2)', exact: true }).click();
  await expect(popout.locator('.zan-reference-annotations .tabulator-row')).toHaveCount(2);
  await popout.screenshot({ path: join(artifacts, 'references-embedded-popout.png') });
  await page.evaluate(() => {
    for (const leaf of window.app.workspace.getLeavesOfType('zotero-atomic-notecraft-reference-workbench')) if (leaf.view.containerEl.ownerDocument !== document) leaf.detach();
  });
  if (!popout.isClosed()) await popout.close();
  await page.bringToFront();
  await page.evaluate(() => window.app.workspace.setActiveLeaf(window.__referenceSmokeLeaf, { focus: true }));

  await page.evaluate(id => {
    const settings = window.app.plugins.plugins[id].settings;
    window.__detailColumns = settings.referenceWorkbenchColumns;
    settings.referenceWorkbenchColumns = [{ name: 'Tags', template: '{{ reference.tags.list }}', content: 'list', widthPreference: 'extra-long', wrap: true }];
  }, pluginID);
  await refresh();
  await expect(row('PARENT01').locator(':scope > .tabulator-cell[tabulator-field="c0"] li')).toHaveText(['islands', 'evolution']);
  await expect(annotations.locator('.tabulator-row')).toHaveCount(2);
  await page.evaluate(id => { window.app.plugins.plugins[id].settings.referenceWorkbenchColumns = []; }, pluginID);
  await refresh();
  await expect(workbench.locator('.zan-workbench-grid > .tabulator-header .tabulator-col:visible .tabulator-col-title')).toHaveText(['', 'Flag']);
  await expect(annotations.locator('.tabulator-row')).toHaveCount(2);
  await toggle(true).click(); await toggle(false).click();
  await expect(annotations.locator('.tabulator-row')).toHaveCount(2);
  checks.push('The fixed disclosure column and independently aligned tables work in Obsidian popouts and with list-only or empty Reference column configurations.');

  await page.evaluate(id => { window.app.setting.open(); window.app.setting.openTabById(id); }, pluginID);
  let settingsPage = page;
  await expect.poll(async () => {
    for (const candidate of context.pages()) if (await candidate.locator('.zan-settings').isVisible()) { settingsPage = candidate; return true; }
    return false;
  }).toBe(true);
  await settingsPage.setViewportSize({ width: 1300, height: 1000 });
  const setting = name => settingsPage.locator('.setting-item:visible').filter({ has: settingsPage.locator('.setting-item-name').getByText(name, { exact: true }) });
  for (const [name, count] of [['Attachments workbench', 5], ['Child notes workbench', 4]]) {
    await setting(name).click();
    await expect(settingsPage.locator('.zan-settings-columns .zan-settings-entry:visible')).toHaveCount(count);
    await expect(setting('Default sort field').getByRole('combobox')).toHaveValue('dateAdded');
    await settingsPage.locator('.zan-settings-columns .zan-settings-entry:visible').first().getByLabel('Edit column', { exact: true }).click();
    await expect(settingsPage.locator('.zan-settings-editor:visible').getByLabel('LiquidJS template')).toHaveValue(name.startsWith('Attachments') ? '{{ attachment.title | default: attachment.filename | default: attachment.key }}' : '{{ comment.note }}');
    await settingsPage.locator('.zan-settings-editor:visible').getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.evaluate(id => { window.app.setting.openTabById(id); }, pluginID);
    await expect(setting('Connection')).toBeVisible();
  }
  await settingsPage.screenshot({ path: join(artifacts, 'settings-child-workbenches.png') });
  if (settingsPage === page) await page.evaluate(() => window.app.setting.close()); else await settingsPage.close();
  await page.bringToFront();
  checks.push('Attachments and Child notes settings subpages expose independent sort settings and the shared Liquid column editor.');

  records.splice(originalLength);
  if (originalNote === undefined) delete attachment.data.note; else attachment.data.note = originalNote;
  await page.evaluate(id => { window.app.plugins.plugins[id].settings.referenceWorkbenchColumns = window.__detailColumns; }, pluginID);
  await refresh();
  await page.evaluate(async () => { const view = window.__referenceSmokeLeaf.view; await view.setState({ ...view.getState(), expandedReferenceItems: [] }, {}); });
  await expect(workbench.locator('.tabulator-row')).toHaveCount(2);
  await page.setViewportSize({ width: 1400, height: 1000 });
}
