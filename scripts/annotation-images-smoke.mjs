import { expect } from '@playwright/test';
import { readFile, writeFile, access, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export async function verifyAnnotationImages({ page, context, pluginID, data, artifacts, checks, png }) {
  const source = join(data, 'cache/library/ANNOT002.png');
  const base64 = await page.evaluate(() => {
    const canvas = document.createElement('canvas'); canvas.width = 640; canvas.height = 360;
    const drawing = canvas.getContext('2d');
    drawing.fillStyle = '#e9f2f1'; drawing.fillRect(0, 0, 640, 360);
    drawing.fillStyle = '#183e46'; drawing.font = '28px sans-serif'; drawing.fillText('Annotation image', 40, 60);
    drawing.font = '18px sans-serif'; drawing.fillText('640 × 360 · original PNG', 40, 95);
    drawing.fillStyle = '#287c8e'; drawing.fillRect(40, 140, 150, 170);
    drawing.fillStyle = '#cf8253'; drawing.fillRect(220, 200, 150, 110);
    drawing.fillStyle = '#74a68e'; drawing.fillRect(400, 115, 150, 195);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  const imageBytes = Buffer.from(base64, 'base64');
  await writeFile(source, imageBytes);
  await page.evaluate(id => window.app.commands.executeCommandById(`${id}:open-annotations-workbench`), pluginID);
  await expect(page.locator('.zan-workbench-status')).toContainText('2 filtered');
  const thumbnail = page.locator('.zan-image-thumbnail img').first();
  const imageRow = target => target.locator('.tabulator-row:not(.tabulator-group)').filter({ has: target.locator('.zan-image-thumbnail img') });
  const previewImage = target => target.locator('.zan-workbench-preview img');
  const openViewer = async action => {
    const [viewer] = await Promise.all([context.waitForEvent('page', { timeout: 5000 }), action()]);
    await viewer.setViewportSize({ width: 1000, height: 760 });
    await expect(viewer.locator('img')).toBeVisible();
    await expect.poll(() => viewer.locator('img').evaluate(img => [img.naturalWidth, img.naturalHeight])).toEqual([640, 360]);
    expect((await viewer.locator('img').boundingBox()).width).toBe(640);
    expect(await viewer.evaluate(() => typeof require)).toBe('undefined');
    return viewer;
  };
  const menuAction = async (target, title) => {
    await previewImage(target).click({ button: 'right' });
    await expect(target.locator('.menu-item-title')).toHaveText(['Open image in new window', 'Copy image to clipboard', 'Save image…', 'Open image in system app']);
    await target.locator('.menu-item').filter({ has: target.getByText(title, { exact: true }) }).click();
  };
  await expect(thumbnail).toHaveAttribute('role', 'button');
  const viewer = await openViewer(() => thumbnail.click());
  await expect(page.locator('.zan-workbench-status')).toContainText('0 mouse selected');
  await viewer.screenshot({ path: join(artifacts, 'annotation-image-window.png') });
  await viewer.close();
  const doubleClickViewer = await openViewer(() => thumbnail.dblclick());
  expect(context.pages()).toHaveLength(2);
  await expect(page.locator('.modal')).toHaveCount(0);
  await doubleClickViewer.close();
  await imageRow(page).locator('.tabulator-cell[tabulator-field=c0]').click();
  await expect(previewImage(page)).toBeVisible();
  await (await openViewer(() => previewImage(page).click())).close();
  await (await openViewer(() => previewImage(page).press('Enter'))).close();
  await (await openViewer(() => thumbnail.press('Space'))).close();
  await previewImage(page).click({ button: 'right' });
  await page.screenshot({ path: join(artifacts, 'annotation-image-menu.png') });
  await page.keyboard.press('Escape');
  await (await openViewer(() => menuAction(page, 'Open image in new window'))).close();
  checks.push('Thumbnail and preview clicks, Enter/Space, and the preview menu open full-resolution images in separate windows; double-click opens once without running row actions.');

  await menuAction(page, 'Copy image to clipboard');
  await expect.poll(() => page.evaluate(async src => {
    const item = (await navigator.clipboard.read()).find(item => item.types.includes('image/png'));
    if (!item) return false;
    const bytes = Buffer.from(await (await item.getType('image/png')).arrayBuffer());
    const { nativeImage } = require('@electron/remote');
    return nativeImage.createFromBuffer(bytes).toBitmap().equals(nativeImage.createFromDataURL(`data:image/png;base64,${src}`).toBitmap());
  }, base64)).toBe(true);
  const destination = join(artifacts, 'saved-annotation');
  await page.evaluate(path => {
    const remote = require('@electron/remote'); window.__imageSaveDialog = remote.dialog.showSaveDialog;
    window.__imageSaveOptions = [];
    remote.dialog.showSaveDialog = async options => { window.__imageSaveOptions.push(options); return { canceled: false, filePath: path }; };
  }, destination);
  try {
    await menuAction(page, 'Save image…');
    await expect.poll(() => readFile(`${destination}.png`).then(bytes => bytes.equals(imageBytes)).catch(() => false)).toBe(true);
    const options = await page.evaluate(() => window.__imageSaveOptions[0]);
    expect(options.defaultPath).toBe('annotation-ANNOT002.png');
    expect(options.filters).toEqual([{ name: 'PNG image', extensions: ['png'] }]);
    await writeFile(`${destination}.png`, 'existing file');
    await menuAction(page, 'Save image…');
    await expect(page.locator('.notice').filter({ hasText: 'Destination already exists' })).toBeVisible();
    expect(await readFile(`${destination}.png`, 'utf8')).toBe('existing file');
    await page.evaluate(path => { require('@electron/remote').dialog.showSaveDialog = async () => ({ canceled: true, filePath: path }); }, join(artifacts, 'canceled.png'));
    await menuAction(page, 'Save image…');
    await expect(access(join(artifacts, 'canceled.png'))).rejects.toThrow();
    await writeFile(`${destination}.png`, imageBytes);
  } finally { await page.evaluate(() => { require('@electron/remote').dialog.showSaveDialog = window.__imageSaveDialog; }); }
  checks.push('Copy places original pixels on the system clipboard. Save writes the original PNG, supplies a PNG filename/filter, honors cancellation, and leaves existing files intact.');

  let systemPath;
  await page.evaluate(() => {
    const shell = require('electron').shell; window.__imageOpenPath = shell.openPath; window.__imageSystemPaths = [];
    shell.openPath = async path => { window.__imageSystemPaths.push(path); return ''; };
  });
  try {
    await menuAction(page, 'Open image in system app');
    await expect.poll(() => page.evaluate(() => window.__imageSystemPaths.length)).toBe(1);
    systemPath = await page.evaluate(() => window.__imageSystemPaths[0]);
    expect(await readFile(systemPath)).toEqual(imageBytes); expect(systemPath).not.toBe(source);
    await page.evaluate(() => { require('electron').shell.openPath = async path => { window.__imageSystemPaths.push(path); return 'No image application is available.'; }; });
    await menuAction(page, 'Open image in system app');
    await expect(page.locator('.notice').filter({ hasText: 'No image application is available.' })).toBeVisible();
    const failedPath = await page.evaluate(() => window.__imageSystemPaths[1]);
    await expect.poll(() => access(dirname(failedPath)).then(() => true).catch(() => false)).toBe(false);
  } finally { await page.evaluate(() => { require('electron').shell.openPath = window.__imageOpenPath; }); }
  expect(await readFile(source)).toEqual(imageBytes);
  checks.push('The system-app action passes a temporary PNG to Electron and reports launch errors while removing failed copies. Zotero’s cache is unchanged. The OS launch itself is stubbed.');

  await unlink(source);
  await (await openViewer(() => previewImage(page).click())).close();
  await page.evaluate(id => window.app.plugins.plugins[id].session.refresh(), pluginID);
  await expect(page.locator('.zan-image-thumbnail')).toContainText('Image unavailable');
  await expect(page.locator('.zan-annotation-image [role=button]')).toHaveCount(0);
  await writeFile(source, Buffer.concat([Buffer.from(png).subarray(0, 8), Buffer.from('invalid PNG')]));
  await page.evaluate(id => window.app.plugins.plugins[id].session.refresh(), pluginID);
  await expect(page.locator('.zan-image-thumbnail')).toContainText('Image unavailable');
  await expect(page.locator('.zan-annotation-image [role=button]')).toHaveCount(0);
  await writeFile(source, imageBytes);
  await page.evaluate(async id => { const plugin = window.app.plugins.plugins[id]; plugin.settings.importImages = false; await plugin.session.refresh(); }, pluginID);
  await expect(thumbnail).toHaveAttribute('role', 'button');
  checks.push('Displayed images survive source removal. Missing/corrupt images offer no actions; refresh restores actions even when image importing is disabled.');

  const [popout] = await Promise.all([context.waitForEvent('page'), page.evaluate(id => window.app.commands.executeCommandById(`${id}:open-annotations-workbench-window`), pluginID)]);
  await popout.setViewportSize({ width: 1400, height: 1000 });
  await expect(popout.locator('.zan-workbench-status')).toContainText('2 filtered');
  await popout.locator('.zan-image-thumbnail').scrollIntoViewIfNeeded();
  await expect(popout.locator('.zan-image-thumbnail img')).toHaveAttribute('role', 'button');
  await (await openViewer(() => popout.locator('.zan-image-thumbnail img').click())).close();
  await imageRow(popout).locator('.tabulator-cell[tabulator-field=c0]').click();
  await expect(previewImage(popout)).toBeVisible();
  await (await openViewer(() => previewImage(popout).click())).close();
  await menuAction(popout, 'Copy image to clipboard');
  const independentViewer = await openViewer(() => menuAction(popout, 'Open image in new window'));
  await page.evaluate(id => window.app.plugins.plugins[id].session.refresh(), pluginID);
  await popout.close();
  await expect(independentViewer.locator('img')).toBeVisible();
  expect(await readFile(systemPath)).toEqual(imageBytes);
  await page.evaluate(id => window.app.plugins.disablePlugin(id), pluginID);
  await expect.poll(() => independentViewer.isClosed()).toBe(true);
  await expect.poll(() => access(dirname(systemPath)).then(() => true).catch(() => false)).toBe(false);
  checks.push('Clicks and menus work in native Obsidian popouts. Viewers survive workbench refresh/close; plugin unload closes them and removes temporary system-app copies.');
}
