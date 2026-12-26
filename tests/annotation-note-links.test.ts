import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { buildCatalog } from '../src/catalog';
import { defaultSettings, loadSettings } from '../src/defaults';
import { AnnotationExporter } from '../src/exporter';
import { defaultNoteLinkMapping } from '../src/note-links';
import { Templates } from '../src/templates';
import { templateFields } from '../src/template-fields';
import type { Fields, NoteLinkMapping } from '../src/types';
import { fixture, MemoryVault, png } from './fixtures';

function mapping(overrides: Partial<NoteLinkMapping> = {}): NoteLinkMapping {
  return { ...defaultNoteLinkMapping(), propertyName: 'classifiers', ...overrides };
}

function setup(tags: Fields[] = [{ tag: 'Classifiers/Topic/foo bar baz' }], links = [mapping()]) {
  const settings = defaultSettings();
  settings.propertyErrorPolicy = 'stop';
  settings.annotationNoteLinks = links;
  const { records, collections } = fixture();
  records[2]!.data.tags = tags;
  const context = buildCatalog(records, collections, settings).annotations[0]!;
  const vault = new MemoryVault();
  return { settings, records, collections, context, vault, templates: new Templates(vault) };
}

describe('annotation note link properties', () => {
  it('writes quoted wikilinks with spaces and directories through creation, Markdown export, and update', async () => {
    const { settings, context, vault } = setup();
    const exporter = new AnnotationExporter(vault, settings, async () => []);
    const markdown = (await exporter.renderMarkdown(context)).text;
    expect(markdown).toContain('classifiers:\n  - "[[Classifiers/Topic/foo bar baz]]"');
    expect(parse(markdown.split('---\n')[1]!).classifiers).toEqual(['[[Classifiers/Topic/foo bar baz]]']);
    expect(vault.writes).toBe(0);
    const created = await exporter.export([context]);
    expect(created.errors).toEqual([]);
    expect(created.created).toBe(1);
    expect(await vault.read(created.notes[0]!.path)).toBe(markdown);
    expect(vault.files.size).toBe(1); // Destination classifier notes are not created.
    settings.annotationNoteLinks[0]!.baseDirectory = 'Topics';
    const updated = await exporter.export([context]);
    expect(updated.updated).toBe(1);
    expect(await vault.read(updated.notes[0]!.path)).toContain('[[Topics/Classifiers/Topic/foo bar baz]]');
  });

  it.each([
    [true, false, ['manual', 'untyped', 'shared']],
    [false, true, ['shared', 'automatic']],
    [true, true, ['shared', 'automatic', 'manual', 'untyped']],
    [false, false, []],
  ] as const)('filters manual=%s automatic=%s before combining duplicate names', async (manual, automatic, expected) => {
    const { settings, records, collections, templates } = setup([
      { tag: 'untyped' }, { tag: 'shared', type: 0 }, { tag: 'manual', type: 0 },
    ], [mapping({ source: 'annotation-and-reference-tags', includeManualTags: manual, includeAutomaticTags: automatic })]);
    records[0]!.data.tags = [{ tag: 'shared', type: 1 }, { tag: 'automatic', type: 1 }, { tag: 'manual', type: 0 }];
    const context = buildCatalog(records, collections, settings).annotations[0]!;
    const before = structuredClone(context.annotation.tags);
    expect((await templates.properties(settings, context)).classifiers).toEqual(expected.map(name => `[[${name}]]`));
    expect(context.annotation.tags).toEqual(before);
  });

  it('combines multiple mappings per property, preserves order, and deduplicates rendered links', async () => {
    const { settings, context, templates } = setup([{ tag: 'Ecology/Island biogeography' }, { tag: 'other' }], [
      mapping(), mapping({ source: 'reference-collections', pathTemplate: '{{ collection.fullPathName }}' }),
      mapping({ propertyName: 'topics', pathTemplate: '{{ name | upcase }}' }),
    ]);
    expect(await templates.properties(settings, context)).toMatchObject({
      classifiers: ['[[Ecology/Island biogeography]]', '[[other]]'], topics: ['[[ECOLOGY/ISLAND BIOGEOGRAPHY]]', '[[OTHER]]'],
    });
  });

  it('supports general Liquid context, replacement separators, base templates, and display titles', async () => {
    const { settings, context, templates } = setup([{ tag: 'Topic::foo bar baz' }], [mapping({
      baseDirectory: 'Classifiers/{{ reference.citationKey }}', pathTemplate: '{{ tag.name | replace: "::", "/" }}.md',
      titleTemplate: '{{ tag.name | remove: "Topic::" }} (p. {{ annotation.annotationPageLabel }})',
    })]);
    expect((await templates.properties(settings, context)).classifiers).toEqual(['[[Classifiers/lovelace2024/Topic/foo bar baz|foo bar baz (p. 12)]]']);
    settings.annotationNoteLinks[0]!.pathTemplate = '/Root/{{ tag.name | replace: "::", "/" }}';
    settings.annotationNoteLinks[0]!.titleTemplate = '';
    expect((await templates.properties(settings, context)).classifiers).toEqual(['[[Root/Topic/foo bar baz]]']);
  });

  it('allows conditional tag selection and writes an empty list when no value remains', async () => {
    const { settings, context, templates } = setup([{ tag: 'private' }, { tag: 'Classifiers/Topic/foo bar baz' }], [mapping({
      pathTemplate: '{% assign prefix = tag.name | slice: 0, 12 %}{% if prefix == "Classifiers/" %}{{ tag.name }}{% endif %}',
    })]);
    expect((await templates.properties(settings, context)).classifiers).toEqual(['[[Classifiers/Topic/foo bar baz]]']);
    settings.annotationNoteLinks[0]!.pathTemplate = '{% if tag.name == "absent" %}{{ tag.name }}{% endif %}';
    expect((await templates.properties(settings, context)).classifiers).toEqual([]);
  });

  it('constructs links only from tags retained at catalog ingestion', async () => {
    const { settings, records, collections, templates } = setup();
    settings.globalFilters.tags.exclusions.rules = [{ field: 'tag', predicate: 'starts-with', value: 'Classifiers/' }];
    expect((await templates.properties(settings, buildCatalog(records, collections, settings).annotations[0]!)).classifiers).toEqual([]);
    settings.globalFilters.tags.exclusions.enabled = false;
    expect((await templates.properties(settings, buildCatalog(records, collections, settings).annotations[0]!)).classifiers).toEqual(['[[Classifiers/Topic/foo bar baz]]']);
  });

  it('exposes resolved assets and annotation heading in link templates', async () => {
    const { settings, context, vault } = setup(undefined, [mapping({
      titleTemplate: '{{ annotation.heading | clip: 9 }} {{ assets.first.key }} {{ annotationsBase }}',
    })]);
    settings.headingTemplate = 'My heading';
    const result = await new AnnotationExporter(vault, settings, async () => [{ key: 'IMG', kind: 'image', extension: 'png', bytes: png }]).renderMarkdown(context);
    expect(result.text).toContain('[[Classifiers/Topic/foo bar baz|My headin IMG References/Annotations]]');
  });

  it.each([
    { propertyName: 'bad\nname' }, { propertyName: 'title' }, { propertyName: 'reference-bibliographic-note' },
    { propertyName: 'tags' }, { pathTemplate: '../escape' }, { pathTemplate: 'a/../escape' },
    { pathTemplate: '{{ tag.name | unknown_filter }}' }, { titleTemplate: 'bad|title' },
  ])('rejects invalid mapping %j before writing notes or assets', async override => {
    const { settings, context, vault } = setup(undefined, [mapping(override)]);
    const result = await new AnnotationExporter(vault, settings, async () => [{ key: 'IMG', kind: 'image', extension: 'png', bytes: png }]).export([context]);
    expect(result.errors).toHaveLength(1);
    expect(vault.writes).toBe(0);
  });

  it('defaults to no mappings and retains configured mappings across serialization', () => {
    expect(loadSettings({ properties: [] }).annotationNoteLinks).toEqual([]);
    const settings = setup().settings;
    expect(loadSettings(JSON.parse(JSON.stringify(settings))).annotationNoteLinks).toEqual(settings.annotationNoteLinks);
    expect(defaultNoteLinkMapping('reference-collections')).toMatchObject({ pathTemplate: '{{ collection.fullPathName }}', titleTemplate: '', baseDirectory: '' });
  });
});

describe('collection link hierarchy', () => {
  it('adds full paths to direct memberships while preserving native names and source records', async () => {
    const { settings, records, collections, templates } = setup(undefined, [mapping({
      source: 'reference-collections', pathTemplate: '{{ collection.fullPathName }}', titleTemplate: '{{ collection.name }}',
    })]);
    collections.unshift({ key: 'ROOT', version: 1, library: collections[0]!.library, data: { name: 'Reading', parentCollection: false } });
    collections[1]!.data.parentCollection = 'ROOT';
    const before = structuredClone(collections);
    const context = buildCatalog(records, collections, settings).annotations[0]!;
    expect(context.reference.collectionNames).toEqual(['Island biogeography']);
    expect(context.collections).toHaveLength(1);
    expect(context.collections[0]).toMatchObject({ name: 'Island biogeography', fullPathName: 'Reading/Ecology/Island biogeography' });
    expect((await templates.properties(settings, context)).classifiers).toEqual(['[[Reading/Ecology/Island biogeography|Island biogeography]]']);
    expect(collections).toEqual(before);
    expect(await templates.renderText('{% for collection in collections %}{{ collection.fullPathName }}{% endfor %}', context)).toBe('Reading/Ecology/Island biogeography');
    settings.annotationNoteLinks[0]!.pathTemplate = '{{ collection.name }}';
    expect((await templates.properties(settings, context)).classifiers).toEqual(['[[Island biogeography|Island biogeography]]']);
  });

  it('keeps identically keyed collections from different libraries separate', async () => {
    const { settings, records, collections, templates } = setup(undefined, [mapping({ source: 'reference-collections', pathTemplate: '{{ collection.fullPathName }}' })]);
    const group = { type: 'group' as const, id: 88 };
    const groupRecords = records.map(record => ({ ...structuredClone(record), library: group }));
    const groupCollections = collections.map(collection => ({ ...structuredClone(collection), library: group, data: { ...collection.data, name: `Group ${collection.data.name}` } }));
    const catalog = buildCatalog([...records, ...groupRecords], [...collections, ...groupCollections], settings);
    const context = catalog.annotations.find(annotation => annotation.zt.libraryType === 'group')!;
    expect((await templates.properties(settings, context)).classifiers).toEqual(['[[Group Ecology/Group Island biogeography]]']);
  });

  it('uses no collection links for standalone attachments', async () => {
    const { settings, records, collections, templates } = setup(undefined, [mapping({ source: 'reference-collections', pathTemplate: '{{ collection.fullPathName }}' })]);
    delete records[1]!.data.parentItem;
    expect((await templates.properties(settings, buildCatalog(records, collections, settings).annotations[0]!)).classifiers).toEqual([]);
  });

  it('reports missing and cyclic parents instead of inventing a partial hierarchy', () => {
    const { settings, records, collections } = setup();
    collections[0]!.data.parentCollection = 'MISSING';
    expect(() => buildCatalog(records, collections, settings)).toThrow('parent collection MISSING is unavailable');
    collections[0]!.data.parentCollection = 'COLLECT2';
    expect(() => buildCatalog(records, collections, settings)).toThrow('cyclic parent hierarchy');
  });

  it('documents current-value fields and collection hierarchy without needing a connection', () => {
    const fields = templateFields([]);
    for (const name of ['tag.name', 'tag.type', 'collection.name', 'collection.fullPathName', 'collections.fullPathName', 'name']) {
      expect(fields.find(field => field.name === name)?.description).toBeTruthy();
    }
  });
});
