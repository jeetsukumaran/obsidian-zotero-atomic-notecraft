import { describe, expect, it } from 'vitest';
import { RichContentRenderer, columnRendersMarkdown, isRichContentField } from '../src/rich-content';
import { defaultSettings, loadSettings } from '../src/defaults';
import { AnnotationExporter } from '../src/exporter';
import { exportDocument } from '../src/workbench/documents';
import { projectAnnotationCatalog } from '../src/workbench/model';
import { Templates } from '../src/templates';
import { renderTabular } from '../src/workbench/tabular';
import { fixture, MemoryVault } from './fixtures';

describe('Markdown content rendering', () => {
  it('renders only explicitly supplied embedded image bytes, never an approved remote URL', () => {
    const local = 'data:image/png;base64,aGVsbG8=', other = 'data:image/png;base64,d29ybGQ=', remote = 'https://example.invalid/image.png';
    const renderer = new RichContentRenderer(new Set([local, remote]));
    const text = `![Local](${local}) ![Other](${other}) ![Remote](${remote})`;
    expect(renderer.render(text)).toContain(`<img src="${local}" alt="Local">`);
    expect(renderer.render(text)).not.toContain(other);
    expect(renderer.render(text)).not.toContain(remote);
    expect(new RichContentRenderer().render(text)).not.toContain('<img');
  });

  it('renders prose, formatting, links, lists, tables and literal line breaks', () => {
    const render = new RichContentRenderer();
    const html = render.render('# Heading\n\n**Bold** and *italic* and ==marked==.\nSecond line.\n\n- One\n- Two\n\n| Key | Value |\n| --- | --- |\n| A | B |\n\n[Source](zotero://select/library/items/ABC)');
    for (const tag of ['<h1>', '<strong>', '<em>', '<mark>', '<br>', '<ul>', '<table>']) expect(html).toContain(tag);
    expect(html).toContain('href="zotero://select/library/items/ABC"');
    expect(render.render('Unformatted text')).toBe('<p>Unformatted text</p>\n');
  });

  it.each(['$x^2$', '$$\nx^2\n$$', '\\(x^2\\)', '\\[\nx^2\n\\]'])('renders math delimited by %s', source => {
    const html = new RichContentRenderer().render(source);
    expect(html).toContain('class="katex"');
    expect(html).toContain('<math');
  });

  it('keeps math and HTML examples literal inside code and leaves currency alone', () => {
    const html = new RichContentRenderer().render('`$x$` and `\\(x\\)`\n\n```html\n<p>$x$</p>\n\\[x\\]\n```\n\nCosts $5 or $10.');
    expect(html).not.toContain('class="katex"');
    expect(html).toContain('<code>$x$</code>');
    expect(html).toContain('&lt;p&gt;$x$&lt;/p&gt;');
    expect(html).toContain('Costs $5 or $10.');
  });

  it('converts HTML notes without losing existing Markdown, math, tables or inline formatting', () => {
    const html = new RichContentRenderer().render('<div data-schema-version="9"><h2>Note</h2><p><strong>Bold</strong> and **Markdown** with <span class="math-inline">\\(x^2\\)</span>, H<sub>2</sub>O.</p><p><span class="math-display">\\[y=2\\]</span></p><ul><li>Item</li></ul><table><tr><td>Name</td><td>Value</td></tr><tr><td>A</td><td>B</td></tr></table><pre><code>$literal$</code></pre></div>');
    expect(html).toContain('<h2>Note</h2>');
    expect(html).toContain('<strong>Bold</strong>');
    expect(html).toContain('<strong>Markdown</strong>');
    expect(html.match(/class="katex"/g)).toHaveLength(2);
    expect(html).toContain('<sub>2</sub>');
    expect(html).toContain('<table>');
    expect(html).toContain('<code>$literal$');
    expect(html).not.toContain('data-schema-version');
  });

  it('rejects executable markup and dangerous links without hiding ordinary content', () => {
    const render = new RichContentRenderer();
    for (const source of [
      '<script>alert(1)</script>',
      '<img src=x onerror="alert(1)">',
      '<div><p>Visible</p><iframe src="https://example.org"></iframe><script>alert(1)</script><a href="javascript:alert(1)">Bad</a></div>',
      '[Bad](javascript:alert%281%29)',
      '$\\href{javascript:alert(1)}{Bad}$',
      '<b onclick="alert(1)">Text</b>',
    ]) {
      const html = render.render(source);
      expect(html).not.toMatch(/<(?:script|iframe|img)\b|href="javascript:|<[^>]+\son(?:error|click)=/i);
    }
    expect(render.render('<div><p>Visible</p><script>alert(1)</script></div>')).toContain('Visible');
  });

  it('shows invalid math without failing the remaining content or leaking macros between fields', () => {
    const renderer = new RichContentRenderer();
    expect(renderer.render('Before $\\notarealcommand$ after')).toContain('after');
    renderer.render('$\\gdef\\privateMacro{x}\\privateMacro$');
    const separate = renderer.render('$\\privateMacro$');
    expect(separate).toContain('\\privateMacro');
    expect(separate).not.toContain('<mi>x</mi>');
  });

  it.each([
    '![Remote](https://example.invalid/tracking.png)',
    '![Local](file:///tmp/private.png)',
    '![Embedded](data:image/png;base64,AAAA)',
    '<div><p>Visible</p><img src="https://example.invalid/tracking.png" alt="Remote"></div>',
  ])('renders imported images as inert text: %s', source => {
    const renderer = new RichContentRenderer();
    for (const html of [renderer.render(source), renderer.renderInline(source)]) {
      expect(html).not.toMatch(/<img\b|<[^>]+\s(?:src|srcset)=/i);
    }
    expect(renderer.render(source)).toContain(source.includes('file:') ? 'file:///tmp/private.png' : 'image omitted');
  });

  it('defaults content to Markdown and preserves explicit literal choices', () => {
    expect(loadSettings(null).renderMarkdown).toBe(true);
    expect(loadSettings({ renderMarkdown: false }).renderMarkdown).toBe(false);
    for (const name of ['annotation.comment', 'annotation.heading', 'raw.annotation.data.annotationText', 'attachment.note']) {
      expect(isRichContentField(name)).toBe(true);
      expect(columnRendersMarkdown({ name: 'Custom', template: `{{ ${name} }}` }, true)).toBe(true);
    }
    expect(columnRendersMarkdown({ name: 'Tags', content: 'list', template: '{{ annotation.tags.list }}' }, true)).toBe(false);
    expect(columnRendersMarkdown({ name: 'Comment', template: '{{ annotation.comment }}', textFormat: 'plain' }, true)).toBe(false);
    expect(columnRendersMarkdown({ name: 'Custom', template: '**text**', textFormat: 'markdown' }, false)).toBe(false);
    expect(columnRendersMarkdown({ name: 'Custom', template: '**text**', textFormat: 'markdown' }, true)).toBe(true);
  });

  it('keeps source strings in search fields, CSV/JSON and generated notes', async () => {
    const catalog = fixture().catalog, settings = defaultSettings(), vault = new MemoryVault();
    const source = '**Original** with $x^2$';
    catalog.annotations[0]!.annotation.comment = catalog.annotations[0]!.annotation.annotationComment = source;
    const rows = await projectAnnotationCatalog(catalog, settings, new Templates(vault));
    expect(rows[0]!.fields['annotation.comment']).toBe(source);
    expect(JSON.parse(renderTabular([rows[0]!.fields], ['annotation.comment'], 'json'))).toEqual([{ 'annotation.comment': source }]);
    expect(renderTabular([rows[0]!.fields], ['annotation.comment'], 'csv')).toContain(source);
    const exporter = new AnnotationExporter(vault, settings, async () => []);
    const result = await exportDocument(vault, exporter, settings, [catalog.annotations[0]!], { title: 'Original', base: '', filename: 'original', format: 'markdown' }, async () => new Uint8Array());
    expect(await vault.read(result.path)).toContain(source);
  });

  it.each(['html', 'slides', 'pdf', 'pdf-slides'] as const)('renders Markdown and math before writing %s', async format => {
    const settings = defaultSettings(), contexts = fixture().catalog.annotations.slice(0, 1), vault = new MemoryVault();
    contexts[0]!.annotation.highlight = '**Evidence** with $x^2$';
    contexts[0]!.annotation.comment = '\\[\ny=2\n\\]';
    let printed = '';
    const result = await exportDocument(vault, new AnnotationExporter(vault, settings, async () => []), settings, contexts,
      { title: 'Rendered', base: '', filename: 'rendered', format }, async html => { printed = html; return new Uint8Array([37, 80, 68, 70]); });
    const html = printed || await vault.read(result.path);
    expect(html).toContain('<strong>Evidence</strong>');
    expect(html.match(/class="katex"/g)).toHaveLength(3);
    // Embedded font resources are checked against the built plugin in the Obsidian smoke test.
    if (format !== 'slides') expect(html).not.toContain('<script>');
  });

  it('exports literal text when Markdown rendering is disabled', async () => {
    const settings = defaultSettings(), contexts = fixture().catalog.annotations.slice(0, 1), vault = new MemoryVault();
    settings.renderMarkdown = false;
    contexts[0]!.annotation.highlight = '**Evidence** with $x^2$';
    const { path } = await exportDocument(vault, new AnnotationExporter(vault, settings, async () => []), settings, contexts,
      { title: 'Literal', base: '', filename: 'literal', format: 'html' }, async () => new Uint8Array());
    const html = await vault.read(path);
    expect(html).toContain('**Evidence** with $x^2$');
    expect(html).not.toContain('class="katex"');
  });
});
