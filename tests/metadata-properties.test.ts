import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildCatalog } from '../src/catalog';
import { defaultSettings, loadSettings } from '../src/defaults';
import { AnnotationExporter } from '../src/exporter';
import { defaultMetadataPropertyProfile, metadataValues } from '../src/metadata';
import { parseNote } from '../src/note';
import { defaultNoteLinkMapping } from '../src/note-links';
import { PropertyProcessing } from '../src/property-processing';
import { defaultCorrespondingBibliographicNotes, BibliographicNoteExporter } from '../src/bibliographic-notes';
import { Templates } from '../src/templates';
import type { MetadataPropertyProfile, NoteProperty, PropertyErrorPolicy } from '../src/types';
import { fixture, MemoryVault } from './fixtures';

afterEach(() => vi.restoreAllMocks());
const read = async (vault: MemoryVault, path: string) => parseNote(await vault.read(path)).document.toJS();
const row = (name: string, template: string, type: NoteProperty['type'] = 'text'): NoteProperty => ({ name, template, type });

function setup() {
  const settings = defaultSettings(), vault = new MemoryVault();
  settings.properties = []; settings.bibliographicNoteProperties = [];
  settings.annotationsBase = 'Annotations'; settings.filenameTemplate = '{{ annotation.key }}';
  const { records, collections } = fixture(settings);
  records[2]!.data.tags = [{ tag: 'topic/first' }, { tag: 'topic/second' }];
  const contexts = () => buildCatalog(records, collections, settings).annotations;
  return { settings, vault, records, collections, contexts, templates: new Templates(vault, settings) };
}

describe('property resolution', () => {
  it('renders names, skips null and blank names silently, and distinguishes blank values from nil', async () => {
    const { templates } = setup();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await templates.renderProperties([
      row('key-{{ suffix }}', '{{ false }}', 'checkbox'), row('{{ 0 }}', '{{ 0 }}', 'number'),
      row('{{ nil }}', '{{ bad | unknown_filter }}'), row('   ', '{{ bad | unknown_filter }}'),
      row('missing', '{{ missing }}'), row('nil', '\n {{ nil }} \n'), row('null', '{{ null }}'),
      row('kept', '  '), { ...row('skipped', '\n '), emptyValue: 'skip' },
      row('blank', '{{ blank }}'), { ...row('blank-skipped', '{{ blank }}'), emptyValue: 'skip' },
      row('empty-list', '{{ list }}', 'list'), row('literal', 'null'),
    ], { suffix: 'zero', list: [] })).toEqual({ 'key-zero': false, '0': 0, kept: '  ', blank: '', 'empty-list': [], literal: 'null' });
    expect(warn).not.toHaveBeenCalled();
  });

  it('retains nil through assignments, conditions, includes, and render tags', async () => {
    const { templates, vault } = setup();
    vault.files.set('nil.md', '{{ nil }}');
    for (const template of ['{% assign value = nil %}{{ value }}', '{% if true %}{{ nil }}{% endif %}',
      '{% include "nil" %}', '{% render "nil" %}']) {
      expect(await templates.renderProperties([row('absent', template)], {})).toEqual({});
    }
  });

  it('uses one evaluation per field and resolves reserved names before type validation', async () => {
    const { templates, settings } = setup(); settings.propertyErrorPolicy = 'skip-warn';
    const warnings: string[] = [];
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await templates.renderProperties([
      row('{{ field }}', 'Alpha\nalpha\nTwo words', 'tags'), row('{{ field }}', 'not a tags type'),
      row('{{ names }}', 'invalid name'), row('after', 'works'),
    ], { field: 'tags', names: ['bad', 'name'] }, settings, new PropertyProcessing('skip-warn', warnings)))
      .toEqual({ tags: ['Alpha', 'Two-words'], after: 'works' });
    expect(warnings).toHaveLength(2);
  });

  it('merges unique lists across rows while preserving the first scalar on collision', async () => {
    const { templates } = setup(); vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await templates.renderProperties([
      row('same', 'first'), row('{{ key }}', 'second'),
      row('list', 'A\nB', 'list'), row('list', 'B\nC', 'list'),
      row('tags', 'Alpha', 'tags'), row('tags', 'alpha\nBeta', 'tags'),
      row('__proto__', 'literal'), row('constructor', 'also literal'),
    ], { key: 'same' })).toEqual({ same: 'first', list: ['A', 'B', 'C'], tags: ['Alpha', 'Beta'], ['__proto__']: 'literal', constructor: 'also literal' });
  });

  it.each<PropertyErrorPolicy>(['stop', 'ask', 'skip-log', 'skip-warn', 'skip-silent'])('applies %s to rendering, conversion, and collisions', async policy => {
    const { settings, templates } = setup();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {}), warnings: string[] = [];
    const decide = vi.fn(async () => 'skip' as const);
    const processing = new PropertyProcessing(policy, warnings, decide);
    const render = () => templates.renderProperties([
      row('broken', '{{ thing | unknown_filter }}'), row('bad-number', 'NaN', 'number'),
      row('good', 'first'), row('good', 'second'), row('last', 'done'),
    ], {}, settings, processing);
    if (policy === 'stop') await expect(render()).rejects.toThrow('undefined filter');
    else expect(await render()).toEqual({ good: 'first', last: 'done' });
    expect(warnings).toHaveLength(policy === 'skip-warn' ? 3 : 0);
    expect(warn).toHaveBeenCalledTimes(policy === 'skip-silent' ? 0 : policy === 'stop' ? 1 : 3);
    expect(decide).toHaveBeenCalledTimes(policy === 'ask' ? 1 : 0);
  });
});

describe('metadata item selection', () => {
  it('applies profile patterns to the globally retained tag set', () => {
    const { settings, records, contexts } = setup();
    records[2]!.data.tags = [{ tag: 'raw/one' }, { tag: 'raw/private' }, { tag: 'raw/two', type: 1 }];
    settings.globalFilters.tags.exclusions.rules = [{ field: 'tag', predicate: 'ends-with', value: 'private' }];
    const profile = { ...defaultMetadataPropertyProfile('annotation-tags'), inclusionPatterns: ['^raw/'] };
    expect(metadataValues(profile, contexts()[0]!).map(value => value.name)).toEqual(['raw/one']);
  });

  it('matches any inclusion, gives exclusions precedence, and filters tag types before deduplication', () => {
    const { settings, records, contexts } = setup();
    records[0]!.data.tags = [{ tag: 'topic/shared', type: 1 }, { tag: 'reference' }];
    records[2]!.data.tags = [{ tag: 'topic/shared' }, { tag: 'topic/excluded' }, { tag: 'other' }];
    const profile = { ...defaultMetadataPropertyProfile('annotation-and-reference-tags'),
      inclusionPatterns: ['^topic/', '^reference$'], exclusionPatterns: ['excluded$'] };
    expect(metadataValues(profile, contexts()[0]!).map(value => value.name)).toEqual(['reference', 'topic/shared']);
  });

  it('matches full collection paths independently of tag exclusions', () => {
    const { settings, contexts } = setup();
    settings.globalFilters.tags.exclusions.rules = [{ field: 'tag', predicate: 'contains', value: '/.*/' }];
    const profile: MetadataPropertyProfile = { ...defaultMetadataPropertyProfile('reference-collections'),
      inclusionPatterns: ['^Ecology/'], exclusionPatterns: [] };
    expect(metadataValues(profile, contexts()[0]!)).toMatchObject([{ collection: { name: 'Island biogeography', fullPathName: 'Ecology/Island biogeography' } }]);
    profile.exclusionPatterns = ['Island'];
    expect(metadataValues(profile, contexts()[0]!)).toEqual([]);
  });
});

describe('note generation with metadata properties', () => {
  it.each(['annotation', 'reference'] as const)('maps tags and collections into %s notes and merges link lists', async kind => {
    const { settings, vault, contexts } = setup();
    const source = kind === 'annotation' ? 'annotation-tags' : 'reference-tags';
    const tags: MetadataPropertyProfile = { ...defaultMetadataPropertyProfile(source), name: 'Topics',
      properties: [row('seen-{{ tag.name | replace: "/", "-" }}', '{{ tag.type }}', 'number'), row('all', '{{ tag.name }}', 'list')] };
    const collections: MetadataPropertyProfile = { ...defaultMetadataPropertyProfile('reference-collections'), name: 'Collections',
      properties: [row('all', '{{ collection.fullPathName }}', 'list')] };
    settings[kind === 'annotation' ? 'annotationMetadataProperties' : 'bibliographicNoteMetadataProperties'] = [tags, collections];
    const link = { ...defaultNoteLinkMapping(source), propertyName: 'all' };
    settings[kind === 'annotation' ? 'annotationNoteLinks' : 'bibliographicNoteLinks'] = [link];
    const exporter = kind === 'annotation' ? new AnnotationExporter(vault, settings, async () => []) : new BibliographicNoteExporter(vault, settings);
    const result = await exporter.export([contexts()[0]!]);
    expect(result.errors).toEqual([]);
    const values = await read(vault, result.notes[0]!.path);
    const names = kind === 'annotation' ? ['topic/first', 'topic/second'] : ['islands', 'evolution'];
    expect(values.all).toEqual([...names, 'Ecology/Island biogeography', ...names.map(name => `[[${name}]]`)]);
    for (const name of names) expect(values[`seen-${name.replace('/', '-')}`]).toBe(0);
    expect((await exporter.export([contexts()[0]!])).unchanged).toBe(1);
  });

  it('skips only failed metadata rows and reports scalar collisions with ordinary properties', async () => {
    const { settings, vault, contexts } = setup(); settings.propertyErrorPolicy = 'skip-warn';
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    settings.properties = [row('taken', 'original')];
    settings.annotationMetadataProperties = [{ ...defaultMetadataPropertyProfile('annotation-tags'), name: 'Tags',
      properties: [row('taken', '{{ tag.name }}'), row('broken', 'NaN', 'number'), row('all', '{{ tag.name }}', 'list')] }];
    const result = await new AnnotationExporter(vault, settings, async () => []).export([contexts()[0]!]);
    expect(result.errors).toEqual([]); expect(result.warnings).toHaveLength(4);
    expect(await read(vault, result.notes[0]!.path)).toEqual({ taken: 'original', all: ['topic/first', 'topic/second'] });
  });

  it('skips invalid profile patterns under the default error policy', async () => {
    const { settings, vault, contexts } = setup();
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    settings.annotationMetadataProperties = [{ ...defaultMetadataPropertyProfile('annotation-tags'), name: 'Broken', inclusionPatterns: ['['], properties: [row('bad', 'x')] }];
    settings.annotationNoteLinks = [{ ...defaultNoteLinkMapping(), propertyName: 'links', inclusionPatterns: ['['] }];
    const result = await new AnnotationExporter(vault, settings, async () => []).export([contexts()[0]!]);
    expect(result).toMatchObject({ created: 1, errors: [], warnings: [] }); expect(warning).toHaveBeenCalledTimes(2);
  });

  it('renders linked property names and applies append/skip to the resolved names', async () => {
    const { settings, vault, contexts } = setup();
    const link = { ...defaultNoteLinkMapping(), propertyName: 'links-{{ tag.name | split: "/" | last }}', pathTemplate: 'Shared' };
    link.linkedNote.create = true; link.linkedNote.update = true; link.linkedNote.backlinkEnabled = false;
    link.linkedNote.properties = [
      { ...row('from-{{ tag.name | split: "/" | first }}', '{{ tag.name }}', 'list'), ifExists: 'append' },
      { ...row('keep-{{ tag.name | split: "/" | first }}', '{{ tag.name }}'), ifExists: 'skip' },
    ];
    settings.annotationNoteLinks = [link];
    vault.files.set('Shared.md', '---\nfrom-topic: [earlier]\nkeep-topic: original\n---\nUser body');
    const result = await new AnnotationExporter(vault, settings, async () => []).export([contexts()[0]!]);
    expect(result.errors).toEqual([]);
    expect(await read(vault, 'Shared.md')).toEqual({ 'from-topic': ['earlier', 'topic/first', 'topic/second'], 'keep-topic': 'original' });
    expect(await read(vault, result.notes[0]!.path)).toEqual({ 'links-first': ['[[Shared]]'], 'links-second': ['[[Shared]]'] });
    expect(await vault.read('Shared.md')).toContain('User body');
  });

  it('detects a backlink collision with a dynamic linked-property name', async () => {
    const { settings, vault, contexts } = setup(); vi.spyOn(console, 'warn').mockImplementation(() => {});
    const link = { ...defaultNoteLinkMapping(), propertyName: 'links', pathTemplate: 'Shared' };
    link.linkedNote.create = true;
    link.linkedNote.backlinkProperty = 'origin';
    link.linkedNote.properties = [row('{{ "origin" }}', 'collision'), row('good', 'value')];
    settings.annotationNoteLinks = [link];
    const result = await new AnnotationExporter(vault, settings, async () => []).export([contexts()[0]!]);
    expect(result.errors).toEqual([]);
    expect(await read(vault, 'Shared.md')).toEqual({ origin: 'collision', good: 'value' });
  });

  it.each(['{{ nil }}', '   '])('skips blank corresponding-bibliographic-note link names: %s', async name => {
    const { settings, vault, contexts } = setup();
    settings.propertyErrorPolicy = 'stop';
    const result = await new AnnotationExporter(vault, settings, async () => []).export(contexts(), {
      correspondingBibliographicNotes: { ...defaultCorrespondingBibliographicNotes(settings), enabled: true, annotationProperty: name, backlinkProperty: name },
    });
    expect(result.errors).toEqual([]); expect(result.bibliographicNotes?.created).toBe(1);
    for (const note of [...result.notes, ...result.bibliographicNotes!.notes]) expect(await read(vault, note.path)).toEqual({});
  });

  it('renders corresponding-bibliographic-note forward link names for each annotation', async () => {
    const { settings, vault, contexts } = setup();
    settings.propertyErrorPolicy = 'stop';
    const result = await new AnnotationExporter(vault, settings, async () => []).export(contexts(), {
      correspondingBibliographicNotes: { ...defaultCorrespondingBibliographicNotes(settings), enabled: true,
        annotationProperty: 'parent-{{ annotation.annotationType }}', backlinkProperty: '{{ nil }}' },
    });
    expect(result.errors).toEqual([]);
    for (const [index, note] of result.notes.entries()) {
      expect(await read(vault, note.path)).toEqual({ [`parent-${contexts()[index]!.annotation.annotationType}`]: `[[${result.bibliographicNotes!.notes[0]!.path}]]` });
    }
  });

  it.each(['stop', 'ask'] as const)('stops the entire batch before writes with policy %s', async policy => {
    const { settings, vault, contexts } = setup(); vi.spyOn(console, 'warn').mockImplementation(() => {});
    settings.propertyErrorPolicy = policy; settings.properties = [row('broken', 'invalid', 'number')];
    const decide = vi.fn(async () => 'stop' as const);
    const result = await new AnnotationExporter(vault, settings, async () => [], undefined, decide).export(contexts());
    expect(result).toMatchObject({ created: 0, cancelled: true }); expect(result.errors).toHaveLength(1); expect(vault.writes).toBe(0);
    expect(decide).toHaveBeenCalledTimes(policy === 'ask' ? 1 : 0);
  });

  it('shares skip-all across linked and corresponding bibliographic notes, then resets for the next operation', async () => {
    const { settings, vault, contexts } = setup(); vi.spyOn(console, 'warn').mockImplementation(() => {});
    settings.propertyErrorPolicy = 'ask'; settings.properties = settings.bibliographicNoteProperties = [row('broken', 'invalid', 'number')];
    const link = { ...defaultNoteLinkMapping(), propertyName: 'links' }; link.linkedNote.create = true;
    link.linkedNote.properties = [row('broken', 'invalid', 'number')]; settings.annotationNoteLinks = [link];
    const decide = vi.fn(async () => 'skip' as const);
    const exporter = new AnnotationExporter(vault, settings, async () => [], undefined, decide);
    const options = { correspondingBibliographicNotes: { ...defaultCorrespondingBibliographicNotes(settings), enabled: true } };
    const result = await exporter.export(contexts(), options);
    expect(result.errors).toEqual([]); expect(result.bibliographicNotes?.created).toBe(1); expect(decide).toHaveBeenCalledTimes(1);
    await exporter.export(contexts(), options); expect(decide).toHaveBeenCalledTimes(2);
  });

  it('round-trips profiles, blank preferences, and error policy with the same processing defaults for links', () => {
    const { settings } = setup(); settings.propertyErrorPolicy = 'skip-silent';
    settings.annotationNoteLinks = [defaultNoteLinkMapping('reference-collections'), defaultNoteLinkMapping('reference-tags')];
    settings.bibliographicNoteMetadataProperties = [{ ...defaultMetadataPropertyProfile('reference-tags'), name: 'Tags', properties: [{ ...row('{{ tag.name }}', ''), emptyValue: 'skip' }] }];
    expect(loadSettings(JSON.parse(JSON.stringify(settings)))).toEqual(settings);
    expect(loadSettings({}).propertyErrorPolicy).toBe('skip-log');
    expect(loadSettings({}).annotationMetadataProperties).toEqual([]);
  });
});
