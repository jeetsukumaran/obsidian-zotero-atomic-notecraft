import { expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse } from 'yaml';

/** Exercise the metadata profile editors and operation-wide error decisions in Obsidian. */
export async function verifyMetadataProperties({ page, context, pluginID, vault, artifacts, checks }) {
  const original = await page.evaluate(id => structuredClone(window.app.plugins.plugins[id].settings), pluginID);
  const saved = async () => {
    await page.evaluate(async id => { await window.app.plugins.plugins[id].saveQueue; }, pluginID);
    return JSON.parse(await readFile(join(vault, `.obsidian/plugins/${pluginID}/data.json`), 'utf8'));
  };
  await page.evaluate(id => { window.app.setting.open(); window.app.setting.openTabById(id); }, pluginID);
  let settingsPage;
  await expect.poll(async () => {
    settingsPage = (await Promise.all(context.pages().map(async candidate =>
      await candidate.locator('.zan-settings').isVisible() ? candidate : undefined))).find(Boolean);
    return !!settingsPage;
  }).toBe(true);
  await settingsPage.setViewportSize({ width: 1300, height: 1000 });
  const row = name => settingsPage.locator('.setting-item:visible').filter({ has: settingsPage.locator('.setting-item-name').getByText(name, { exact: true }) });
  const home = async () => {
    await page.evaluate(id => { window.app.setting.openTabById(id); }, pluginID);
    await expect(row('Error handling')).toBeVisible();
  };
  const navigate = async (kind, collections = false) => {
    await home(); await row(kind).click(); await row(collections ? 'Collections metadata' : 'Tag metadata').click();
  };
  const profile = title => settingsPage.locator('.zan-settings-editor:visible').filter({ has: settingsPage.locator('.modal-title').getByText(title, { exact: true }) });
  const propertyEditor = profile('Note property');
  const save = async editor => { await editor.getByRole('button', { name: 'Save', exact: true }).click(); await expect(editor).toHaveCount(0); };
  const profiles = settingsPage.locator('.zan-settings-metadata-properties:visible');
  const entries = () => profiles.locator('.zan-settings-entry');
  const addProperty = async (editor, name, value, type = 'list') => {
    await editor.getByLabel('Add property', { exact: true }).click();
    await propertyEditor.getByLabel('Property name', { exact: true }).fill(name);
    await propertyEditor.getByLabel('Property type', { exact: true }).selectOption(type);
    await propertyEditor.getByLabel('Value', { exact: true }).fill(value);
    await propertyEditor.getByLabel('Empty value', { exact: true }).selectOption('skip');
    await save(propertyEditor);
  };
  try {
    await expect(row('Error handling').getByRole('combobox')).toHaveValue('skip-log');
    for (const policy of ['stop', 'ask', 'skip-warn', 'skip-silent', 'skip-log']) {
      await row('Error handling').getByRole('combobox').selectOption(policy);
      expect((await saved()).propertyErrorPolicy).toBe(policy);
    }
    for (const kind of ['Annotation notes', 'Bibliographic notes']) {
      for (const collections of [false, true]) {
        await navigate(kind, collections);
        const noun = collections ? 'collections' : 'tags';
        await expect(settingsPage.getByText(`Map ${noun} to links to other notes`, { exact: true })).toBeVisible();
        await expect(settingsPage.getByText(`Map ${noun} to property values`, { exact: true })).toBeVisible();
        await profiles.getByLabel('Add property profile', { exact: true }).click();
        const editor = profile(collections ? 'Collections property profile' : 'Tag property profile');
        await editor.getByLabel('Profile name', { exact: true }).fill(`${kind}: ${noun}`);
        if (collections) {
          await expect(editor.getByLabel('Global processing')).toHaveCount(0);
          await expect(editor.getByLabel('Tag source')).toHaveCount(0);
          await editor.getByLabel('Inclusion constraint patterns').fill('^Ecology/');
          await addProperty(editor, 'collection-{{ collection.key }}', '{{ collection.fullPathName }}');
        } else {
          await expect(editor.getByLabel('Global processing')).toHaveCount(0);
          await editor.getByLabel('Inclusion constraint patterns').fill(kind === 'Annotation notes' ? '^theory$' : '^islands$');
          await editor.getByLabel('Exclusion patterns').fill('^private');
          await addProperty(editor, 'metadata-{{ tag.type }}', '{{ tag.name }}');
        }
        await settingsPage.setViewportSize({ width: 780, height: 720 });
        await editor.getByRole('button', { name: 'Save', exact: true }).scrollIntoViewIfNeeded();
        expect(await editor.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
        await settingsPage.screenshot({ path: join(artifacts, `${kind.replace(' ', '-').toLowerCase()}-${noun}-properties.png`) });
        await save(editor); await settingsPage.setViewportSize({ width: 1300, height: 1000 });
      }
    }
    const configured = await saved();
    expect(configured.annotationMetadataProperties).toHaveLength(2);
    expect(configured.bibliographicNoteMetadataProperties).toHaveLength(2);
    expect(configured.annotationMetadataProperties[0].properties[0]).toMatchObject({ emptyValue: 'skip', name: 'metadata-{{ tag.type }}' });
    checks.push('Both note settings have separate tag and collection link/property lists, with namespace-aware Liquid fields, inclusion/exclusion filters, blank-value choices, and no global processing overrides.');

    await navigate('Annotation notes');
    await entries().first().getByLabel('Copy property profile', { exact: true }).click();
    const editor = profile('Tag property profile');
    await editor.getByLabel('Profile name', { exact: true }).fill('Copy'); await save(editor);
    expect((await saved()).annotationMetadataProperties.filter(item => item.source !== 'reference-collections').map(item => item.name)).toEqual(['Annotation notes: tags', 'Copy']);
    await entries().last().getByLabel('Move property profile up', { exact: true }).click();
    await expect(entries().first()).toContainText('Copy');
    await entries().first().getByLabel('Move property profile down', { exact: true }).click();
    await expect(entries().last()).toContainText('Copy');
    await entries().last().getByLabel('Delete property profile', { exact: true }).click();
    await expect(entries()).toHaveCount(1);
    await entries().first().getByLabel('Edit property profile', { exact: true }).click();
    await editor.getByLabel('Profile name', { exact: true }).fill('Discard');
    await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
    expect((await saved()).annotationMetadataProperties.map(item => item.name)).toEqual(['Annotation notes: tags', 'Annotation notes: collections']);
    checks.push('Property profiles persist, copy, reorder, delete, and cancel without changing profiles in the other metadata workflow.');

    await page.evaluate(() => window.app.setting.close());
    const copy = () => page.evaluate(async id => {
      const plugin = window.app.plugins.plugins[id], snapshot = plugin.session.snapshot;
      const annotation = snapshot.catalog.annotations.find(item => item.zt.itemKey === 'ANNOT001');
      await plugin.copyAnnotationNotes([annotation], snapshot);
      return require('@electron/remote').clipboard.readText();
    }, pluginID);
    const properties = parse((await copy()).split('---')[1]);
    expect(properties['metadata-0']).toEqual(['theory']);
    expect(properties['collection-COLLECT2']).toEqual(['Ecology/Island biogeography']);
    checks.push('Profiles configured through the UI produce typed properties with rendered names in generated annotation Markdown.');

    const startBatch = () => page.evaluate(id => {
      const plugin = window.app.plugins.plugins[id], snapshot = plugin.session.snapshot;
      require('@electron/remote').clipboard.writeText('unchanged');
      plugin.metadataSmokeFinished = false;
      void plugin.copyAnnotationNotes(snapshot.catalog.annotations, snapshot).finally(() => { plugin.metadataSmokeFinished = true; });
    }, pluginID);
    const errorDialog = async () => {
      let dialog;
      await expect.poll(async () => {
        for (const candidate of context.pages()) {
          const modal = candidate.locator('.modal:visible').filter({ has: candidate.locator('.modal-title').getByText('Property processing error', { exact: true }) });
          if (await modal.isVisible()) { dialog = modal; return true; }
        }
        return false;
      }).toBe(true);
      return dialog;
    };
    await page.evaluate(id => {
      const settings = window.app.plugins.plugins[id].settings;
      settings.propertyErrorPolicy = 'ask';
      settings.properties = [{ name: 'bad', type: 'number', template: 'invalid' }, { name: 'good', type: 'text', template: '{{ annotation.key }}' }];
    }, pluginID);
    await startBatch();
    const skip = await errorDialog();
    await skip.getByRole('button', { name: 'Skip all errors', exact: true }).click();
    await page.waitForFunction(id => window.app.plugins.plugins[id].metadataSmokeFinished, pluginID);
    const text = await page.evaluate(() => require('@electron/remote').clipboard.readText());
    expect(text).toContain('good: ANNOT001'); expect(text).toContain('good: ANNOT002'); expect(text).not.toContain('bad:');
    await startBatch();
    const stop = await errorDialog();
    await stop.getByRole('button', { name: 'Stop all', exact: true }).click();
    await page.waitForFunction(id => window.app.plugins.plugins[id].metadataSmokeFinished, pluginID);
    expect(await page.evaluate(() => require('@electron/remote').clipboard.readText())).toBe('unchanged');
    checks.push('Skip all errors continues a multi-note clipboard batch after one prompt; the next operation asks again, and Stop all preserves the clipboard.');
  } finally {
    await page.evaluate(async ({ pluginID, original }) => {
      window.app.setting.close();
      const plugin = window.app.plugins.plugins[pluginID]; Object.assign(plugin.settings, original); await plugin.saveSettings();
    }, { pluginID, original });
  }
}
