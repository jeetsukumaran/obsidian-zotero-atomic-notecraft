import { revealWorkbenchAction } from './workbench-menu-helper.mjs';
import { expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse } from 'yaml';

/** Both menu entry points generate the parent reference once in an isolated vault. */
export async function verifyCitationNotes({ page, pluginID, vault, artifacts, checks }) {
  const workbench = page.locator('.zan-workbench:visible').last();
  const modal = page.locator('.modal:visible').last();
  const menuItem = page.locator('.menu-item').filter({ has: page.getByText('Generate citation notes', { exact: true }) });
  await workbench.getByRole('button', { name: 'Actions…', exact: true }).click();
  await revealWorkbenchAction(page, 'Generate citation notes');
  await menuItem.click();
  await expect(modal).toContainText('1 reference');
  await expect(modal.getByLabel('Citation note base directory')).toHaveValue('Sources/Notes');
  await page.screenshot({ path: join(artifacts, 'citation-note-action.png') });
  // Settings changed after opening must not alter this operation's captured defaults.
  const original = await page.evaluate(id => {
    const plugin = window.app.plugins.plugins[id];
    const original = plugin.settings.citationNoteBodyTemplate;
    plugin.settings.citationNoteBodyTemplate = 'Must not affect the open dialog';
    return original;
  }, pluginID);
  await modal.getByRole('button', { name: 'Generate', exact: true }).click();
  await expect(page.locator('.zan-modal:visible')).toHaveCount(0);
  const path = 'Sources/Notes/lovelace2024/@lovelace2024.md';
  const text = await readFile(join(vault, path), 'utf8');
  expect(parse(text.split('---')[1])).toMatchObject({ 'citation-key': 'lovelace2024', authors: ['Ada Lovelace'], year: 2024, title: 'The evolution of island diversity', citation: 'Lovelace, A. (2024). The evolution of island diversity.' });
  expect(text.split('---')[2].trim()).toBe('');
  await page.evaluate(({ id, original }) => { window.app.plugins.plugins[id].settings.citationNoteBodyTemplate = original; }, { id: pluginID, original });
  const cell = workbench.locator('.tabulator-row').first().locator('.tabulator-cell').nth(2);
  await cell.click({ button: 'right' });
  await revealWorkbenchAction(page, 'Generate citation notes');
  await menuItem.click();
  await expect(modal).toContainText('1 reference');
  await modal.getByRole('button', { name: 'Generate', exact: true }).click();
  await expect(page.locator('.zan-modal:visible')).toHaveCount(0);
  expect(await readFile(join(vault, path), 'utf8')).toBe(text);
  const references = await page.evaluate(() => window.app.vault.getMarkdownFiles().filter(file => file.path.startsWith('Sources/Notes/') && file.name.startsWith('@')).map(file => file.path));
  expect(references).toEqual([path]);
  const annotationSettings = await page.evaluate(id => {
    const settings = window.app.plugins.plugins[id].settings;
    const original = { properties: settings.properties, bodySource: settings.bodySource, bodyTemplate: settings.bodyTemplate, importImages: settings.importImages };
    settings.properties = [{ name: 'citation-note', template: '[[{{ citationNote.vaultNotePath }}]]', type: 'text' },
      { name: 'annotation-note', template: '{{ annotation.vaultNotePath }}', type: 'text' }];
    settings.bodySource = 'inline'; settings.bodyTemplate = '[[{{ citationNote.vaultNotePath }}]]\n{{ annotation.vaultNotePath }}';
    settings.importImages = false;
    return original;
  }, pluginID);
  await cell.click({ button: 'right' });
  await revealWorkbenchAction(page, 'Generate atomic annotation notes');
  await page.locator('.menu-item').filter({ has: page.getByText('Generate atomic annotation notes', { exact: true }) }).click();
  await modal.getByRole('button', { name: 'Generate', exact: true }).click();
  await expect(page.locator('.zan-modal:visible')).toHaveCount(0);
  const annotationPath = await page.evaluate(() => window.app.vault.getMarkdownFiles().find(file => file.path.startsWith('Sources/Notes/') && !file.name.startsWith('@'))?.path);
  expect(annotationPath).toBeTruthy();
  const annotationText = await readFile(join(vault, annotationPath), 'utf8');
  expect(parse(annotationText.split('---')[1])).toEqual({ 'citation-note': `[[${path}]]`, 'annotation-note': annotationPath });
  expect(annotationText.split('---')[2].trim()).toBe(`[[${path}]]\n${annotationPath}`);
  await page.evaluate(async ({ id, settings, path }) => {
    Object.assign(window.app.plugins.plugins[id].settings, settings);
    await window.app.vault.delete(window.app.vault.getAbstractFileByPath(path));
  }, { id: pluginID, settings: annotationSettings, path: annotationPath });
  // Leave the fixture and selection unchanged for the rest of the smoke suite.
  await page.evaluate(async ({ id, path }) => {
    await window.app.vault.delete(window.app.vault.getAbstractFileByPath(path));
    const view = window.app.workspace.getLeavesOfType('zotero-atomic-notecraft-annotation-workbench')[0].view;
    view.mouseSelected.clear(); view.table.deselectRow(); view.updateStatus();
  }, { id: pluginID, path });
  checks.push('Actions and row context menus generate one citation note for a shared parent, use captured settings, retain a blank body, and repeat without changing the note.');
  checks.push('Annotation properties and bodies resolve citationNote.vaultNotePath to the generated citation note and annotation.vaultNotePath to their own destination.');
}
