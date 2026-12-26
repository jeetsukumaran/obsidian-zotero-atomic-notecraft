import { expect } from '@playwright/test';
import { join } from 'node:path';
import { writeFile } from 'node:fs/promises';

export async function verifyReferenceTitles({ page, pluginID, artifacts, checks, records, mutations }) {
  const workbench = page.locator('.zan-workbench:visible').last();
  const modal = page.locator('.modal:visible').last();
  const menu = label => page.locator('.menu-item').filter({ has: page.getByText(label, { exact: true }) });
  const idle = () => page.waitForFunction(() => window.__referenceSmokeLeaf.view.rowActionsAvailable());
  const action = async label => {
    await idle();
    await workbench.getByRole('button', { name: 'Actions…', exact: true }).click();
    await menu('Zotero').hover();
    await menu(label).click();
  };
  const targetKeys = ['PARENT01', 'NOANNOT1'];
  const targetIDs = targetKeys.map(key => `user-12345:${key}`);
  const originalState = await page.evaluate(() => window.__referenceSmokeLeaf.view.getState());
  const originalMetadata = records.filter(record => targetKeys.includes(record.key)).map(record => {
    const { title, ...metadata } = record.data; return { key: record.key, metadata: structuredClone(metadata) };
  });
  const extraKeys = Array.from({ length: 40 }, (_, index) => `FILL${String(index).padStart(4, '0')}`);
  for (const key of [...extraKeys, 'OUTSIDE1']) records.push({ key, version: 1, library: records[0].library,
    data: { itemType: 'book', title: `Reference ${key}`, tags: [], collections: [] } });
  await page.evaluate(async ({ pluginID, pool }) => {
    const view = window.__referenceSmokeLeaf.view;
    await window.app.plugins.plugins[pluginID].session.refresh();
    await view.setState({ ...view.getState(), pool, text: 'e', actionTarget: 'mouse-selected' }, {});
  }, { pluginID, pool: [...targetIDs, ...extraKeys.map(key => `user-12345:${key}`)] });
  await idle();
  const order = await page.evaluate(async ids => {
    const view = window.__referenceSmokeLeaf.view;
    view.table.setSort('c0', 'desc'); view.table.getColumn('c3').setWidth(700);
    view.table.deselectRow(); view.table.selectRow(ids);
    view.flags.flag([ids[0]], true); view.flagsChanged();
    await view.showPreview(ids[0]);
    view.preview.querySelector('details').open = true; view.preview.scrollTop = 100;
    await view.table.scrollToRow('user-12345:FILL0020', 'top', false);
    view.grid.querySelector('.tabulator-tableholder').scrollLeft = 130;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    window.__titleTable = view.table;
    window.__titleState = view.getState();
    const holder = view.grid.querySelector('.tabulator-tableholder');
    window.__titleScroll = { top: holder.scrollTop, left: holder.scrollLeft, preview: view.preview.scrollTop,
      firstRow: view.table.getRows('visible')[0].getIndex(),
      rowOffset: view.table.getRows('visible')[0].getElement().getBoundingClientRect().top - holder.getBoundingClientRect().top };
    return view.table.getRows('active').map(row => row.getIndex()).filter(id => ids.includes(id)).map(id => id.split(':')[1]);
  }, targetIDs);
  const scrollChecks = [];
  const retained = async () => {
    await idle();
    const state = await page.evaluate(() => {
      const view = window.__referenceSmokeLeaf.view, holder = view.grid.querySelector('.tabulator-tableholder');
      return { sameTable: view.table === window.__titleTable, state: view.getState(), originalState: window.__titleState,
        selected: [...view.mouseSelected].sort(), focused: view.focused, sort: view.table.getSorters().map(({ field, dir }) => ({ field, dir })),
        width: view.table.getColumn('c3').getWidth(), top: holder.scrollTop, left: holder.scrollLeft, scroll: window.__titleScroll,
        previewOpen: view.preview.querySelector('details').open, previewScroll: view.preview.scrollTop,
        firstRow: view.table.getRows('visible')[0].getIndex(),
        rowOffset: view.table.getRows('visible')[0].getElement().getBoundingClientRect().top - holder.getBoundingClientRect().top,
        activeLeaf: window.app.workspace.getMostRecentLeaf() === window.__referenceSmokeLeaf };
    });
    expect(state.sameTable).toBe(true); expect(state.activeLeaf).toBe(true);
    expect(state.state).toEqual(state.originalState);
    expect(state.selected).toEqual([...targetIDs].sort()); expect(state.focused).toBe(targetIDs[0]);
    expect(state.sort).toEqual([{ field: 'c0', dir: 'desc' }]); expect(state.width).toBe(700);
    expect(state.scroll.top).toBeGreaterThan(0); expect(state.scroll.left).toBeGreaterThan(0);
    expect(state.firstRow).toBe(state.scroll.firstRow);
    expect(Math.abs(state.rowOffset - state.scroll.rowOffset)).toBeLessThanOrEqual(1);
    expect(Math.abs(state.left - state.scroll.left)).toBeLessThanOrEqual(1);
    expect(state.previewOpen).toBe(true); expect(state.previewScroll).toBe(state.scroll.preview);
    scrollChecks.push({ before: state.scroll, after: { firstRow: state.firstRow, rowOffset: state.rowOffset, top: state.top, left: state.left, preview: state.previewScroll } });
  };

  await workbench.screenshot({ path: join(artifacts, 'reference-title-before.png') });
  await workbench.getByRole('button', { name: 'Actions…', exact: true }).click();
  await menu('Zotero').hover(); await expect(menu('Edit title…')).toBeVisible();
  expect(await menu('Edit title…').evaluate(element => [...element.parentElement.querySelectorAll('.menu-item')].map(item => item.textContent.trim())))
    .toEqual(['Edit title…', 'Set title casing: sentence case']);
  const section = await menu('Edit title…').evaluate(element => [...element.closest('.menu').querySelectorAll('.menu-item')].map(item => item.textContent.trim()));
  const editIndex = section.indexOf('Edit title…');
  expect(section.slice(editIndex - 1, editIndex + 3)).toEqual([
    'Edit tags…', 'Edit title…', 'Set title casing: sentence case', 'Open annotations in Zotero',
  ]);
  await page.screenshot({ path: join(artifacts, 'reference-title-menu.png') });
  await menu('Edit title…').click();
  await expect(modal).toContainText('Reference 1 of 2');
  await expect(modal.getByLabel('Title', { exact: true })).toHaveValue(records.find(record => record.key === order[0]).data.title);
  const beforeCancel = mutations.length;
  await modal.getByLabel('Title', { exact: true }).fill('Discarded edit');
  await modal.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.locator('.zan-modal:visible')).toHaveCount(0); expect(mutations).toHaveLength(beforeCancel);
  await retained();

  const titles = { PARENT01: 'The Updated DNA Study', NOANNOT1: 'Lewis Updated RNA Study' };
  await action('Edit title…');
  for (const [index, key] of order.entries()) {
    await expect(modal).toContainText(`Reference ${index + 1} of 2`);
    await expect(modal.getByLabel('Title', { exact: true })).toHaveValue(records.find(record => record.key === key).data.title);
    await modal.getByLabel('Title', { exact: true }).fill('   ');
    await expect(modal.getByRole('button', { name: 'Update', exact: true })).toBeDisabled();
    await modal.getByLabel('Title', { exact: true }).fill(titles[key]);
    if (!index) await page.screenshot({ path: join(artifacts, 'reference-title-editor.png') });
    await modal.getByRole('button', { name: 'Update', exact: true }).click();
    await expect.poll(() => records.find(record => record.key === key).data.title).toBe(titles[key]);
    if (index === 0) await expect(modal).toContainText('Reference 2 of 2');
    else await expect(page.locator('.zan-modal:visible')).toHaveCount(0);
    await retained();
  }
  expect(mutations.slice(beforeCancel).map(({ key, body }) => ({ key, title: JSON.parse(body).title }))).toEqual(order.map(key => ({ key, title: titles[key] })));
  await expect(workbench.locator('.zan-workbench-preview h3')).toHaveText(titles.PARENT01);
  checks.push('Title menu placement, prefilled sequential editors, empty-title validation, cancellation without writes, and one-reference-at-a-time updates pass in Obsidian.');

  const beforeCasing = mutations.length;
  await action('Set title casing: sentence case');
  await expect.poll(() => mutations.length).toBe(beforeCasing + 2); await retained();
  expect(records.find(record => record.key === 'PARENT01').data.title).toBe('The updated DNA study');
  expect(records.find(record => record.key === 'NOANNOT1').data.title).toBe('Lewis updated RNA study');
  expect(mutations.slice(beforeCasing).map(mutation => mutation.key)).toEqual(order);
  await expect(workbench.locator('.zan-workbench-preview h3')).toHaveText('The updated DNA study');
  expect(await page.evaluate(ids => ids.map(id => window.__referenceSmokeLeaf.view.table.getRow(id).getData().c3), targetIDs))
    .toEqual(['The updated DNA study', 'Lewis updated RNA study']);
  for (const { key, metadata } of originalMetadata) {
    const { title, ...current } = records.find(record => record.key === key).data; expect(current).toEqual(metadata);
  }
  expect(records.find(record => record.key === 'OUTSIDE1').data.title).toBe('Reference OUTSIDE1');
  await workbench.screenshot({ path: join(artifacts, 'reference-title-refresh.png') });
  checks.push('Bulk sentence case updates both selected references only; refreshed rows and preview retain the same tab, table, filter, pool, flags, selection, sort, column width, and both scroll positions.');

  // Cancel the second prompt after saving the first; the second reference stays unchanged.
  await action('Edit title…');
  await modal.getByLabel('Title', { exact: true }).fill('One More Title');
  await modal.getByRole('button', { name: 'Update', exact: true }).click();
  await expect(modal).toContainText('Reference 2 of 2');
  const beforeSecondCancel = mutations.length;
  await page.keyboard.press('Escape');
  await expect(page.locator('.zan-modal:visible')).toHaveCount(0);
  expect(mutations).toHaveLength(beforeSecondCancel);
  expect(records.find(record => record.key === order[1]).data.title).toBe(order[1] === 'PARENT01' ? 'The updated DNA study' : 'Lewis updated RNA study');
  await retained();
  checks.push('Escape on the second editor keeps the first saved title and stops the remaining prompts without another write.');
  await writeFile(join(artifacts, 'reference-title-scroll.json'), JSON.stringify(scrollChecks, null, 2));

  for (let index = records.length - 1; index >= 0; index--) if (extraKeys.includes(records[index].key) || records[index].key === 'OUTSIDE1') records.splice(index, 1);
  await page.evaluate(async ({ pluginID, state }) => {
    const view = window.__referenceSmokeLeaf.view;
    await window.app.plugins.plugins[pluginID].session.refresh(); await view.setState(state, {});
  }, { pluginID, state: originalState });
  await idle();
}
