import { expect } from '@playwright/test';
import { join } from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';

export async function verifyItemWorkbenches({ page, context, pluginID, vault, artifacts, checks, records, data, mutations }) {
  const library = records[0].library;
  const attachment = records.find(record => record.key === 'ATTACH01');
  Object.assign(attachment.data, { note: '<p>Attachment memo stays here</p>', linkMode: 'imported_file', filename: 'paper.pdf' });
  records.push(
    { key: 'COMMENT1', version: 1, library, data: { itemType: 'note', parentItem: 'PARENT01', note: '<p>First <strong>research</strong> question</p>', tags: [{ tag: 'questions' }], dateAdded: '2024-01-01T00:00:00Z' } },
    { key: 'COMMENT2', version: 1, library, data: { itemType: 'note', parentItem: 'PARENT01', note: '<p>Second hypothesis</p>', tags: [], dateAdded: '2024-01-02T00:00:00Z' } },
    { key: 'URLATT01', version: 1, library, data: { itemType: 'attachment', parentItem: 'PARENT01', linkMode: 'linked_url', title: 'Website', url: 'https://example.org' } },
    { key: 'SOLOFILE', version: 1, library, data: { itemType: 'attachment', title: 'Standalone file', linkMode: 'imported_file', filename: 'missing.pdf' } },
    { key: 'SOLONOTE', version: 1, library, data: { itemType: 'note', note: '<p>Standalone note</p>' } },
  );
  await writeFile(join(data, 'paper.pdf'), 'Controlled attachment bytes');
  const open = async kind => {
    await page.evaluate(async ({ id, kind }) => {
      const plugin = window.app.plugins.plugins[id];
      await plugin.openWorkbench({}, 'tab', kind);
      window.__itemLeaf = window.app.workspace.getLeavesOfType(`${id}-${{ comments: 'comment', attachments: 'attachment', annotations: 'annotation', references: 'reference' }[kind]}-workbench`).at(-1);
    }, { id: pluginID, kind });
    await page.waitForFunction(() => window.__itemLeaf.view.rowActionsAvailable());
    return page.locator('.zan-workbench:visible').last();
  };
  let workbench = await open('comments');
  await expect(workbench.locator('.zan-workbench-status')).toContainText('2 child notes from 1 reference');
  await expect(workbench.locator('.tabulator-row')).toHaveCount(2);
  await page.evaluate(() => { window.__commentsLeaf = window.__itemLeaf; });
  await expect(workbench).not.toContainText('Attachment memo');
  const search = workbench.getByLabel('Search Zotero', { exact: true });
  await search.fill('reference:(note:research)'); await expect(workbench.locator('.tabulator-row')).toHaveCount(1);
  await search.fill(''); await expect(workbench.locator('.tabulator-row')).toHaveCount(2);
  const first = workbench.locator('.tabulator-row').filter({ hasText: 'First research question' });
  await first.locator('.tabulator-cell[tabulator-field="c0"]').click();
  await expect(workbench.locator('.zan-workbench-preview')).toContainText('First research question');
  await first.locator('.zan-flag-toggle').click();
  await expect(workbench.locator('.zan-workbench-status')).toContainText('1 flagged');
  await first.locator('.tabulator-cell[tabulator-field="c0"]').click({ button: 'right' });
  const menu = name => page.locator('.menu-item').filter({ has: page.getByText(name, { exact: true }) });
  await menu('Comment notes').hover();
  await menu('Copy comment notes to clipboard').click();
  await expect.poll(() => page.evaluate(() => require('@electron/remote').clipboard.readText())).toContain('First **research** question');
  expect(await page.evaluate(() => require('@electron/remote').clipboard.readText())).not.toContain('Second hypothesis');
  await first.locator('.tabulator-cell[tabulator-field="c0"]').dblclick();
  const modal = page.locator('.modal:visible').last();
  await expect(modal).toContainText('Create missing Comment notes');
  await modal.getByRole('button', { name: 'Create and open', exact: true }).click();
  const [firstPath, secondPath] = await page.evaluate(id => window.app.plugins.plugins[id].session.snapshot.catalog.comments.map(context => {
    const timestamp = context.comment.dateAdded.replace(/[-:T]/g, '');
    return `Sources/Notes/lovelace2024/lovelace2024--${timestamp}__${context.comment.title}.md`;
  }), pluginID);
  await expect.poll(async () => readFile(join(vault, firstPath), 'utf8').catch(() => '')).toContain('First **research** question');
  await page.waitForFunction(id => !window.app.plugins.plugins[id].session.busy, pluginID);
  await page.evaluate(() => window.app.workspace.setActiveLeaf(window.__commentsLeaf, { focus: true }));
  checks.push('Child notes are full workbenches: separate real-note membership, row-bound query filters, previews, independent flags, clipboard actions, and double-click note generation.');

  await workbench.getByLabel('Action target', { exact: true }).selectOption('all-filtered');
  await workbench.getByRole('button', { name: 'Actions…', exact: true }).click();
  await menu('Comment notes').hover(); await menu('Generate comment notes').click();
  await expect(modal).toContainText('2 child notes selected');
  await page.screenshot({ path: join(artifacts, 'comment-note-generation.png') });
  await modal.getByRole('button', { name: 'Generate', exact: true }).click();
  await expect(page.locator('.modal:visible')).toHaveCount(0);
  expect(await page.evaluate(() => window.app.vault.getMarkdownFiles().filter(file => file.path.startsWith('Sources/Notes/')).map(file => file.path).sort()))
    .toEqual([firstPath, secondPath].sort());
  await workbench.getByRole('button', { name: 'Actions…', exact: true }).click();
  await menu('Comment notes').hover(); await menu('Generate aggregate comment note').click();
  await modal.getByRole('button', { name: 'Export', exact: true }).click();
  await expect(modal).toContainText('Save note');
  await expect(modal.getByLabel('Folder', { exact: true })).toHaveValue('Sources/Compilations');
  await expect(modal.getByLabel('Filename', { exact: true })).toHaveValue('Zotero export.md');
  await page.screenshot({ path: join(artifacts, 'aggregate-comment-location.png') });
  await modal.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('.modal:visible')).toHaveCount(0);
  const aggregate = await readFile(join(vault, 'Sources/Compilations/Zotero export.md'), 'utf8');
  expect(aggregate).toContain('First **research** question'); expect(aggregate).toContain('Second hypothesis');
  checks.push('Comment generation creates the selected notes and completes directly; aggregate comments retain their separate vault save dialog.');

  workbench = await open('annotations');
  await workbench.getByRole('button', { name: 'Actions…', exact: true }).click();
  await menu('Annotation notes').hover(); await menu('Generate aggregate annotations note').click();
  await expect(modal.getByLabel('Base folder', { exact: true })).toHaveValue('Sources/Compilations');
  await page.screenshot({ path: join(artifacts, 'aggregate-annotations-location.png') });
  await modal.getByRole('button', { name: 'Generate', exact: true }).click();
  await expect(page.locator('.modal:visible')).toHaveCount(0);
  expect(await readFile(join(vault, 'Sources/Compilations/Annotations.md'), 'utf8')).toContain('Diversity depends on isolation.');
  checks.push('Both aggregate-note actions default to Sources/Compilations and save their document bodies there.');

  workbench = await open('attachments');
  await expect(workbench.locator('.zan-workbench-status')).toContainText('3 attachments from 2 references');
  await expect(workbench.locator('.tabulator-row')).toHaveCount(3);
  await page.evaluate(async ({ id, data }) => {
    const plugin = window.app.plugins.plugins[id]; window.__attachmentsLeaf = window.__itemLeaf;
    plugin.session.snapshot.source.attachmentFileURL = async item => require('node:url').pathToFileURL(require('node:path').join(data, item.data.filename)).href;
  }, { id: pluginID, data });
  const pdf = workbench.locator('.tabulator-row').filter({ hasText: 'Article PDF' });
  await pdf.locator('.tabulator-cell[tabulator-field="c0"]').click();
  await expect(workbench.locator('.zan-workbench-preview')).toContainText('Available locally');
  await expect(workbench.locator('.zan-workbench-preview')).toContainText('Attachment memo stays here');
  await pdf.locator('.tabulator-cell[tabulator-field="c0"]').click({ button: 'right' });
  await menu('Zotero').hover();
  await menu('Edit attachment title…').click();
  const editor = page.locator('.zan-settings-editor:visible').last();
  await expect(editor.getByLabel('Also rename file')).toHaveClass(/is-enabled/);
  await editor.getByLabel('Title', { exact: true }).fill('Renamed attachment');
  await editor.getByRole('button', { name: 'Review', exact: true }).click();
  const review = page.locator('.zan-review-modal:visible').last();
  await expect(review).toContainText('Renamed attachment');
  await review.getByRole('button', { name: 'Apply changes', exact: true }).click();
  await expect(review).toContainText('1 changed');
  await review.getByRole('button', { name: 'Close', exact: true }).click();
  await expect.poll(() => readFile(join(data, 'Renamed attachment.pdf'), 'utf8').catch(() => '')).toBe('Controlled attachment bytes');
  expect(mutations.at(-1).key ?? mutations.at(-1).itemKey ?? JSON.stringify(mutations.at(-1))).toBeTruthy();
  await page.waitForFunction(() => window.__attachmentsLeaf.view.rowActionsAvailable());
  await expect(workbench).toContainText('Renamed attachment');
  await page.screenshot({ path: join(artifacts, 'attachments-workbench.png') });
  checks.push('Attachments include standalone and URL items, show availability and native attachment notes, and apply a reviewed title-plus-file rename using real filesystem operations.');

  workbench = await open('references');
  const row = workbench.locator('.tabulator-row[data-zotero-item="user-12345:PARENT01"]');
  await row.getByRole('button', { name: 'Expand children', exact: true }).click();
  await expect(workbench.locator('.zan-reference-comments .tabulator-row')).toHaveCount(2);
  await workbench.getByRole('tab', { name: 'Attachments (2/2)', exact: true }).click();
  await expect(workbench.locator('.zan-reference-attachments .tabulator-row')).toHaveCount(2);
  await workbench.getByRole('tab', { name: 'Annotations (2/2)', exact: true }).click();
  await expect(workbench.locator('.zan-reference-annotations .tabulator-row')).toHaveCount(2);
  await workbench.getByRole('tab', { name: 'Child notes (2/2)', exact: true }).click();
  const child = workbench.locator('.zan-reference-comments .tabulator-row').filter({ hasText: 'Second hypothesis' });
  await child.locator('.zan-flag-toggle').click();
  await expect(workbench.locator('.zan-reference-comments .zan-embedded-status')).toContainText('1 flagged');
  await expect(workbench.locator('.zan-reference-annotations .zan-embedded-status')).toContainText('0 flagged');
  await expect(workbench.locator('.zan-workbench-status').last()).toContainText('0 flagged');
  await child.locator('.tabulator-cell[tabulator-field="c0"]').click();
  await expect(workbench.locator('.zan-workbench-preview')).toContainText('Second hypothesis');
  await page.screenshot({ path: join(artifacts, 'four-workbench-reference-details.png') });
  checks.push('Embedded Child notes and Attachments use the same full projections and actions, with flags independent of annotations and Reference rows.');

  const opened = context.waitForEvent('page');
  await page.evaluate(id => window.app.commands.executeCommandById(`${id}:open-comments-workbench-window`), pluginID);
  const popout = await opened; await expect(popout.locator('.zan-workbench .tabulator-row')).toHaveCount(2);
  await popout.screenshot({ path: join(artifacts, 'comments-popout.png') });
  await page.evaluate(() => {
    for (const leaf of window.app.workspace.getLeavesOfType('zotero-atomic-notecraft-comment-workbench')) if (leaf.view.containerEl.ownerDocument !== document) leaf.detach();
  });
  if (!popout.isClosed()) await popout.close();
  await page.bringToFront();
  await page.evaluate(() => window.app.workspace.setActiveLeaf(window.__commentsLeaf, { focus: true }));
  workbench = await open('annotations'); await expect(workbench.locator('.tabulator-row')).toHaveCount(2);
  await expect(workbench).toContainText('Diversity depends on isolation.');
  checks.push('Child notes open in native windows and Annotations retain their original rows and content.');
}
