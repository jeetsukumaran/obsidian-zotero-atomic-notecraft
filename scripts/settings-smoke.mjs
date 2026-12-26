import { expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse } from 'yaml';

/** Exercise the native settings host against an isolated vault, including persisted values. */
export async function verifySettings({ page, context, pluginID, vault, artifacts, checks, keywordTags = ['islands', 'evolution', 'theory'] }) {
  const saved = async () => {
    // Obsidian may truncate data.json while rewriting it; inspect persistence after the queued save finishes.
    await page.evaluate(async id => { await window.app.plugins.plugins[id].saveQueue; }, pluginID);
    return JSON.parse(await readFile(join(vault, `.obsidian/plugins/${pluginID}/data.json`), 'utf8'));
  };
  const current = () => page.evaluate(id => structuredClone(window.app.plugins.plugins[id].settings), pluginID);
  await page.evaluate(id => { window.app.plugins.plugins[id].settingsTab.update(); window.app.setting.open(); window.app.setting.openTabById(id); }, pluginID);
  await expect.poll(async () => {
    for (const candidate of context.pages()) if (await candidate.locator('.zan-settings').isVisible()) return true;
    return false;
  }).toBe(true);
  let settingsPage = page;
  for (const candidate of context.pages()) if (await candidate.locator('.zan-settings').isVisible()) settingsPage = candidate;
  settingsPage.setDefaultTimeout(10000);
  await settingsPage.setViewportSize({ width: 1300, height: 1000 });
  const root = settingsPage.locator('.zan-settings');
  const row = name => settingsPage.locator('.setting-item:visible').filter({ has: settingsPage.locator('.setting-item-name').getByText(name, { exact: true }) });
  const home = async () => {
    await settingsPage.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => {}))));
    await page.evaluate(id => { window.app.setting.openTabById(id); }, pluginID);
    await expect(row('Connection')).toBeVisible();
    await settingsPage.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => {}))));
  };
  const navigate = async (name, parent = 'Annotation notes') => {
    await home();
    if (['Properties', 'Tag metadata', 'Collections metadata', 'Images and attachments', 'Backlinks from bibliographic notes'].includes(name)) await row(parent).click();
    await row(name).click();
    await settingsPage.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => {}))));
  };
  const editor = settingsPage.locator('.zan-settings-editor:visible');
  const saveEditor = async () => { await editor.getByRole('button', { name: 'Save', exact: true }).click(); await expect(editor).toHaveCount(0); };
  const listRows = cls => settingsPage.locator(`.${cls} .zan-settings-entry:visible`);
  const add = (cls, noun) => settingsPage.locator(`.${cls}:visible`).getByLabel(`Add ${noun}`, { exact: true }).click();
  const edit = (cls, index, noun) => listRows(cls).nth(index).getByLabel(`Edit ${noun}`, { exact: true }).click();

  try {
    await expect(root.locator('textarea')).toHaveCount(0);
    await expect(root.locator('h1, h2, h3, h4')).toHaveCount(0);
    const homeRows = ['Connection', 'Test connection', 'Template variables', 'Global filters', 'Error handling', 'References workbench', 'Child notes workbench', 'Attachments workbench', 'Annotations workbench', 'Tags workbench', 'Bibliographic notes', 'Comment notes', 'Annotation notes'];
    let previousY = -Infinity;
    for (const name of homeRows) {
      await expect(row(name)).toBeVisible();
      const y = await row(name).evaluate(element => element.getBoundingClientRect().top);
      expect(y).toBeGreaterThan(previousY); previousY = y;
    }
    for (const name of ['Policies', 'Workbenches', 'Notes']) await expect(root.getByText(name, { exact: true })).toBeVisible();
    await expect(root.getByText('General', { exact: true })).toHaveCount(0);
    for (const [name, item] of [['Bibliographic notes', 'references'], ['Comment notes', 'child notes'], ['Annotation notes', 'annotations']]) {
      await expect(row(name).locator('.setting-item-description')).toHaveText(`Configure Obsidian notes generated from Zotero ${item}`);
    }
    for (const name of ['Properties', 'Tag metadata', 'Collections metadata', 'Images and attachments', 'Backlinks from bibliographic notes']) await expect(row(name)).toHaveCount(0);
    await settingsPage.setViewportSize({ width: 1300, height: 1400 });
    await settingsPage.screenshot({ path: join(artifacts, 'settings-home.png') });
    await settingsPage.setViewportSize({ width: 1300, height: 1000 });
    for (const [kind, name] of [['references', 'References'], ['comments', 'Child notes'], ['attachments', 'Attachments'], ['annotations', 'Annotations'], ['tags', 'Tags']]) {
      await navigate(`${name} workbench`);
      const headings = ['Display columns', 'Table organization', ...(kind === 'tags' ? [] : ['Search', 'Additional hidden search fields', 'Opening and editing']), 'Shared workbench settings', 'Restore defaults'];
      let previousTop = -Infinity;
      for (const heading of headings) {
        const label = settingsPage.getByText(heading, { exact: true }).filter({ visible: true });
        await expect(label).toHaveCount(1);
        const top = await label.evaluate(element => element.getBoundingClientRect().top);
        expect(top).toBeGreaterThan(previousTop); previousTop = top;
      }
      // Columns must precede every ordinary setting, including the shared preferences.
      await expect(settingsPage.locator('.setting-item:visible').first().locator('.setting-item-name')).toHaveText('Display columns');
      for (const label of ['Render Markdown and math', 'Maximum default sidebar width', 'Bulk opening warning threshold', 'Restore display columns']) await expect(row(label)).toHaveCount(1);
      if (kind !== 'tags') for (const label of ['Default search mode', 'Default search target', 'Default reference fields', 'Default search engine', 'Include displayed columns in custom search', 'Include Liquid reference variables in custom search', 'Restore additional hidden search fields']) await expect(row(label)).toHaveCount(1);
      await settingsPage.getByText('Display columns', { exact: true }).filter({ visible: true }).scrollIntoViewIfNeeded();
      await settingsPage.screenshot({ path: join(artifacts, `settings-${kind}-sections.png`) });
      await settingsPage.setViewportSize({ width: 780, height: 720 });
      for (const heading of ['Display columns', 'Shared workbench settings']) {
        const label = settingsPage.getByText(heading, { exact: true }).filter({ visible: true });
        await label.scrollIntoViewIfNeeded();
        const bounds = await label.boundingBox();
        expect(bounds.x).toBeGreaterThanOrEqual(0);
        expect(bounds.x + bounds.width).toBeLessThanOrEqual(780);
        await settingsPage.screenshot({ path: join(artifacts, `settings-${kind}-${heading === 'Display columns' ? 'columns' : 'shared'}-narrow.png`) });
      }
      await settingsPage.setViewportSize({ width: 1300, height: 1000 });
    }
    checks.push('All five workbench settings pages put display columns first, share ordered sections and labels, and expose the shared preferences at wide and narrow widths.');

    const sharedBefore = await current();
    await row('Maximum default sidebar width').locator('input').fill('400');
    await row('Maximum default sidebar width').locator('input').press('Tab');
    await expect.poll(async () => (await saved()).maximumDefaultSidebarWidth).toBe(400);
    await navigate('References workbench');
    await expect(row('Maximum default sidebar width').locator('input')).toHaveValue('400');
    await row('Maximum default sidebar width').locator('input').fill(String(sharedBefore.maximumDefaultSidebarWidth));
    await row('Maximum default sidebar width').locator('input').press('Tab');

    for (const [name, prefix] of [['Child notes', 'commentWorkbench'], ['Attachments', 'attachmentWorkbench']]) {
      await navigate(`${name} workbench`);
      const before = await saved();
      await add('zan-settings-search-fields', 'search field');
      await editor.getByLabel('Name', { exact: true }).fill('Independent hidden field');
      await editor.getByLabel('LiquidJS template').fill('{{ reference.title }}');
      await saveEditor();
      const hiddenFields = (await saved())[`${prefix}SearchFields`];
      await edit('zan-settings-columns', 0, 'column');
      await editor.getByLabel('Name', { exact: true }).fill('Customized column');
      await saveEditor();
      await row('Restore display columns').getByRole('button', { name: 'Restore', exact: true }).click();
      await expect.poll(async () => (await saved())[`${prefix}Columns`]).toEqual(before[`${prefix}Columns`]);
      expect((await saved())[`${prefix}SearchFields`]).toEqual(hiddenFields);
      await edit('zan-settings-columns', 0, 'column');
      await editor.getByLabel('Name', { exact: true }).fill('Retained column');
      await saveEditor();
      const columns = (await saved())[`${prefix}Columns`];
      await row('Restore additional hidden search fields').getByRole('button', { name: 'Restore', exact: true }).click();
      await expect.poll(async () => (await saved())[`${prefix}SearchFields`]).toEqual(before[`${prefix}SearchFields`]);
      expect((await saved())[`${prefix}Columns`]).toEqual(columns);
      await row('Restore display columns').getByRole('button', { name: 'Restore', exact: true }).click();
      await expect.poll(async () => (await saved())[`${prefix}Columns`]).toEqual(before[`${prefix}Columns`]);
    }
    checks.push('Shared settings persist across workbench pages; Child notes and Attachments restore columns and hidden search fields independently.');

    await navigate('Tags workbench');
    await expect(listRows('zan-settings-columns')).toHaveCount(6);
    for (const name of ['Default grouping', 'Default conflation']) {
      await row(name).getByRole('button', { name: 'Edit', exact: true }).click();
      await editor.getByLabel('LiquidJS template').fill('{{ tag.name | downcase }}');
      await editor.getByRole('button', { name: 'Apply', exact: true }).click(); await expect(editor).toHaveCount(0);
    }
    expect((await saved()).tagWorkbenchGrouping).toMatchObject({ mode: 'template', template: '{{ tag.name | downcase }}' });
    expect((await saved()).tagWorkbenchConflation).toMatchObject({ mode: 'template', template: '{{ tag.name | downcase }}' });
    await edit('zan-settings-columns', 2, 'column');
    await expect(editor.getByLabel('Name', { exact: true })).toHaveValue('References');
    await expect(editor.getByLabel('Header display', { exact: true })).toHaveValue('icon');
    await expect(editor.getByLabel('Header emoji', { exact: true })).toHaveValue('📚');
    await editor.getByLabel('Header display', { exact: true }).selectOption('both');
    await editor.getByLabel('Header icon type', { exact: true }).selectOption('lucide');
    await editor.getByLabel('Header Lucide icon', { exact: true }).fill('not-a-real-icon');
    await expect(editor.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
    await editor.getByRole('button', { name: 'Choose Lucide icon', exact: true }).click();
    const picker = settingsPage.locator('.prompt:visible');
    await picker.locator('input').fill('book-open');
    await expect(picker.locator('.suggestion-item')).toHaveCount(3);
    const suggestions = await picker.locator('.suggestion-item').evaluateAll(elements => elements.map(element => ({ top: element.getBoundingClientRect().top, bottom: element.getBoundingClientRect().bottom })));
    expect(suggestions[1].top).toBeGreaterThanOrEqual(suggestions[0].bottom);
    await settingsPage.screenshot({ path: join(artifacts, 'settings-lucide-picker.png') });
    await picker.locator('.suggestion-item').getByText('lucide-book-open', { exact: true }).click();
    await expect(editor.getByLabel('Header Lucide icon', { exact: true })).toHaveValue('lucide-book-open');
    await expect(editor.locator('.zan-column-heading svg')).toHaveCount(1);
    await expect(editor.locator('.zan-column-heading-text')).toHaveText('References');
    await settingsPage.screenshot({ path: join(artifacts, 'settings-column-header.png') });
    await saveEditor();
    expect((await saved()).tagWorkbenchColumns[2]).toMatchObject({ name: 'References', headerDisplay: 'both', headerIcon: { kind: 'lucide', value: 'lucide-book-open' } });
    await edit('zan-settings-columns', 2, 'column');
    await expect(editor.getByLabel('Header display', { exact: true })).toHaveValue('both');
    await editor.getByLabel('Header icon type', { exact: true }).selectOption('none');
    await editor.getByLabel('Header display', { exact: true }).selectOption('icon');
    await expect(editor.locator('.zan-column-heading')).toHaveText('References');
    await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
    expect((await saved()).tagWorkbenchColumns[2].headerIcon.kind).toBe('lucide');
    checks.push('Shared header editor selects emoji/Lucide and text/icon/both, previews safely, validates Lucide names, persists on Save, and discards Cancel.');
    await edit('zan-settings-columns', 0, 'column');
    await editor.getByLabel('Name', { exact: true }).fill('Tag label'); await saveEditor();
    expect((await saved()).tagWorkbenchColumns[0].name).toBe('Tag label');
    await row('Restore display columns').getByRole('button', { name: 'Restore', exact: true }).click();
    await expect.poll(async () => (await saved()).tagWorkbenchColumns[0].name).toBe('Name');
    await settingsPage.screenshot({ path: join(artifacts, 'settings-tags.png') });
    checks.push('Tags settings edit and persist columns and virtual group/conflation defaults, and restore all six default columns.');
    await navigate('Annotation notes');
    await expect(row('Annotation note filename template')).toBeVisible();
    await expect(settingsPage.getByText('Annotation note content', { exact: true })).toBeVisible();
    for (const name of ['Properties', 'Tag metadata', 'Collections metadata', 'Images and attachments', 'Backlinks from bibliographic notes']) await expect(row(name)).toBeVisible();
    await settingsPage.screenshot({ path: join(artifacts, 'settings-annotation-notes.png') });
    await home();
    const helpWindow = context.waitForEvent('page');
    void helpWindow.catch(() => {});
    await row('Template variables').getByRole('button').click();
    const helpPage = await helpWindow;
    await expect(helpPage.locator('.zan-template-fields')).toBeVisible();
    await helpPage.getByLabel('Filter template variables').fill('compiledTitleAbstract');
    await expect(helpPage.getByText('reference.compiledTitleAbstractCollectionNames', { exact: true })).toBeVisible();
    await navigate('Properties');
    await row('Template variables').getByRole('button').click();
    expect(await page.evaluate(() => window.app.workspace.getLeavesOfType('zotero-atomic-notecraft-template-fields').length)).toBe(1);
    await helpPage.setViewportSize({ width: 680, height: 700 });
    await helpPage.screenshot({ path: join(artifacts, 'liquid-variables-narrow.png') });
    expect(await helpPage.locator('.zan-template-fields').evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    await helpPage.close();
    checks.push('The native home page orders general controls, Policies (Global filters then Error handling), Workbenches, and Notes; Child notes labels Zotero items, note descriptions identify their inputs, and nested pages and the reusable template variables reference window remain accessible.');

    await navigate('Connection');
    const originalConnection = (await current()).connectionMethod;
    const method = row('Connection method').getByRole('combobox');
    await expect(method.locator('option')).toHaveText(['Local HTTP API', 'Local database (auto-detect)']);
    await method.selectOption('http');
    await expect(row('Library ID')).toBeVisible();
    await expect(row('Read mode')).toHaveCount(0);
    await method.selectOption('database');
    await expect(row('Read mode')).toBeVisible();
    await expect(row('Library ID')).toHaveCount(0);
    expect((await saved()).connectionMethod).toBe('database');
    await settingsPage.screenshot({ path: join(artifacts, 'settings-connection-database.png') });
    const originalDevice = await page.evaluate(id => ({ ...window.app.plugins.plugins[id].device }), pluginID);
    await row('Read mode').getByRole('combobox').selectOption('copy');
    await expect.poll(() => page.evaluate(id => window.app.plugins.plugins[id].device.readMode, pluginID)).toBe('copy');
    expect(await saved()).not.toHaveProperty('readMode');
    await row('Read mode').getByRole('combobox').selectOption(originalDevice.readMode);
    const originalEndpoint = (await current()).endpoint;
    const endpoint = row('Zotero URL').getByRole('textbox');
    await endpoint.focus(); await endpoint.press('End');
    await endpoint.pressSequentially('/typing-check', { delay: 100 });
    await expect(endpoint).toHaveValue(`${originalEndpoint}/typing-check`);
    await endpoint.fill(originalEndpoint);
    const dataDirectory = row('Data directory override').getByRole('textbox');
    await dataDirectory.focus(); await dataDirectory.press('End');
    await dataDirectory.pressSequentially('-typing-check', { delay: 100 });
    await expect(dataDirectory).toHaveValue(`${originalDevice.dataDirectory}-typing-check`);
    await dataDirectory.fill(originalDevice.dataDirectory);
    await expect.poll(() => page.evaluate(id => window.app.plugins.plugins[id].device.dataDirectory, pluginID)).toBe(originalDevice.dataDirectory);
    await method.selectOption(originalConnection);
    expect((await saved()).connectionMethod).toBe(originalConnection);
    if (originalConnection === 'database') {
      await row('Library scope').getByRole('combobox').selectOption('user');
      await page.evaluate(id => window.app.plugins.plugins[id].session.refresh(), pluginID);
      expect(await page.locator('.zan-library-group').count()).toBe(1);
      await row('Library scope').getByRole('combobox').selectOption('all');
      await page.evaluate(id => window.app.plugins.plugins[id].session.refresh(), pluginID);
      await expect(page.locator('.zan-library-group')).toHaveCount(2);
    }
    await settingsPage.screenshot({ path: join(artifacts, 'settings-connection.png') });
    checks.push('Connection mode changes update conditional controls in place; device preferences stay out of synced data and library scope still filters workbenches.');

    await navigate('Annotation notes');
    const beforeTemplate = await saved();
    await row('Body template').getByLabel('Edit body template', { exact: true }).click();
    await editor.getByLabel('Template text', { exact: true }).fill('Discarded body');
    await settingsPage.keyboard.press('Escape');
    expect((await saved()).bodyTemplate).toBe(beforeTemplate.bodyTemplate);
    await row('Body template').getByLabel('Edit body template', { exact: true }).click();
    await editor.getByLabel('Template source').selectOption('file');
    await expect(editor.getByLabel('Template text')).not.toBeVisible();
    await expect(editor.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
    await editor.getByLabel('Template note path').fill('Templates/body.md');
    await saveEditor();
    expect(await saved()).toMatchObject({ bodySource: 'file', bodyTemplatePath: 'Templates/body.md', bodyTemplate: beforeTemplate.bodyTemplate });
    await row('Body template').getByLabel('Edit body template', { exact: true }).click();
    await editor.getByRole('button', { name: 'Restore defaults' }).click();
    expect((await saved()).bodySource).toBe('file');
    await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
    await row('Body template').getByLabel('Edit body template', { exact: true }).click();
    await editor.getByLabel('Template note path').fill(beforeTemplate.bodyTemplatePath);
    await editor.getByLabel('Template source').selectOption(beforeTemplate.bodySource);
    await saveEditor();
    await row('Maximum filename length').locator('input').fill('250');
    await row('Maximum filename length').locator('input').press('Tab');
    await expect.poll(async () => (await saved()).maxFilenameLength).toBe(250);
    await row('Maximum filename length').locator('input').fill('');
    await row('Maximum filename length').locator('input').press('Tab');
    await expect.poll(async () => (await saved()).maxFilenameLength).toBeNull();
    checks.push('Template editors preserve both source forms, reject missing file paths, discard Escape/Cancel drafts, and restore defaults only on Save; optional filename limits still support blank.');

    await navigate('Backlinks from bibliographic notes');
    const backlinkSetting = row('Default backlink property');
    await settingsPage.screenshot({ path: join(artifacts, 'settings-reference-backlinks.png') });
    const editBacklink = () => backlinkSetting.getByLabel('Edit default backlink property', { exact: true }).click();
    await editBacklink();
    await expect(editor.getByLabel('Template text')).toHaveValue('reference-annotations');
    for (const invalid of ['tags', 'title']) {
      await editor.getByLabel('Template text').fill(invalid);
      await expect(editor.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
    }
    const backlinkTemplate = 'reference-annotations{% if tag.name contains "|" %}-{{ tag.name | split: "|" | last | strip }}{% endif %}';
    await editor.getByLabel('Template text').fill(backlinkTemplate);
    await saveEditor();
    expect((await saved()).correspondingBibliographicNoteBacklinkProperty).toBe(backlinkTemplate);
    await editBacklink();
    await expect(editor.getByLabel('Template text')).toHaveValue(backlinkTemplate);
    await editor.getByRole('button', { name: 'Restore defaults' }).click();
    await expect(editor.getByLabel('Template text')).toHaveValue('reference-annotations');
    await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
    expect((await saved()).correspondingBibliographicNoteBacklinkProperty).toBe(backlinkTemplate);
    await editBacklink();
    await editor.getByRole('button', { name: 'Restore defaults' }).click();
    await settingsPage.setViewportSize({ width: 780, height: 720 });
    expect(await editor.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    await settingsPage.screenshot({ path: join(artifacts, 'settings-reference-backlink-template.png') });
    await saveEditor();
    expect((await saved()).correspondingBibliographicNoteBacklinkProperty).toBe('reference-annotations');
    await settingsPage.setViewportSize({ width: 1300, height: 1000 });
    checks.push('The default bibliographic-note backlink property editor persists Liquid verbatim, rejects reserved/conflicting literal names, and supports Cancel and Restore defaults.');

    const originalReferences = await current();
    await navigate('Bibliographic notes');
    await expect(row('Base directory').getByRole('textbox')).toHaveValue('References/Bibliographic notes');
    for (const name of ['Note filename template', 'Note title', 'Note body', 'Properties', 'Tag metadata', 'Collections metadata']) await expect(row(name)).toBeVisible();
    await row('Base directory').getByRole('textbox').fill('References test');
    await expect.poll(async () => (await saved()).bibliographicNotesBase).toBe('References test');
    expect((await saved()).annotationsBase).toBe(originalReferences.annotationsBase);
    await row('Base directory').getByRole('textbox').fill(originalReferences.bibliographicNotesBase);
    await row('Note title').getByLabel('Edit note title', { exact: true }).click();
    await expect(editor.getByLabel('Template text')).toHaveValue('{{ reference.citation.apaLong | default: reference.title | default: reference.key }}');
    await editor.getByLabel('Template text').fill('{{ reference.title }}');
    await saveEditor();
    expect((await saved()).bibliographicNoteTitleTemplate).toBe('{{ reference.title }}');
    expect((await saved()).headingTemplate).toBe(originalReferences.headingTemplate);
    await row('Note title').getByLabel('Edit note title', { exact: true }).click();
    await editor.getByRole('button', { name: 'Restore defaults' }).click(); await saveEditor();
    await row('Note body').getByLabel('Edit note body', { exact: true }).click();
    await expect(editor.getByLabel('Template text')).toHaveValue('');
    await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
    await settingsPage.screenshot({ path: join(artifacts, 'settings-bibliographic-notes.png') });
    await navigate('Properties', 'Bibliographic notes');
    await expect(settingsPage.getByRole('table', { name: 'Bibliographic note properties' })).toBeVisible();
    expect(await listRows('zan-settings-properties').locator('td:first-child').allTextContents()).toEqual(['citation-key', 'authors', 'title', 'year', 'abstract', 'citation', 'keywords']);
    await edit('zan-settings-properties', 2, 'property');
    await editor.getByLabel('Value', { exact: true }).fill('{{ bibliographicNote.title }}'); await saveEditor();
    await expect(settingsPage.getByRole('table', { name: 'Bibliographic note properties' })).toHaveCount(1);
    await expect(listRows('zan-settings-properties')).toHaveCount(7);
    expect((await saved()).bibliographicNoteProperties[2].template).toBe('{{ bibliographicNote.title }}');
    expect((await saved()).properties).toEqual(originalReferences.properties);
    await edit('zan-settings-properties', 2, 'property');
    await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
    await settingsPage.getByRole('button', { name: 'Restore defaults', exact: true }).click();
    await expect.poll(async () => (await saved()).bibliographicNoteProperties).toEqual(originalReferences.bibliographicNoteProperties);
    await settingsPage.screenshot({ path: join(artifacts, 'settings-reference-properties.png') });
    await settingsPage.setViewportSize({ width: 780, height: 720 });
    expect(await settingsPage.locator('.zan-property-table-setting').evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    await settingsPage.screenshot({ path: join(artifacts, 'settings-reference-properties-narrow.png') });
    await settingsPage.setViewportSize({ width: 1300, height: 1000 });
    await navigate('Tag metadata', 'Bibliographic notes');
    await add('zan-settings-note-links', 'profile');
    const referenceProfile = settingsPage.locator('.zan-note-link-dialog:visible');
    expect(await referenceProfile.getByLabel('Tag source').locator('option').allTextContents()).toEqual(['Reference tags']);
    await expect(referenceProfile.getByLabel('Backlink property name')).toHaveValue('reference-bibliographic-notes');
    await referenceProfile.getByLabel('Link target property name').fill('topics');
    await referenceProfile.getByRole('button', { name: 'Save profile' }).click();
    expect((await saved()).bibliographicNoteLinks[0].source).toBe('reference-tags');
    expect((await saved()).annotationNoteLinks).toEqual(originalReferences.annotationNoteLinks);
    await settingsPage.getByRole('button', { name: 'Restore defaults', exact: true }).click();
    await expect.poll(async () => (await saved()).bibliographicNoteLinks).toEqual([]);
    checks.push('Bibliographic-note settings persist independently, restore their own defaults, expose a seven-row properties table, and restrict link profiles to reference tags and collections.');

    await navigate('Properties');
    const properties = 'zan-settings-properties';
    const originalProperties = (await current()).properties;
    await add(properties, 'property');
    await editor.getByLabel('Property name').fill('discarded');
    await editor.locator('.modal-header-button').click();
    expect((await saved()).properties).toEqual(originalProperties);
    await add(properties, 'property');
    await editor.getByLabel('Property name').fill('settings-test');
    await editor.getByLabel('Value', { exact: true }).fill('{{ reference.title }}');
    await saveEditor();
    await expect(listRows(properties)).toHaveCount(originalProperties.length + 1);
    await listRows(properties).last().getByLabel('Copy property', { exact: true }).click();
    await expect(editor.getByLabel('Property name')).toHaveValue('settings-test-copy');
    await saveEditor();
    await listRows(properties).last().getByLabel('Move property up', { exact: true }).click();
    await expect(listRows(properties).nth(originalProperties.length)).toContainText('settings-test-copy');
    await settingsPage.getByRole('button', { name: 'Restore defaults', exact: true }).click();
    await expect.poll(async () => (await saved()).properties).toEqual(originalProperties);

    await navigate('Tag metadata');
    const links = 'zan-settings-note-links';
    const profile = settingsPage.locator('.zan-note-link-dialog:visible');
    await add(links, 'profile');
    await profile.getByLabel('Link target property name').fill('classifiers');
    await profile.getByLabel('Link base directory').fill('Classifiers');
    await profile.getByLabel('Tag source').selectOption('annotation-and-reference-tags');
    await profile.getByLabel('Link path template').fill('{{ tag.name | replace: "::", "/" }}');
    await profile.getByLabel('Link title template').fill('{{ tag.name }}');
    await profile.getByRole('button', { name: 'Save profile' }).click();
    const originalProfiles = (await saved()).annotationNoteLinks;
    await edit(links, 0, 'profile');
    await profile.getByLabel('Link target property name').fill('discarded');
    await settingsPage.keyboard.press('Escape');
    expect((await saved()).annotationNoteLinks).toEqual(originalProfiles);
    await edit(links, 0, 'profile');
    await profile.getByLabel('Link target property name').fill('retry-profile');
    await page.evaluate(id => {
      const plugin = window.app.plugins.plugins[id]; plugin.saveBeforeSettingsTest = plugin.saveSettings;
      plugin.saveSettings = async () => { throw new Error('Persistence test'); };
    }, pluginID);
    await profile.getByRole('button', { name: 'Save profile' }).click();
    await expect(profile.getByRole('status')).toContainText('Persistence test');
    expect((await current()).annotationNoteLinks).toEqual(originalProfiles);
    expect((await saved()).annotationNoteLinks).toEqual(originalProfiles);
    await page.evaluate(id => {
      const plugin = window.app.plugins.plugins[id]; plugin.saveSettings = plugin.saveBeforeSettingsTest; delete plugin.saveBeforeSettingsTest;
    }, pluginID);
    await profile.getByLabel('Link target property name').fill('classifiers');
    await profile.getByRole('button', { name: 'Save profile' }).click();
    await listRows(links).first().getByLabel('Copy profile', { exact: true }).click();
    await profile.getByLabel('Link target property name').fill('copied');
    await profile.getByRole('button', { name: 'Save profile' }).click();
    await listRows(links).nth(1).getByLabel('Move profile up', { exact: true }).click();
    await expect(listRows(links).first()).toContainText('copied');
    await listRows(links).first().getByLabel('Move profile down', { exact: true }).click();
    await listRows(links).last().getByLabel('Delete profile', { exact: true }).click();
    await navigate('Collections metadata');
    await add(links, 'profile');
    await profile.getByLabel('Link target property name').fill('classifiers');
    await expect(profile.getByLabel('Include manual tags')).toHaveCount(0);
    await expect(profile.getByLabel('Global processing')).toHaveCount(0);
    await profile.getByLabel('Link base directory').fill('');
    await profile.getByLabel('Link path template').fill('{{ collection.fullPathName }}');
    await profile.getByLabel('Link title template').fill('{{ collection.name }}');
    await profile.getByRole('button', { name: 'Save profile' }).click();
    await navigate('Tag metadata');
    // Keep the same annotation after exclusion tests remove its identifying tag.
    const sampleAnnotationID = await page.evaluate(id => window.app.plugins.plugins[id].session.snapshot.catalog.annotations.find(context => context.annotation.tags.list.includes('theory')).zt.stableID, pluginID);
    const exportedProperties = async () => {
      const markdown = await page.evaluate(async ({ id, sampleAnnotationID }) => {
        const plugin = window.app.plugins.plugins[id];
        await plugin.session.ensure('annotations');
        const snapshot = plugin.session.snapshot;
        const annotation = snapshot.catalog.annotations.find(context => context.zt.stableID === sampleAnnotationID);
        if (!annotation) throw new Error('The settings fixture annotation disappeared.');
        await plugin.copyAnnotationNotes([annotation], snapshot);
        return require('@electron/remote').clipboard.readText();
      }, { id: pluginID, sampleAnnotationID });
      return parse(markdown.split('---')[1]);
    };
    expect((await exportedProperties()).classifiers).toContain('[[Classifiers/theory|theory]]');
    await navigate('Properties');
    await add(properties, 'property');
    await editor.getByLabel('Property name').fill('Keyword');
    await editor.getByLabel('Property type').selectOption('list');
    await editor.getByLabel('Value', { exact: true }).fill('{{ annotation.tagsCombined.list }}');
    await saveEditor();
    expect((await exportedProperties()).Keyword).toEqual(keywordTags);
    await listRows(properties).last().getByLabel('Delete property', { exact: true }).click();
    for (const [type, value, expected] of [
      ['text', '00123: [[A note]]', '00123: [[A note]]'],
      ['number', '42', 42], ['checkbox', 'false', false],
      ['date', '2024-02-29', '2024-02-29'], ['datetime', '2024-02-29T12:30', '2024-02-29T12:30'],
      ['list', 'Smith, Jane\n[[A note]]', ['Smith, Jane', '[[A note]]']],
    ]) {
      await add(properties, 'property');
      await editor.getByLabel('Property name').fill('typed-value');
      await expect(editor.getByLabel('Value format', { exact: true })).toHaveCount(0);
      await expect(editor.getByLabel('Maintain property as', { exact: true })).toHaveCount(0);
      await editor.getByLabel('Property type').selectOption(type);
      await editor.getByLabel('Value', { exact: true }).fill(value);
      await saveEditor();
      expect((await exportedProperties())['typed-value']).toEqual(expected);
      expect((await saved()).properties.at(-1)).toEqual({ name: 'typed-value', type, template: value });
      await listRows(properties).last().getByLabel('Delete property', { exact: true }).click();
    }
    await add(properties, 'property');
    await editor.getByLabel('Property name').fill('tags');
    await expect(editor.getByLabel('Property type')).toHaveValue('tags');
    await editor.getByLabel('Value', { exact: true }).fill('two words\nsecond');
    await settingsPage.screenshot({ path: join(artifacts, 'typed-property-editor.png') });
    await saveEditor();
    expect((await exportedProperties()).tags).toEqual(['two-words', 'second']);
    await listRows(properties).last().getByLabel('Delete property', { exact: true }).click();
    checks.push('One Property type and Value editor exports Text, List, Number, Checkbox, Date, Date & time, and Tags with automatic quoting and no YAML or scalar/list mode.');
    await navigate('Tag metadata');
    const expectedClassifiers = (await exportedProperties()).classifiers;
    const exportDefaults = await page.evaluate(async id => {
      const plugin = window.app.plugins.plugins[id];
      const saved = { annotationsBase: plugin.settings.annotationsBase, filenameSource: plugin.settings.filenameSource,
        filenameTemplate: plugin.settings.filenameTemplate, autoCreateAnnotationNote: plugin.settings.autoCreateAnnotationNote, annotationNoteLinks: structuredClone(plugin.settings.annotationNoteLinks) };
      Object.assign(plugin.settings, { annotationsBase: 'Profile repair', filenameSource: 'inline', filenameTemplate: '{{ annotation.key }}', autoCreateAnnotationNote: true });
      await plugin.saveSettings();
      const snapshot = plugin.session.snapshot;
      const annotation = snapshot.catalog.annotations.find(context => context.annotation.tags.list.includes('theory'));
      plugin.annotationAction('annotation-notes', [annotation], snapshot, {
        targetLabel: 'Mouse-selected', table: { availableFields: [], displayedFields: [], rows: [{}] },
      });
      return saved;
    }, pluginID);
    let profileExportDialog = page.locator('.zan-modal:visible');
    for (const candidate of context.pages()) {
      const dialog = candidate.locator('.zan-modal:visible');
      if (await dialog.isVisible()) profileExportDialog = dialog;
    }
    await expect(profileExportDialog.getByLabel('Annotation base folder', { exact: true })).toHaveValue('Profile repair');
    // A dialog must retain its captured templates even when settings change in another window.
    await page.evaluate(async id => {
      const plugin = window.app.plugins.plugins[id];
      plugin.settings.annotationNoteLinks[0].baseDirectory = 'Next action';
      await plugin.saveSettings();
    }, pluginID);
    await profileExportDialog.getByRole('button', { name: 'Generate', exact: true }).click();
    await expect(profileExportDialog).toHaveCount(0);
    const repairedAnnotationNote = await readFile(join(vault, 'Profile repair/ANNOT001.md'), 'utf8');
    expect(parse(repairedAnnotationNote.split('---')[1]).classifiers).toEqual(expectedClassifiers);
    await page.evaluate(async ({ id, profiles }) => {
      const plugin = window.app.plugins.plugins[id];
      plugin.settings.annotationNoteLinks = profiles;
      plugin.settings.annotationsBase = 'Profile repair/open';
      await plugin.saveSettings();
      const snapshot = plugin.session.snapshot;
      const annotation = snapshot.catalog.annotations.find(context => context.annotation.tags.list.includes('theory'));
      const activeLeaf = window.app.workspace.getMostRecentLeaf();
      await plugin.openAnnotationNotes([annotation], snapshot);
      for (const leaf of window.app.workspace.getLeavesOfType('markdown')) {
        if (leaf.view.file?.path === 'Profile repair/open/ANNOT001.md') leaf.detach();
      }
      await window.app.workspace.revealLeaf(activeLeaf);
    }, { id: pluginID, profiles: exportDefaults.annotationNoteLinks });
    const openedAnnotationNote = await readFile(join(vault, 'Profile repair/open/ANNOT001.md'), 'utf8');
    expect(parse(openedAnnotationNote.split('---')[1]).classifiers).toEqual(expectedClassifiers);
    await page.evaluate(async ({ id, defaults }) => {
      const plugin = window.app.plugins.plugins[id];
      Object.assign(plugin.settings, defaults);
      await plugin.saveSettings();
      plugin.settingsTab.update();
      for (const path of ['Profile repair/ANNOT001.md', 'Profile repair/open/ANNOT001.md']) {
        await window.app.vault.delete(window.app.vault.getAbstractFileByPath(path));
      }
    }, { id: pluginID, defaults: exportDefaults });
    checks.push('Repairing an unnamed profile applies without refreshing to clipboard generation, atomic note generation, and automatic creation on open. New paths apply immediately; an open generation dialog retains its captured settings.');

    await settingsPage.screenshot({ path: join(artifacts, 'settings-properties.png') });
    await settingsPage.setViewportSize({ width: 780, height: 720 });
    await edit(links, 0, 'profile');
    await profile.getByLabel('Link title template').scrollIntoViewIfNeeded();
    const profileSaveBox = await profile.getByRole('button', { name: 'Save profile' }).boundingBox();
    expect(profileSaveBox.y + profileSaveBox.height).toBeLessThan(720);
    expect(await profile.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    await settingsPage.screenshot({ path: join(artifacts, 'settings-profile-narrow.png') });
    await profile.getByRole('button', { name: 'Cancel', exact: true }).click();
    await settingsPage.setViewportSize({ width: 1300, height: 1000 });
    await settingsPage.getByRole('button', { name: 'Restore defaults', exact: true }).click();
    expect((await saved()).annotationNoteLinks).toHaveLength(1);
    expect((await saved()).annotationNoteLinks[0].source).toBe('reference-collections');
    await navigate('Collections metadata');
    await settingsPage.getByRole('button', { name: 'Restore defaults', exact: true }).click();
    await expect.poll(async () => (await saved()).annotationNoteLinks).toEqual([]);
    await navigate('Tag metadata');
    checks.push('Properties and link profiles add, copy, reorder, delete, and discard drafts; failed saves roll back and retry, generated Markdown uses the saved profiles immediately, and the profile dialog fits narrow windows.');

    await add(links, 'profile');
    await profile.getByLabel('Link target property name').fill('topic-links');
    await profile.getByLabel('Link base directory').fill('Linked topics');
    await profile.getByLabel('Include automatic tags', { exact: true }).click();
    await profile.getByLabel('Exclusion patterns', { exact: true }).fill('[');
    await expect(profile.getByRole('button', { name: 'Save profile' })).toBeDisabled();
    await profile.getByLabel('Exclusion patterns', { exact: true }).fill('^private/');
    await expect(profile.getByLabel('Create linked note if it does not exist', { exact: true })).toHaveClass(/is-enabled/);
    await expect(profile.getByLabel('Update linked note properties below', { exact: true })).toHaveClass(/is-enabled/);
    await expect(profile.locator('.modal-title')).toHaveText('Tag link profile');
    await expect(profile.getByLabel('Add backlink to annotation in linked note', { exact: true })).toHaveClass(/is-enabled/);
    await expect(profile.getByLabel('Backlink property name')).toHaveValue('reference-annotations');
    await profile.getByLabel('Add backlink to annotation in linked note', { exact: true }).click();
    await expect(profile.getByLabel('Backlink property name')).toBeDisabled();
    await profile.getByLabel('Add backlink to annotation in linked note', { exact: true }).click();
    await profile.getByLabel('Backlink property name').fill('reference-annotations-{{ tag.name | upcase }}');
    await profile.getByLabel('Linked note template source', { exact: true }).selectOption('file');
    await expect(profile.getByRole('button', { name: 'Save profile' })).toBeDisabled();
    await expect(profile.locator('.modal-title')).toHaveText('Tag link profile');
    await expect(profile.getByLabel('Link target property name')).toHaveValue('topic-links');
    await expect(profile.getByRole('button', { name: 'Save profile' })).toBeDisabled();
    expect((await saved()).annotationNoteLinks).toEqual([]);
    await expect(profile.getByLabel('Linked note template source', { exact: true })).toHaveValue('file');
    await profile.getByLabel('Linked note template path', { exact: true }).fill('Templates/topic.md');
    await profile.getByLabel('Linked note template source', { exact: true }).selectOption('inline');
    await profile.getByLabel('Linked note template text', { exact: true }).fill('# {{ targetTitle }}\n{{ targetPath }}\n{{ annotation.vaultNotePath }}\n{{ reference.title }}\n{{ annotation.highlight }}');
    await expect(profile.getByText('Additional properties', { exact: true })).toBeVisible();
    await profile.getByRole('button', { name: 'Add property', exact: true }).click();
    await editor.getByLabel('Property name').fill('status');
    await expect(editor.getByLabel('Property type')).toHaveValue('list');
    await expect(editor.getByLabel('If property exists')).toHaveValue('append');
    await editor.getByLabel('Property type').selectOption('text');
    await expect(editor.getByLabel('If property exists')).toHaveValue('overwrite');
    await expect(editor.getByLabel('If property exists').locator('option[value=append]')).toHaveCount(0);
    await editor.getByLabel('If property exists').selectOption('skip');
    await editor.getByLabel('Property type').selectOption('list');
    await editor.getByLabel('If property exists').selectOption('append');
    await editor.getByLabel('Value', { exact: true }).fill('First value');
    await settingsPage.setViewportSize({ width: 780, height: 720 });
    await editor.getByLabel('Value', { exact: true }).scrollIntoViewIfNeeded();
    await settingsPage.screenshot({ path: join(artifacts, 'linked-note-property-editor.png') });
    expect(await editor.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    await settingsPage.setViewportSize({ width: 1300, height: 1000 });
    await saveEditor();
    await settingsPage.setViewportSize({ width: 780, height: 720 });
    await profile.getByLabel('Backlink property name', { exact: true }).scrollIntoViewIfNeeded();
    expect(await profile.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    const linkedSaveBox = await profile.getByRole('button', { name: 'Save profile' }).boundingBox();
    expect(linkedSaveBox.y + linkedSaveBox.height).toBeLessThan(720);
    await settingsPage.screenshot({ path: join(artifacts, 'linked-note-profile.png') });
    await profile.getByRole('button', { name: 'Save profile' }).click();
    await settingsPage.setViewportSize({ width: 1300, height: 1000 });
    expect((await saved()).annotationNoteLinks[0]).toMatchObject({ exclusionPatterns: ['^private/'], linkedNote: {
      create: true, update: true, backlinkEnabled: true, backlinkProperty: 'reference-annotations-{{ tag.name | upcase }}', templatePath: 'Templates/topic.md', properties: [{ name: 'status', template: 'First value', type: 'list', ifExists: 'append' }],
    } });
    const linkedDefaults = await page.evaluate(async id => {
      const plugin = window.app.plugins.plugins[id];
      const saved = { annotationsBase: plugin.settings.annotationsBase, filenameSource: plugin.settings.filenameSource, filenameTemplate: plugin.settings.filenameTemplate };
      Object.assign(plugin.settings, { annotationsBase: 'Linked annotations', filenameSource: 'inline', filenameTemplate: '{{ annotation.key }}' });
      await plugin.saveSettings(); return saved;
    }, pluginID);
    const generateLinked = async () => {
      await page.evaluate(id => {
        const plugin = window.app.plugins.plugins[id], snapshot = plugin.session.snapshot;
        const annotation = snapshot.catalog.annotations.find(context => context.annotation.tags.list.includes('theory'));
        plugin.annotationAction('annotation-notes', [annotation], snapshot, { targetLabel: 'Mouse-selected', table: { availableFields: [], displayedFields: [], rows: [{}] } });
      }, pluginID);
      let dialog;
      await expect.poll(async () => {
        for (const candidate of context.pages()) {
          const modal = candidate.locator('.zan-modal:visible');
          if (await modal.isVisible()) { dialog = modal; return true; }
        }
        return false;
      }).toBe(true);
      await dialog.getByRole('button', { name: 'Generate', exact: true }).click();
      await expect(dialog).toHaveCount(0);
    };
    await generateLinked();
    const linkedPath = join(vault, 'Linked topics/theory.md');
    const linkedText = await readFile(linkedPath, 'utf8');
    expect(linkedText).toContain('# theory\nLinked topics/theory.md\nLinked annotations/ANNOT001.md\n');
    expect(parse(linkedText.split('---')[1])).toEqual({ status: ['First value'], 'reference-annotations-THEORY': ['[[Linked annotations/ANNOT001.md]]'] });
    await page.evaluate(async () => {
      const file = window.app.vault.getAbstractFileByPath('Linked topics/theory.md');
      await window.app.fileManager.processFrontMatter(file, properties => { properties.manual = 'keep'; });
      await window.app.vault.process(file, text => text.replace('---\n', '---\n# Fixture YAML comment\n') + '\nHandwritten body  \n');
      const manager = window.app.fileManager;
      window.zanMetadataCalls = [];
      window.zanOriginalMetadata = manager.processFrontMatter;
      manager.processFrontMatter = function(file, ...args) {
        window.zanMetadataCalls.push(file.path);
        return window.zanOriginalMetadata.call(this, file, ...args);
      };
    });
    await edit(links, 0, 'profile');
    await expect(profile.getByText('Additional properties', { exact: true })).toBeVisible();
    await profile.getByRole('button', { name: 'Add property', exact: true }).click();
    await editor.getByLabel('Property name').fill('discarded');
    await editor.getByLabel('Value', { exact: true }).fill('Discarded nested draft');
    await saveEditor();
    await profile.getByRole('button', { name: 'Cancel', exact: true }).click();
    expect((await saved()).annotationNoteLinks[0].linkedNote.properties).toHaveLength(1);
    await edit(links, 0, 'profile');
    await profile.getByLabel('Edit linked note property', { exact: true }).click();
    await editor.getByLabel('Value', { exact: true }).fill('Second value');
    await saveEditor();
    await profile.getByLabel('Linked note template text', { exact: true }).fill('Must not replace an existing note body');
    await profile.getByRole('button', { name: 'Save profile' }).click();
    await generateLinked(); await generateLinked();
    const updatedLinked = await readFile(linkedPath, 'utf8');
    expect(parse(updatedLinked.split('---')[1])).toEqual({ status: ['First value', 'Second value'], manual: 'keep', 'reference-annotations-THEORY': ['[[Linked annotations/ANNOT001.md]]'] });
    expect(updatedLinked).toContain('# theory'); expect(updatedLinked).toContain('Handwritten body');
    expect(updatedLinked.endsWith('\nHandwritten body  \n')).toBe(true);
    expect(updatedLinked).not.toContain('# Fixture YAML comment');
    expect(await page.evaluate(() => window.zanMetadataCalls)).toContain('Linked topics/theory.md');
    await page.evaluate(() => { window.app.fileManager.processFrontMatter = window.zanOriginalMetadata; delete window.zanOriginalMetadata; delete window.zanMetadataCalls; });
    expect(updatedLinked).not.toContain('Must not replace');
    await edit(links, 0, 'profile');
    await profile.getByLabel('Exclusion patterns', { exact: true }).fill('^theory$');
    await profile.getByRole('button', { name: 'Save profile' }).click();
    await generateLinked();
    expect(await readFile(linkedPath, 'utf8')).toBe(updatedLinked);
    expect(parse((await readFile(join(vault, 'Linked annotations/ANNOT001.md'), 'utf8')).split('---')[1])['topic-links']).toEqual([]);
    await listRows(links).first().getByLabel('Delete profile', { exact: true }).click();
    await page.evaluate(async ({ id, defaults }) => {
      const plugin = window.app.plugins.plugins[id]; Object.assign(plugin.settings, defaults); await plugin.saveSettings();
      for (const path of ['Linked annotations/ANNOT001.md', 'Linked topics/theory.md']) await window.app.vault.delete(window.app.vault.getAbstractFileByPath(path));
    }, { id: pluginID, defaults: linkedDefaults });
    checks.push('Link profiles expose creation, backlinks, and the additional properties table on one page; validation and Cancel preserve saved settings.');
    checks.push('Backlink property templates persist in the profile editor and render tag names with case filters when creating and updating linked notes.');
    checks.push('Existing linked-note properties are committed through the host processFrontMatter API; YAML comments may be removed while unmanaged values and handwritten body whitespace survive.');
    checks.push('Tags and collections have separate metadata pages; profiles validate exclusions and creation templates, preserve nested drafts on Cancel, create linked notes with all destination variables, update configured properties, preserve user content, and append unique backlinks across repeated generation.');

    await navigate('References workbench');
    const originalAnnotationColumns = (await saved()).annotationWorkbenchColumns;
    await expect(listRows('zan-settings-columns')).toHaveCount(7);
    await expect(row('Default grouping')).toHaveCount(0);
    await row('Default reference fields').getByRole('combobox').selectOption('everything');
    await expect(row('Default search engine').getByRole('combobox')).toHaveValue('zotero');
    await row('Default search engine').getByRole('combobox').selectOption('snapshot');
    await expect(row('Default reference fields').getByRole('combobox')).toHaveValue('titleCreatorYear');
    await edit('zan-settings-columns', 0, 'column');
    await expect(editor.getByLabel('Content', { exact: true }).locator('option')).toHaveText(['Text', 'Number', 'Color', 'List']);
    await editor.getByLabel('Width preference').selectOption('compact');
    await saveEditor();
    expect((await saved()).referenceWorkbenchColumns[0].widthPreference).toBe('compact');
    expect((await saved()).annotationWorkbenchColumns).toEqual(originalAnnotationColumns);
    await edit('zan-settings-columns', 0, 'column');
    await editor.getByLabel('Width preference').selectOption('short'); await saveEditor();
    await settingsPage.screenshot({ path: join(artifacts, 'settings-references-workbench.png') });
    checks.push('References workbench settings expose seven text columns and independent search defaults, share the column editor, and preserve annotation configuration.');

    await navigate('Annotations workbench');
    await row('Default search target').getByRole('combobox').selectOption('annotations');
    await expect.poll(async () => (await saved()).annotationWorkbenchSearchTarget).toBe('annotations');
    await row('Default reference fields').getByRole('combobox').selectOption('everything');
    await expect(row('Default search engine').getByRole('combobox')).toHaveValue('zotero');
    await expect.poll(async () => (await saved()).annotationWorkbenchSearchEngine).toBe('zotero');
    await row('Default search engine').getByRole('combobox').selectOption('snapshot');
    await expect(row('Default reference fields').getByRole('combobox')).toHaveValue('titleCreatorYear');
    await expect.poll(async () => (await saved()).annotationWorkbenchReferenceMode).toBe('titleCreatorYear');
    await row('Default search target').getByRole('combobox').selectOption('references');
    const threshold = row('Bulk opening warning threshold').locator('input');
    await threshold.fill('25'); await threshold.press('Tab');
    await expect.poll(async () => (await saved()).bulkOpenWarningThreshold).toBe(25);
    await threshold.fill('-1'); await threshold.press('Tab');
    expect((await saved()).bulkOpenWarningThreshold).toBe(25);
    await threshold.fill('50'); await threshold.press('Tab');
    await row('Default grouping').getByRole('combobox').selectOption('reference');
    const autoCreate = row('Automatically create missing annotation notes').locator('.checkbox-container');
    if ((await current()).autoCreateAnnotationNote) await autoCreate.click();
    const columns = 'zan-settings-columns';
    await expect(listRows(columns)).toHaveCount(7);
    for (const content of ['has-image', 'image', 'highlight-or-image', 'text-or-image', 'text']) {
      await edit(columns, 1, 'column');
      await editor.getByLabel('Content', { exact: true }).selectOption(content);
      if (['image', 'highlight-or-image', 'text-or-image'].includes(content)) await editor.getByLabel('Image size', { exact: true }).fill('160');
      if (content === 'text') {
        await editor.getByLabel('Width preference').selectOption('short');
        await editor.getByLabel('Text format').selectOption('plain');
        await editor.getByLabel('Wrap text').click();
        await editor.getByLabel('LiquidJS template').fill('{{ annotation.highlight }}\n{{ reference.title }}');
      }
      await saveEditor();
      expect((await saved()).annotationWorkbenchColumns[1].content).toBe(content);
      await page.evaluate(id => window.app.plugins.plugins[id].session.refresh(), pluginID);
      if (content === 'has-image') await expect.poll(async () => (await page.locator('.tabulator-row .tabulator-cell[tabulator-field=c1]').allTextContents()).map(text => text.trim())).toContain('Y');
      if (['image', 'highlight-or-image', 'text-or-image'].includes(content)) await expect(page.locator('.zan-workbench .zan-image-thumbnail').first()).toHaveCSS('height', '160px');
    }
    for (const [index, width] of [[0, 'compact'], [2, 'default'], [6, 'long']]) {
      await edit(columns, index, 'column'); await editor.getByLabel('Width preference').selectOption(width); await saveEditor();
    }
    await listRows(columns).nth(1).getByLabel('Copy column', { exact: true }).click();
    await expect(editor.getByLabel('Name', { exact: true })).toHaveValue('Annotation copy');
    await expect(editor.getByLabel('Width preference')).toHaveValue('short');
    await expect(editor.getByLabel('Wrap text')).toHaveClass(/is-enabled/);
    await saveEditor();
    await listRows(columns).nth(2).getByLabel('Move column up', { exact: true }).click();
    await expect(listRows(columns).nth(1)).toContainText('Annotation copy');
    await listRows(columns).nth(1).getByLabel('Delete column', { exact: true }).click();
    await expect.poll(async () => (await saved()).annotationWorkbenchColumns.map(column => column.widthPreference)).toEqual(['compact', 'short', 'default', 'default', 'short', 'short', 'long']);
    await add('zan-settings-search-fields', 'search field');
    await editor.getByLabel('Name', { exact: true }).fill('Custom');
    await editor.getByLabel('LiquidJS template').fill('{{ reference.title | upcase }}');
    await saveEditor();
    expect((await saved()).annotationWorkbenchSearchFields[0]).toEqual({ name: 'Custom', template: '{{ reference.title | upcase }}' });
    await row('Restore additional hidden search fields').getByRole('button').click();
    await expect.poll(async () => (await saved()).annotationWorkbenchSearchFields).toEqual([]);
    await settingsPage.screenshot({ path: join(artifacts, 'settings-workbench.png') });
    await edit(columns, 1, 'column');
    await settingsPage.setViewportSize({ width: 780, height: 720 });
    await editor.getByLabel('LiquidJS template').scrollIntoViewIfNeeded();
    const saveBox = await editor.getByRole('button', { name: 'Save', exact: true }).boundingBox();
    expect(saveBox.y + saveBox.height).toBeLessThan(720);
    expect(await editor.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    await settingsPage.screenshot({ path: join(artifacts, 'settings-column-narrow.png') });
    await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
    await settingsPage.setViewportSize({ width: 1300, height: 1000 });
    checks.push('Workbench controls validate and persist; column content modes render correctly, copy/reorder preserve width and wrapping, hidden fields restore, and the column editor keeps Save visible at narrow widths.');

    await navigate('Properties');
    await add(properties, 'property');
    await editor.getByLabel('Property name').fill('keywords');
    await editor.getByLabel('Property type').selectOption('list');
    await editor.getByLabel('Value', { exact: true }).fill('{{ annotation.tagsCombined.list }}');
    await saveEditor();
    await navigate('Global filters');
    const exclusions = 'zan-filters-tags';
    await settingsPage.locator(`.${exclusions} .zan-exclusions-header`).getByLabel('Add filter', { exact: true }).click();
    await editor.getByLabel('Value', { exact: true }).fill('/[/');
    await expect(editor.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
    await editor.getByLabel('Value', { exact: true }).fill('/^theory$/');
    await saveEditor();
    expect((await exportedProperties()).keywords).not.toContain('theory');
    await settingsPage.screenshot({ path: join(artifacts, 'settings-exclusions.png') });
    await listRows(exclusions).last().getByLabel('Delete filter').click();
    expect((await exportedProperties()).keywords).toContain('theory');
    checks.push('Exclusion editor validation prevents invalid regex saves; mandatory source exclusions govern explicit property mappings.');

    await navigate('Images and attachments');
    await expect(row('Asset path template')).toBeVisible();
    await expect(settingsPage.locator('textarea:visible')).toHaveCount(0);
    await row('Missing annotation images').getByRole('combobox').selectOption('export');
    await expect.poll(async () => (await saved()).missingImagePolicy).toBe('export');
    await row('Missing annotation images').getByRole('combobox').selectOption('abort');
    await home();
    const search = settingsPage.getByPlaceholder(/Search settings/);
    await search.fill('Block ID template');
    await expect(settingsPage.getByText('Block ID template', { exact: true })).toBeVisible();
    await search.fill('');
    await home();
    checks.push('Obsidian global settings search finds a template inside a subpage.');
    await settingsPage.setViewportSize({ width: 780, height: 720 });
    await settingsPage.screenshot({ path: join(artifacts, 'settings-home-narrow.png') });
    expect(await root.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  } catch (error) {
    console.error('Settings check failed:', error);
    await settingsPage.screenshot({ path: join(artifacts, 'settings-failure.png') }).catch(() => {});
    console.error('Settings DOM:', await settingsPage.locator('body').innerText());
    throw error;
  } finally {
    if (settingsPage === page) await page.evaluate(() => window.app.setting.close()); else if (!settingsPage.isClosed()) await settingsPage.close();
  }
}
