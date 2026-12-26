import { describe, expect, it } from 'vitest';
import { buildCatalog } from '../src/catalog';
import { defaultSettings } from '../src/defaults';
import { templateFields } from '../src/template-fields';
import { Templates } from '../src/templates';
import { projectAnnotationCatalog } from '../src/workbench/model';
import { queryRows } from '../src/workbench/query';
import { fixture, MemoryVault } from './fixtures';

describe('combined annotation tags', () => {
  it('combines native reference and annotation tags once per name in Liquid, properties, and searches', async () => {
    const { records, collections } = fixture();
    records[0]!.data.tags = [{ tag: 'shared', type: 1 }, { tag: 'reference-only', type: 0 }];
    records[2]!.data.tags = [{ tag: 'shared', type: 0 }, { tag: 'annotation-only', type: 0 }, { tag: 'annotation-only', type: 1 }];
    const before = structuredClone(records);
    const settings = defaultSettings();
    settings.properties = [{ name: 'tags', template: '{{ annotation.tagsCombined.list }}', type: 'tags' }];
    settings.annotationWorkbenchColumns = [{ name: 'Tags', template: '{{ annotation.tagsCombined.string }}' }];
    settings.annotationWorkbenchSearchReference = false;
    const catalog = buildCatalog(records, collections, settings);
    const context = catalog.annotations[0]!;
    const list = ['shared', 'reference-only', 'annotation-only'];
    expect(context.annotation.tagsCombined).toEqual({
      raw: [{ tag: 'shared', type: 1 }, { tag: 'reference-only', type: 0 }, { tag: 'annotation-only', type: 0 }],
      list, string: 'shared, reference-only, annotation-only',
    });
    const templates = new Templates(new MemoryVault());
    expect(await templates.renderText('{{ annotation.tagsCombined.string }}', context)).toBe('shared, reference-only, annotation-only');
    expect(JSON.parse(await templates.renderText('{{ annotation.tagsCombined.list | json }}', context))).toEqual(list);
    expect(JSON.parse(await templates.renderText('{{ annotation.tagsCombined.raw | json }}', context))).toEqual(context.annotation.tagsCombined.raw);
    expect(await templates.properties(settings, context)).toEqual({ tags: list });
    const rows = await projectAnnotationCatalog(catalog, settings, templates);
    expect(rows[0]!.fields['annotation.tagsCombined']).toBe('shared, reference-only, annotation-only');
    expect(queryRows(rows, { target: 'custom', text: 'annotation-only', join: 'all', rules: [] })).toEqual([rows[0]!.id]);
    expect(records).toEqual(before);
  });

  it.each([
    [[], [], []],
    [['reference'], [], ['reference']],
    [[], ['annotation'], ['annotation']],
  ])('combines reference %j and annotation %j when a side is empty', (reference, annotation, expected) => {
    const { records, collections } = fixture();
    records[0]!.data.tags = reference.map(tag => ({ tag }));
    records[2]!.data.tags = annotation.map(tag => ({ tag }));
    const context = buildCatalog(records, collections, defaultSettings()).annotations[0]!;
    expect(context.annotation.tagsCombined.list).toEqual(expected);
  });

  it('uses annotation tags for standalone attachments', () => {
    const { records, collections } = fixture();
    delete records[1]!.data.parentItem;
    const context = buildCatalog(records, collections, defaultSettings()).annotations[0]!;
    expect(context.annotation.tagsCombined).toEqual(context.annotation.tags);
  });
});

describe('LiquidJS variable glossary', () => {
  it('documents common native fields and all derived scopes without requiring a loaded library', () => {
    const fields = templateFields([]);
    expect(fields.find(field => field.name === 'reference.title')).toEqual({ name: 'reference.title', type: 'Text', description: 'Title of the top-level reference.' });
    for (const name of ['annotation.highlight', 'annotation.compiledText', 'reference.compiledTitleAbstractCollectionNames',
      'annotation.tagsCombined', 'annotation.tagsCombined.raw', 'annotation.tagsCombined.string', 'annotation.tagsCombined.list',
      'reference.date', 'reference.date.year', 'reference.authors', 'reference.citation.apaLong', 'reference.citation.apaShort', 'reference.citation.bibtex', 'bibliographicNote.vaultNotePath', 'annotation.vaultNotePath', 'attachment.filename', 'zt.itemID', 'zt.blockID',
      'raw.annotation', 'raw.reference', 'collections', 'annotationsBase', 'assets', 'asset.path', 'document.title', 'document.count']) {
      expect(fields.find(field => field.name === name)?.description).toBeTruthy();
    }
    expect(fields.find(field => field.name === 'annotation.tagsCombined.raw')?.description).toContain('tag records');
    expect(fields.every(field => field.description.length > 0)).toBe(true);
    expect(new Set(fields.map(field => field.name)).size).toBe(fields.length);
  });

  it('includes library-specific native and original-record fields without modifying contexts', () => {
    const contexts = fixture().catalog.annotations;
    contexts[0]!.reference.customField = 'A library-specific value';
    contexts[0]!.raw.reference!.meta = { customMetadata: 'Another value' };
    const before = JSON.stringify(contexts);
    const fields = templateFields(contexts);
    expect(fields.find(field => field.name === 'reference.customField')).toMatchObject({ type: 'Text', description: expect.stringContaining('Native Zotero field') });
    expect(fields.find(field => field.name === 'raw.reference.meta.customMetadata')).toMatchObject({ type: 'Text', description: expect.stringContaining('Zotero record field') });
    expect(fields.find(field => field.name === 'raw.annotation.data.annotationText')).toBeDefined();
    expect(fields.every(field => field.description.length > 0)).toBe(true);
    expect(JSON.stringify(contexts)).toBe(before);
  });
});


it('documents Tags workbench expressions without requiring any items', () => {
  const fields = new Map(templateFields([]).map(field => [field.name, field]));
  expect(fields.get('tag.names')!.type).toBe('List');
  expect(fields.get('tag.members')!.type).toBe('List');
  expect(fields.get('tag.counts.attachments')!.type).toBe('Number');
  expect(fields.get('tag.name')!.description).toContain('conflation');
});
