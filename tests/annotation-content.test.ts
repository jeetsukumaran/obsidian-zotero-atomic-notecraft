import { describe, expect, it } from 'vitest';
import { buildCatalog } from '../src/catalog';
import { defaultSettings, loadSettings } from '../src/defaults';
import { Templates } from '../src/templates';
import { templateFields } from '../src/template-fields';
import { columnText, COLUMN_CONTENT } from '../src/workbench/columns';
import { projectAnnotationCatalog } from '../src/workbench/model';
import { queryRows } from '../src/workbench/query';
import { restoreSearchRows, serializeSearchRows } from '../src/workbench/search-data';
import { renderTabular } from '../src/workbench/tabular';
import { fixture, MemoryVault } from './fixtures';

const template = '{{ annotation.combinedHighlightImageComment }}';

describe('combined annotation columns', () => {
  it.each([
    ['highlight', 'Quoted text', 'My comment', ['highlight', 'comment']],
    ['image', '', 'Image comment', ['image', 'comment']],
    ['image', 'Image text', 'Image comment', ['highlight', 'image', 'comment']],
    ['ink', '', '', ['image']],
    ['note', '', 'Comment only', ['comment']],
    ['highlight', '  ', '\n', []],
  ])('keeps labeled sections in source order for %s (%s / %s)', async (type, highlight, comment, kinds) => {
    const settings = defaultSettings(), { records, collections } = fixture();
    Object.assign(records[2]!.data, { annotationType: type, annotationText: highlight, annotationComment: comment });
    const catalog = buildCatalog(records, collections, settings);
    const rows = await projectAnnotationCatalog(catalog, settings, new Templates(new MemoryVault()));
    const content = rows[0]!.columns[1]!;
    expect(content).toMatchObject({ kind: 'annotation-content' });
    if (typeof content === 'string' || Array.isArray(content)) throw new Error('Expected structured annotation content');
    expect(content.parts.map(part => part.kind === 'text' ? part.role : part.kind)).toEqual(kinds);
    expect(columnText(content)).toBe([highlight, comment].map(text => text.trim()).filter(Boolean).join('\n'));
    expect(rows[0]!.fields['column.Annotation']).toBe(columnText(content));
  });

  it('keeps full mixed text searchable and exportable after worker serialization without loading images', async () => {
    const settings = defaultSettings(); settings.annotationWorkbenchSearchReference = false;
    const { records, collections } = fixture();
    records[3]!.data.annotationText = '<script>quoted text</script>\nSecond line';
    const catalog = buildCatalog(records, collections, settings);
    const rows = await projectAnnotationCatalog(catalog, settings, new Templates(new MemoryVault()));
    const restored = restoreSearchRows(structuredClone(serializeSearchRows(rows)));
    expect(restored[1]!.columns).toEqual([]);
    expect(rows[1]!.columns.length).toBeGreaterThan(0);
    for (const text of ['quoted', 'richness']) expect(queryRows(restored, { target: 'custom', text, rules: [], join: 'all' })).toEqual([rows[1]!.id]);
    const expected = '<script>quoted text</script>\nSecond line\nSpecies richness across islands';
    expect(rows[1]!.fields['column.Annotation']).toBe(expected);
    expect(JSON.parse(renderTabular([rows[1]!.fields], ['column.Annotation'], 'json'))).toEqual([{ 'column.Annotation': expected }]);
    expect(renderTabular([rows[1]!.fields], ['column.Annotation'], 'csv')).toContain(expected);
    expect(rows[1]!.fields['annotation.combinedHighlightImageComment']).toBe(expected);
  });

  it('preserves labeled sections and images through assignments, conditions, includes, and composed text', async () => {
    const vault = new MemoryVault(), settings = defaultSettings(), context = structuredClone(fixture().catalog.annotations[1]!);
    await vault.create('content.md', '{% if annotation.hasImage %}{{ annotation.combinedHighlightImageComment }}{% endif %}');
    const templates = new Templates(vault, settings);
    const combined = await templates.renderContent('Before{% assign value = annotation.combinedHighlightImageComment %}{{ value }}After', context);
    expect(combined.parts).toEqual([
      { kind: 'text', text: 'Before' }, { kind: 'image' },
      { kind: 'text', role: 'comment', text: 'Species richness across islands' }, { kind: 'text', text: 'After' },
    ]);
    expect((await templates.renderContent(' \n{% include "content" %}\n ', context)).parts).toEqual(combined.parts.slice(1, -1));
    expect(await templates.renderText(template, context)).toBe('Species richness across islands');
    expect(await templates.renderText('{{ annotation.combinedHighlightImageComment.string }}', context)).toBe('Species richness across islands');
    expect((await templates.renderContent('{{ annotation.comment | upcase }}', context)).parts).toEqual([{ kind: 'text', text: 'SPECIES RICHNESS ACROSS ISLANDS' }]);
    expect((await templates.renderContent('{% capture text %}{{ annotation.combinedHighlightImageComment }}{% endcapture %}{{ text }}', context)).parts)
      .toEqual(combined.parts.slice(1, -1));
    expect((await templates.renderContent('{% capture text %}Caption: {{ annotation.combinedHighlightImageComment }}{% endcapture %}{{ text }}', context)).parts)
      .toEqual([{ kind: 'text', text: 'Caption: Species richness across islands' }]);
    expect((await templates.renderContent('{{ missing }}', context)).parts).toEqual([]);
  });

  it('keeps Highlight or image selectable and exclusive, independently of the new template column', async () => {
    const settings = defaultSettings();
    expect(COLUMN_CONTENT['highlight-or-image']).toBe('Highlight or image');
    expect(COLUMN_CONTENT['text-or-image']).toBe('Text or image');
    settings.annotationWorkbenchColumns.push({ name: 'Extract', content: 'highlight-or-image', template: '{{ invalid | invalid_filter }}' });
    const catalog = fixture().catalog;
    catalog.annotations[1]!.annotation.highlight = 'Image text';
    const rows = await projectAnnotationCatalog(catalog, settings, new Templates(new MemoryVault()));
    expect(rows[0]!.columns.at(-1)).toBe(catalog.annotations[0]!.annotation.highlight);
    expect(rows[1]!.columns.at(-1)).toBe('');
    expect(rows[1]!.fields['column.Annotation']).toBe('Image text\nSpecies richness across islands');
    const saved = { ...settings, annotationWorkbenchColumns: settings.annotationWorkbenchColumns.slice(-1) };
    expect(loadSettings(saved).annotationWorkbenchColumns).toEqual(saved.annotationWorkbenchColumns.map(field => ({ ...field, imageSize: 96, wrap: false, widthPreference: 'default' })));
    expect(loadSettings({ annotationWorkbenchColumns: [] }).annotationWorkbenchColumns).toEqual([]);
  });

  it('exposes the combined field in the variable browser and validates templates with the column name', async () => {
    for (const contexts of [[], fixture().catalog.annotations]) {
      expect(templateFields(contexts).find(field => field.name === 'annotation.combinedHighlightImageComment')).toMatchObject({ type: 'Object', description: expect.stringContaining('Highlight, image, and comment sections') });
    }
    const settings = defaultSettings();
    settings.annotationWorkbenchColumns[1]!.template = '{{ annotation.comment | not_a_filter }}';
    await expect(projectAnnotationCatalog(fixture().catalog, settings, new Templates(new MemoryVault()))).rejects.toThrow('Column “Annotation”');
  });
});
