import { describe, expect, it } from 'vitest';
import { buildCatalog } from '../src/catalog';
import { defaultSettings } from '../src/defaults';
import { AnnotationExporter } from '../src/exporter';
import { Templates } from '../src/templates';
import { templateFields } from '../src/template-fields';
import { availableFields, selectionRows } from '../src/selection';
import { fixture, MemoryVault } from './fixtures';

describe('entity template values', () => {
  it('distinguishes primary creators, all creators, and literal authors without changing source records', () => {
    const { records, collections } = fixture();
    records[0]!.primaryCreatorType = 'director';
    records[0]!.data.creators = [
      { creatorType: 'editor', firstName: 'Pat', lastName: 'Smith' },
      { creatorType: 'director', name: 'Film Collective' },
      { creatorType: 'author', firstName: 'Ada', lastName: 'Lovelace' },
    ];
    const before = structuredClone(records);
    const context = buildCatalog(records, collections, defaultSettings()).annotations[0]!;
    expect(context.reference.authors).toEqual({ raw: [records[0]!.data.creators[1]], string: 'Film Collective', list: ['Film Collective'] });
    expect(context.reference.creators?.string).toBe('Pat Smith, Film Collective, Ada Lovelace');
    expect(context.reference.creators?.raw).toEqual(records[0]!.data.creators);
    expect(context.reference.authorCreators?.list).toEqual(['Ada Lovelace']);
    expect(context.reference.authorCreators?.raw).toEqual([records[0]!.data.creators[2]]);
    expect(context).not.toHaveProperty('derived');
    expect(records).toEqual(before);
  });

  it('unions tag names while retaining the first source record for each combined tag', () => {
    const { records, collections } = fixture();
    records[0]!.data.tags = [{ tag: 'one, two', type: 1 }, { tag: 'shared', type: 0 }];
    records[2]!.data.tags = [{ tag: 'shared', type: 1 }, { tag: 'assigned', type: 0 }];
    const context = buildCatalog(records, collections, defaultSettings()).annotations[0]!;
    expect(context.reference.tags?.list).toEqual(['one, two', 'shared']);
    expect(context.annotation.tags.string).toBe('shared, assigned');
    expect(context.annotation.tagsCombined).toEqual({ raw: [
      { tag: 'one, two', type: 1 }, { tag: 'shared', type: 0 }, { tag: 'assigned', type: 0 },
    ], string: 'one, two, shared, assigned', list: ['one, two', 'shared', 'assigned'] });
    expect(context.reference.collectionNames).toEqual(['Island biogeography']);
  });

  it.each([
    ['2024-05-12 May 12, 2024', 'date', 2024, 5, 12, '2024-05-12'],
    ['2024-05-00 May 2024', 'yearMonth', 2024, 5, null, '2024-05'],
    ['2024-00-00 2024', 'year', 2024, null, null, '2024'],
    ['0000-00-00 forthcoming', 'text', null, null, null, 'forthcoming'],
    ['2024-02-31 invalid day', 'yearMonth', 2024, 2, null, '2024-02'],
    ['2024-02-29', 'date', 2024, 2, 29, '2024-02-29'],
    ['2024-05', 'yearMonth', 2024, 5, null, '2024-05'],
    ['2024', 'year', 2024, null, null, '2024'],
    ['circa 1999', 'text', 1999, null, null, 'circa 1999'],
  ])('exposes date precision for %s', async (raw, kind, year, month, day, rendered) => {
    const { records, collections } = fixture();
    records[0]!.data.date = raw;
    const context = buildCatalog(records, collections, defaultSettings()).annotations[0]!;
    expect(context.reference.date).toMatchObject({ raw, kind, year, month, day });
    const templates = new Templates(new MemoryVault());
    expect(await templates.renderText('{{ reference.date }}', context)).toBe(rendered);
    if (kind === 'date' || kind === 'yearMonth') expect(context.reference.date?.value?.toString()).toBe(rendered);
    else expect(context.reference.date?.value).toBeNull();
  });

  it('uses API parsed dates without replacing original date text, and formats dates through Liquid', async () => {
    const { records, collections } = fixture();
    records[0]!.data.date = 'May 12, 2024'; records[0]!.meta = { parsedDate: '2024-05-12' };
    const context = buildCatalog(records, collections, defaultSettings()).annotations[0]!;
    expect(context.reference.date).toMatchObject({ raw: 'May 12, 2024', year: 2024, month: 5, day: 12 });
    expect(await new Templates(new MemoryVault()).renderText('{{ reference.date | date: "%Y-%m-%d" }}', context)).toBe('2024-05-12');
  });

  it('resolves citation keys but limits surname and item-key fallbacks to filenames', async () => {
    const { records, collections } = fixture();
    const settings = defaultSettings();
    records[0]!.data.citationKey = 'native'; records[0]!.citationKey = 'bbt';
    expect(buildCatalog(records, collections, settings).annotations[0]!.reference.citationKey).toBe('native');
    delete records[0]!.data.citationKey;
    expect(buildCatalog(records, collections, settings).annotations[0]!.reference.citationKey).toBe('bbt');
    delete records[0]!.citationKey;
    expect(buildCatalog(records, collections, settings).annotations[0]!.reference.citationKey).toBe('lovelace2024');
    delete records[0]!.data.extra;
    const context = buildCatalog(records, collections, settings).annotations[0]!;
    expect(context.reference.citationKey).toBe('');
    const destination = await new AnnotationExporter(new MemoryVault(), settings, async () => []).destination(context);
    expect(destination.path).toBe('References/Annotations/P/PARENT01/Lovelace--00012-000001--Diversity depends on isolation. Colonization provides a second influence.md');
    expect((await new Templates(new MemoryVault()).properties(settings, context))['reference-citation-key']).toBe('');
  });
});

describe('annotation headings', () => {
  it('uses the native sort key in default filenames without renumbering and exports the heading as title', async () => {
    const { records, collections } = fixture();
    const annotations = Array.from({ length: 12 }, (_, index) => {
      const item = structuredClone(records[2]!);
      item.key = item.data.key = `ORDER${String(index + 1).padStart(3, '0')}`;
      item.data.annotationSortIndex = `${String((index + 1) * 3).padStart(5, '0')}|000123|00420`;
      item.data.annotationText = index === 9 ? 'A later heading' : 'Z earlier heading';
      return item;
    });
    const settings = defaultSettings();
    const contexts = buildCatalog([...records.slice(0, 2), ...annotations.reverse()], collections, settings).annotations;
    const vault = new MemoryVault();
    const result = await new AnnotationExporter(vault, settings, async () => []).export([contexts[9]!, contexts[1]!, contexts[0]!]);
    expect(result.errors).toEqual([]);
    expect(result.notes.map(annotationNote => annotationNote.path)).toEqual([
      'References/Annotations/L/lovelace2024/lovelace2024--00030-000123-00420--A later heading.md',
      'References/Annotations/L/lovelace2024/lovelace2024--00006-000123-00420--Z earlier heading.md',
      'References/Annotations/L/lovelace2024/lovelace2024--00003-000123-00420--Z earlier heading.md',
    ]);
    expect(await vault.read(result.notes[0]!.path)).toContain('title: A later heading');
    const reduced = buildCatalog([...records.slice(0, 2), ...annotations.filter(item => item.key === 'ORDER010')], collections, settings);
    expect((await new AnnotationExporter(vault, settings, async () => []).destination(reduced.annotations[0]!)).path).toBe(result.notes[0]!.path);
  });

  it('prefers highlights, truncates to 120 characters, and uses the rendered heading in paths and title properties', async () => {
    const { records, collections } = fixture();
    records[2]!.data.annotationText = `  ${'x'.repeat(140)}\nnext line`;
    const context = buildCatalog(records, collections, defaultSettings()).annotations[0]!;
    const settings = defaultSettings(); settings.filenameTemplate = '{{ annotation.heading }}';
    const vault = new MemoryVault();
    const result = await new AnnotationExporter(vault, settings, async () => []).export([context]);
    expect(result.errors).toEqual([]);
    expect(result.notes[0]!.title).toBe('x'.repeat(120));
    expect(result.notes[0]!.path).toBe(`References/Annotations/${'x'.repeat(120)}.md`);
    expect(await vault.read(result.notes[0]!.path)).toContain(`title: ${'x'.repeat(120)}\n`);
  });

  it('uses the unchanged native sort key in the heading fallback with or without a page', async () => {
    const { records, collections } = fixture();
    records[2]!.data.annotationSortIndex = '00020|000123|00420';
    records[3]!.data.annotationSortIndex = '00010|000123|00420';
    records[2]!.data.annotationText = ''; records[2]!.data.annotationComment = '';
    const catalog = buildCatalog(records.reverse(), collections, defaultSettings());
    const context = catalog.annotations.find(context => context.zt.itemKey === 'ANNOT001')!;
    expect(context.annotation.annotationSortIndex).toBe('00020|000123|00420');
    const annotationNote = await new AnnotationExporter(new MemoryVault(), defaultSettings(), async () => []).destination(context);
    expect(annotationNote.title).toBe('Page 12 · Annotation 00020|000123|00420');
    const withoutPage = { ...context, annotation: { ...context.annotation, annotationPageLabel: '', page: null } };
    expect((await new AnnotationExporter(new MemoryVault(), defaultSettings(), async () => []).destination(withoutPage)).title).toBe('Annotation 00020|000123|00420');
  });

  it('supports full Liquid and vault includes in the configurable heading template', async () => {
    const settings = defaultSettings(); settings.headingTemplate = '{% include "heading" %}';
    const vault = new MemoryVault(); vault.files.set('heading.md', '{% if reference.authors.list.size > 0 %}{{ reference.authors.string }}{% endif %} · {{ annotation.annotationSortIndex }}');
    const annotationNote = await new AnnotationExporter(vault, settings, async () => []).destination(fixture().catalog.annotations[0]!);
    expect(annotationNote.title).toBe('Ada Lovelace · 00012|000001');
    expect(annotationNote.context!.annotation.heading).toBe(annotationNote.title);
  });

  it('exposes native sort keys without sequence in templates and searches, and uses keys to break sorting ties', () => {
    const { records, collections } = fixture();
    records[2]!.data.annotationSortIndex = records[3]!.data.annotationSortIndex = '00001';
    const secondAttachment = structuredClone(records[1]!); secondAttachment.key = 'ATTACH02';
    const other = structuredClone(records[2]!); other.key = 'ANNOT003'; other.data.parentItem = secondAttachment.key;
    const deleted = structuredClone(records[2]!); deleted.key = 'ANNOT000'; deleted.data.deleted = true;
    const contexts = buildCatalog([...records, secondAttachment, other, deleted].reverse(), collections, defaultSettings()).annotations;
    expect(contexts.map(context => context.zt.itemKey)).toEqual(['ANNOT001', 'ANNOT002', 'ANNOT003']);
    for (const context of contexts) {
      expect(context.annotation.annotationSortIndex).toBe('00001');
      expect(context.annotation).not.toHaveProperty('sequence');
    }
    const templateNames = templateFields(contexts).map(field => field.name);
    expect(templateNames).toContain('annotation.annotationSortIndex');
    expect(templateNames).not.toContain('annotation.sequence');
    const searchNames = availableFields(selectionRows(contexts, collections, 'annotation'));
    expect(searchNames).toContain('annotationSortIndex');
    expect(searchNames).not.toContain('sequence');
  });
});
