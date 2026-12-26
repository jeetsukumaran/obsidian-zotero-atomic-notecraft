import { expect } from '@playwright/test';
import { join } from 'node:path';

/** Real controls, workers, saved view state, and geometry in an isolated Obsidian vault. */
export async function verifyWorkbenchScope({ page, context, pluginID, artifacts, checks, records }) {
  const library = records[0].library;
  const concept = 'Concept > Population biology';
  for (const key of ['PARENT01', 'ANNOT001', 'ATTACH01']) records.find(item => item.key === key).data.tags = [{ tag: concept }];
  records.find(item => item.key === 'ANNOT001').data.tags.push({ tag: 'theory' }, { tag: '__proto__' }, { tag: '<b>literal</b>' });
  records.push(
    { key: 'COMMENT1', version: 1, library, data: { itemType: 'note', parentItem: 'PARENT01', note: '<p>Research question</p>', tags: [{ tag: concept }, { tag: 'review-note' }] } },
    { key: 'COMMENT2', version: 1, library, data: { itemType: 'note', parentItem: 'PARENT01', note: '<p>Hypothesis</p>', tags: [] } },
    { key: 'GROUPREF', version: 1, library: { type: 'group', id: 9876, name: 'Research group' }, data: { itemType: 'book', title: 'Group reference', tags: [{ tag: 'group-only' }], collections: [] } },
    { key: 'GROUPATT', version: 1, library: { type: 'group', id: 9876, name: 'Research group' }, data: { itemType: 'attachment', parentItem: 'GROUPREF', title: 'Group PDF', tags: [] } },
    { key: 'GROUPANN', version: 1, library: { type: 'group', id: 9876, name: 'Research group' }, data: { itemType: 'annotation', parentItem: 'GROUPATT', annotationType: 'highlight', annotationText: 'Group highlight', annotationComment: '', tags: [{ tag: 'group-annotation' }] } },
    { key: 'GROUPCOM', version: 1, library: { type: 'group', id: 9876, name: 'Research group' }, data: { itemType: 'note', parentItem: 'GROUPREF', note: '<p>Group note</p>', tags: [] } },
  );
  const condition = async (root, name, value) => {
    const button = root.getByLabel(`Condition for ${name}`, { exact: true });
    for (let count = 0; count < 4 && await button.getAttribute('data-condition') !== value; count++) await button.click();
    await expect(button).toHaveAttribute('data-condition', value);
  };
  const execute = command => page.evaluate(command => window.app.commands.executeCommandById(command), `${pluginID}:${command}`);
  await page.setViewportSize({ width: 1500, height: 1150 });
  const counts = { references: 3, annotations: 3, comments: 3, attachments: 2 };
  const familyCounts = { references: 1, annotations: 2, comments: 2, attachments: 1 };
  const theoryCounts = { references: 1, annotations: 1, comments: 0, attachments: 0 };
  for (const kind of ['references', 'annotations', 'comments', 'attachments']) {
    await execute(`open-${kind}-workbench`);
    const view = page.locator('.zan-workbench:visible').last();
    const sidebar = view.getByRole('navigation', { name: 'Zotero scope filters' });
    const section = title => sidebar.locator('details').filter({ has: page.locator(':scope > summary').getByText(title, { exact: true }) });
    const sources = section('Tag sources'), scope = section('Filter scope');
    const count = async expected => {
      await expect(view.locator('.zan-workbench-status')).toContainText(`${expected} filtered`);
      await expect.poll(() => page.evaluate(() => window.app.workspace.getMostRecentLeaf().view.rowActionsAvailable())).toBe(true);
    };
    await count(counts[kind]);
    await expect(view.getByRole('button', { name: 'Refresh', exact: true })).toBeVisible();
    await view.getByLabel('Search mode', { exact: true }).selectOption('filters');
    for (const text of ['Concept >', '"Concept >"']) {
      await view.getByLabel('Search Zotero', { exact: true }).fill(text); await count(1);
    }
    await view.getByLabel('Search Zotero', { exact: true }).fill(''); await count(counts[kind]);
    await expect(sidebar.locator('.zan-tag-name').getByText('<b>literal</b>', { exact: true })).toHaveCount(1);
    await expect(sidebar.locator('.zan-tag-name b')).toHaveCount(0);
    await sidebar.getByLabel('Find tags', { exact: true }).fill('cncpt > ppl');
    await expect(sidebar.locator('.zan-tag-name')).toHaveText([concept]);
    await sidebar.getByLabel('Find tags', { exact: true }).fill('/^theory$/');
    await expect(sidebar.locator('.zan-tag-name')).toHaveText(['theory']);
    await condition(sidebar, 'theory', 'include'); await count(theoryCounts[kind]);
    await scope.getByRole('checkbox', { name: 'Annotations', exact: true }).uncheck(); await count(0);
    await scope.getByRole('checkbox', { name: 'Annotations', exact: true }).check(); await count(theoryCounts[kind]);
    await sources.getByRole('checkbox', { name: 'Annotations', exact: true }).uncheck(); await count(theoryCounts[kind]);
    await expect(sidebar.getByLabel('Condition for theory', { exact: true })).toHaveAttribute('data-condition', 'include');
    await sources.getByRole('checkbox', { name: 'Annotations', exact: true }).check();
    await sidebar.getByLabel('Find tags', { exact: true }).fill('');
    await condition(sidebar, 'review-note', 'exclude'); await count(0);
    await condition(sidebar, 'review-note', 'neutral'); await count(theoryCounts[kind]);
    await condition(sidebar, 'theory', 'neutral'); await count(counts[kind]);
    await condition(sidebar, 'theory', 'require'); await count(theoryCounts[kind]);
    await condition(sidebar, 'review-note', 'require'); await count(kind === 'references' ? 1 : 0);
    await scope.getByRole('checkbox', { name: 'Child notes', exact: true }).uncheck(); await count(0);
    await scope.getByRole('checkbox', { name: 'Child notes', exact: true }).check(); await count(kind === 'references' ? 1 : 0);
    await condition(sidebar, 'group-only', 'require'); await count(0);
    await condition(sidebar, 'group-only', 'neutral'); await count(kind === 'references' ? 1 : 0);
    await condition(sidebar, '__proto__', 'include'); await count(kind === 'references' ? 1 : 0);
    await sidebar.getByRole('button', { name: 'Clear tag conditions', exact: true }).click(); await count(counts[kind]);
    await expect(sidebar.getByRole('checkbox', { name: 'All libraries', exact: true })).toHaveCount(0);
    await sidebar.getByRole('checkbox', { name: 'My library', exact: true }).uncheck();
    await sidebar.getByRole('checkbox', { name: /Multihierarchical/ }).uncheck(); await count(0);
    await sidebar.getByRole('checkbox', { name: 'My library', exact: true }).check();
    await count(counts[kind] - 1);
    await sidebar.getByRole('button', { name: 'Ecology', exact: true }).click(); await count(familyCounts[kind]);
    await sidebar.getByRole('checkbox', { name: 'Include subcollections', exact: true }).uncheck(); await count(0);
    await sidebar.getByRole('checkbox', { name: 'Include subcollections', exact: true }).check(); await count(familyCounts[kind]);
    await sidebar.getByRole('button', { name: 'All collections', exact: true }).click(); await count(counts[kind] - 1);
    await sidebar.getByRole('checkbox', { name: /Multihierarchical/ }).check(); await count(counts[kind]);
    await condition(sidebar, 'theory', 'require'); await count(theoryCounts[kind]);
    await view.getByLabel('Search mode', { exact: true }).selectOption('text'); await count(theoryCounts[kind]);
    await view.getByLabel('Search mode', { exact: true }).selectOption('filters');
    await page.evaluate(async () => {
      const leaf = window.app.workspace.getMostRecentLeaf();
      await leaf.setViewState({ type: leaf.view.getViewType(), state: JSON.parse(JSON.stringify(leaf.view.getState())) });
    });
    await count(theoryCounts[kind]);
    await expect(sidebar.getByLabel('Condition for theory', { exact: true })).toHaveAttribute('data-condition', 'require');
    await view.getByRole('button', { name: 'Refresh', exact: true }).click(); await count(theoryCounts[kind]);
    await sidebar.getByRole('button', { name: 'Clear tag conditions', exact: true }).click(); await count(counts[kind]);
    await sidebar.getByLabel('Find tags', { exact: true }).fill('/[/');
    await expect(sidebar.locator('.zan-sidebar-hint.is-error')).toBeVisible(); await count(counts[kind]);
    await sidebar.getByLabel('Find tags', { exact: true }).fill('');
    await expect(sidebar.locator('.zan-tag-name')).toHaveCount(7);
    await expect(sidebar.locator('.zan-sidebar-hint.is-error')).toHaveCount(0);
    await expect(sidebar.locator('select, input[type=radio]')).toHaveCount(0);
    await expect.poll(() => sidebar.locator('.zan-tag-condition').evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect().width))).toEqual(Array(7).fill(16));
    const fonts = await sidebar.locator('.zan-tag-name, .zan-sidebar-option span, .zan-sidebar-section > summary, .zan-collection-option').evaluateAll(elements => [...new Set(elements.map(element => getComputedStyle(element).fontSize))]);
    expect(fonts).toHaveLength(1);
    const find = sidebar.getByLabel('Find collections', { exact: true });
    for (const search of ['NESTED', '/^Nested/']) {
      await find.fill(search);
      await expect(sidebar.locator('.zan-collection-option')).toHaveText(['All collections', 'Ecology', 'Island biogeography', 'Nested collection']);
      await expect(sidebar.getByRole('button', { name: 'Nested collection', exact: true })).toBeVisible();
    }
    await find.fill('/[/'); await expect(sidebar.locator('.zan-sidebar-hint.is-error')).toBeVisible(); await count(counts[kind]);
    await find.fill('Island');
    await expect(sidebar.locator('.zan-collection-option')).toHaveText(['All collections', 'Ecology', 'Island biogeography']);
    await sidebar.getByRole('button', { name: 'Island biogeography', exact: true }).click(); await count(familyCounts[kind]);
    await find.fill('no-such-collection');
    await expect(sidebar.getByRole('button', { name: 'Island biogeography', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await find.fill(''); await sidebar.getByRole('button', { name: 'All collections', exact: true }).click(); await count(counts[kind]);
    await section('Collections').locator(':scope > summary').click();
    await page.screenshot({ path: join(artifacts, `scope-${kind}.png`) });
    await section('Collections').locator(':scope > summary').click();
    checks.push(`${kind}: bare tags, fuzzy/regex tag search, independent sources/scope, include/require/exclude, Reference family matches and individual item checks, multi-library selection, collection text/regex search and ancestors, descendants, uniform typography, compact controls, both search modes, refresh, and saved state.`);
  }
  const view = page.locator('.zan-workbench:visible').last();
  const sidebar = view.getByRole('navigation', { name: 'Zotero scope filters' });
  await view.getByRole('button', { name: 'Expand all libraries and collections', exact: true }).click();
  const indentation = await sidebar.evaluate(element => ['Ecology', 'Island biogeography', 'Nested collection'].map(name =>
    [...element.querySelectorAll('.zan-collection-option')].find(label => label.textContent === name)?.getBoundingClientRect().x));
  expect(indentation.every(value => Number.isFinite(value))).toBe(true);
  expect(indentation[1] - indentation[0]).toBeCloseTo(indentation[2] - indentation[1], 1);
  expect(indentation[1] - indentation[0]).toBeGreaterThan(10);
  await page.screenshot({ path: join(artifacts, 'scope-tree.png') });
  const divider = view.getByRole('separator', { name: 'Resize filters pane' }); await divider.focus(); await page.keyboard.press('Home');
  await page.setViewportSize({ width: 900, height: 1000 });
  await expect.poll(() => sidebar.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  await page.screenshot({ path: join(artifacts, 'scope-narrow.png') });
  const manualWidth = await sidebar.evaluate(element => element.getBoundingClientRect().width);
  records.find(item => item.key === 'ANNOT001').data.tags.push({ tag: 'Refreshed tag with a very long name that must wrap when the sidebar is narrowed manually' });
  await execute('refresh-workbenches');
  await expect(view.locator('.zan-workbench-status')).toContainText('2 filtered');
  await expect(page.locator('.zan-workbench .zan-tag-name').filter({ hasText: /^Refreshed tag with a very long name/ })).toHaveCount(4);
  await expect.poll(() => sidebar.evaluate(element => element.getBoundingClientRect().width)).toBe(manualWidth);
  checks.push('Collection depth increments are uniform; sidebar fits its minimum width in a narrow view; command-palette refresh updates shared data.');

  const opened = context.waitForEvent('page'); await execute('open-annotations-workbench-window');
  const popout = await opened; const detached = popout.locator('.zan-workbench');
  await popout.setViewportSize({ width: 1050, height: 1050 });
  await expect(detached.locator('.zan-workbench-status')).toContainText('3 filtered');
  const pane = detached.getByRole('navigation', { name: 'Zotero scope filters' });
  await expect.poll(() => pane.evaluate(element => element.getBoundingClientRect().width)).toBe(320);
  await popout.evaluate(id => { window.app.plugins.plugins[id].settings.maximumDefaultSidebarWidth = 260; }, pluginID);
  await detached.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect.poll(() => pane.evaluate(element => element.getBoundingClientRect().width)).toBe(260);
  const resize = detached.getByRole('separator', { name: 'Resize filters pane' });
  await resize.focus(); await popout.keyboard.press('Home');
  await expect.poll(() => pane.evaluate(element => element.getBoundingClientRect().width)).toBe(180);
  await popout.keyboard.press('Enter');
  await expect.poll(() => pane.evaluate(element => element.getBoundingClientRect().width)).toBe(260);
  await condition(detached, 'theory', 'include');
  await expect(detached.locator('.zan-workbench-status')).toContainText('1 filtered');
  await detached.getByLabel('Find tags', { exact: true }).fill('/^Concept/');
  await expect(detached.locator('.zan-tag-name')).toHaveText(['theory', concept]);
  await detached.locator('.zan-sidebar-section').filter({ has: popout.locator(':scope > summary').getByText('Collections', { exact: true }) }).locator(':scope > summary').click();
  await detached.getByLabel('Condition for theory', { exact: true }).scrollIntoViewIfNeeded();
  await expect(detached.getByLabel('Condition for theory', { exact: true })).toBeInViewport();
  const alignment = await detached.locator('.zan-sidebar-tag-row').evaluateAll(rows => rows.map(row => ({
    width: row.querySelector('.zan-tag-condition').getBoundingClientRect().width, x: row.querySelector('.zan-tag-name').getBoundingClientRect().x,
  })));
  expect(alignment.every(row => Math.abs(row.width - 16) < 1 && row.x === alignment[0].x)).toBe(true);
  await popout.screenshot({ path: join(artifacts, 'scope-popout.png') });
  await detached.getByLabel('Find tags', { exact: true }).fill('');
  await condition(detached, 'group-only', 'exclude');
  const reverse = detached.getByLabel('Condition for group-only', { exact: true });
  await reverse.click({ modifiers: ['Shift'] }); await expect(reverse).toHaveAttribute('data-condition', 'require');
  await reverse.press('Delete'); await expect(reverse).toHaveAttribute('data-condition', 'neutral');
  await expect(reverse.locator('svg')).toHaveCount(0);
  await reverse.focus(); await popout.keyboard.press('Space'); await expect(reverse).toHaveAttribute('data-condition', 'include');
  await popout.keyboard.press('Enter'); await expect(reverse).toHaveAttribute('data-condition', 'require');
  await popout.keyboard.press('Enter'); await expect(reverse).toHaveAttribute('data-condition', 'exclude');
  await condition(detached, concept, 'require');
  await expect(detached.locator('.zan-workbench-status')).toContainText('1 filtered');
  for (const theme of ['theme-dark', 'theme-light']) {
    await popout.evaluate(theme => { document.body.classList.remove('theme-dark', 'theme-light'); document.body.classList.add(theme); }, theme);
    for (const name of ['theory', concept, 'group-only']) {
      const button = detached.getByLabel(`Condition for ${name}`, { exact: true });
      await button.hover();
      const colors = await button.evaluate(element => {
        const style = getComputedStyle(element), symbol = element.querySelector('svg');
        const rgb = color => color.match(/[\d.]+/g).map(Number);
        const luminance = color => rgb(color).slice(0, 3).map(channel => {
          const value = channel / 255; return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
        }).reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
        const foreground = luminance(style.color), background = luminance(style.backgroundColor);
        return { foreground: style.color, stroke: getComputedStyle(symbol).stroke, background: style.backgroundColor,
          textBackground: getComputedStyle(element.closest('.zan-sidebar-tag-row')).backgroundColor,
          contrast: (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05), alpha: rgb(style.backgroundColor)[3] ?? 1 };
      });
      expect(colors.foreground).toBe(name === 'theory' ? 'rgb(41, 35, 12)' : 'rgb(255, 255, 255)');
      expect(colors.stroke).toBe(colors.foreground);
      if (name === 'theory') expect(colors.background).toBe('rgb(233, 189, 50)');
      if (name === concept) expect(colors.background).toBe('rgb(22, 112, 68)');
      expect(colors.alpha).toBe(1); expect(colors.contrast).toBeGreaterThan(4.5);
      expect(colors.background).not.toBe(colors.textBackground);
    }
    const blank = detached.getByLabel('Condition for __proto__', { exact: true });
    await expect(blank.locator('svg')).toHaveCount(0);
    expect(await blank.evaluate(element => getComputedStyle(element).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)');
    await popout.mouse.move(900, 100);
    await popout.screenshot({ path: join(artifacts, `scope-conditions-${theme}.png`) });
    await pane.screenshot({ path: join(artifacts, `sidebar-${theme}.png`) });
  }
  await resize.focus(); await popout.keyboard.press('Home');
  await popout.screenshot({ path: join(artifacts, 'scope-tags-wrapped.png') });
  await page.evaluate(() => {
    for (const leaf of window.app.workspace.getLeavesOfType('zotero-atomic-notecraft-annotation-workbench')) if (leaf.view.containerEl.ownerDocument !== document) leaf.detach();
  });
  if (!popout.isClosed()) await popout.close();
  checks.push('Native popouts support capped automatic width, manual resizing, keyboard condition cycling, compact blank/green/yellow/red indicators with measured contrast, and wrapped text in both themes.');
}
