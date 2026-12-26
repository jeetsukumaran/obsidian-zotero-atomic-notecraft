import { expect } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/** Exercise actual host registration/restoration and a delayed profile read across unload. */
export async function verifyReleaseLifecycle({ page, pluginID, data, artifacts, checks }) {
  await writeFile(join(data, 'zotero.sqlite'), 'Fixture existence check only; HTTP supplies the catalog.');
  await writeFile(join(data, 'prefs.js'), '');
  await page.evaluate(async ({ id, data }) => {
    await window.app.plugins.disablePlugin(id);
    window.app.saveLocalStorage('zotero-atomic-notecraft-device', { dataDirectory: data, profileDirectory: data, readMode: 'auto' });
    const fs = require('node:fs/promises');
    window.zanOriginalAccess = fs.access;
    window.zanDiscoveryBlocked = false;
    const gate = new Promise(resolve => { window.zanReleaseDiscovery = resolve; });
    fs.access = async function(path, ...args) {
      if (path === `${data}/zotero.sqlite`) { window.zanDiscoveryBlocked = true; await gate; }
      return window.zanOriginalAccess.call(this, path, ...args);
    };
    window.zanEnable = window.app.plugins.enablePlugin(id);
  }, { id: pluginID, data });
  await page.waitForFunction(id => window.zanDiscoveryBlocked && !!window.app.plugins.plugins[id]
    && Object.keys(window.app.commands.commands).filter(key => key.startsWith(`${id}:`)).length === 28, pluginID);
  await page.evaluate(async id => {
    await window.zanEnable;
    const old = window.app.plugins.plugins[id];
    const pending = old.refreshLocation();
    await window.app.plugins.disablePlugin(id);
    window.zanReleaseDiscovery();
    try {
      await pending;
      if (old.location !== undefined || old.locationError !== '') throw new Error('Unloaded discovery changed plugin state');
    } finally {
      require('node:fs/promises').access = window.zanOriginalAccess;
      delete window.zanOriginalAccess; delete window.zanEnable; delete window.zanReleaseDiscovery;
    }
  }, pluginID);
  expect(await page.evaluate(id => Object.keys(window.app.commands.commands).filter(key => key.startsWith(`${id}:`)).length, pluginID)).toBe(0);
  checks.push('A blocked fixture profile check does not delay command registration; disabling the plugin unregisters commands and prevents pending discovery from changing unloaded state.');
  await page.evaluate(id => window.app.plugins.enablePlugin(id), pluginID);
  for (const kind of ['references', 'comments', 'attachments', 'annotations', 'tags']) {
    await page.evaluate(async ({ id, kind }) => { await window.app.plugins.plugins[id].openWorkbench({}, 'tab', kind); }, { id: pluginID, kind });
    await expect(page.locator('.zan-workbench:visible .zan-workbench-status')).toBeVisible();
  }
  const layout = await page.evaluate(() => window.app.workspace.getLayout());
  await page.evaluate(async ({ id, layout }) => {
    await window.app.plugins.disablePlugin(id);
    await window.app.plugins.enablePlugin(id);
    await window.app.workspace.changeLayout(layout);
  }, { id: pluginID, layout });
  for (const type of ['zotero-atomic-notecraft-reference-workbench', 'zotero-atomic-notecraft-comment-workbench', 'zotero-atomic-notecraft-attachment-workbench', 'zotero-atomic-notecraft-annotation-workbench', 'zotero-atomic-notecraft-tags-workbench']) {
    await page.evaluate(async type => {
      const leaf = window.app.workspace.getLeavesOfType(type)[0];
      if (!leaf) throw new Error(`Missing restored view: ${type}`);
      await window.app.workspace.revealLeaf(leaf);
    }, type);
    await expect(page.locator('.zan-workbench:visible .zan-workbench-status')).toBeVisible();
  }
  await page.screenshot({ path: join(artifacts, 'restored-workbenches.png') });
  checks.push('All five workbenches open, survive disable/re-enable and workspace restoration, and render when each restored tab is revealed.');
}
