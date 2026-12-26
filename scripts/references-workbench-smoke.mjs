import { revealWorkbenchAction } from './workbench-menu-helper.mjs';
import { searchSettings } from './search-settings-smoke.mjs';
import { expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { verifyReferenceTitles } from './reference-titles-smoke.mjs';
import { verifyReferenceDetails } from './reference-details-smoke.mjs';

/** Real Obsidian UI against an isolated vault and controlled local Zotero API. */
export async function verifyReferencesWorkbench({ page, context, pluginID, vault, artifacts, checks, records, mutations }) {
  const execute = command => page.evaluate(command => window.app.commands.executeCommandById(command), `${pluginID}:${command}`);
  const workbench = page.locator('.zan-workbench:visible').last();
  const status = workbench.locator('.zan-workbench-status');
  const modal = page.locator('.modal:visible').last();
  const menu = label => page.locator('.menu-item').filter({ has: page.getByText(label, { exact: true }) });
  const action = async (label, submenu) => {
    await workbench.getByRole('button', { name: 'Actions…', exact: true }).click();
    if (submenu) await menu(submenu).hover();
    await revealWorkbenchAction(page, label);
    await menu(label).click();
  };
  const activate = async () => {
    await page.evaluate(() => window.app.workspace.setActiveLeaf(window.__referenceSmokeLeaf, { focus: true }));
    await expect(workbench).toBeVisible();
    await expect(workbench.locator('.tabulator-row')).toHaveCount(2);
  };
  const clearSelection = () => page.evaluate(() => {
    const view = window.__referenceSmokeLeaf.view;
    view.mouseSelected.clear(); view.table.deselectRow(); view.updateStatus();
  });
  if (process.env.OBSIDIAN_REFERENCES_ONLY === '1') await page.evaluate(id => {
    const session = window.app.plugins.plugins[id].session, load = session.load;
    window.__startupCitationReads = 0;
    session.load = async () => {
      session.load = load;
      const snapshot = await load();
      for (const context of snapshot.catalog.references) for (const field of ['apaLong', 'apaShort', 'bibtex']) {
        const citation = context.reference.citation, descriptor = Object.getOwnPropertyDescriptor(citation, field);
        Object.defineProperty(citation, field, { ...descriptor, get() { window.__startupCitationReads++; return descriptor.get.call(citation); } });
      }
      return snapshot;
    };
  }, pluginID);
  await execute('open-references-workbench');
  await expect(status).toContainText('2 filtered · 0 flagged · 2 unflagged');
  if (process.env.OBSIDIAN_REFERENCES_ONLY === '1') {
    expect(await page.evaluate(id => window.app.plugins.plugins[id].session.snapshot.annotationRows === undefined, pluginID)).toBe(true);
    expect(await page.evaluate(() => window.__startupCitationReads)).toBe(0);
    checks.push('First opening of references leaves annotation rows unprepared and reads no citation fields through table rendering or status counts.');
  }
  await page.evaluate(() => { window.__referenceSmokeLeaf = window.app.workspace.getMostRecentLeaf(); });
  await expect(workbench.locator('.tabulator-col:visible .tabulator-col-title')).toHaveText(['', 'Flag', 'Key', 'Authors', 'Year', 'Title', 'Tags', 'Date added', 'Date modified']);
  await page.evaluate(async () => {
    const view = window.__referenceSmokeLeaf.view, state = view.getState();
    state.referenceWorkbenchColumnsVersion = 2;
    await view.setState({ ...state, rules: [{ field: 'column.Keywords', mode: 'contains', value: 'islands', negate: false }] }, { history: false });
  });
  await expect(status).toContainText('1 filtered');
  expect(await page.evaluate(() => window.__referenceSmokeLeaf.view.getState())).toMatchObject({
    referenceWorkbenchColumnsVersion: 3, rules: [{ field: 'column.Tags', mode: 'contains', value: 'islands', negate: false }],
  });
  await page.evaluate(async () => {
    const view = window.__referenceSmokeLeaf.view;
    await view.setState({ ...view.getState(), rules: [] }, { history: false });
  });
  await expect(status).toContainText('2 filtered');
  checks.push('Saved reference filters using the former Keywords column migrate to Tags and retain their matches.');
  await expect(workbench.getByLabel('Group annotations')).toBeHidden();
  await expect(workbench.getByRole('button', { name: 'Groups…', exact: true })).toBeHidden();
  await expect(workbench.locator('.tabulator-row')).toHaveCount(2);
  await expect(workbench.locator('.tabulator-row').filter({ hasText: 'NOANNOT1' })).toContainText('Lewis');
  await workbench.locator('.tabulator-row').filter({ hasText: 'lovelace2024' }).locator('.tabulator-cell').nth(2).click();
  await expect(workbench.locator('.zan-workbench-preview dt').filter({ hasText: /^Annotations$/ }).locator('+ dd')).toHaveText('2');
  await page.setViewportSize({ width: 2300, height: 1000 });
  await workbench.screenshot({ path: join(artifacts, 'references-workbench.png') });
  await page.setViewportSize({ width: 1400, height: 1000 });
  checks.push('References have a fixed disclosure control and eight default columns ending in Date added and Date modified, metadata previews, no grouping controls, and include records without annotations.');
  await verifyReferenceDetails({ page, context, pluginID, artifacts, checks, records });

  const search = workbench.getByLabel('Search Zotero', { exact: true });
  await search.fill('lewis'); await expect(status).toContainText('1 filtered');
  await expect(workbench.locator('.tabulator-row')).toContainText('NOANNOT1');
  await searchSettings(workbench, dialog => dialog.getByLabel('Search engine').selectOption('zotero'));
  await expect(status).toContainText('1 filtered');
  await searchSettings(workbench, dialog => dialog.getByLabel('Search engine').selectOption('snapshot'));
  await search.fill(''); await expect(status).toContainText('2 filtered');
  await searchSettings(workbench, dialog => dialog.getByLabel('Search target', { exact: true }).selectOption('annotations'));
  await search.fill('dispersal'); await expect(status).toContainText('1 filtered');
  await expect(workbench.locator('.tabulator-row')).toContainText('lovelace2024');
  await search.fill(''); await searchSettings(workbench, dialog => dialog.getByLabel('Search target', { exact: true }).selectOption('references'));
  await expect(status).toContainText('2 filtered');
  await workbench.getByRole('button', { name: 'Island biogeography', exact: true }).click();
  await expect(status).toContainText('1 filtered');

  await searchSettings(workbench, dialog => dialog.getByRole('button', { name: 'Clear filters', exact: true }).click());
  await expect(status).toContainText('2 filtered');

  checks.push('Shared collection navigation, loaded-metadata search, native Zotero search, and child-annotation text search return reference rows.');

  await searchSettings(workbench, dialog => dialog.getByRole('button', { name: 'Add rule', exact: true }).click());
  await searchSettings(workbench, dialog => dialog.getByLabel('Filter field', { exact: true }).selectOption('reference.citation.apaLong'));
  await searchSettings(workbench, dialog => dialog.getByLabel('Filter value', { exact: true }).fill('Lovelace, A.'));
  await expect(status).toContainText('1 filtered');
  await expect(workbench.locator('.tabulator-row')).toContainText('lovelace2024');
  await searchSettings(workbench, dialog => dialog.getByRole('button', { name: 'Clear filters', exact: true }).click());

  await searchSettings(workbench, dialog => dialog.getByLabel('Search target', { exact: true }).selectOption('custom'));
  await search.fill('"(Lovelace, 2024)"');
  await expect(status).toContainText('1 filtered');
  await expect(workbench.locator('.tabulator-row')).toContainText('lovelace2024');
  await search.fill(''); await searchSettings(workbench, dialog => dialog.getByLabel('Search target', { exact: true }).selectOption('references'));
  await expect(status).toContainText('2 filtered');
  checks.push('Deferred APA fields work in real browser-worker filters and custom searches.');

  await clearSelection();
  const lewis = workbench.locator('.tabulator-row').filter({ hasText: 'NOANNOT1' });
  await lewis.locator('.zan-flag-toggle').click();
  await expect(status).toContainText('1 flagged');
  await workbench.getByLabel('Action target').selectOption('flagged');
  await action('Selected References');
  await expect(status).toContainText('1 filtered · 0 flagged');
  await workbench.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(status).toContainText('1 filtered');
  await expect(workbench.locator('.tabulator-row')).toContainText('NOANNOT1');
  await page.evaluate(() => window.app.workspace.getMostRecentLeaf().detach());
  await activate();
  await expect(status).toContainText('2 filtered · 1 flagged');
  await workbench.getByLabel('Action target').selectOption('all-filtered');
  await lewis.locator('.zan-flag-toggle').click();
  await action('Associated Annotations');
  await expect(page.locator('.zan-workbench:visible .zan-workbench-status')).toContainText('2 filtered');
  await page.evaluate(() => window.app.workspace.getMostRecentLeaf().detach()); await activate();
  checks.push('Flags and bounded reference tabs are independent; refresh keeps their pool, and cross-opening annotations produces the two children.');

  // Obsidian can notify a hidden tab of a resize while another leaf is active.
  await execute('open-references-workbench');
  await expect(status).toContainText('2 filtered');
  await page.evaluate(async () => {
    const view = window.__referenceSmokeLeaf.view;
    view.onResize(); await new Promise(resolve => setTimeout(resolve, 100));
  });
  await page.evaluate(() => window.app.workspace.getMostRecentLeaf().detach()); await activate();

  const popoutOpened = context.waitForEvent('page');
  await execute('open-references-workbench-window');
  const popout = await popoutOpened;
  await popout.setViewportSize({ width: 900, height: 760 });
  await expect(popout.locator('.zan-workbench-status')).toContainText('2 filtered');
  await popout.getByLabel('Search Zotero').fill('lewis');
  await expect(popout.locator('.zan-workbench-status')).toContainText('1 filtered');
  await expect(status).toContainText('2 filtered');
  await popout.screenshot({ path: join(artifacts, 'references-new-window.png') });
  await page.evaluate(() => {
    for (const leaf of window.app.workspace.getLeavesOfType('zotero-atomic-notecraft-reference-workbench')) if (leaf.view.containerEl.ownerDocument !== document) leaf.detach();
  });
  if (!popout.isClosed()) await popout.close();
  await page.bringToFront(); await activate();
  checks.push('Resizing hidden tabs preserves visible rows on return; the new-window command opens a native Obsidian popout with independent reference filters.');

  for (const [submenu, label, expected] of [
    ['Citations and bibliography', 'Copy Pandoc citations', '[@lovelace2024; @NOANNOT1]'],
    ['Citations and bibliography', 'Copy LaTeX citations', '\\cite{lovelace2024,NOANNOT1}'],
    ['Citations and bibliography', 'Copy BibTeX bibliography', '@book{NOANNOT1,'],
    ['Citations and bibliography', 'Copy APA bibliography', 'Lewis'],
  ]) {
    await action(label, submenu);
    await expect.poll(() => page.evaluate(() => require('@electron/remote').clipboard.readText())).toContain(expected);
  }
  // Drive the actual export actions, replacing only the OS save picker with a deterministic path.
  for (const [label, extension, expected] of [['Export BibTeX…', 'bib', '@book{NOANNOT1,'], ['Export APA Markdown…', 'md', 'Lewis']]) {
    const path = join(artifacts, `References.${extension}`);
    await page.evaluate(path => {
      const remote = require('@electron/remote'); window.__referenceSaveDialog = remote.dialog.showSaveDialog;
      remote.dialog.showSaveDialog = async () => ({ canceled: false, filePath: path });
    }, path);
    await action(label, 'Citations and bibliography');
    await expect.poll(async () => readFile(path, 'utf8').catch(() => '')).toContain(expected);
    await page.evaluate(() => { require('@electron/remote').dialog.showSaveDialog = window.__referenceSaveDialog; });
  }
  await lewis.locator('.tabulator-cell').nth(2).click({ button: 'right' });
  await menu('Citations and bibliography').hover(); await menu('Copy Pandoc citations').click();
  await expect.poll(() => page.evaluate(() => require('@electron/remote').clipboard.readText())).toBe('[@NOANNOT1]');
  await clearSelection();
  checks.push('Pandoc, LaTeX, BibTeX, and APA reach the system clipboard; the export actions write real .bib and APA .md files.');

  // Open one missing note through the row interaction; opening an existing file preserves its body.
  await lewis.locator('.tabulator-cell').nth(2).dblclick();
  await expect(modal).toContainText('Bibliographic notes do not exist');
  await modal.getByRole('button', { name: 'Create and open', exact: true }).click();
  await expect(page.locator('.zan-modal:visible')).toHaveCount(0);
  await expect.poll(() => page.evaluate(id => window.app.plugins.plugins[id].session.busy, pluginID)).toBe(false);
  const lewisPath = await page.evaluate(() => window.app.vault.getMarkdownFiles().find(file => file.path.endsWith('NOANNOT1.md'))?.path);
  expect(lewisPath).toBeTruthy();
  await page.evaluate(async path => window.app.vault.modify(window.app.vault.getAbstractFileByPath(path), 'User-owned bibliographic-note body\n'), lewisPath);
  await activate(); await lewis.locator('.tabulator-cell').nth(2).dblclick();
  await expect.poll(() => page.evaluate(id => window.app.plugins.plugins[id].session.busy, pluginID)).toBe(false);
  await expect.poll(() => readFile(join(vault, lewisPath), 'utf8')).toBe('User-owned bibliographic-note body\n');
  await activate(); await clearSelection();
  await action('Generate bibliographic notes');
  await page.screenshot({ path: join(artifacts, 'bibliographic-note-generation.png') });
  await modal.getByRole('button', { name: 'Generate', exact: true }).click();
  await expect(page.locator('.zan-modal:visible')).toHaveCount(0);
  expect(await readFile(join(vault, lewisPath), 'utf8')).not.toContain('User-owned bibliographic-note body');
  expect(await page.evaluate(() => window.app.vault.getMarkdownFiles().filter(file => file.path.startsWith('References/Bibliographic notes/')).length)).toBe(2);
  checks.push('Opening missing bibliographic notes prompts for creation and preserves existing bodies; explicit generation creates missing notes and regenerates existing notes without another save prompt.');

  await action('Edit tags…', 'Zotero');
  await modal.getByLabel('New tag name').fill('reviewed-reference');
  await modal.getByRole('button', { name: 'Create and assign', exact: true }).click();
  await modal.getByRole('button', { name: 'Review changes', exact: true }).click();
  await expect(modal.getByRole('button', { name: 'Apply changes', exact: true })).toBeEnabled();
  await expect(modal.locator('tbody tr')).toHaveCount(2);
  await page.screenshot({ path: join(artifacts, 'reference-tag-review.png') });
  await modal.getByRole('button', { name: 'Apply changes', exact: true }).click();
  await expect(modal).toContainText('2 changed');
  await modal.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(status).toContainText('2 filtered');
  expect(mutations.filter(mutation => mutation.method === 'POST').map(mutation => mutation.key).sort()).toEqual(['NOANNOT1', 'PARENT01']);
  expect(records.find(record => record.key === 'ANNOT001').data.tags).toEqual([{ tag: 'theory' }]);
  await action('Edit tags…', 'Zotero');
  await modal.getByRole('list', { name: 'Assigned tag list', exact: true }).getByRole('button', { name: 'reviewed-reference', exact: true }).dblclick();
  await modal.getByRole('button', { name: 'Review changes', exact: true }).click();
  await modal.getByRole('button', { name: 'Apply changes', exact: true }).click();
  await expect(modal).toContainText('2 changed');
  await modal.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(status).toContainText('2 filtered');
  checks.push('Zotero tag review and results apply additions/removals to reference records and preserve annotation tags.');
  await verifyReferenceTitles({ page, pluginID, artifacts, checks, records, mutations });

  await search.fill('lewis'); await expect(status).toContainText('1 filtered');
  await action('Reopen this workbench with selection');
  await expect(search).toHaveValue(''); await expect(status).toContainText('1 filtered');
  await workbench.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(status).toContainText('1 filtered');
  await action('Delete references in Zotero…', 'Zotero');
  await expect(modal).toContainText('all their child notes, attachments, and annotations');
  await expect(modal.getByRole('button', { name: 'Permanently delete', exact: true })).toBeEnabled();
  await page.screenshot({ path: join(artifacts, 'reference-delete-review.png') });
  const beforeDelete = mutations.length;
  await modal.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect(mutations).toHaveLength(beforeDelete);
  await action('Delete references in Zotero…', 'Zotero');
  await modal.getByRole('button', { name: 'Permanently delete', exact: true }).click();
  await expect(modal).toContainText('1 reference deleted');
  await modal.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(status).toContainText('0 filtered');
  expect(mutations.at(-1)).toMatchObject({ method: 'DELETE', key: 'NOANNOT1' });
  expect(await readFile(join(vault, lewisPath), 'utf8')).toContain('Lewis without annotations');
  checks.push('Reopen replaces the current reference pool; deletion explicitly reviews cascading consequences, cancel sends no write, and confirmed deletion refreshes bounded tabs without deleting vault notes.');
}
