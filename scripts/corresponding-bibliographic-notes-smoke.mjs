import { revealWorkbenchAction } from './workbench-menu-helper.mjs';
import { expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse } from 'yaml';

export async function verifyCorrespondingBibliographicNotes({ page, pluginID, vault, artifacts, checks }) {
  const preferencesKey = 'zotero-atomic-notecraft-corresponding-bibliographic-notes';
  const originalPreferences = await page.evaluate(key => {
    const saved = window.app.loadLocalStorage(key);
    window.app.saveLocalStorage(key, null);
    return saved;
  }, preferencesKey);
  const original = await page.evaluate(id => {
    const plugin = window.app.plugins.plugins[id], original = structuredClone(plugin.settings);
    const profile = { propertyName: 'subjects', source: 'reference-tags', includeManualTags: true, includeAutomaticTags: false,
      baseDirectory: 'Reference operation/Subjects', pathTemplate: '{{ tag.name }}', titleTemplate: '', exclusionPatterns: [],
      linkedNote: { create: true, update: true, creationMode: 'template', noteType: '', typeSource: 'fixed', typeMappings: '',
        typeMappingPath: '', titleTemplate: '', source: 'inline', template: '# Shared subject', templatePath: '', properties: [],
        backlinkEnabled: true, backlinkProperty: 'sources' } };
    Object.assign(plugin.settings, { annotationsBase: 'Reference operation/Annotations', filenameTemplate: '{{ annotation.key }}',
      bibliographicNotesBase: 'Reference operation/References', bibliographicNoteFilenameTemplate: '{{ reference.citationKey | default: reference.key }}', importImages: false,
      annotationNoteLinks: [profile], bibliographicNoteLinks: [structuredClone(profile)], autoCreateAnnotationNote: false });
    return original;
  }, pluginID);
  const workbench = page.locator('.zan-workbench:visible').last();
  const modal = page.locator('.modal:visible').last();
  const open = async label => {
    await page.evaluate(async () => window.app.workspace.revealLeaf(window.app.workspace.getLeavesOfType('zotero-atomic-notecraft-annotation-workbench')[0]));
    await workbench.getByRole('button', { name: 'Actions…', exact: true }).click();
    await revealWorkbenchAction(page, label);
    await page.locator('.menu-item').filter({ has: page.getByText(label, { exact: true }) }).click();
  };
  const enable = async summary => {
    await expect(modal.getByLabel('Create or update corresponding bibliographic notes', { exact: true })).toHaveClass(/is-enabled/);
    await expect(modal.locator('.zan-bibliographic-note-summary')).toContainText(summary);
  };
  const readProperties = async path => parse((await readFile(join(vault, path), 'utf8')).split('---')[1]);
  const parent = 'Reference operation/References/lovelace2024.md';
  try {
    await open('Generate atomic annotation notes');
    await expect(modal.getByLabel('Create or update corresponding bibliographic notes', { exact: true })).not.toHaveClass(/is-enabled/);
    await modal.getByLabel('Create or update corresponding bibliographic notes', { exact: true }).click();
    await enable('1 bibliographic note will be created or updated (1 new, 0 existing)');
    await expect(modal.getByLabel('Set annotation note property value with link to corresponding bibliographic note')).toBeChecked();
    await expect(modal.getByLabel('Add backlink to annotation note under property')).toBeChecked();
    await expect(modal.getByLabel('Annotation bibliographic-note property', { exact: true })).toHaveValue('reference-bibliographic-note');
    await expect(modal.getByLabel('Bibliographic-note backlink property', { exact: true })).toHaveValue('reference-annotations');
    await expect(page.locator('.notice')).toHaveCount(0, { timeout: 12000 });
    await page.screenshot({ path: join(artifacts, 'corresponding-bibliographic-note-options.png') });
    await modal.getByRole('button', { name: 'View bibliographic note details' }).click();
    await expect(modal.getByRole('columnheader')).toHaveText(['', 'Key', 'Citation', 'Parent directory', 'Filename']);
    const indicator = modal.getByRole('columnheader', { name: 'File status', exact: true });
    expect((await indicator.boundingBox()).width).toBeLessThanOrEqual(26);
    await expect(modal.locator('tbody tr')).toHaveCount(1);
    await expect(modal.locator('tbody td')).toHaveText(['+', 'lovelace2024', 'Lovelace, A. (2024). The evolution of island diversity.', 'Reference operation/References', 'lovelace2024.md']);
    await expect(modal.getByRole('img', { name: 'Create new file', exact: true })).toHaveAttribute('title', 'Create new file');
    const keyWidth = (await modal.getByRole('columnheader', { name: 'Key', exact: true }).boundingBox()).width;
    const citationWidth = (await modal.getByRole('columnheader', { name: 'Citation', exact: true }).boundingBox()).width;
    expect(keyWidth).toBeLessThan(citationWidth / 2);
    await page.screenshot({ path: join(artifacts, 'corresponding-bibliographic-note-details.png') });
    await page.setViewportSize({ width: 780, height: 720 });
    expect(await modal.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    await page.screenshot({ path: join(artifacts, 'corresponding-bibliographic-note-details-narrow.png') });
    await page.setViewportSize({ width: 1400, height: 1000 });
    await modal.getByRole('button', { name: 'Close', exact: true }).click();
    await modal.getByRole('button', { name: 'Generate', exact: true }).click();
    await expect(page.locator('.zan-modal:visible')).toHaveCount(0);
    for (const key of ['ANNOT001', 'ANNOT002']) {
      expect((await readProperties(`Reference operation/Annotations/${key}.md`))['reference-bibliographic-note']).toBe(`[[${parent}]]`);
    }
    expect((await readProperties(parent))['reference-annotations']).toEqual(['[[Reference operation/Annotations/ANNOT001.md]]', '[[Reference operation/Annotations/ANNOT002.md]]']);
    const sharedSources = ['[[Reference operation/Annotations/ANNOT001.md]]', '[[Reference operation/Annotations/ANNOT002.md]]', `[[${parent}]]`];
    for (const name of ['islands', 'evolution']) {
      expect((await readProperties(`Reference operation/Subjects/${name}.md`)).sources).toEqual(sharedSources);
    }

    await open('Generate atomic annotation notes');
    await enable('1 bibliographic note will be created or updated (0 new, 1 existing)');
    await modal.getByRole('button', { name: 'View bibliographic note details' }).click();
    await expect(modal.locator('tbody td').first()).toHaveText('↻');
    await expect(modal.getByRole('img', { name: 'Update existing file', exact: true })).toHaveAttribute('title', 'Update existing file');
    await modal.getByRole('button', { name: 'Close', exact: true }).click();
    await modal.getByRole('button', { name: 'Generate', exact: true }).click();
    await expect(page.locator('.zan-modal:visible')).toHaveCount(0);
    expect((await readProperties(parent))['reference-annotations']).toHaveLength(2);
    for (const name of ['islands', 'evolution']) {
      expect((await readProperties(`Reference operation/Subjects/${name}.md`)).sources).toEqual(sharedSources);
    }

    await open('Generate atomic annotation notes');
    await enable('0 new, 1 existing');
    await modal.getByLabel('Annotation base folder', { exact: true }).fill('Reference operation/Unlinked');
    await modal.getByLabel('Set annotation note property value with link to corresponding bibliographic note').uncheck();
    await expect(modal.getByLabel('Annotation bibliographic-note property', { exact: true })).toBeDisabled();
    await modal.getByLabel('Bibliographic-note backlink property', { exact: true }).fill('selected-{{ annotation.annotationType }}');
    await modal.getByRole('button', { name: 'Generate', exact: true }).click();
    await expect(page.locator('.zan-modal:visible')).toHaveCount(0);
    expect(await readProperties('Reference operation/Unlinked/ANNOT001.md')).not.toHaveProperty('reference-bibliographic-note');
    expect((await readProperties(parent))['selected-highlight']).toEqual(['[[Reference operation/Unlinked/ANNOT001.md]]']);
    expect((await readProperties(parent))['selected-image']).toEqual(['[[Reference operation/Unlinked/ANNOT002.md]]']);

    await open('Generate atomic annotation notes');
    await enable('0 new, 1 existing');
    await expect(modal.getByLabel('Set annotation note property value with link to corresponding bibliographic note')).not.toBeChecked();
    await expect(modal.getByLabel('Bibliographic-note backlink property', { exact: true })).toHaveValue('selected-{{ annotation.annotationType }}');
    await modal.getByLabel('Set annotation note property value with link to corresponding bibliographic note').check();
    await modal.getByLabel('Bibliographic-note backlink property', { exact: true }).fill('reference-annotations');
    await page.setViewportSize({ width: 780, height: 720 });
    await modal.getByRole('button', { name: 'Generate', exact: true }).scrollIntoViewIfNeeded();
    expect(await modal.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    await expect(page.locator('.notice')).toHaveCount(0, { timeout: 12000 });
    await page.screenshot({ path: join(artifacts, 'corresponding-bibliographic-note-options-narrow.png') });
    await modal.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.setViewportSize({ width: 1400, height: 1000 });

    // Preview the documented fallback without changing the catalog or writing a note.
    await page.evaluate(id => {
      const plugin = window.app.plugins.plugins[id], snapshot = plugin.session.snapshot;
      const contexts = structuredClone(snapshot.catalog.annotations);
      for (const context of contexts) context.reference.citationKey = '';
      plugin.annotationAction('annotation-notes', contexts, snapshot, { targetLabel: 'Fallback preview', table: { availableFields: [], displayedFields: [], rows: [] } });
    }, pluginID);
    await enable('1 new, 0 existing');
    await modal.getByRole('button', { name: 'View bibliographic note details' }).click();
    await expect(modal.locator('tbody td').nth(1)).toHaveText('PARENT01');
    await expect(modal.locator('tbody td').nth(2)).toHaveText('Lovelace, A. (2024). The evolution of island diversity.');
    await modal.getByRole('button', { name: 'Close', exact: true }).click();
    await modal.getByRole('button', { name: 'Cancel', exact: true }).click();

    await page.evaluate(id => {
      const plugin = window.app.plugins.plugins[id]; plugin.settings.annotationsBase = 'Reference operation/Opened';
      plugin.openReferenceTest = plugin.openAnnotationNotes([plugin.session.snapshot.catalog.annotations[0]], plugin.session.snapshot);
    }, pluginID);
    await expect(modal).toContainText('This annotation note does not exist');
    await enable('0 new, 1 existing');
    await modal.getByRole('button', { name: 'Create and open', exact: true }).click();
    await page.evaluate(async id => { await window.app.plugins.plugins[id].openReferenceTest; delete window.app.plugins.plugins[id].openReferenceTest; }, pluginID);
    expect((await readProperties('Reference operation/Opened/ANNOT001.md'))['reference-bibliographic-note']).toBe(`[[${parent}]]`);
    expect((await readProperties(parent))['reference-annotations']).toEqual(['[[Reference operation/Opened/ANNOT001.md]]']);

    // Canceled edits survive a plugin reload, including a disabled master and both child options.
    await open('Generate atomic annotation notes');
    await enable('0 new, 1 existing');
    await modal.getByLabel('Annotation bibliographic-note property', { exact: true }).fill('parent-source');
    await modal.getByLabel('Bibliographic-note backlink property', { exact: true }).fill('extracts');
    await modal.getByLabel('Set annotation note property value with link to corresponding bibliographic note').uncheck();
    await modal.getByLabel('Add backlink to annotation note under property').uncheck();
    await modal.getByLabel('Create or update corresponding bibliographic notes', { exact: true }).click();
    await modal.getByRole('button', { name: 'Cancel', exact: true }).click();
    expect(await page.evaluate(key => window.app.loadLocalStorage(key), preferencesKey)).toEqual({
      enabled: false, setAnnotationProperty: false, annotationProperty: 'parent-source', addBacklinks: false, backlinkProperty: 'extracts',
      backlinkPropertyDefault: 'reference-annotations',
    });
    await page.evaluate(async id => {
      await window.app.plugins.plugins[id].saveSettings();
      await window.app.plugins.disablePlugin(id);
      await window.app.plugins.enablePlugin(id);
      window.app.commands.executeCommandById(`${id}:open-annotations-workbench`);
    }, pluginID);
    await expect(workbench.locator('.zan-workbench-status')).toContainText('2 filtered');
    await open('Generate atomic annotation notes');
    await expect(modal.getByLabel('Create or update corresponding bibliographic notes', { exact: true })).not.toHaveClass(/is-enabled/);
    await expect(modal.locator('.zan-corresponding-bibliographic-note-options')).toBeHidden();
    await modal.getByLabel('Create or update corresponding bibliographic notes', { exact: true }).click();
    await enable('0 new, 1 existing');
    await expect(modal.getByLabel('Set annotation note property value with link to corresponding bibliographic note')).not.toBeChecked();
    await expect(modal.getByLabel('Add backlink to annotation note under property')).not.toBeChecked();
    await expect(modal.getByLabel('Annotation bibliographic-note property', { exact: true })).toHaveValue('parent-source');
    await expect(modal.getByLabel('Bibliographic-note backlink property', { exact: true })).toHaveValue('extracts');
    await expect(modal.getByLabel('Annotation bibliographic-note property', { exact: true })).toBeDisabled();
    await expect(modal.getByLabel('Bibliographic-note backlink property', { exact: true })).toBeDisabled();
    await page.screenshot({ path: join(artifacts, 'corresponding-bibliographic-note-remembered-options.png') });
    await modal.getByRole('button', { name: 'Cancel', exact: true }).click();

    await page.evaluate(id => {
      const plugin = window.app.plugins.plugins[id]; plugin.settings.annotationsBase = 'Reference operation/Remembered';
      plugin.openReferenceTest = plugin.openAnnotationNotes([plugin.session.snapshot.catalog.annotations[0]], plugin.session.snapshot);
    }, pluginID);
    await expect(modal).toContainText('This annotation note does not exist');
    await enable('0 new, 1 existing');
    await expect(modal.getByLabel('Set annotation note property value with link to corresponding bibliographic note')).not.toBeChecked();
    await expect(modal.getByLabel('Add backlink to annotation note under property')).not.toBeChecked();
    await expect(modal.getByLabel('Annotation bibliographic-note property', { exact: true })).toHaveValue('parent-source');
    await expect(modal.getByLabel('Bibliographic-note backlink property', { exact: true })).toHaveValue('extracts');
    await modal.getByLabel('Set annotation note property value with link to corresponding bibliographic note').check();
    await modal.getByLabel('Add backlink to annotation note under property').check();
    await modal.getByLabel('Always automatically create an annotation note if it does not exist').check();
    await modal.getByRole('button', { name: 'Create and open', exact: true }).click();
    await page.evaluate(async id => { await window.app.plugins.plugins[id].openReferenceTest; delete window.app.plugins.plugins[id].openReferenceTest; }, pluginID);
    expect((await readProperties('Reference operation/Remembered/ANNOT001.md'))['parent-source']).toBe(`[[${parent}]]`);
    expect((await readProperties(parent)).extracts).toEqual(['[[Reference operation/Remembered/ANNOT001.md]]']);
    await page.evaluate(async id => {
      const plugin = window.app.plugins.plugins[id]; plugin.settings.annotationsBase = 'Reference operation/Automatic';
      await plugin.openAnnotationNotes([plugin.session.snapshot.catalog.annotations[0]], plugin.session.snapshot);
    }, pluginID);
    await expect(page.locator('.zan-modal:visible')).toHaveCount(0);
    expect((await readProperties('Reference operation/Automatic/ANNOT001.md'))['parent-source']).toBe(`[[${parent}]]`);
    expect((await readProperties(parent)).extracts).toEqual(['[[Reference operation/Remembered/ANNOT001.md]]', '[[Reference operation/Automatic/ANNOT001.md]]']);

    const configuredTemplate = 'configured-{{ annotation.annotationType | downcase }}';
    await page.evaluate(async ({ id, template }) => {
      const plugin = window.app.plugins.plugins[id];
      plugin.settings.correspondingBibliographicNoteBacklinkProperty = template;
      plugin.settings.annotationsBase = 'Reference operation/Configured automatic';
      await plugin.saveSettings();
      await plugin.openAnnotationNotes([plugin.session.snapshot.catalog.annotations[0]], plugin.session.snapshot);
    }, { id: pluginID, template: configuredTemplate });
    await expect(page.locator('.zan-modal:visible')).toHaveCount(0);
    expect((await readProperties(parent))['configured-highlight']).toEqual(['[[Reference operation/Configured automatic/ANNOT001.md]]']);
    await open('Generate atomic annotation notes');
    await expect(modal.getByLabel('Bibliographic-note backlink property', { exact: true })).toHaveValue(configuredTemplate);
    await modal.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.evaluate(id => {
      const plugin = window.app.plugins.plugins[id];
      plugin.settings.autoCreateAnnotationNote = false;
      plugin.settings.annotationsBase = 'Reference operation/Configured prompt';
      plugin.openReferenceTest = plugin.openAnnotationNotes([plugin.session.snapshot.catalog.annotations[0]], plugin.session.snapshot);
    }, pluginID);
    await expect(modal).toContainText('This annotation note does not exist');
    await expect(modal.getByLabel('Bibliographic-note backlink property', { exact: true })).toHaveValue(configuredTemplate);
    await modal.getByLabel('Bibliographic-note backlink property', { exact: true }).fill('override-{{ annotation.annotationType }}');
    await modal.getByRole('button', { name: 'Create and open', exact: true }).click();
    await page.evaluate(async id => { await window.app.plugins.plugins[id].openReferenceTest; delete window.app.plugins.plugins[id].openReferenceTest; }, pluginID);
    expect((await readProperties(parent))['override-highlight']).toEqual(['[[Reference operation/Configured prompt/ANNOT001.md]]']);
    await open('Generate atomic annotation notes');
    await expect(modal.getByLabel('Bibliographic-note backlink property', { exact: true })).toHaveValue('override-{{ annotation.annotationType }}');
    await modal.getByRole('button', { name: 'Cancel', exact: true }).click();
    checks.push('The configured backlink default replaces choices remembered under the previous default in the generation dialog, the missing-note prompt, and automatic creation; Liquid renders into frontmatter and new dialog overrides remain remembered.');
    checks.push('Annotation generation previews deduplicated new/existing bibliographic-note paths in a details table, creates parent notes with bidirectional links, repeats without duplicate backlinks, and supports independent property toggles and custom names.');
    checks.push('Corresponding-bibliographic-note backlink templates group annotations under distinct rendered names and persist across generation dialogs.');
    checks.push('Bibliographic-note details show accessible create/update indicators in a compact column without a visible heading, a compact citation key with Zotero item-key fallback, the APA long citation, parent directory, and filename; narrow windows scroll the table without overflowing the dialog.');
    checks.push('Annotation and corresponding bibliographic-note exports share metadata notes, append backlinks from both exports, and repeat without duplicate backlinks or false destination collisions.');
    checks.push('The same bibliographic-note controls appear in annotation generation and creation before opening a missing annotation; the dialog fits a narrow window.');
    checks.push('All corresponding-bibliographic-note choices persist immediately across Generate, Cancel, both creation dialogs, and plugin reload; automatic missing-note creation uses the remembered options and property names.');
  } finally {
    await page.evaluate(async ({ id, original, preferencesKey, originalPreferences }) => {
      const plugin = window.app.plugins.plugins[id]; Object.assign(plugin.settings, original);
      await plugin.saveSettings();
      window.app.saveLocalStorage(preferencesKey, originalPreferences);
      for (const leaf of window.app.workspace.getLeavesOfType('markdown')) if (leaf.view.file?.path.startsWith('Reference operation/')) leaf.detach();
      const folder = window.app.vault.getAbstractFileByPath('Reference operation');
      if (folder) await window.app.vault.delete(folder, true);
      const leaf = window.app.workspace.getLeavesOfType('zotero-atomic-notecraft-annotation-workbench')[0];
      await window.app.workspace.revealLeaf(leaf);
    }, { id: pluginID, original, preferencesKey, originalPreferences });
  }
}
