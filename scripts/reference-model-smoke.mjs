import { revealWorkbenchAction } from './workbench-menu-helper.mjs';
import { searchSettings } from './search-settings-smoke.mjs';
import { expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse } from 'yaml';

/** Exercise the top-level item model through real workbench and note-generation controls. */
export async function verifyReferenceModel({ page, pluginID, vault, artifacts, checks }) {
  const execute = command => page.evaluate(command => window.app.commands.executeCommandById(command), `${pluginID}:${command}`);
  const workbench = page.locator('.zan-workbench:visible').last();
  const status = workbench.locator('.zan-workbench-status');
  const modal = page.locator('.modal:visible').last();
  const menu = label => page.locator('.menu-item').filter({ has: page.getByText(label, { exact: true }) });
  const action = async label => {
    await workbench.getByRole('button', { name: 'Actions…', exact: true }).click();
    await revealWorkbenchAction(page, label);
    await menu(label).click();
  };
  await page.evaluate(id => {
    const settings = window.app.plugins.plugins[id].settings;
    settings.bibliographicNoteBodyTemplate = '# {{ bibliographicNote.title }}\n{{ reference.key }}\n{{ bibliographicNote.vaultNotePath }}';
    settings.filenameTemplate = '{{ annotation.key }}';
    settings.importImages = false;
  }, pluginID);
  await execute('open-references-workbench');
  await expect(status).toContainText('4 filtered');
  await expect(workbench.locator('.tabulator-row')).toHaveCount(4);
  await workbench.locator('.tabulator-row').filter({ hasText: 'STAND001' }).locator('.tabulator-cell').nth(2).click();
  await expect(workbench.locator('.zan-workbench-preview')).toContainText('1 annotations');
  await workbench.locator('.tabulator-row').filter({ hasText: 'NOTE0001' }).locator('.tabulator-cell').nth(2).click();
  await expect(workbench.locator('.zan-workbench-preview')).toContainText('0 annotations');
  await workbench.getByRole('button', { name: 'Actions…', exact: true }).click();
  await menu('Zotero').hover();
  await expect(menu('Edit title…')).toHaveClass(/is-disabled/);
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
  await page.evaluate(() => {
    const view = window.app.workspace.getMostRecentLeaf().view;
    view.mouseSelected.clear(); view.table.deselectRow(); view.updateStatus();
  });
  const search = workbench.getByLabel('Search Zotero', { exact: true });
  await searchSettings(workbench, dialog => dialog.getByLabel('Reference search fields', { exact: true }).selectOption('fields'));
  await search.fill('memorandum');
  await expect(status).toContainText('1 filtered');
  await expect(workbench.locator('.tabulator-row')).toContainText('STAND001');
  await search.fill('notebook');
  await expect(status).toContainText('1 filtered');
  await expect(workbench.locator('.tabulator-row')).toContainText('NOTE0001');
  await search.fill(''); await expect(status).toContainText('4 filtered');
  await workbench.screenshot({ path: join(artifacts, 'top-level-references.png') });
  checks.push('References include standalone attachments and notes; child-note text searches resolve to its top-level reference, and title edits are disabled for Zotero notes.');

  await action('Generate bibliographic notes');
  await modal.getByRole('button', { name: 'Generate', exact: true }).click();
  await expect(page.locator('.zan-modal:visible')).toHaveCount(0);
  const bibliographicPaths = await page.evaluate(() => window.app.vault.getMarkdownFiles().filter(file => file.path.startsWith('References/Bibliographic notes/')).map(file => file.path));
  expect(bibliographicPaths).toHaveLength(4);
  const notePath = 'References/Bibliographic notes/N/@NOTE0001.md';
  expect((await readFile(join(vault, notePath), 'utf8')).split('---')[2].trim()).toBe(`# NOTE0001\nNOTE0001\n${notePath}`);
  const attachmentPath = 'References/Bibliographic notes/S/@STAND001.md';
  expect(await readFile(join(vault, attachmentPath), 'utf8')).toContain('Standalone field notes PDF');
  checks.push('All four references generate bibliographic notes; standalone notes use the key title fallback and resolve the separate bibliographicNote namespace.');

  await search.fill('STAND001'); await expect(status).toContainText('1 filtered');
  await action('Associated Annotations');
  await expect(status).toContainText('1 filtered');
  await expect(workbench.locator('.zan-workbench-summary')).toContainText('1 annotation from 1 reference');
  await expect(workbench.locator('.tabulator-row')).toContainText('Standalone observation');
  await action('Generate atomic annotation notes');
  await modal.getByLabel('Create or update corresponding bibliographic notes', { exact: true }).click();
  await expect(modal.locator('.zan-bibliographic-note-summary')).toContainText('1 bibliographic note');
  await expect(modal.getByLabel('Annotation bibliographic-note property', { exact: true })).toHaveValue('reference-bibliographic-note');
  await page.screenshot({ path: join(artifacts, 'standalone-corresponding-bibliographic-note.png') });
  await modal.getByRole('button', { name: 'Generate', exact: true }).click();
  await expect(page.locator('.zan-modal:visible')).toHaveCount(0);
  const annotationPath = 'References/Annotations/STANN001.md';
  const properties = async path => parse((await readFile(join(vault, path), 'utf8')).split('---')[1]);
  expect((await properties(annotationPath))['reference-bibliographic-note']).toBe(`[[${attachmentPath}]]`);
  expect((await properties(attachmentPath))['reference-annotations']).toEqual([`[[${annotationPath}]]`]);
  checks.push('A standalone attachment cross-opens its annotation and generates both reference-bibliographic-note and reference-annotations links at the new default destinations.');
}
