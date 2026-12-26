import { expect } from '@playwright/test';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export async function verifyRichContent({ page, pluginID, artifacts, checks, records, data }) {
  const imageRequests = [];
  const blockImage = route => { imageRequests.push(route.request().url()); return route.abort(); };
  await page.context().route('https://zan-image.invalid/**', blockImage);
  const settings = await page.evaluate(id => structuredClone(window.app.plugins.plugins[id].settings), pluginID);
  const originals = structuredClone(records);
  const source = '**Evidence** with $x^2$ and \\(y=2\\).\n\n- First item\n- Second item\n\n![Remote](https://zan-image.invalid/markdown.png) [Fixture link](#fixture)';
  const comment = '# Interpretation\n\nMixed prose with *emphasis*.\n\n\\[\n\\frac{a}{b}=2\n\\]\n\n`$literal$`\n\n| Key | Value |\n| --- | --- |\n| A | B |';
  Object.assign(records.find(record => record.key === 'ANNOT001').data, { annotationText: source, annotationComment: comment });
  records.find(record => record.key === 'ATTACH01').data.note = '<div data-schema-version="9"><h2>Zotero note</h2><p><b>Note text</b> and <span class="math-inline">\\(z^3\\)</span>.</p><img src="https://zan-image.invalid/html.png" alt="Remote"><script>window.zanUnsafe = true</script></div>';
  const configure = patch => page.evaluate(async ({ id, patch }) => {
    const plugin = window.app.plugins.plugins[id]; Object.assign(plugin.settings, patch);
    await plugin.saveSettings(); await plugin.session.refresh();
  }, { id: pluginID, patch });
  const columns = [{ name: 'Reference', template: '{{ reference.citationKey }}', widthPreference: 'short' },
    { name: 'Annotation', template: '{{ annotation.combinedHighlightImageComment }}', content: 'text-or-image', widthPreference: 'long', wrap: true },
    { name: 'Comment', template: '{{ annotation.comment }}', widthPreference: 'long' },
    { name: 'Note', template: '{{ attachment.note }}', widthPreference: 'long' }];
  await configure({ renderMarkdown: true, annotationWorkbenchColumns: columns });
  await page.evaluate(id => window.app.commands.executeCommandById(`${id}:open-annotations-workbench`), pluginID);
  await page.setViewportSize({ width: 1700, height: 1100 });
  await expect(page.locator('.zan-workbench-status')).toContainText('2 filtered');
  const row = key => page.locator('.zan-workbench .tabulator-row:not(.tabulator-group)').filter({ has: page.locator(`.zan-flag-toggle[aria-label$="${key}"]`) });
  const cell = (key, index) => row(key).locator(`.tabulator-cell[tabulator-field=c${index}]`);
  await expect(cell('ANNOT001', 1).locator('strong')).toHaveText('Evidence');
  await expect(cell('ANNOT001', 1).locator('.katex')).toHaveCount(3);
  await expect(cell('ANNOT001', 1).locator('code')).toHaveText('$literal$');
  await expect(cell('ANNOT001', 2).locator('h1')).toHaveText('Interpretation');
  await expect(cell('ANNOT001', 3).locator('h2')).toHaveText('Zotero note');
  await expect(cell('ANNOT001', 3).locator('.katex')).toHaveCount(1);
  await expect(cell('ANNOT001', 1).locator('math')).toHaveCount(3);
  await expect(cell('ANNOT001', 1).locator('.zan-blocked-image')).toHaveText('[Remote: image omitted]');
  await expect(cell('ANNOT001', 3).locator('.zan-blocked-image')).toHaveText('[Remote: image omitted]');
  expect(await page.evaluate(() => window.zanUnsafe)).toBeUndefined();
  await page.evaluate(() => document.fonts.ready);
  expect(await cell('ANNOT001', 1).locator('.katex .mathnormal').first().evaluate(element => getComputedStyle(element).fontFamily)).toContain('ZanKaTeX_Math');
  const isolation = await page.evaluate(() => {
    const probe = document.createElement('span'); probe.className = 'katex'; probe.textContent = 'Outside plugin math'; document.body.append(probe);
    const sheets = [...document.styleSheets].filter(sheet => sheet.ownerNode?.textContent?.includes('ZanKaTeX_'));
    const state = sheets.map(sheet => sheet.disabled);
    const measure = () => { const css = getComputedStyle(probe); return [css.fontFamily, css.fontSize, css.lineHeight, css.fontWeight]; };
    const enabled = measure();
    sheets.forEach(sheet => { sheet.disabled = true; });
    const disabled = measure();
    sheets.forEach((sheet, index) => { sheet.disabled = state[index]; }); probe.remove();
    return { sheets: sheets.length, enabled, disabled };
  });
  expect(isolation.sheets).toBeGreaterThan(0);
  expect(isolation.enabled).toEqual(isolation.disabled);
  await row('ANNOT001').locator('.tabulator-cell[tabulator-field=c0]').click();
  const preview = page.locator('.zan-workbench-preview');
  await expect(preview.locator('.zan-preview-section > blockquote .katex')).toHaveCount(2);
  await expect(preview.locator('.zan-preview-comment .katex')).toHaveCount(1);
  await preview.locator('summary').click();
  await expect(preview.locator('details .katex')).not.toHaveCount(0);
  await expect.poll(() => cell('ANNOT001', 1).evaluate(element => {
    const bounds = element.getBoundingClientRect();
    return [...element.querySelectorAll('.zan-annotation-section')].every(section => section.getBoundingClientRect().bottom <= bounds.bottom + 1);
  })).toBe(true);
  await page.screenshot({ path: join(artifacts, 'markdown-workbench.png') });
  checks.push('Combined and custom columns, HTML Zotero notes, preview and field details render Markdown and all math delimiters with embedded fonts; source code stays literal and executable HTML is removed.');

  const action = action => page.evaluate(({ id, action }) => {
    const plugin = window.app.plugins.plugins[id], snapshot = plugin.session.snapshot;
    const contexts = snapshot.catalog.annotations.filter(item => item.zt.itemKey === 'ANNOT001');
    const fields = ['annotation.comment'];
    plugin.annotationAction(action, contexts, snapshot, { targetLabel: 'Selected annotation', table: {
      availableFields: fields, displayedFields: fields, rows: contexts.map(item => ({ 'annotation.comment': item.annotation.comment })),
    } });
  }, { id: pluginID, action });
  await action('delete');
  const modal = page.locator('.modal:visible');
  await expect(modal.locator('.zan-review-table .katex')).toHaveCount(3);
  await page.screenshot({ path: join(artifacts, 'markdown-review.png') });
  await modal.getByRole('button', { name: 'Cancel', exact: true }).click();
  checks.push('Review dialogs render the annotation and comment without changing Zotero.');

  const opened = page.context().waitForEvent('page');
  await page.evaluate(id => window.app.commands.executeCommandById(`${id}:open-annotations-workbench-window`), pluginID);
  const popout = await opened;
  await popout.setViewportSize({ width: 1700, height: 1100 });
  await expect(popout.locator('.zan-workbench-status')).toContainText('2 filtered');
  await expect(popout.locator('.tabulator-col[tabulator-field=c1] .zan-column-heading-text')).toHaveText('Annotation');
  const link = popout.locator('.zan-workbench a').filter({ hasText: 'Fixture link' }).first();
  await link.evaluate(element => element.addEventListener('click', event => event.preventDefault()));
  await popout.evaluate(() => {
    const leaf = window.app.workspace.getLeavesOfType('zotero-atomic-notecraft-annotation-workbench').find(leaf => leaf.view.containerEl.ownerDocument === document);
    if (!leaf) throw new Error('Missing popout workbench');
    window.zanPreviewCalls = 0;
    const show = leaf.view.showPreview.bind(leaf.view);
    leaf.view.showPreview = (...args) => { window.zanPreviewCalls++; return show(...args); };
  });
  await link.click();
  expect(await popout.evaluate(() => window.zanPreviewCalls)).toBe(0);
  await expect(popout.locator('.zan-blocked-image').first()).toBeVisible();
  await popout.screenshot({ path: join(artifacts, 'markdown-popout.png') });
  await popout.evaluate(() => require('@electron/remote').getCurrentWindow().close());
  await expect.poll(() => popout.isClosed()).toBe(true);
  checks.push('Sanitized content retains MathML; imported Markdown/HTML images are inert; math CSS leaves outside content unchanged; popout links do not open row previews.');

  const directory = join(artifacts, 'exports'); await mkdir(directory, { recursive: true });
  for (const format of ['html', 'slides', 'pdf', 'pdf-slides']) {
    await action('export');
    await modal.getByLabel('Format', { exact: true }).selectOption(format);
    const filename = `${format}.${format.startsWith('pdf') ? 'pdf' : 'html'}`;
    await modal.getByLabel('Filename', { exact: true }).fill(filename);
    await modal.getByLabel('Directory', { exact: true }).fill(directory);
    await modal.getByRole('button', { name: 'Export', exact: true }).click();
    await expect(modal).toHaveCount(0, { timeout: 30000 });
    const bytes = await readFile(join(directory, filename));
    if (format.startsWith('pdf')) expect(bytes.subarray(0, 4).toString()).toBe('%PDF');
    else {
      const html = bytes.toString();
      expect(html.includes('data:font/woff2;base64,')).toBe(true);
      expect(html.includes('url(fonts/')).toBe(false);
      expect(html.includes('<strong>Evidence</strong>')).toBe(true);
      const requests = [];
      const previewURL = 'https://zan-exports.invalid/preview.html';
      await page.route(previewURL, route => route.fulfill({ contentType: 'text/html', body: html }));
      const onRequest = request => { if (/^https?:/.test(request.url()) && request.url() !== previewURL) requests.push(request.url()); };
      page.on('request', onRequest);
      // Serve the unchanged export in an intercepted frame, without a server or
      // external network access. A real URL also supports Reveal's hash history.
      await page.evaluate(url => {
        const frame = document.createElement('iframe'); frame.id = 'zan-export-preview';
        frame.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;border:0;z-index:99999;background:white';
        frame.src = url; document.body.append(frame);
      }, previewURL);
      const exported = page.frameLocator('#zan-export-preview');
      await expect(exported.locator('.katex')).toHaveCount(5);
      await exported.locator('body').evaluate(() => document.fonts.ready);
      if (format === 'slides') await expect.poll(() => exported.locator('body').evaluate(() => window.Reveal?.isReady())).toBe(true);
      expect(requests).toEqual([]);
      await page.screenshot({ path: join(artifacts, `markdown-${format}.png`) });
      await page.locator('#zan-export-preview').evaluate(element => element.remove());
      page.off('request', onRequest);
      await page.unroute(previewURL);
    }
  }
  checks.push('HTML, RevealJS, PDF and PDF-slide exports contain rendered formulas. Standalone HTML loads embedded fonts and needs no network requests.');

  await configure({ annotationWorkbenchColumns: columns.map(column => column.name === 'Comment' ? { ...column, textFormat: 'plain' } : column) });
  await expect(cell('ANNOT001', 2)).toHaveText(comment);
  await expect(cell('ANNOT001', 2).locator('.katex')).toHaveCount(0);
  await expect(cell('ANNOT001', 1).locator('.katex')).toHaveCount(3);
  await configure({ renderMarkdown: false });
  await expect(cell('ANNOT001', 1).locator('.zan-annotation-text').first()).toHaveText(source);
  await expect(cell('ANNOT001', 1).locator('.katex')).toHaveCount(0);
  await row('ANNOT001').locator('.tabulator-cell[tabulator-field=c0]').click();
  await expect(preview.locator('.zan-preview-section > blockquote')).toHaveText(source);
  await action('delete');
  await expect(modal.locator('.zan-review-table .katex')).toHaveCount(0);
  await modal.getByRole('button', { name: 'Cancel', exact: true }).click();
  checks.push('Per-column literal text and the shared rendering switch preserve original Markdown and apply to previews and review dialogs.');

  for (let index = 0; index < 100; index++) {
    const record = structuredClone(records.find(record => record.key === 'ANNOT001'));
    record.key = record.data.key = `RICH${String(index).padStart(4, '0')}`;
    record.data.annotationText = `**Row ${index}** with $x^{${index}}$`;
    records.push(record);
  }
  await configure({ renderMarkdown: true, annotationWorkbenchColumns: columns.slice(0, 2) });
  const scrollTo = key => page.evaluate(key => window.app.workspace.getMostRecentLeaf().view.table.scrollToRow(`zotero-user-12345-${key}`, 'top', false), key);
  await expect(page.locator('.zan-workbench-status')).toContainText('102 filtered');
  await scrollTo('RICH0050');
  await expect(cell('RICH0050', 1).locator('strong')).toHaveText('Row 50');
  await expect(cell('RICH0050', 1).locator('.katex')).toHaveCount(2);
  await scrollTo('ANNOT001');
  await expect(cell('ANNOT001', 1).locator('strong')).toHaveText('Evidence');
  await scrollTo('RICH0050');
  await expect(cell('RICH0050', 1).locator('strong')).toHaveText('Row 50');
  await page.screenshot({ path: join(artifacts, 'markdown-scrolling.png') });
  checks.push('Rendered math and text survive virtual scrolling without stale content.');
  expect(records.find(record => record.key === 'ANNOT001').data.annotationText).toBe(source);
  await writeFile(join(artifacts, 'original-source.txt'), source);
  const parent = records.find(record => record.key === 'PARENT01');
  parent.data.abstractNote = '**Abstract** with $a=1$';
  parent.data.note = '<div><p><em>Bibliographic note</em> with \\(n=2\\).</p></div>';
  await configure({ referenceWorkbenchColumns: [
    { name: 'Key', template: '{{ reference.citationKey }}', widthPreference: 'short' },
    { name: 'Abstract', template: '{{ reference.abstractNote }}', widthPreference: 'long' },
    { name: 'Note', template: '{{ reference.note }}', widthPreference: 'long' },
    { name: 'List', template: '**First**\n$k=2$', content: 'list', textFormat: 'markdown', widthPreference: 'long' },
  ] });
  await page.evaluate(id => window.app.commands.executeCommandById(`${id}:open-references-workbench`), pluginID);
  const references = page.locator('.zan-workbench:visible').last();
  await expect(references.locator('.zan-workbench-status')).toContainText('2 filtered');
  const reference = references.locator('.tabulator-row').filter({ hasText: 'lovelace2024' });
  await expect(reference.locator('[tabulator-field=c1] strong')).toHaveText('Abstract');
  await expect(reference.locator('[tabulator-field=c2] em')).toHaveText('Bibliographic note');
  await expect(reference.locator('[tabulator-field=c2] .katex')).toHaveCount(1);
  await expect(reference.locator('[tabulator-field=c3] strong')).toHaveText('First');
  await expect(reference.locator('[tabulator-field=c3] .katex')).toHaveCount(1);
  await reference.locator('[tabulator-field=c0]').click();
  await expect(references.locator('.zan-preview-comment .katex')).toHaveCount(1);
  await references.locator('.zan-workbench-preview summary').click();
  await expect(references.locator('.zan-workbench-preview details .katex')).not.toHaveCount(0);
  await page.screenshot({ path: join(artifacts, 'markdown-references.png') });
  checks.push('Reference columns and previews render abstracts and HTML note fields; explicitly formatted list columns render Markdown and math.');
  records.push(
    { key: 'COMMENT1', version: 1, library: parent.library, data: { itemType: 'note', parentItem: parent.key,
      note: '<p>Local image fixture</p><img data-attachment-key="EMBED001" alt="Local"><img src="https://zan-image.invalid/comment.png" alt="Remote">' } },
    { key: 'EMBED001', version: 1, library: parent.library, data: { itemType: 'attachment', parentItem: 'COMMENT1', linkMode: 'embedded_image', filename: 'fixture.png' } },
  );
  await configure({});
  await page.evaluate(({ id, image }) => {
    const source = window.app.plugins.plugins[id].session.snapshot.source;
    const original = source.attachmentFileURL.bind(source);
    source.attachmentFileURL = record => record.key === 'EMBED001' ? Promise.resolve(image) : original(record);
  }, { id: pluginID, image: pathToFileURL(join(data, 'cache/library/ANNOT002.png')).href });
  await page.evaluate(id => window.app.commands.executeCommandById(`${id}:open-comments-workbench`), pluginID);
  const comments = page.locator('.zan-workbench:visible').last();
  await expect(comments.locator('.zan-workbench-status')).toContainText('1 child note');
  await comments.locator('.tabulator-row:not(.tabulator-group) [tabulator-field=c0]').first().click();
  await expect(comments.locator('.zan-workbench-preview img')).toBeVisible();
  await expect.poll(() => comments.locator('.zan-workbench-preview img').evaluate(image => image.naturalWidth)).toBe(1);
  await expect(comments.locator('.zan-preview-section > .zan-rich-content .zan-blocked-image')).toHaveText('[Remote: image omitted]');
  await page.screenshot({ path: join(artifacts, 'comment-local-image.png') });
  checks.push('Comment previews retain verified locally loaded embedded images while imported remote images remain inert.');
  records.splice(0, records.length, ...originals);
  await configure(settings);
  expect(imageRequests).toEqual([]);
  await page.context().unroute('https://zan-image.invalid/**', blockImage);
}
