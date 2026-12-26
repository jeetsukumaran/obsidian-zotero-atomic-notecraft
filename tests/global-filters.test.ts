import { LibraryTagWriter } from '../src/workbench/library-tags';
import { describe, expect, it } from 'vitest';
import { buildCatalog } from '../src/catalog';
import { defaultSettings, loadSettings } from '../src/defaults';
import { compileFilterRule } from '../src/filters';
import { filterCommands } from '../src/filter-commands';
import { ANNOTATION_COLORS } from '../src/annotation-colors';
import { projectItemContexts } from '../src/workbench/items';
import { projectQueryGraph } from '../src/workbench/query-data';
import { projectReferences } from '../src/workbench/reference-search';
import { taggedItems } from '../src/workbench/tag-replacement';
import { AnnotationWriter, ReferenceWriter } from '../src/workbench/writes';
import { Templates } from '../src/templates';
import { AnnotationExporter } from '../src/exporter';
import { defaultMetadataPropertyProfile } from '../src/metadata';
import { defaultNoteLinkMapping } from '../src/note-links';
import { templateFields } from '../src/template-fields';
import { fixture, MemoryVault } from './fixtures';
import { writeAPI } from './write-api-fixture';

function sample() {
  const settings = defaultSettings(), { records, collections } = fixture();
  const library = records[0]!.library;
  records.push(
    { key: 'CHILD001', version: 1, library, data: { itemType: 'note', parentItem: 'PARENT01', note: 'private child', tags: [{ tag: 'secret/child' }, { tag: 'visible' }] } },
    { key: 'CHILD002', version: 1, library, data: { itemType: 'note', parentItem: 'ATTACH01', note: 'public child' } },
    { key: 'SOLO0001', version: 1, library, data: { itemType: 'note', note: 'private standalone', tags: [{ tag: 'secret/standalone' }] } },
    { key: 'SOLOPDF1', version: 1, library, data: { itemType: 'attachment', title: 'standalone PDF' } },
    { ...structuredClone(records[2]!), key: 'SOLOANN1', data: { ...records[2]!.data, parentItem: 'SOLOPDF1' } },
  );
  records[0]!.data.tags = [{ tag: 'secret/reference' }, { tag: 'visible' }];
  records[1]!.data.tags = [{ tag: 'secret/attachment' }];
  records[2]!.data.tags = [{ tag: 'secret/annotation' }, { tag: 'visible' }];
  return { settings, records, collections, catalog: () => buildCatalog(records, collections, settings) };
}

describe('catalog global filters', () => {
  it('admits any matching Reference inclusion and gives exclusions precedence across descendants', () => {
    const { settings, catalog } = sample();
    settings.globalFilters.references.inclusions.rules = [
      { field: 'title', predicate: 'contains', value: '/island/i' },
      { field: 'key', predicate: 'equals', value: 'SOLOPDF1' },
    ];
    expect(catalog().references.map(context => context.zt.referenceKey)).toEqual(['PARENT01', 'SOLOPDF1']);
    expect(catalog().items.map(item => item.key)).toContain('CHILD002');
    settings.globalFilters.references.exclusions.rules = [{ field: 'key', predicate: 'equals', value: 'SOLOPDF1' }];
    expect(catalog().items.map(item => item.key)).not.toContain('SOLOANN1');
    expect(catalog().references.map(context => context.zt.referenceKey)).toEqual(['PARENT01']);
  });

  it('applies child-note and annotation inclusions only to their own item types', () => {
    const { settings, catalog } = sample();
    settings.globalFilters.comments.inclusions.rules = [{ field: 'note', predicate: 'contains', value: '/public/i' }];
    settings.globalFilters.annotations.inclusions.rules = [{ field: 'annotationColor', predicate: 'is-any-of', value: ['#ffd400'] }];
    settings.globalFilters.annotations.exclusions.rules = [{ field: 'key', predicate: 'starts-with', value: 'SOLO' }];
    const result = catalog();
    expect(result.items.map(item => item.key)).toContain('CHILD002');
    expect(result.items.map(item => item.key)).not.toContain('CHILD001');
    expect(result.references.map(context => context.zt.referenceKey)).toContain('SOLO0001');
    expect(result.annotations.map(context => context.zt.itemKey)).toEqual(['ANNOT001']);
  });

  it('filters tags with both sets without changing their items or exposing removed names', () => {
    const { settings, catalog } = sample();
    const originalKeys = catalog().items.map(item => item.key);
    settings.globalFilters.tags.inclusions.rules = [
      { field: 'tag', predicate: 'starts-with', value: 'secret/' },
      { field: 'tag', predicate: 'equals', value: 'visible' },
    ];
    settings.globalFilters.tags.exclusions.rules = [{ field: 'tag', predicate: 'contains', value: '/^secret\\//' }];
    const result = catalog();
    expect(result.items.map(item => item.key)).toEqual(originalKeys);
    expect(result.annotations[0]!.annotation.tags.list).toEqual(['visible']);
    expect(JSON.stringify(result.items)).not.toContain('secret/');
  });

  it('treats empty or disabled inclusion sets as unrestricted and validates only active sets', () => {
    const { settings, catalog } = sample();
    const originalKeys = catalog().items.map(item => item.key);
    settings.globalFilters.references.inclusions.rules = [{ field: 'title', predicate: 'contains', value: '/[/' }];
    settings.globalFilters.references.inclusions.enabled = false;
    expect(catalog().items.map(item => item.key)).toEqual(originalKeys);
    settings.globalFilters.references.inclusions.enabled = true;
    expect(catalog).toThrow('Invalid filter regex');
    settings.globalFilters.enabled = false;
    expect(catalog().items.map(item => item.key)).toEqual(originalKeys);
  });

  it('removes Reference descendants and keeps other libraries and unrelated References', () => {
    const { settings, records, catalog } = sample();
    records.push({ ...structuredClone(records[0]!), library: { type: 'group', id: 42 }, data: { itemType: 'book', title: 'Other library' } });
    settings.globalFilters.references.exclusions.rules = [{ field: 'title', predicate: 'contains', value: '/ISLAND/i' }];
    const result = catalog();
    expect(result.items.map(item => item.key)).toEqual(['SOLO0001', 'SOLOPDF1', 'SOLOANN1', 'PARENT01']);
    expect(result.references).toHaveLength(3);
    expect(result.annotations.map(context => context.zt.itemKey)).toEqual(['SOLOANN1']);
    expect(projectItemContexts(result, settings).comments).toEqual([]);
  });

  it('uses any matching rule and treats standalone notes and attachments as References', () => {
    const { settings, catalog } = sample();
    settings.globalFilters.references.exclusions.rules = [
      { field: 'note', predicate: 'contains', value: 'standalone' },
      { field: 'title', predicate: 'equals', value: 'standalone PDF' },
    ];
    const result = catalog();
    expect(result.items.some(record => record.key.startsWith('SOLO'))).toBe(false);
    expect(result.references.map(context => context.zt.referenceKey)).toEqual(['PARENT01']);
  });

  it('limits child-note rules to child notes, including notes under attachments', () => {
    const { settings, catalog } = sample();
    settings.globalFilters.comments.exclusions.rules = [{ field: 'note', predicate: 'contains', value: '/child/' }];
    const result = catalog();
    expect(result.items.some(record => record.key.startsWith('CHILD'))).toBe(false);
    expect(result.items.some(record => record.key === 'SOLO0001')).toBe(true);
    expect(result.annotations).toHaveLength(3);
  });

  it('matches multiple annotation colors without removing the parent', () => {
    const { settings, records, catalog } = sample();
    records[3]!.data.annotationColor = '#2EA8E5';
    settings.globalFilters.annotations.exclusions.rules = [{ field: 'annotationColor', predicate: 'is-any-of', value: ['#ffd400', '#2ea8e5'] }];
    expect(catalog().annotations).toEqual([]);
    expect(catalog().references).toHaveLength(3);
    expect(Object.keys(ANNOTATION_COLORS)).toHaveLength(8);
  });

  it('filters every tag view, raw records, search indexes, and bulk-tag inputs without changing Zotero records', async () => {
    const { settings, records, catalog } = sample();
    const original = structuredClone(records);
    settings.globalFilters.tags.exclusions.rules = [{ field: 'tag', predicate: 'starts-with', value: 'secret/' }];
    const result = catalog(), items = projectItemContexts(result, settings);
    for (const value of [result, items, projectReferences(result), projectQueryGraph(result, value => value), taggedItems(result.items)]) {
      expect(JSON.stringify(value)).not.toContain('secret/');
    }
    const context = result.annotations[0]!;
    const templates = new Templates(new MemoryVault(), settings);
    expect(await templates.renderText('{{ raw.annotation.data.tags | map: "tag" | join: "," }}|{{ annotation.tags.string }}|{{ reference.tags.string }}', context))
      .toBe('visible|visible|visible');
    expect(records).toEqual(original);
    expect(context).not.toHaveProperty('tags');
    expect(context.annotation).not.toHaveProperty('tagsProcessed');
    expect(templateFields([context]).some(field => /Processed/.test(field.name))).toBe(false);
  });

  it('applies record rules to original tags before removing excluded tags', () => {
    const { settings, catalog } = sample();
    settings.globalFilters.tags.exclusions.rules = [{ field: 'tag', predicate: 'starts-with', value: 'secret/' }];
    settings.globalFilters.annotations.exclusions.rules = [{ field: 'tags.tag', predicate: 'equals', value: 'secret/annotation' }];
    expect(catalog().annotations.map(context => context.zt.itemKey)).toEqual(['ANNOT002', 'SOLOANN1']);
  });

  it('allows group and master disabling only at ingestion, restoring data on the next load', () => {
    const { settings, catalog } = sample();
    settings.globalFilters.tags.exclusions.rules = [{ field: 'tag', predicate: 'starts-with', value: 'secret/' }];
    settings.globalFilters.annotations.exclusions.rules = [{ field: 'annotationType', predicate: 'equals', value: 'image' }];
    expect(catalog().annotations).toHaveLength(2);
    settings.globalFilters.tags.exclusions.enabled = false;
    expect(JSON.stringify(catalog())).toContain('secret/');
    expect(catalog().annotations).toHaveLength(2);
    settings.globalFilters.enabled = false;
    expect(catalog().annotations).toHaveLength(3);
    settings.globalFilters.enabled = true;
    expect(catalog().annotations).toHaveLength(2);
    expect(settings.globalFilters.tags.exclusions.enabled).toBe(false);
  });

  it('filters automatic tags by type and treats missing types as manual', () => {
    const { settings, records, catalog } = sample();
    records[2]!.data.tags = [{ tag: 'automatic', type: 1 }, { tag: 'manual', type: 0 }, { tag: 'untyped' }];
    settings.globalFilters.tags.exclusions.rules = [{ field: 'type', predicate: 'equals', value: '1' }];
    expect(catalog().annotations[0]!.annotation.tags.list).toEqual(['manual', 'untyped']);
    settings.globalFilters.tags.exclusions.rules[0]!.value = '0';
    expect(catalog().annotations[0]!.annotation.tags.list).toEqual(['automatic']);
  });

  it('keeps exclusions effective across ordinary properties, metadata properties, links, and exports', async () => {
    const { settings, catalog } = sample();
    settings.globalFilters.tags.exclusions.rules = [{ field: 'tag', predicate: 'starts-with', value: 'secret/' }];
    const profile = defaultMetadataPropertyProfile('annotation-tags');
    profile.properties = [{ name: 'selected', type: 'list', template: '{{ tag.name }}' },
      { name: 'raw-tags', type: 'list', template: '{{ raw.annotation.data.tags | map: "tag" }}' }];
    settings.annotationMetadataProperties = [profile];
    const link = defaultNoteLinkMapping(); link.propertyName = 'topics'; settings.annotationNoteLinks = [link];
    const vault = new MemoryVault();
    const result = await new AnnotationExporter(vault, settings, async () => []).export(catalog().annotations);
    expect(result.errors).toEqual([]);
    for (const text of vault.files.values()) expect(String(text)).not.toContain('secret/');
    const text = await vault.read(result.notes[0]!.path);
    expect(text).toContain('[[visible]]');
    expect(text).toContain('raw-tags:');
  });
});

describe('filter conditions', () => {
  it.each([
    ['contains', '/private/i', ['PRIVATE/item'], true], ['equals', '/private/i', ['PRIVATE/item'], false],
    ['starts-with', '/private/i', ['PRIVATE/item'], true], ['ends-with', '/item/i', ['PRIVATE/ITEM'], true],
    ['equals', '/private/m', ['prefix\nprivate'], false], ['equals', '/private/', ['private\n'], false],
    ['starts-with', '/private/m', ['prefix\nprivate'], false], ['ends-with', '/private/m', ['private\nsuffix'], false],
    ['not-equals', 'x', ['x', 'y'], false], ['not-contains', 'x', ['y'], true],
    ['not-contains', 'x', [], false], ['is-empty', '', [], true], ['is-empty', '', ['  '], true],
    ['is-not-empty', '', ['y'], true], ['contains', 'a/b', ['x a/b y'], true],
  ] as const)('%s %s evaluates values consistently', (predicate, value, values, expected) => {
    const match = compileFilterRule({ field: 'title', predicate, value }, 'references');
    expect(match([...values])).toBe(expected);
  });

  it('resets regex state and accepts escaped delimiters', () => {
    const match = compileFilterRule({ field: 'tag', predicate: 'contains', value: '/^private\\//gi' }, 'tags');
    expect(match(['Private/a'])).toBe(true); expect(match(['Private/b'])).toBe(true);
  });

  it.each(['/unclosed', '/[/', '/x/gg', '/x/q'])('rejects invalid regex %s before constructing a catalog', value => {
    const { settings, catalog } = sample(); settings.globalFilters.tags.exclusions.rules = [{ field: 'tag', predicate: 'contains', value }];
    expect(catalog).toThrow();
    settings.globalFilters.tags.exclusions.enabled = false;
    expect(catalog).not.toThrow();
  });

  it('preserves independent settings across save/load and all command variants', async () => {
    let settings = defaultSettings().globalFilters;
    settings.tags.exclusions.rules = [{ field: 'tag', predicate: 'contains', value: 'secret' }];
    const commands = filterCommands(() => settings, async value => { settings = value; });
    for (const kind of ['all', 'references', 'comments', 'annotations', 'tags'] as const) {
      for (const action of ['disable', 'enable', 'toggle'] as const) {
        await commands.find(command => command.id === `${action}-${kind}-filters`)!.callback();
        for (const set of kind === 'all' ? [settings] : Object.values(settings[kind])) expect(set.enabled).toBe(action === 'enable');
      }
    }
    expect(settings.tags.exclusions.rules).toHaveLength(1);
    expect(loadSettings(JSON.parse(JSON.stringify({ globalFilters: settings }))).globalFilters).toEqual(settings);
  });
});

describe('Zotero writes with excluded tags', () => {
  it.each(['annotation', 'reference', 'replacement'] as const)('preserves tags omitted by inclusion during %s edits after cloning the catalog', async kind => {
    const { settings, records, catalog } = sample();
    settings.globalFilters.tags.inclusions.rules = [{ field: 'tag', predicate: 'equals', value: 'visible' }];
    const result = structuredClone(catalog()), api = writeAPI(structuredClone(records));
    if (kind === 'annotation') {
      const writer = new AnnotationWriter(api.client);
      const review = await writer.review([result.annotations[0]!], { kind: 'add-tags', tags: ['new'] });
      expect((await writer.apply(review, () => {}))[0]!.status).toBe('changed');
    } else if (kind === 'reference') {
      const writer = new ReferenceWriter(api.client);
      const review = await writer.review([result.references[0]!], { kind: 'remove-tags', tags: ['visible'] });
      expect((await writer.apply(review, () => {}))[0]!.status).toBe('changed');
    } else {
      const writer = new LibraryTagWriter(api.client);
      const review = await writer.review([{ tag: { library: records[0]!.library!, name: 'visible' }, kind: 'rename', name: 'new' }]);
      expect((await writer.apply(review))[0]!.status).toBe('changed');
    }
    const record = api.records.find(record => record.key === (kind === 'reference' ? 'PARENT01' : 'ANNOT001'))!;
    expect(JSON.stringify(record.data.tags)).toContain('secret/');
  });

  it('still rejects changes to an excluded tag before review', async () => {
    const { settings, records, catalog } = sample();
    settings.globalFilters.tags.exclusions.rules = [{ field: 'tag', predicate: 'starts-with', value: 'secret/' }];
    const context = catalog().annotations[0]!, api = writeAPI(structuredClone(records));
    api.records[2]!.data.tags = [{ tag: 'secret/changed' }, { tag: 'visible' }];
    await expect(new AnnotationWriter(api.client).review([context], { kind: 'add-tags', tags: ['new'] })).rejects.toThrow('changed');
  });
});
