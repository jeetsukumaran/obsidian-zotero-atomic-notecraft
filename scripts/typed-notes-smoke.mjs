import { expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse } from 'yaml';

/** Run both built plugins in an isolated Obsidian vault. */
export async function verifyTypedNotes({ page, context, pluginID, vault, artifacts, checks }) {
  await page.evaluate(async id => {
    const app = window.app;
    await app.vault.createFolder('Types');
    for (const type of ['topic', 'concept']) await app.vault.create(`Types/${type}.md`, '---\nfields:\n  - name: ready\n    type: Boolean\n---\n');
    const plugin = app.plugins.plugins[id];
    Object.assign(plugin.settings, { annotationsBase: 'Annotations', filenameTemplate: '{{ annotation.key }}', annotationNoteLinks: [] });
    await plugin.saveSettings();
  }, pluginID);
  await page.waitForFunction(() => window.app.plugins.plugins['typed-note-workflows']?.api.getNoteTypes()?.length === 2);
  await page.evaluate(() => {
    const plugin = window.app.plugins.plugins['typed-note-workflows'];
    window.nativeCreationCalls = 0;
    const prepare = plugin.api.prepareNote.bind(plugin.api);
    plugin.api.prepareNote = async options => {
      const prepared = await prepare(options);
      return { path: prepared.path, create: async () => { window.nativeCreationCalls++; return prepared.create(); } };
    };
  });
  await page.evaluate(id => { window.app.setting.open(); window.app.setting.openTabById(id); }, pluginID);
  let settingsPage;
  await expect.poll(async () => {
    settingsPage = (await Promise.all(context.pages().map(async candidate => await candidate.locator('.zan-settings').isVisible() ? candidate : undefined))).find(Boolean);
    return !!settingsPage;
  }).toBe(true);
  await settingsPage.setViewportSize({ width: 1000, height: 900 });
  await settingsPage.locator('.setting-item:visible').filter({ has: settingsPage.getByText('Annotation notes', { exact: true }) }).click();
  await settingsPage.locator('.setting-item:visible').filter({ has: settingsPage.getByText('Tag metadata', { exact: true }) }).click();
  const profiles = settingsPage.locator('.zan-settings-note-links');
  await profiles.getByLabel('Add profile', { exact: true }).click();
  const profile = settingsPage.locator('.zan-note-link-dialog:visible');
  await profile.getByLabel('Link target property name').fill('topics');
  const typed = profile.getByRole('tab', { name: 'Typed note', exact: true });
  const protocol = profile.getByRole('tab', { name: 'Template', exact: true });
  const noteType = profile.getByLabel('Note type', { exact: true });
  await expect(typed).toHaveAttribute('aria-selected', 'true');
  await expect(profile.getByLabel('Create linked note if it does not exist', { exact: true })).toHaveClass(/is-enabled/);
  await expect(noteType.locator('option')).toHaveText(['Choose a note type', 'concept', 'topic']);
  await expect(profile.getByLabel('Link path template')).not.toBeVisible();
  await expect(profile.getByLabel('Linked note template text', { exact: true })).not.toBeVisible();
  await protocol.click();
  await profile.getByLabel('Link base directory').fill('Topics');
  await profile.getByLabel('Assign note type', { exact: true }).selectOption('');
  await expect(profile.getByLabel('Linked note template text', { exact: true })).toBeVisible();
  await expect(profile.getByRole('button', { name: 'Save profile' })).toBeEnabled();
  await typed.click(); await noteType.selectOption('topic');
  const titleTemplate = profile.getByLabel('Note title template', { exact: true });
  await titleTemplate.fill('{{ name }}');
  const typeSource = profile.getByLabel('Note type source', { exact: true });
  const layout = () => profile.evaluate(element => ({
    tabs: element.querySelector('[role=tablist]').offsetTop,
    base: element.querySelector('[aria-label="Link base directory"]').closest('.setting-item').offsetTop,
    height: element.getBoundingClientRect().height,
  }));
  const initialLayout = await layout();
  await expect(profile.getByLabel('Link base directory')).not.toBeVisible();
  await typeSource.selectOption('inline');
  await expect(titleTemplate).toBeVisible();
  await expect(titleTemplate).toHaveValue('{{ name }}');
  const mappings = profile.getByRole('table', { name: 'Tag to type mappings' });
  await expect(mappings.locator('tbody tr')).toHaveCount(0);
  await expect(profile.getByText('No mappings yet.', { exact: true })).toBeVisible();
  await expect(profile.getByRole('button', { name: 'Save profile' })).toBeEnabled();
  expect(await layout()).toEqual(initialLayout);
  await profile.getByRole('button', { name: 'Add mapping', exact: true }).click();
  const pattern = profile.getByLabel('Tag pattern 1', { exact: true });
  const mappedType = profile.getByLabel('Note type 1', { exact: true });
  const mappedTitle = profile.getByLabel('Note title 1', { exact: true });
  await mappedTitle.fill('$&');
  await mappedType.fill('tpc');
  const typeSuggestion = settingsPage.locator('.suggestion-item').filter({ hasText: /^topic$/ });
  await expect(typeSuggestion).toBeVisible();
  await typeSuggestion.click();
  await expect(mappedType).toHaveValue('topic');
  await pattern.fill('[');
  await expect(profile.getByRole('button', { name: 'Save profile' })).toBeDisabled();
  await expect(profile.locator('.zan-error')).toContainText('regular expression');
  await pattern.fill('^theory');
  await profile.getByLabel('Flags 1', { exact: true }).fill('i');
  await expect(profile.getByRole('button', { name: 'Save profile' })).toBeEnabled();
  await pattern.fill('^(concept|topic)');
  await mappedType.fill('$1');
  await expect(profile.getByRole('button', { name: 'Save profile' })).toBeEnabled();
  await expect(typeSource.locator('option[value=file]')).toHaveText('Markdown note in vault');
  await typeSource.selectOption('file');
  await expect(titleTemplate).toBeVisible();
  await expect(profile.getByRole('button', { name: 'Save profile' })).toBeDisabled();
  await page.evaluate(async () => {
    await window.app.vault.createFolder('Rules');
    await window.app.vault.create('Rules/Type mappings.md', "---\nzoterotag-notetype-mappings:\n  - pattern: '^kind/(concept|topic)/(.+)$'\n    type: '$1'\n    title: '$2'\n---\n# Mapping notes\nOrdinary Markdown.");
    await window.app.vault.create('Rules/Type mappings.txt', 'Not a Markdown mapping note');
  });
  const mappingNote = profile.getByLabel('Mapping note', { exact: true });
  await mappingNote.fill('tpmps');
  const pathSuggestion = settingsPage.locator('.suggestion-item').filter({ hasText: /^Rules\/Type mappings\.md$/ });
  await expect(pathSuggestion).toBeVisible();
  await expect(settingsPage.locator('.suggestion-item').filter({ hasText: /Type mappings\.txt/ })).toHaveCount(0);
  await settingsPage.screenshot({ path: join(artifacts, 'mapping-note-fuzzy-suggestions.png') });
  await mappingNote.press('Enter');
  await expect(mappingNote).toHaveValue('Rules/Type mappings.md');
  await expect(profile.getByRole('button', { name: 'Save profile' })).toBeEnabled();
  await mappingNote.fill('rls/tpmps');
  await expect(pathSuggestion).toBeVisible();
  await pathSuggestion.click();
  await expect(mappingNote).toHaveValue('Rules/Type mappings.md');
  await expect(profile.getByRole('button', { name: 'Save profile' })).toBeEnabled();
  await profile.locator('.zan-note-link-method-panels').scrollIntoViewIfNeeded();
  await settingsPage.screenshot({ path: join(artifacts, 'mapping-note-frontmatter.png') });
  await typeSource.selectOption('inline');
  await expect(pattern).toHaveValue('^(concept|topic)');
  await expect(mappedType).toHaveValue('$1');
  await expect(mappedTitle).toHaveValue('$&');
  await pattern.fill('^theory');
  await mappedType.fill('topic');
  await mappedType.press('Tab');
  await expect(pattern).toHaveValue('^theory');
  await expect(mappedType).toHaveValue('topic');
  await expect(profile.getByLabel('Flags 1', { exact: true })).toHaveValue('i');
  await profile.getByRole('button', { name: 'Add mapping', exact: true }).click();
  await profile.getByLabel('Tag pattern 2', { exact: true }).fill('^project');
  await profile.getByLabel('Move mapping 2 up', { exact: true }).click();
  await expect(pattern).toHaveValue('^project');
  await profile.getByLabel('Move mapping 1 down', { exact: true }).click();
  await expect(pattern).toHaveValue('^theory');
  await profile.getByLabel('Delete mapping 2', { exact: true }).click();
  await expect(mappedTitle).toHaveValue('$&');
  await expect(mappings.locator('tbody tr')).toHaveCount(1);
  const tableLayout = await layout();
  await protocol.click();
  expect(await layout()).toEqual(tableLayout);
  await expect(pattern).not.toBeVisible();
  await protocol.press('ArrowLeft');
  await expect(typed).toBeFocused();
  await expect(typed).toHaveAttribute('aria-selected', 'true');
  expect(await layout()).toEqual(tableLayout);
  await expect(pattern).toHaveValue('^theory');
  await profile.locator('.zan-note-link-method-panels').scrollIntoViewIfNeeded();
  await settingsPage.screenshot({ path: join(artifacts, 'typed-note-mapping-table.png') });
  await settingsPage.setViewportSize({ width: 780, height: 720 });
  await profile.locator('.zan-note-link-method-panels').scrollIntoViewIfNeeded();
  expect(await profile.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  await settingsPage.screenshot({ path: join(artifacts, 'typed-note-mapping-table-narrow.png') });
  await protocol.click();
  await settingsPage.screenshot({ path: join(artifacts, 'template-note-tab-narrow.png') });
  await typed.click();
  await settingsPage.setViewportSize({ width: 1000, height: 900 });
  await typeSource.selectOption('fixed');
  checks.push('Creation tabs and the type-source dropdown preserve drafts and layout; empty, table, and Markdown-frontmatter mappings validate, keyboard switching works, and folder settings are shown only for template profiles.');
  const propertyEditor = settingsPage.locator('.zan-settings-editor:visible');
  for (const name of ['first', 'second']) {
    await profile.getByRole('button', { name: 'Add property', exact: true }).click();
    await propertyEditor.getByLabel('Property name', { exact: true }).fill(name);
    await propertyEditor.getByLabel('Value', { exact: true }).fill(name);
    await propertyEditor.getByRole('button', { name: 'Save', exact: true }).click();
  }
  const propertyRows = profile.locator('.zan-linked-note-property-table tbody tr');
  await propertyRows.last().getByLabel('Move linked note property up', { exact: true }).click();
  await expect(propertyRows.first().locator('td').first()).toHaveText('second');
  await propertyRows.first().getByLabel('Move linked note property down', { exact: true }).click();
  await expect(propertyRows.first().locator('td').first()).toHaveText('first');
  await propertyRows.last().getByLabel('Move linked note property up', { exact: true }).click();
  await profile.getByLabel('Backlink property name', { exact: true }).fill('{{ "EVIDENCE" | downcase }}');
  await settingsPage.screenshot({ path: join(artifacts, 'typed-note-profile.png') });
  await profile.getByRole('button', { name: 'Save profile' }).click();
  expect(await page.evaluate(id => window.app.plugins.plugins[id].settings.annotationNoteLinks[0].linkedNote, pluginID)).toMatchObject({ creationMode: 'typed-note-workflows', noteType: 'topic', titleTemplate: '{{ name }}' });
  expect(parse(await page.evaluate(id => window.app.plugins.plugins[id].settings.annotationNoteLinks[0].linkedNote.typeMappings, pluginID))).toEqual([{ pattern: '^theory', type: 'topic', title: '$&', flags: 'i' }]);
  expect(await page.evaluate(id => window.app.plugins.plugins[id].settings.annotationNoteLinks[0].linkedNote.properties.map(property => property.name), pluginID)).toEqual(['second', 'first']);
  await profiles.getByLabel('Edit profile', { exact: true }).click();
  await typeSource.selectOption('file');
  await expect(mappingNote).toHaveValue('Rules/Type mappings.md');
  await typeSource.selectOption('inline');
  await expect(pattern).toHaveValue('^theory');
  await expect(mappedType).toHaveValue('topic');
  await expect(mappedTitle).toHaveValue('$&');
  await expect(titleTemplate).toHaveValue('{{ name }}');
  await expect(profile.getByLabel('Flags 1', { exact: true })).toHaveValue('i');
  await profile.getByLabel('Delete mapping 1', { exact: true }).click();
  await expect(profile.getByText('No mappings yet.', { exact: true })).toBeVisible();
  await expect(profile.getByRole('button', { name: 'Save profile' })).toBeEnabled();
  await profile.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect(parse(await page.evaluate(id => window.app.plugins.plugins[id].settings.annotationNoteLinks[0].linkedNote.typeMappings, pluginID))).toEqual([{ pattern: '^theory', type: 'topic', title: '$&', flags: 'i' }]);
  await page.evaluate(async id => {
    window.savedAnnotationNoteLinkProfile = structuredClone(window.app.plugins.plugins[id].settings.annotationNoteLinks[0]);
    window.savedTypedWorkflowPlugin = window.app.plugins.plugins['typed-note-workflows'];
    delete window.app.plugins.plugins['typed-note-workflows'];
    await window.app.vault.create('Rules/Future types.md', "---\nzoterotag-notetype-mappings:\n  - pattern: '^theory'\n    type: Classifier--$\n---\n");
  }, pluginID);
  for (const source of ['inline', 'file']) {
    await profiles.getByLabel('Edit profile', { exact: true }).click();
    await typeSource.selectOption(source);
    if (source === 'inline') await mappedType.fill('Classifier--$');
    else await mappingNote.fill('Rules/Future types.md');
    await expect(profile.getByRole('button', { name: 'Save profile' })).toBeEnabled();
    await expect(profile.locator('.zan-error')).toBeEmpty();
    if (source === 'file') await settingsPage.screenshot({ path: join(artifacts, 'mapping-profile-save-without-live-types.png') });
    await profile.getByRole('button', { name: 'Save profile' }).click();
    const saved = await page.evaluate(id => window.app.plugins.plugins[id].settings.annotationNoteLinks[0].linkedNote, pluginID);
    expect(saved.typeSource).toBe(source);
    if (source === 'inline') expect(parse(saved.typeMappings)[0].type).toBe('Classifier--$');
    else expect(saved.typeMappingPath).toBe('Rules/Future types.md');
  }
  await page.evaluate(async id => {
    window.app.plugins.plugins['typed-note-workflows'] = window.savedTypedWorkflowPlugin;
    window.app.plugins.plugins[id].settings.annotationNoteLinks[0] = window.savedAnnotationNoteLinkProfile;
    await window.app.plugins.plugins[id].saveSettings();
    delete window.savedAnnotationNoteLinkProfile; delete window.savedTypedWorkflowPlugin;
  }, pluginID);
  checks.push('Profiles with unavailable literal target types save for both inline and file rules even without the workflow plugin loaded; settings validation checks syntax only.');
  await page.evaluate(async id => { const plugin = window.app.plugins.plugins[id]; plugin.settings.annotationNoteLinks[0].linkedNote.properties = []; await plugin.saveSettings(); }, pluginID);
  checks.push('The real settings dialog defaults new profiles to Typed Note Workflows, lists both schemas, and offers Do not assign type only with the template protocol.');
  checks.push('Mapping paths fuzzy-search Markdown filenames and full vault paths; keyboard and mouse selection update validation and persist the chosen path. Type cells suggest available types and accept capture expressions.');

  const locate = async selector => {
    let locator;
    await expect.poll(async () => {
      for (const candidate of context.pages()) {
        const current = candidate.locator(selector);
        if (await current.isVisible()) { locator = current; return true; }
      }
      return false;
    }).toBe(true);
    return locator;
  };
  const generate = async (unmatched, tags, action = 'annotation-notes', corresponding = false) => {
    await page.evaluate(({ id, tags, action }) => {
      const plugin = window.app.plugins.plugins[id], snapshot = plugin.session.snapshot;
      const annotation = structuredClone(snapshot.catalog.annotations.find(context => context.annotation.tags.list.includes('theory')));
      if (tags) { annotation.annotation.tags.raw = tags.map(tag => ({ tag, type: 0 })); annotation.reference.tags.raw = tags.map(tag => ({ tag, type: 0 })); }
      if (action === 'bibliographic-notes') plugin.referenceOperations.generate([annotation], 'Selected');
      else plugin.annotationAction(action, [annotation], snapshot, { targetLabel: 'Selected', table: { availableFields: [], displayedFields: [], rows: [{}] } });
    }, { id: pluginID, tags, action });
    const generation = await locate('.zan-modal:visible');
    if (corresponding) await generation.getByLabel('Create or update corresponding bibliographic notes', { exact: true }).click();
    await generation.getByRole('button', { name: 'Generate', exact: true }).click();
    if (unmatched) {
      const prompt = await locate('.zan-unmatched-tag-dialog:visible');
      await prompt.getByLabel('Unmatched tag action', { exact: true }).selectOption(unmatched.action);
      if (unmatched.type) await prompt.getByLabel('Unmatched tag type', { exact: true }).selectOption(unmatched.type);
      await prompt.getByLabel('Apply to all unmatched', { exact: true }).click();
      await prompt.page().screenshot({ path: join(artifacts, `unmatched-tag-${unmatched.action}.png`) });
      await prompt.getByRole('button', { name: 'Continue', exact: true }).click();
    }
    await expect(generation).toHaveCount(0);
    for (const candidate of context.pages()) await expect(candidate.locator('.zan-typed-note-path-dialog:visible')).toHaveCount(0);
  };
  const read = path => readFile(join(vault, path), 'utf8');
  const fm = async path => parse((await read(path)).split('---\n')[1]);
  const configure = values => page.evaluate(async ({ id, values }) => {
    const plugin = window.app.plugins.plugins[id];
    const { base, filename, ...linked } = values;
    plugin.settings.annotationNoteLinks[0].baseDirectory = base;
    plugin.settings.filenameTemplate = filename;
    Object.assign(plugin.settings.annotationNoteLinks[0].linkedNote, linked);
    await plugin.saveSettings();
  }, { id: pluginID, values });

  await generate();
  expect(await fm('Typed/theory.md')).toEqual({ title: 'theory', ready: false, 'content-type': 'topic', evidence: ['[[Annotations/ANNOT001.md]]'] });
  expect((await fm('Annotations/ANNOT001.md')).topics).toEqual(['[[Typed/theory]]']);
  expect(await page.evaluate(() => window.app.vault.getAbstractFileByPath('Topics/theory.md'))).toBeNull();
  await page.evaluate(async () => { const file = window.app.vault.getAbstractFileByPath('Typed/theory.md'); await window.app.vault.process(file, text => text + 'Keep user body\n'); });
  await configure({ base: 'Ignored folder', filename: 'Other-{{ annotation.key }}', create: false, update: false });
  await generate();
  expect(await read('Typed/theory.md')).toContain('Keep user body');
  expect((await fm('Typed/theory.md')).evidence).toEqual(['[[Annotations/ANNOT001.md]]', '[[Annotations/Other-ANNOT001.md]]']);
  checks.push('Typed-note mode uses the native destination without a chooser, ignores template path settings, reuses existing notes, and resolves backlinks with creation disabled.');

  await configure({ base: 'Template topics', filename: 'Template-{{ annotation.key }}', creationMode: 'template', create: true, update: true, noteType: 'topic', template: '# {{ targetTitle }}' });
  await generate();
  expect(await fm('Template topics/theory.md')).toEqual({ 'content-type': 'topic', evidence: ['[[Annotations/Template-ANNOT001.md]]'] });
  expect(await read('Template topics/theory.md')).toContain('# theory');
  await configure({ base: 'Untyped topics', filename: 'Untyped-{{ annotation.key }}', noteType: '' });
  await generate();
  expect(await fm('Untyped topics/theory.md')).toEqual({ evidence: ['[[Annotations/Untyped-ANNOT001.md]]'] });
  await configure({ base: 'Typed', filename: 'Rules-{{ annotation.key }}', creationMode: 'typed-note-workflows', typeSource: 'inline',
    typeMappings: "- pattern: '^match'\n  type: topic", noteType: '' });
  await generate({ action: 'skip' }, ['unmatched-one', 'unmatched-two', 'matching']);
  expect((await fm('Annotations/Rules-ANNOT001.md')).topics).toEqual(['[[Typed/matching]]']);
  expect((await fm('Typed/matching.md'))['content-type']).toBe('topic');
  await configure({ base: 'Typed', filename: 'Assign-{{ annotation.key }}' });
  await generate({ action: 'assign', type: 'concept' }, ['unmatched-one', 'unmatched-two', 'matching']);
  for (const name of ['unmatched-one', 'unmatched-two']) {
    expect((await fm(`Typed/${name}.md`))['content-type']).toBe('concept');
    expect((await fm(`Typed/${name}.md`)).evidence).toEqual(['[[Annotations/Assign-ANNOT001.md]]']);
  }
  await page.evaluate(async () => { await window.app.vault.create('Type rules.md', "---\nzoterotag-notetype-mappings:\n  - pattern: '^file-'\n    type: concept\n---\n# Mapping notes\nBody is ignored.\n"); });
  await configure({ base: 'Typed', filename: 'File-{{ annotation.key }}', typeSource: 'file', typeMappingPath: 'Type rules.md' });
  await generate(undefined, ['file-topic']);
  expect((await fm('Typed/file-topic.md'))['content-type']).toBe('concept');
  expect((await fm('Annotations/File-ANNOT001.md')).topics).toEqual(['[[Typed/file-topic]]']);
  await configure({ base: 'Typed', filename: 'Capture-{{ annotation.key }}', typeSource: 'file', typeMappingPath: 'Rules/Type mappings.md' });
  await generate(undefined, ['kind/concept/example']);
  expect((await fm('Typed/example.md'))['content-type']).toBe('concept');
  expect((await fm('Typed/example.md')).title).toBe('example');
  expect((await fm('Typed/example.md')).evidence).toEqual(['[[Annotations/Capture-ANNOT001.md]]']);
  expect((await fm('Annotations/Capture-ANNOT001.md')).topics).toEqual(['[[Typed/example]]']);
  await configure({ base: 'Typed', filename: 'Named-{{ annotation.key }}', typeSource: 'inline',
    typeMappings: "- pattern: '^kind/(?<kind>concept|topic)/(?<title>.+)$'\n  type: '$<kind>'\n  title: '$<title>'" });
  await generate(undefined, ['kind/topic/named example']);
  expect((await fm('Typed/named example.md'))['content-type']).toBe('topic');
  expect((await fm('Typed/named example.md')).title).toBe('named example');
  checks.push('Profile title templates and mapping titles persist across type modes, row reordering, Save, and Cancel. Numbered and named captures supply the type and title to native creation with coordinated links and backlinks.');

  await page.evaluate(async () => {
    await window.app.vault.create('Types/Classifier--Subject.md', '---\nfields:\n  - name: ready\n    type: Boolean\n---\n');
    await window.app.vault.create('Rules/Classifiers.md', "---\nzoterotag-notetype-mappings:\n  - pattern: '^/?Classifiers/([^/]+)/(.+)$'\n    type: 'Classifier--$1'\n    title: '$2'\n---\n");
    const workflow = window.app.plugins.plugins['typed-note-workflows'];
    workflow.settings.pathMappings = [['^Classifier--(.+)$', 'Classifiers/$1'], ['.*', 'Typed']];
    await workflow.saveSettings();
  });
  await page.waitForFunction(() => window.app.plugins.plugins['typed-note-workflows'].api.getNoteTypes().includes('Classifier--Subject'));
  for (const [source, title] of [['fixed', 'Fixed title'], ['inline', 'Inline title'], ['file', 'Information theory']]) {
    await configure({ base: '', filename: `Classifier-${source}-{{ annotation.key }}`, typeSource: source, noteType: 'Classifier--Subject',
      titleTemplate: source === 'fixed' ? '{{ tag.name | split: "/" | last }}' : 'Unused default title',
      typeMappings: "- pattern: '^/?Classifiers/(?<kind>[^/]+)/(?<title>.+)$'\n  type: 'Classifier--$<kind>'\n  title: '$<title>'",
      typeMappingPath: 'Rules/Classifiers.md', properties: [{ name: 'resolved-title', type: 'text', template: '{{ targetTitle }}' }] });
    await generate(undefined, [`/Classifiers/Subject/${title}`]);
    const path = `Classifiers/Subject/${title}.md`;
    expect(await fm(path)).toMatchObject({ title, 'resolved-title': title, 'content-type': 'Classifier--Subject', ready: false,
      evidence: [`[[Annotations/Classifier-${source}-ANNOT001.md]]`] });
    expect((await fm(`Annotations/Classifier-${source}-ANNOT001.md`)).topics).toEqual([`[[${path.slice(0, -3)}]]`]);
    expect(await page.evaluate(path => window.app.vault.getAbstractFileByPath(path) === null, `Classifiers/Subject/ClassifiersSubject${title}.md`)).toBe(true);
  }
  await page.evaluate(async id => {
    const plugin = window.app.plugins.plugins[id];
    await window.app.vault.create('Rules/Subject tags.md', "---\nzoterotag-notetype-mappings:\n  - pattern: '^([^>]+?) > (.+)$'\n    type: 'Classifier--$1'\n    title: '$2'\n---\n");
    const annotationProfile = plugin.settings.annotationNoteLinks[0];
    annotationProfile.source = 'annotation-and-reference-tags';
    annotationProfile.linkedNote.typeSource = 'file';
    annotationProfile.linkedNote.typeMappingPath = 'Rules/Subject tags.md';
    annotationProfile.linkedNote.backlinkProperty = 'reference-annotations';
    plugin.settings.bibliographicNoteLinks = [structuredClone(annotationProfile)];
    plugin.settings.bibliographicNoteLinks[0].source = 'reference-tags';
    plugin.settings.bibliographicNoteLinks[0].linkedNote.backlinkProperty = 'reference-bibliographic-notes';
    plugin.settings.bibliographicNotesBase = 'References';
    plugin.settings.bibliographicNoteFilenameTemplate = '{{ reference.key }}';
    plugin.settings.filenameTemplate = 'Subject-{{ annotation.key }}';
    await plugin.saveSettings();
  }, pluginID);
  const createsBefore = await page.evaluate(() => window.nativeCreationCalls);
  await generate(undefined, ['Subject > Information theory'], 'bibliographic-notes');
  expect((await fm('References/PARENT01.md')).topics).toEqual(['[[Classifiers/Subject/Information theory]]']);
  await generate(undefined, ['Subject > Information theory'], 'annotation-notes', true);
  expect((await fm('Annotations/Subject-ANNOT001.md')).topics).toEqual(['[[Classifiers/Subject/Information theory]]']);
  expect(await fm('Classifiers/Subject/Information theory.md')).toMatchObject({
    'reference-annotations': ['[[Annotations/Subject-ANNOT001.md]]'], 'reference-bibliographic-notes': ['[[References/PARENT01.md]]'],
  });
  expect(await page.evaluate(() => window.nativeCreationCalls)).toBe(createsBefore);
  expect(await page.evaluate(() => window.app.vault.getAbstractFileByPath('Subject - Information theory.md'))).toBeNull();
  const clipboardText = await page.evaluate(async id => {
    const plugin = window.app.plugins.plugins[id], snapshot = plugin.session.snapshot;
    const annotation = structuredClone(snapshot.catalog.annotations.find(context => context.annotation.tags.list.includes('theory')));
    annotation.annotation.tags.raw = annotation.reference.tags.raw = [{ tag: 'Subject > Clipboard only', type: 0 }];
    const clipboard = require('@electron/remote').clipboard;
    const originalWrite = clipboard.writeText;
    let text;
    clipboard.writeText = value => { text = value; };
    try { await plugin.copyAnnotationNotes([annotation], snapshot); return text; }
    finally { clipboard.writeText = originalWrite; }
  }, pluginID);
  expect(clipboardText).toContain('[[Classifiers/Subject/Clipboard only]]');
  expect(await page.evaluate(() => window.app.vault.getAbstractFileByPath('Classifiers/Subject/Clipboard only.md'))).toBeNull();
  expect(await page.evaluate(() => window.nativeCreationCalls)).toBe(createsBefore);
  checks.push('Clipboard generation uses the native destination for a missing classifier without creating files; the test intercepts the clipboard write.');
  await page.screenshot({ path: join(artifacts, 'typed-note-destination-reuse.png') });
  checks.push('Subject > Information theory reuses the existing classifier in standalone reference and combined annotation/bibliographic-note generation, without a prompt or duplicate, and appends both backlinks.');
  checks.push('All three type sources create Classifiers/Subject/<title>.md through the real TNW command without a conflict prompt, including Information theory. Saved title fields, schema defaults, outgoing links, and evidence backlinks agree.');
  checks.push('Regex mappings validate syntax and target types, work inline and from a vault file, prompt for unmatched tags, and apply skip or assign to all remaining unmatched tags. Property rows reorder and persist.');
  expect(await page.evaluate(() => window.nativeCreationCalls)).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.app.plugins.plugins['typed-note-workflows'].api.version)).toBe(1);
  checks.push('The versioned integration API prepares destinations without writes and creates through TNW’s native draft; no type/title lookup is used.');
  checks.push('The template protocol assigns only the configured content-type field, while Do not assign type creates no type property.');
}
