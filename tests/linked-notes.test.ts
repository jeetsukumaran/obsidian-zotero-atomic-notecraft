import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { buildCatalog } from '../src/catalog';
import { defaultSettings, loadSettings } from '../src/defaults';
import { AnnotationExporter } from '../src/exporter';
import { defaultNoteLinkMapping } from '../src/note-links';
import { updateNoteProperties } from '../src/note';
import { fixture, MemoryVault, png } from './fixtures';

const frontmatter = (text: string) => parse(text.split('---\n')[1]!);
function setup() {
  const settings = defaultSettings();
  settings.propertyErrorPolicy = 'stop';
  settings.filenameTemplate = '{{ annotation.key }}';
  settings.annotationsBase = 'Annotations';
  const profile = defaultNoteLinkMapping();
  profile.propertyName = 'topics'; profile.baseDirectory = 'Topics';
  profile.linkedNote.create = true; profile.linkedNote.update = true; profile.linkedNote.backlinkProperty = 'annotations';
  settings.annotationNoteLinks = [profile];
  const { records, collections } = fixture();
  const contexts = () => buildCatalog(records, collections, settings).annotations;
  const vault = new MemoryVault();
  const exporter = new AnnotationExporter(vault, settings, async () => []);
  return { settings, profile, records, collections, contexts, vault, exporter };
}

describe('linked note creation and updates', () => {
  it('renders standard and destination variables, preserves template frontmatter, and updates only configured properties', async () => {
    const { profile, contexts, vault, exporter, records } = setup();
    profile.titleTemplate = '{{ tag.name | capitalize }}';
    profile.linkedNote.template = '---\nkind: topic\n---\n\n# {{ targetTitle }}\n{{ targetPath }}\n{{ annotation.vaultNotePath }}\n{{ annotation.highlight }}\n{{ reference.title }}\n{{ tag.name }}';
    profile.linkedNote.properties = [{ name: 'last-comment', type: 'text', template: '{{ annotation.comment }}' }];
    const created = await exporter.export([contexts()[0]!]);
    expect(created.errors).toEqual([]);
    const text = await vault.read('Topics/theory.md');
    expect(frontmatter(text)).toEqual({ kind: 'topic', 'last-comment': 'Connect this to dispersal models.', annotations: ['[[Annotations/ANNOT001.md]]'] });
    expect(text).toContain('# Theory\nTopics/theory.md\nAnnotations/ANNOT001.md\nDiversity depends on isolation.');
    expect(text).toContain('The evolution of island diversity\ntheory');
    expect(await vault.read(created.notes[0]!.path)).toContain('[[Topics/theory|Theory]]');
    const writes = vault.writes;
    expect((await exporter.export([contexts()[0]!])).errors).toEqual([]);
    expect(vault.writes).toBe(writes);
    records[2]!.data.annotationComment = 'New comment';
    profile.linkedNote.template = 'Must not replace an existing body';
    expect((await exporter.export([contexts()[0]!])).errors).toEqual([]);
    const updated = await vault.read('Topics/theory.md');
    expect(frontmatter(updated)['last-comment']).toBe('New comment');
    expect(updated.split('---\n').slice(2).join('---\n')).toBe(text.split('---\n').slice(2).join('---\n'));
  });

  it('appends unique backlinks from multiple annotations and preserves preexisting links', async () => {
    const { records, contexts, vault, exporter, profile } = setup();
    records[3]!.data.tags = [{ tag: 'theory' }];
    profile.linkedNote.properties = [{ name: 'latest', type: 'text', template: '{{ annotation.key }}' }];
    await vault.create('Topics/theory.md', '---\nannotations: "[[Existing]]"\nunmanaged: keep\n---\n\nUser body  \n');
    const result = await exporter.export(contexts());
    expect(result.errors).toEqual([]);
    expect(frontmatter(await vault.read('Topics/theory.md'))).toEqual({
      unmanaged: 'keep', latest: 'ANNOT002', annotations: ['[[Existing]]', '[[Annotations/ANNOT001.md]]', '[[Annotations/ANNOT002.md]]'],
    });
    expect(await vault.read('Topics/theory.md')).toContain('\n\nUser body  \n');
    const writes = vault.writes;
    profile.linkedNote.properties = [];
    await exporter.export(contexts());
    expect(vault.writes).toBe(writes);
  });

  it('uses vault-file templates, includes, YAML properties, and resolved assets', async () => {
    const { profile, vault, contexts, settings } = setup();
    profile.linkedNote.source = 'file'; profile.linkedNote.templatePath = 'Templates/{{ tag.name }}.md';
    profile.linkedNote.properties = [{ name: 'authors', type: 'list', template: '{{ reference.authors.list }}' }];
    await vault.create('Templates/theory.md', '{% include "Templates/part" %}\n{{ assets.first.path }}\n{{ annotation.vaultNotePath }}');
    await vault.create('Templates/part.md', '# {{ targetTitle }}');
    settings.assetPathTemplate = '_assets/{{ asset.key }}';
    const exporter = new AnnotationExporter(vault, settings, async () => [{ key: 'IMG', kind: 'image', extension: 'png', bytes: png }]);
    const result = await exporter.export([contexts()[0]!]);
    expect(result.errors).toEqual([]);
    expect(await vault.read('Topics/theory.md')).toContain('# theory\nAnnotations/_assets/IMG.png\nAnnotations/ANNOT001.md');
    expect(frontmatter(await vault.read('Topics/theory.md')).authors).toEqual(['Ada Lovelace']);
  });

  it('applies independent create/update switches and allows backlinks to be disabled', async () => {
    const { profile, vault, contexts, exporter } = setup();
    profile.linkedNote.create = false;
    expect((await exporter.export([contexts()[0]!])).errors).toEqual([]);
    expect(vault.exists('Topics/theory.md')).toBe(false);
    profile.linkedNote.create = true; profile.linkedNote.update = false; profile.linkedNote.backlinkEnabled = false;
    profile.linkedNote.template = 'Plain initial text';
    await exporter.export([contexts()[0]!]);
    expect(await vault.read('Topics/theory.md')).toBe('Plain initial text');
    profile.linkedNote.template = 'Replacement'; profile.linkedNote.backlinkEnabled = true;
    await exporter.export([contexts()[0]!]);
    expect(await vault.read('Topics/theory.md')).toContain('Plain initial text');
    expect(frontmatter(await vault.read('Topics/theory.md')).annotations).toEqual(['[[Annotations/ANNOT001.md]]']);
    profile.linkedNote.update = true;
    await exporter.export([contexts()[0]!]);
    expect(frontmatter(await vault.read('Topics/theory.md')).annotations).toEqual(['[[Annotations/ANNOT001.md]]']);
    expect(await vault.read('Topics/theory.md')).toMatch(/Plain initial text$/);
  });

  it('combines profiles sharing a destination in profile order without replacing its body', async () => {
    const { settings, profile, contexts, vault, exporter } = setup();
    const second = structuredClone(profile);
    second.linkedNote.template = 'Second body';
    second.linkedNote.properties = [{ name: 'second', template: '{{ targetTitle }}', type: 'text' }];
    second.linkedNote.backlinkProperty = 'mentions';
    settings.annotationNoteLinks.push(second);
    const result = await exporter.export([contexts()[0]!]);
    expect(result.errors).toEqual([]);
    expect(frontmatter(await vault.read('Topics/theory.md'))).toEqual({ annotations: ['[[Annotations/ANNOT001.md]]'], mentions: ['[[Annotations/ANNOT001.md]]'], second: 'theory' });
    expect(await vault.read('Topics/theory.md')).toContain('# theory');
    expect(await vault.read('Topics/theory.md')).not.toContain('Second body');
  });

  it('never creates or updates linked files during Markdown rendering or skipped annotation generation', async () => {
    const { profile, vault, contexts, exporter } = setup();
    profile.linkedNote.source = 'file'; profile.linkedNote.templatePath = 'Missing template.md';
    expect((await exporter.renderMarkdown(contexts()[0]!)).text).toContain('[[Topics/theory]]');
    expect((await exporter.export([contexts()[0]!], { updateOnly: true })).skipped).toBe(1);
    expect(vault.writes).toBe(0);
    const path = (await exporter.destination(contexts()[0]!)).path;
    await vault.create(path, 'Existing annotation');
    expect((await exporter.export([contexts()[0]!], { createOnly: true })).skipped).toBe(1);
    expect(vault.files.size).toBe(1);
  });

  it.each(['invalid-frontmatter', 'invalid-backlinks', 'invalid-property', 'missing-template', 'annotation-collision', 'asset-collision'])('preflights %s before writing annotation notes or assets', async failure => {
    const { profile, vault, contexts, settings } = setup();
    if (failure === 'invalid-frontmatter') vault.files.set('Topics/theory.md', '---\nbroken: [\n---\nUser body');
    if (failure === 'invalid-backlinks') vault.files.set('Topics/theory.md', '---\nannotations: 42\n---\nUser body');
    if (failure === 'invalid-property') profile.linkedNote.properties = [{ name: 'broken', type: 'number', template: '[' }];
    if (failure === 'missing-template') { profile.linkedNote.source = 'file'; profile.linkedNote.templatePath = 'Missing.md'; }
    if (failure === 'annotation-collision') { profile.baseDirectory = 'Annotations'; profile.pathTemplate = 'ANNOT001'; }
    if (failure === 'asset-collision') settings.assetPathTemplate = '/Topics/theory.md';
    const exporter = new AnnotationExporter(vault, settings, async () => [{ key: 'ASSET', kind: 'attachment', extension: 'md', bytes: png }]);
    const result = await exporter.export([contexts()[0]!]);
    expect(result.errors).toHaveLength(1);
    expect(vault.writes).toBe(0);
  });

  it('merges against current frontmatter when another edit occurs before commit', async () => {
    const { vault, contexts, exporter } = setup();
    await vault.create('Topics/theory.md', '---\nannotations: []\n---\nBody');
    const originalProcess = vault.processFrontMatter.bind(vault);
    vault.processFrontMatter = async (path, update) => {
      if (path === 'Topics/theory.md') vault.files.set(path, '---\nannotations: ["[[Concurrent]]"]\nmanual: 1\n---\nEdited body');
      await originalProcess(path, update);
    };
    expect((await exporter.export([contexts()[0]!])).errors).toEqual([]);
    expect(frontmatter(await vault.read('Topics/theory.md'))).toEqual({ annotations: ['[[Concurrent]]', '[[Annotations/ANNOT001.md]]'], manual: 1 });
    expect(await vault.read('Topics/theory.md')).toMatch(/Edited body$/);
  });

  it('uses host metadata updates, allowing YAML reformatting while preserving body and unmanaged values', async () => {
    const { vault, contexts, exporter } = setup();
    const body = '\nUser body  \n';
    await vault.create('Topics/theory.md', '---\n# YAML comment\nmanual: "unchanged"\nannotations: []\n---\n' + body);
    expect((await exporter.export([contexts()[0]!])).errors).toEqual([]);
    const text = await vault.read('Topics/theory.md');
    expect(frontmatter(text)).toEqual({ manual: 'unchanged', annotations: ['[[Annotations/ANNOT001.md]]'] });
    expect(text.endsWith(body)).toBe(true);
    expect(text).not.toContain('# YAML comment');
  });

  it.each([true, false])('preserves a concurrently created target with updates=%s', async update => {
    const { vault, contexts, exporter, profile } = setup();
    profile.linkedNote.update = update;
    const originalCreate = vault.create.bind(vault);
    vault.create = async (path, text) => {
      if (path === 'Topics/theory.md') { vault.files.set(path, 'Concurrent body'); throw new Error('File already exists'); }
      await originalCreate(path, text);
    };
    expect((await exporter.export([contexts()[0]!])).errors).toEqual([]);
    const target = await vault.read('Topics/theory.md');
    expect(target).toMatch(/Concurrent body$/);
    expect(frontmatter(target).annotations).toEqual(['[[Annotations/ANNOT001.md]]']);
  });

  it('reports a linked-file write failure while retaining the successfully written annotation', async () => {
    const { vault, contexts, exporter } = setup();
    const create = vault.create.bind(vault);
    vault.create = async (path, text) => { if (path === 'Topics/theory.md') throw new Error('Disk error'); await create(path, text); };
    const result = await exporter.export([contexts()[0]!]);
    expect(result.created).toBe(1); expect(result.notes).toHaveLength(1);
    expect(result.errors[0]).toContain('Linked note Topics/theory.md: Disk error');
  });

  it('does not write linked files when the annotation itself cannot be saved', async () => {
    const { vault, contexts, exporter } = setup();
    vault.create = async () => { throw new Error('Annotation write failed'); };
    const result = await exporter.export([contexts()[0]!]);
    expect(result.errors[0]).toContain('Annotation write failed');
    expect(vault.files.size).toBe(0);
  });

  it('prevents a later annotation asset from overwriting a linked note created earlier in the batch', async () => {
    const { vault, contexts, settings } = setup();
    settings.assetPathTemplate = '/Topics/theory';
    const exporter = new AnnotationExporter(vault, settings, async context => context.zt.itemKey === 'ANNOT002'
      ? [{ key: 'ASSET', kind: 'attachment', extension: 'md', bytes: png }] : []);
    const result = await exporter.export(contexts());
    expect(result.created).toBe(1);
    expect(result.errors[0]).toContain('asset path collides with a linked note');
    expect(await vault.read('Topics/theory.md')).toContain('# theory');
  });
});

describe('backlink property templates', () => {
  it.each([
    ['Concept > Foo | Expositions ', 'reference-annotations{% if tag.name contains "|" %}-{{ tag.name | split: "|" | last | strip }}{% endif %}', 'reference-annotations-Expositions'],
    ['Concept > Foo', 'reference-annotations{% if tag.name contains "|" %}-{{ tag.name | split: "|" | last | strip }}{% endif %}', 'reference-annotations'],
    ['Concept > Foo bar baz [Expositions]', 'reference-annotations-{{ tag.name | split: "[" | last | split: "]" | first | strip }}', 'reference-annotations-Expositions'],
    ['Concept > Foo bar baz [Expositions]', 'reference-annotations-{{ tag.name | split: "[" | last | split: "]" | first | strip | downcase }}', 'reference-annotations-expositions'],
    ['Concept > Foo bar baz--Expositions', 'reference-annotations-{{ tag.name | split: "--" | last | strip }}', 'reference-annotations-Expositions'],
    ['Concept > Foo bar baz--Expositions', 'reference-annotations-{{ tag.name | split: "--" | last | strip | downcase }}', 'reference-annotations-expositions'],
  ])('extracts the suffix of %s with %s', async (tag, template, expected) => {
    const { profile, records, contexts, exporter, vault } = setup();
    records[2]!.data.tags = [{ tag }];
    profile.pathTemplate = 'Foo bar baz';
    profile.linkedNote.backlinkProperty = template;
    expect((await exporter.export([contexts()[0]!])).errors).toEqual([]);
    expect(frontmatter(await vault.read('Topics/Foo bar baz.md'))).toEqual({ [expected]: ['[[Annotations/ANNOT001.md]]'] });
  });

  it('groups backlinks by tag suffix on a shared note and deduplicates repeated updates', async () => {
    const { profile, records, contexts, exporter, vault } = setup();
    records[2]!.data.tags = [{ tag: 'Concept > Foo [Expositions]' }, { tag: 'Concept > Foo--Critiques' }];
    records[3]!.data.tags = [{ tag: 'Concept > Foo--Expositions' }];
    profile.pathTemplate = 'Foo';
    profile.linkedNote.update = false;
    profile.linkedNote.backlinkProperty = `{%- if tag.name contains '[' -%}
      {%- assign suffix = tag.name | split: '[' | last | split: ']' | first -%}
      {%- else -%}{%- assign suffix = tag.name | split: '--' | last -%}{%- endif -%}
      reference-annotations-{{ suffix | strip | downcase }}`;
    vault.files.set('Topics/Foo.md', '---\nreference-annotations-expositions: "[[Earlier]]"\nmanual: keep\n---\nUser body');
    expect((await exporter.export(contexts())).errors).toEqual([]);
    expect(frontmatter(await vault.read('Topics/Foo.md'))).toEqual({ manual: 'keep',
      'reference-annotations-expositions': ['[[Earlier]]', '[[Annotations/ANNOT001.md]]', '[[Annotations/ANNOT002.md]]'],
      'reference-annotations-critiques': ['[[Annotations/ANNOT001.md]]'] });
    expect(await vault.read('Topics/Foo.md')).toMatch(/User body$/);
    const writes = vault.writes;
    expect((await exporter.export(contexts())).errors).toEqual([]);
    expect(vault.writes).toBe(writes);
  });

  it.each([
    ['{{ "tags" }}', 'other than tags'],
    ['{{ annotation.comment }}', 'no newlines'], ['{{ tag.name | unknown_filter }}', 'undefined filter'],
    ['{% if tag.name %}', 'not closed'], ['{{ "mapped" }}', 'already configured'],
  ])('rejects invalid rendered names or templates %s before writing', async (template, message) => {
    const { profile, records, contexts, exporter, vault } = setup();
    records[2]!.data.annotationComment = 'bad\nname';
    profile.linkedNote.backlinkProperty = template;
    profile.linkedNote.properties = [{ name: 'mapped', type: 'text', template: 'keep' }];
    const result = await exporter.export([contexts()[0]!]);
    expect(result.errors.join()).toContain(message);
    expect(vault.writes).toBe(0);
  });

  it('does not render a disabled backlink template', async () => {
    const { profile, contexts, exporter, vault } = setup();
    profile.linkedNote.backlinkEnabled = false;
    profile.linkedNote.backlinkProperty = '{{ broken';
    expect((await exporter.export([contexts()[0]!])).errors).toEqual([]);
    expect(await vault.read('Topics/theory.md')).toBe('# theory\n');
  });
});

describe('profile exclusions and migration', () => {
  it('applies profile constraints after global filters', async () => {
    const { settings, profile, records, contexts, exporter, vault } = setup();
    records[2]!.data.tags = [{ tag: 'secret' }, { tag: 'private/topic' }, { tag: 'private/other' }];
    settings.globalFilters.tags.exclusions.rules = [{ field: 'tag', predicate: 'equals', value: '/secret/i' }];
    profile.exclusionPatterns = ['^private/'];
    expect((await exporter.export([contexts()[0]!])).errors).toEqual([]);
    expect([...vault.files.keys()].sort()).toEqual(['Annotations/ANNOT001.md']);
    expect(frontmatter(await vault.read('Annotations/ANNOT001.md')).topics).toEqual([]);
  });

  it('matches collection full paths and rejects invalid profile regexes before writes', async () => {
    const { profile, contexts, exporter, vault } = setup();
    profile.source = 'reference-collections'; profile.pathTemplate = '{{ collection.fullPathName }}';
    profile.exclusionPatterns = ['^Ecology/'];
    expect((await exporter.export([contexts()[0]!])).errors).toEqual([]);
    expect(vault.files.size).toBe(1);
    expect(frontmatter(await vault.read('Annotations/ANNOT001.md')).topics).toEqual([]);
    profile.exclusionPatterns = ['['];
    const writes = vault.writes;
    expect((await exporter.export([contexts()[0]!])).errors[0]).toContain('Profile exclusion line 1');
    expect(vault.writes).toBe(writes);
  });

  it('creates collection notes with the full hierarchy and collection-specific templates', async () => {
    const { profile, contexts, exporter, vault } = setup();
    profile.source = 'reference-collections'; profile.pathTemplate = '{{ collection.fullPathName }}';
    profile.linkedNote.template = '# {{ collection.name }}\n{{ collection.fullPathName }}\n{{ targetPath }}';
    expect((await exporter.export([contexts()[0]!])).errors).toEqual([]);
    const note = await vault.read('Topics/Ecology/Island biogeography.md');
    expect(note).toContain('# Island biogeography\nEcology/Island biogeography\nTopics/Ecology/Island biogeography.md');
    expect(frontmatter(note).annotations).toEqual(['[[Annotations/ANNOT001.md]]']);
  });

  it('loads legacy profiles without enabling file writes and clones nested configuration', () => {
    const { settings, profile } = setup();
    const { exclusionPatterns, linkedNote, ...legacy } = profile;
    const loaded = loadSettings(JSON.parse(JSON.stringify({ annotationNoteLinks: [legacy] })));
    expect(loaded.annotationNoteLinks[0]).toMatchObject({ exclusionPatterns: [], linkedNote: { create: false, update: false, properties: [], backlinkProperty: 'reference-annotations', backlinkEnabled: false } });
    const roundtrip = loadSettings(JSON.parse(JSON.stringify(settings)));
    expect(roundtrip.annotationNoteLinks).toEqual(settings.annotationNoteLinks);
    roundtrip.annotationNoteLinks[0]!.linkedNote.properties.push({ name: 'changed', type: 'text', template: '' });
    expect(profile.linkedNote.properties).toEqual([]);
  });

  it('preserves the body and rejects malformed frontmatter and incompatible backlink types', () => {
    const text = '---\n# Keep comment\nmanual: unchanged\nannotations: ["[[A.md]]"]\n---\n\nUser body  \n';
    expect(updateNoteProperties(text, {}, { property: 'annotations', link: '[[A.md]]' })).toBe(text);
    expect(updateNoteProperties(text, { count: 2 }, { property: 'annotations', link: '[[B.md]]' })).toMatch(/User body  \n$/);
    expect(() => updateNoteProperties('---\nnot closed', {})).toThrow('unclosed');
    expect(() => updateNoteProperties('---\n- a\n---\nbody', {})).toThrow('property map');
  });

  it('handles empty frontmatter and property names that also exist on Object.prototype', () => {
    const text = updateNoteProperties('---\n\n---\nBody', { constructor: 'value' }, { property: '__proto__', link: '[[A.md]]' });
    const properties = frontmatter(text);
    expect(Object.hasOwn(properties, '__proto__')).toBe(true);
    expect(properties.__proto__).toEqual(['[[A.md]]']);
    expect(properties.constructor).toBe('value');
    expect(text).toMatch(/Body$/);
  });
});


describe('linked property maintenance', () => {
  it('defaults backlinks to reference-annotations and preserves old enabled and disabled profiles', async () => {
    const fresh = defaultNoteLinkMapping();
    expect(fresh.linkedNote).toMatchObject({ backlinkEnabled: true, backlinkProperty: 'reference-annotations' });
    const { settings, profile, contexts, vault, exporter } = setup();
    profile.linkedNote.backlinkProperty = fresh.linkedNote.backlinkProperty;
    expect((await exporter.export([contexts()[0]!])).errors).toEqual([]);
    expect(frontmatter(await vault.read('Topics/theory.md'))['reference-annotations']).toEqual(['[[Annotations/ANNOT001.md]]']);
    for (const name of ['annotations', 'custom', '']) {
      const old = JSON.parse(JSON.stringify(settings));
      delete old.annotationNoteLinks[0].linkedNote.backlinkEnabled;
      old.annotationNoteLinks[0].linkedNote.backlinkProperty = name;
      expect(loadSettings(old).annotationNoteLinks[0]!.linkedNote).toMatchObject({ backlinkEnabled: !!name, backlinkProperty: name });
    }
    profile.linkedNote.backlinkEnabled = false;
    profile.linkedNote.properties = [{ name: 'reference-annotations', type: 'text', template: 'manual', ifExists: 'overwrite' }];
    expect((await exporter.export([contexts()[0]!])).errors).toEqual([]);
    expect(frontmatter(await vault.read('Topics/theory.md'))['reference-annotations']).toBe('manual');
  });

  it.each([
    ['list', 'append', ['existing', 'ANNOT001', 'ANNOT002']],
    ['list', 'overwrite', ['ANNOT002']],
    ['list', 'skip', 'existing'],
    ['text', 'overwrite', 'ANNOT002'],
    ['text', 'skip', 'existing'],
  ] as const)('maintains %s properties with %s across annotations', async (type, ifExists, expected) => {
    const { profile, records, contexts, vault, exporter } = setup();
    records[3]!.data.tags = [{ tag: 'theory' }];
    profile.linkedNote.backlinkEnabled = false;
    profile.linkedNote.properties = [{ name: 'values', type, template: '{{ annotation.key }}', ifExists }];
    await vault.create('Topics/theory.md', '---\nvalues: existing\nmanual: keep\n---\nUser body');
    expect((await exporter.export(contexts())).errors).toEqual([]);
    expect(frontmatter(await vault.read('Topics/theory.md'))).toEqual({ values: expected, manual: 'keep' });
    expect(await vault.read('Topics/theory.md')).toMatch(/User body$/);
    if (ifExists !== 'overwrite') {
      const writes = vault.writes;
      await exporter.export(contexts());
      expect(vault.writes).toBe(writes);
    }
  });

  it('creates absent properties with skip, preserves null and false, and collects whole list items', async () => {
    const { profile, contexts, vault, exporter } = setup();
    profile.linkedNote.backlinkEnabled = false;
    profile.linkedNote.template = '---\nnullable: null\nchecked: false\n---\nBody';
    profile.linkedNote.properties = [
      { name: 'names', type: 'list', template: '{{ annotation.tagsCombined.list }}', ifExists: 'skip' },
      { name: 'nullable', type: 'text', template: 'new', ifExists: 'skip' },
      { name: 'checked', type: 'text', template: 'new', ifExists: 'skip' },
    ];
    expect((await exporter.export([contexts()[0]!])).errors).toEqual([]);
    expect(frontmatter(await vault.read('Topics/theory.md'))).toEqual({ nullable: null, checked: false, names: ['islands', 'evolution', 'theory'] });
  });

  it.each(['append', 'skip'] as const)('applies %s to frontmatter edited during commit', async ifExists => {
    const { profile, contexts, vault, exporter } = setup();
    profile.linkedNote.backlinkEnabled = false;
    profile.linkedNote.properties = [{ name: 'values', type: 'list', template: 'incoming', ifExists }];
    await vault.create('Topics/theory.md', 'Body');
    const process = vault.processFrontMatter.bind(vault);
    vault.processFrontMatter = async (path, update) => {
      if (path === 'Topics/theory.md') vault.files.set(path, '---\nvalues: [concurrent]\n---\nEdited body');
      await process(path, update);
    };
    expect((await exporter.export([contexts()[0]!])).errors).toEqual([]);
    expect(frontmatter(await vault.read('Topics/theory.md')).values).toEqual(ifExists === 'append' ? ['concurrent', 'incoming'] : ['concurrent']);
    expect(await vault.read('Topics/theory.md')).toMatch(/Edited body$/);
  });

  it('rejects list values in Number properties and append on non-list properties before writing', async () => {
    const { profile, contexts, vault, exporter } = setup();
    profile.linkedNote.properties = [{ name: 'value', type: 'number', template: '{{ annotation.tagsCombined.list }}', ifExists: 'overwrite' }];
    expect((await exporter.export([contexts()[0]!])).errors[0]).toContain('finite number');
    expect(vault.writes).toBe(0);
    profile.linkedNote.properties[0]!.template = '42';
    profile.linkedNote.properties[0]!.ifExists = 'append';
    expect((await exporter.export([contexts()[0]!])).errors[0]).toContain('only for list properties');
    expect(vault.writes).toBe(0);
  });
});


it('honors a Text keyword property and requires Tags for Obsidian tags', async () => {
  const { profile, contexts, vault, exporter } = setup();
  profile.linkedNote.backlinkEnabled = false;
  profile.linkedNote.properties = [{ name: 'keywords', type: 'text', template: 'one, two', ifExists: 'overwrite' }];
  expect((await exporter.export([contexts()[0]!])).errors).toEqual([]);
  expect(frontmatter(await vault.read('Topics/theory.md')).keywords).toBe('one, two');
  profile.linkedNote.properties[0]!.name = 'tags';
  const writes = vault.writes;
  expect((await exporter.export([contexts()[0]!])).errors[0]).toContain('requires the Tags type');
  expect(vault.writes).toBe(writes);
});
