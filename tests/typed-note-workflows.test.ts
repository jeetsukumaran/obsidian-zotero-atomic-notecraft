import { describe, expect, it, vi } from 'vitest';
import { parse, stringify } from 'yaml';
import { loadTypeRules, parseTypeRules, resolveMappedNote } from '../src/type-mappings';
import { buildCatalog } from '../src/catalog';
import { defaultSettings, loadSettings } from '../src/defaults';
import { AnnotationExporter } from '../src/exporter';
import { BibliographicNoteExporter, defaultCorrespondingBibliographicNotes } from '../src/bibliographic-notes';
import { defaultNoteLinkMapping } from '../src/note-links';
import { typedNoteWorkflowsClient, type TypedNoteIntegration, type TypedNoteWorkflowsClient } from '../src/typed-note-workflows';
import { fixture, MemoryVault } from './fixtures';
import type { App } from 'obsidian';

const frontmatter = (text: string) => parse(text.split('---\n')[1]!);
function setup() {
  const settings = defaultSettings();
  settings.propertyErrorPolicy = 'stop';
  settings.filenameTemplate = '{{ annotation.key }}'; settings.annotationsBase = 'Annotations';
  const profile = defaultNoteLinkMapping('annotation-tags', ['topic', 'concept']);
  profile.propertyName = 'topics'; profile.baseDirectory = 'Topics';
  profile.linkedNote.create = true; profile.linkedNote.update = true;
  profile.linkedNote.backlinkProperty = 'evidence';
  settings.annotationNoteLinks = [profile];
  const { records, collections } = fixture();
  records[3]!.data.tags = [{ tag: 'theory' }];
  const contexts = () => buildCatalog(records, collections, settings).annotations;
  const vault = new MemoryVault();
  const create = vi.fn(async (path: string, text: string) => vault.create(path, text));
  const client: TypedNoteWorkflowsClient = {
    getNoteTypes: () => ['topic', 'concept'], getNoteTypePropertyName: () => 'content-type',
    prepareNote: vi.fn(async options => {
      const path = `Typed/${options.title}.md`;
      return { path, create: async () => {
        const content = `---\n${stringify({ 'content-type': options.noteType, title: options.title, ready: false })}---\nWorkflow body\n`;
        await create(path, content);
        return { path };
      } };
    }),
  };
  const integration: TypedNoteIntegration = { client: () => client, chooseUnmatched: vi.fn(async () => ({ applyToAll: false })) };

  const exporter = new AnnotationExporter(vault, settings, async () => [], integration);
  return { settings, profile, contexts, records, vault, exporter, client, integration, create };
}

describe('Typed Note Workflows linked notes', () => {
  it('defaults new profiles to workflows only when types are available and preserves saved profiles', () => {
    expect(defaultNoteLinkMapping().linkedNote).toMatchObject({ creationMode: 'template', noteType: '' });
    expect(defaultNoteLinkMapping('annotation-tags', ['topic']).linkedNote).toMatchObject({ creationMode: 'typed-note-workflows', noteType: 'topic' });
    const { settings, profile } = setup();
    profile.linkedNote.titleTemplate = '{{ tag.name | split: "/" | last }}';
    expect(loadSettings(JSON.parse(JSON.stringify(settings))).annotationNoteLinks).toEqual(settings.annotationNoteLinks);
    const saved = JSON.parse(JSON.stringify(settings));
    delete saved.annotationNoteLinks[0].linkedNote.creationMode; delete saved.annotationNoteLinks[0].linkedNote.noteType;
    delete saved.annotationNoteLinks[0].linkedNote.titleTemplate;
    expect(loadSettings(saved).annotationNoteLinks[0]!.linkedNote).toMatchObject({ creationMode: 'template', noteType: '', titleTemplate: '' });
  });

  it('uses only the native destination, body, and defaults while coordinating links and backlinks', async () => {
    const { profile, contexts, vault, exporter, client, create } = setup();
    profile.baseDirectory = '{{ unused | unknown_filter }}';
    profile.pathTemplate = '{{ unused | unknown_filter }}';
    profile.linkedNote.properties = [{ name: 'destination', type: 'text', template: '{{ targetPath }}' }];
    profile.linkedNote.source = 'file'; profile.linkedNote.templatePath = 'Missing unused template.md';
    expect((await exporter.export(contexts())).errors).toEqual([]);
    expect(frontmatter(await vault.read('Typed/theory.md'))).toEqual({ 'content-type': 'topic', title: 'theory', ready: false,
      destination: 'Typed/theory.md', evidence: ['[[Annotations/ANNOT001.md]]', '[[Annotations/ANNOT002.md]]'] });
    expect(await vault.read('Typed/theory.md')).toContain('Workflow body');
    for (const annotation of ['ANNOT001', 'ANNOT002']) {
      expect(frontmatter(await vault.read(`Annotations/${annotation}.md`)).topics).toEqual(['[[Typed/theory]]']);
    }
    expect(client.prepareNote).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('retains template naming and optional type assignment for the template protocol', async () => {
    const { profile, contexts, vault, exporter, client, create } = setup();
    profile.linkedNote.creationMode = 'template';
    profile.linkedNote.template = '---\nmanual: keep\ncontent-type: old\n---\n# {{ targetTitle }}';
    expect((await exporter.export([contexts()[0]!])).errors).toEqual([]);
    expect(frontmatter(await vault.read('Topics/theory.md'))).toEqual({ manual: 'keep', 'content-type': 'topic', evidence: ['[[Annotations/ANNOT001.md]]'] });
    expect(await vault.read('Topics/theory.md')).toContain('# theory');
    expect(client.prepareNote).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it('renders backlink names using the native destination and mapped title', async () => {
    const { profile, contexts, vault, exporter } = setup();
    profile.linkedNote.titleTemplate = '{{ tag.name | capitalize }}';
    profile.linkedNote.backlinkProperty = 'reference-{{ targetPath | split: "/" | first | downcase }}-{{ targetTitle }}-{{ tag.name }}';
    expect((await exporter.export(contexts())).errors).toEqual([]);
    expect(frontmatter(await vault.read('Typed/Theory.md'))['reference-typed-Theory-theory']).toEqual(['[[Annotations/ANNOT001.md]]', '[[Annotations/ANNOT002.md]]']);
  });

  it.each(['typed-note-workflows', 'template'] as const)('protects the type from rendered backlinks in %s mode', async mode => {
    const { profile, contexts, exporter, vault, create } = setup();
    profile.linkedNote.creationMode = mode;
    profile.linkedNote.backlinkProperty = 'content-{{ "type" }}';
    expect((await exporter.export([contexts()[0]!])).errors.join()).toContain('already configured');
    expect(vault.writes).toBe(0); expect(create).not.toHaveBeenCalled();
  });

  it('checks additional properties and backlinks before native creation', async () => {
    const { profile, contexts, exporter, vault, create } = setup();
    profile.linkedNote.properties = [{ name: 'invalid', type: 'number', template: 'not a number' }];
    expect((await exporter.export([contexts()[0]!])).errors).toHaveLength(1);
    expect(vault.writes).toBe(0); expect(create).not.toHaveBeenCalled();
    profile.linkedNote.properties = [];
    profile.linkedNote.backlinkProperty = '{% if targetPath contains "Typed/" %}tags{% else %}sources{% endif %}';
    expect((await exporter.export([contexts()[0]!])).errors.join()).toContain('other than tags');
    expect(vault.writes).toBe(0); expect(create).not.toHaveBeenCalled();
  });

  it('resolves the native destination for backlinks with creation and updates disabled', async () => {
    const { profile, contexts, exporter, vault, create } = setup();
    profile.linkedNote.update = false; profile.linkedNote.create = false;
    profile.linkedNote.properties = [{ name: 'ignored', type: 'text', template: 'do not add' }];
    vault.files.set('Typed/theory.md', '---\ncontent-type: topic\ntitle: theory\n---\nExisting workflow note');
    expect((await exporter.export([contexts()[0]!])).errors).toEqual([]);
    expect(frontmatter(await vault.read('Typed/theory.md'))).toEqual({ 'content-type': 'topic', title: 'theory', evidence: ['[[Annotations/ANNOT001.md]]'] });
    expect(frontmatter(await vault.read('Annotations/ANNOT001.md')).topics).toEqual(['[[Typed/theory]]']);
    expect(create).not.toHaveBeenCalled();
  });

  it('allows untyped templates without the other plugin', async () => {
    const { profile, contexts, vault, exporter, integration } = setup();
    profile.linkedNote.creationMode = 'template'; profile.linkedNote.noteType = '';
    integration.client = () => undefined;
    expect((await exporter.export([contexts()[0]!])).errors).toEqual([]);
    expect(frontmatter(await vault.read('Topics/theory.md'))).toEqual({ evidence: ['[[Annotations/ANNOT001.md]]'] });
  });

  it.each(['unavailable', 'removed-type', 'property-conflict', 'backlink-conflict', 'destination-collision'])('rejects %s before writes', async failure => {
    const { profile, contexts, vault, exporter, integration, client, create } = setup();
    if (failure === 'unavailable') integration.client = () => undefined;
    if (failure === 'removed-type') profile.linkedNote.noteType = 'deleted';
    if (failure === 'property-conflict') profile.linkedNote.properties = [{ name: 'content-type', type: 'text', template: 'different' }];
    if (failure === 'backlink-conflict') profile.linkedNote.backlinkProperty = 'content-type';
    if (failure === 'destination-collision') client.prepareNote = vi.fn(async () => ({ path: 'Annotations/ANNOT001.md', create: async () => {
      await create('Annotations/ANNOT001.md', 'Must not write'); return { path: 'Annotations/ANNOT001.md' };
    } }));
    expect((await exporter.export([contexts()[0]!])).errors).toHaveLength(1);
    expect(vault.writes).toBe(0); expect(create).not.toHaveBeenCalled();
  });

  it('uses native destinations for read-only Markdown and does not prepare skipped exports', async () => {
    const { contexts, vault, exporter, client, create } = setup();
    await exporter.export(contexts(), { updateOnly: true });
    expect(client.prepareNote).not.toHaveBeenCalled();
    const rendered = await exporter.renderMarkdown(contexts()[0]!);
    expect(rendered.text).toContain('[[Typed/theory]]');
    expect(client.prepareNote).toHaveBeenCalledExactlyOnceWith({ noteType: 'topic', title: 'theory' });
    expect(vault.writes).toBe(0); expect(create).not.toHaveBeenCalled();
  });

  it('reuses the native destination even when a raw-tag note also exists, preserving both bodies and types', async () => {
    const { contexts, vault, exporter, create } = setup();
    vault.files.set('Topics/theory.md', 'Raw tag body');
    vault.files.set('Typed/theory.md', '---\ncontent-type: other\n---\nExisting body');
    expect((await exporter.export([contexts()[0]!])).errors).toEqual([]);
    expect(await vault.read('Typed/theory.md')).toContain('Existing body');
    expect(frontmatter(await vault.read('Typed/theory.md'))['content-type']).toBe('other');
    expect(await vault.read('Topics/theory.md')).toBe('Raw tag body');
    expect(frontmatter(await vault.read('Annotations/ANNOT001.md')).topics).toEqual(['[[Typed/theory]]']);
    expect(create).not.toHaveBeenCalled();
  });

  it('reports native creation races and preserves the concurrent file', async () => {
    const { contexts, vault, exporter, create } = setup();
    create.mockImplementation(async path => { vault.files.set(path, 'Concurrent body'); throw new Error('Already exists'); });
    expect((await exporter.export([contexts()[0]!])).errors[0]).toContain('Already exists');
    expect(await vault.read('Typed/theory.md')).toBe('Concurrent body');
    expect(vault.exists('Annotations/ANNOT001.md')).toBe(false);
  });

  it('refuses to construct a typed link without a resolver', async () => {
    const { settings, contexts, exporter } = setup();
    await expect(exporter.templates.annotationNoteLinks(settings, contexts()[0]!)).rejects.toThrow('destination resolver');
  });
});



describe('typed note titles', () => {
  it.each(['fixed', 'inline', 'file'] as const)('uses the profile title template with %s types while retaining original tags for matching', async source => {
    const { profile, records, contexts, vault, exporter, client, integration } = setup();
    const tag = '/Classifiers/Subject/Information theory';
    records[2]!.data.tags = records[3]!.data.tags = [{ tag }];
    profile.baseDirectory = '';
    profile.linkedNote.typeSource = source;
    profile.linkedNote.titleTemplate = '{{ tag.name | split: "/" | last }}';
    profile.linkedNote.properties = [
      { name: 'resolved-title', type: 'text', template: '{{ targetTitle }}' },
      { name: 'original-tag', type: 'text', template: '{{ tag.name }}' },
    ];
    const mappings = [{ pattern: '^/?Classifiers/Subject/(.+)$', type: 'concept' }];
    profile.linkedNote.typeMappings = stringify(mappings);
    profile.linkedNote.typeMappingPath = 'Rules.md';
    vault.files.set('Rules.md', '---\n' + stringify({ 'zoterotag-notetype-mappings': mappings }) + '---\n');
    expect((await exporter.export(contexts())).errors).toEqual([]);
    expect(client.prepareNote).toHaveBeenCalledWith(expect.objectContaining({ title: 'Information theory', noteType: source === 'fixed' ? 'topic' : 'concept' }));
    expect(integration.chooseUnmatched).not.toHaveBeenCalled();
    expect(frontmatter(await vault.read('Typed/Information theory.md'))).toMatchObject({
      title: 'Information theory', 'resolved-title': 'Information theory', 'original-tag': tag,
      evidence: ['[[Annotations/ANNOT001.md]]', '[[Annotations/ANNOT002.md]]'],
    });
    expect(frontmatter(await vault.read('Annotations/ANNOT001.md')).topics).toEqual(['[[Typed/Information theory]]']);
  });

  it.each(['inline', 'file'] as const)('takes the title and type from the same first %s rule without evaluating the unused profile template', async source => {
    const { profile, records, contexts, vault, exporter, client } = setup();
    records[2]!.data.tags = records[3]!.data.tags = [{ tag: 'kind/concept/Information theory' }];
    profile.linkedNote.typeSource = source;
    profile.linkedNote.titleTemplate = '{{ tag.name | unknown_filter }}';
    const mappings = [{ pattern: '^kind/(?<kind>concept|topic)/(?<title>.+)$', type: '$<kind>', title: source === 'inline' ? '$<title>' : '$2' },
      { pattern: '.*', type: 'topic', title: 'Wrong rule' }];
    profile.linkedNote.typeMappings = stringify(mappings);
    profile.linkedNote.typeMappingPath = 'Rules.md';
    vault.files.set('Rules.md', '---\n' + stringify({ 'zoterotag-notetype-mappings': mappings }) + '---\n');
    expect((await exporter.export([contexts()[0]!])).errors).toEqual([]);
    expect(client.prepareNote).toHaveBeenCalledWith(expect.objectContaining({ noteType: 'concept', title: 'Information theory' }));
    expect(frontmatter(await vault.read('Typed/Information theory.md')).title).toBe('Information theory');
    expect(frontmatter(await vault.read('Annotations/ANNOT001.md')).topics).toEqual(['[[Typed/Information theory]]']);
  });

  it('applies the default title separately to unmatched tags while applying the assigned type to all', async () => {
    const { profile, records, contexts, vault, exporter, client, integration } = setup();
    records[2]!.data.tags = records[3]!.data.tags = [{ tag: 'kind/one' }, { tag: 'kind/two' }];
    profile.linkedNote.typeSource = 'inline';
    profile.linkedNote.titleTemplate = '{{ tag.name | split: "/" | last }}';
    integration.chooseUnmatched = vi.fn(async () => ({ applyToAll: true, noteType: 'concept' }));
    expect((await exporter.export(contexts())).errors).toEqual([]);
    expect(integration.chooseUnmatched).toHaveBeenCalledExactlyOnceWith('kind/one', ['topic', 'concept']);
    for (const title of ['one', 'two']) {
      expect(client.prepareNote).toHaveBeenCalledWith(expect.objectContaining({ noteType: 'concept', title }));
      expect(frontmatter(await vault.read(`Typed/${title}.md`)).title).toBe(title);
    }
  });

  it('uses collection variables for fixed-type note titles and outgoing link aliases', async () => {
    const { profile, contexts, vault, exporter, client } = setup();
    profile.source = 'reference-collections';
    profile.linkedNote.titleTemplate = '{{ collection.name }} notes';
    const context = contexts()[0]!;
    expect((await exporter.export([context])).errors).toEqual([]);
    for (const collection of context.collections) {
      const title = `${collection.name} notes`;
      expect(client.prepareNote).toHaveBeenCalledWith(expect.objectContaining({ title }));
      expect(frontmatter(await vault.read('Annotations/ANNOT001.md')).topics).toContain(`[[Typed/${title}]]`);
    }
  });

  it('uses the profile default for blank rule titles and resolves read-only aliases without writing', async () => {
    const { profile, contexts, vault, exporter, client } = setup();
    profile.linkedNote.typeSource = 'inline';
    profile.linkedNote.typeMappings = stringify([{ pattern: '^theory$', type: 'topic', title: '  ' }]);
    profile.linkedNote.titleTemplate = '{{ tag.name | capitalize }}';
    expect((await exporter.renderMarkdown(contexts()[0]!)).text).toContain('[[Typed/Theory]]');
    expect(client.prepareNote).toHaveBeenCalledWith({ noteType: 'topic', title: 'Theory' });
    expect(vault.writes).toBe(0);
  });

  it.each(['template-empty', 'capture-empty', 'template-invalid-link', 'capture-invalid-link'])('rejects %s before delegated creation', async failure => {
    const { profile, contexts, vault, exporter, client } = setup();
    if (failure.startsWith('template')) profile.linkedNote.titleTemplate = failure.endsWith('empty') ? '{{ missing }}' : 'bad|title';
    else {
      profile.linkedNote.typeSource = 'inline';
      profile.linkedNote.titleTemplate = 'Must not hide an empty expansion';
      profile.linkedNote.typeMappings = stringify([{ pattern: '^(theory)(.*)$', type: 'topic', title: failure.endsWith('empty') ? '$2' : '$1|bad' }]);
      expect(await loadTypeRules(profile.linkedNote, path => vault.read(path))).toHaveLength(1);
    }
    expect((await exporter.export([contexts()[0]!])).errors[0]).toContain(failure.endsWith('empty') ? 'title for “theory” is empty' : 'Link titles cannot');
    expect(client.prepareNote).not.toHaveBeenCalled(); expect(vault.writes).toBe(0);
  });

  it('does not evaluate captured title text as Liquid', () => {
    const rules = parseTypeRules(stringify([{ pattern: '^kind/(.+)$', type: 'topic', title: '$1' }]));
    expect(resolveMappedNote(rules, 'kind/{{ annotation.key }}', ['topic'])).toEqual({ noteType: 'topic', title: '{{ annotation.key }}' });
  });
});

describe('regex tag-to-type rules', () => {
  it.each([
    ['^kind/(concept|topic)/', '$1', 'kind/concept/name', 'concept'],
    ['(?<=kind/)(concept)(?=/)', 'prefix-$1', 'kind/concept/name', 'prefix-concept'],
    ['(?<kind>concept)', '$<kind>', 'before-concept-after', 'concept'],
    ['(con)(cept)', '$2-$1', 'concept', 'cept-con'],
    ['(a)(b)(c)(d)(e)(f)(g)(h)(i)(j)', '$10$1', 'abcdefghij', 'ja'],
    ['(concept)', '$12', 'concept', 'concept2'],
    ['(?=(concept))', '$1', 'concept', 'concept'],
    ['^(concept)?$', 'type$1', '', 'type'],
    ['concept', '$&', 'before-concept-after', 'concept'],
    ['(concept)', '$$$1', 'concept', '$concept'],
    ['concept', '$$1', 'concept', '$1'],
    ['concept', "$`$&$'", 'pre-concept-post', 'pre-concept-post'],
  ])('expands type %s → %s with native replacement semantics', (pattern, type, tag, expected) => {
    const rules = parseTypeRules(stringify([{ pattern, type, title: type }]));
    expect(resolveMappedNote(rules, tag, [expected])).toEqual({ noteType: expected, title: expected });
    expect(resolveMappedNote(rules, tag, [expected])).toEqual({ noteType: expected, title: expected });
  });

  it('rejects an unavailable expansion from the first match instead of trying later rules', () => {
    const rules = parseTypeRules(stringify([{ pattern: '^kind/(\\w+)/', type: '$1' }, { pattern: '.*', type: 'topic' }]));
    expect(() => resolveMappedNote(rules, 'kind/missing/name', ['topic'])).toThrow('unavailable note type “missing”');
    expect(() => resolveMappedNote(rules, 'kind/missing/name', ['topic'])).toThrow('kind/missing/name');
    expect(resolveMappedNote(rules, 'unmatched', ['topic'])).toEqual({ noteType: 'topic' });
  });

  it('checks literal dollar signs and missing captures only when a rule matches', () => {
    const rules = parseTypeRules(stringify([{ pattern: '.*', type: '$$missing' }]));
    expect(() => resolveMappedNote(rules, 'tag', ['topic'])).toThrow('unavailable note type “$missing”');
    for (const type of ['$2', '$<missing>', '$1']) {
      const rules = parseTypeRules(stringify([{ pattern: '^(?<kind>concept)?$', type }]));
      expect(() => resolveMappedNote(rules, '', ['topic'])).toThrow('unavailable note type');
    }
  });

  it.each(['inline', 'file'] as const)('creates through the native workflow with expanded types from %s rules', async source => {
    const { profile, records, contexts, vault, exporter, client, integration } = setup();
    records[2]!.data.tags = records[3]!.data.tags = [{ tag: 'kind/concept/name' }];
    profile.linkedNote.typeSource = source;
    const mappings = [{ pattern: '^kind/(?<kind>concept|topic)/', type: '$<kind>' }];
    profile.linkedNote.typeMappings = stringify(mappings);
    profile.linkedNote.typeMappingPath = 'Rules.md';
    vault.files.set('Rules.md', '---\n' + stringify({ 'zoterotag-notetype-mappings': mappings }) + '---\n# Rule documentation');
    expect((await exporter.export([contexts()[0]!])).errors).toEqual([]);
    expect(frontmatter(await vault.read('Typed/kind/concept/name.md'))['content-type']).toBe('concept');
    expect(client.prepareNote).toHaveBeenCalledWith(expect.objectContaining({ noteType: 'concept', title: 'kind/concept/name' }));
    expect(integration.chooseUnmatched).not.toHaveBeenCalled();
  });

  it.each(['inline', 'file'] as const)('rejects unavailable expanded types from %s rules before creating files', async source => {
    const { profile, records, contexts, vault, exporter, integration, create } = setup();
    records[2]!.data.tags = records[3]!.data.tags = [{ tag: 'kind/missing/name' }];
    profile.linkedNote.typeSource = source;
    const mappings = [{ pattern: '^kind/(\\w+)/', type: '$1' }];
    profile.linkedNote.typeMappings = stringify(mappings);
    profile.linkedNote.typeMappingPath = 'Rules.md';
    vault.files.set('Rules.md', '---\n' + stringify({ 'zoterotag-notetype-mappings': mappings }) + '---\n');
    const result = await exporter.export([contexts()[0]!]);
    expect(result.errors[0]).toContain('unavailable note type “missing”');
    expect(vault.writes).toBe(0); expect(create).not.toHaveBeenCalled();
    expect(integration.chooseUnmatched).not.toHaveBeenCalled();
  });

  it.each(['', '   \n', '[]'])('accepts empty mappings: %j', text => {
    expect(parseTypeRules(text)).toEqual([]);
  });

  it('honors rule order and flags without carrying match state across tags', () => {
    const rules = parseTypeRules("- pattern: '^theory'\n  type: concept\n  flags: i\n- pattern: '.*'\n  type: topic");
    for (let n = 0; n < 2; n++) expect(rules.find(rule => rule.pattern.test('Theory/subtag'))?.noteType).toBe('concept');
    expect(rules.find(rule => rule.pattern.test('other'))?.noteType).toBe('topic');
    expect(parseTypeRules("'^x$': topic")[0]!.pattern.test('x')).toBe(true);
  });

  it.each([
    ["- pattern: '['\n  type: topic", 'regular expression'],
    ["- pattern: '.*'\n  type: topic\n  flags: g", 'flags'],
    ["- pattern: '.*'\n  type: topic\n  flags: ii", 'regular expression'],
    ["- pattern: '.*'\n  type: topic\n  typo: 1", 'use only'],
    ["- pattern: '.*'\n  type: topic\n  title: 7", 'title must be text'],
    ["'a': topic\n'a': topic", 'YAML'],
  ])('rejects malformed rules: %s', (text, error) => {
    expect(() => parseTypeRules(text)).toThrow(error);
  });

  it.each(['inline', 'file'] as const)('applies %s regex rules to retained tag names', async source => {
    const tag = 'Theory/subtag', noteType = 'concept';
    const { profile, settings, records, contexts, vault, exporter, integration } = setup();
    records[2]!.data.tags = records[3]!.data.tags = [{ tag: 'Theory/subtag' }];
    profile.linkedNote.typeSource = source;
    profile.linkedNote.typeMappings = "- pattern: '^Theory/'\n  type: concept\n- pattern: '.*'\n  type: topic";
    profile.linkedNote.typeMappingPath = 'Rules.md';
    vault.files.set('Rules.md', '---\n' + stringify({ 'zoterotag-notetype-mappings': parse(profile.linkedNote.typeMappings) }) + '---\n# Mapping notes\nOrdinary Markdown body.');
    expect((await exporter.export([contexts()[0]!])).errors).toEqual([]);
    expect(frontmatter(await vault.read(`Typed/${tag}.md`))['content-type']).toBe(noteType);
    expect(integration.chooseUnmatched).not.toHaveBeenCalled();
  });

  it('reads only the zoterotag-notetype-mappings property from a Markdown note frontmatter', async () => {
    const { profile } = setup();
    profile.linkedNote.typeSource = 'file'; profile.linkedNote.typeMappingPath = 'Rules.md';
    const text = "\uFEFF---\r\ntitle: Tag mapping reference\r\nmappings: unrelated\r\nzoterotag-notetype-mappings:\r\n  '2': concept\r\n  '1': topic\r\n---\r\n# Notes\r\nBody text and YAML-looking examples are ignored: [\r\n";
    const read = vi.fn(async () => text);
    const rules = await loadTypeRules(profile.linkedNote, read);
    expect(read).toHaveBeenCalledWith('Rules.md');
    expect(rules.find(rule => rule.pattern.test('12'))?.noteType).toBe('concept');
  });

  it('accepts a frontmatter mapping list with flags or an explicitly empty list', async () => {
    const { profile } = setup();
    profile.linkedNote.typeSource = 'file'; profile.linkedNote.typeMappingPath = 'Rules.md';
    const rules = await loadTypeRules(profile.linkedNote, async () =>
      "---\nzoterotag-notetype-mappings:\n  - pattern: '^theory'\n    type: concept\n    flags: i\n---\nBody\n");
    expect(rules.find(rule => rule.pattern.test('Theory'))?.noteType).toBe('concept');
    expect(await loadTypeRules(profile.linkedNote, async () => '---\nzoterotag-notetype-mappings: []\n---\n')).toEqual([]);
  });

  it.each([
    ["'^theory': concept", 'frontmatter'],
    ["```yaml\n'^theory': concept\n```", 'frontmatter'],
    ['---\ntitle: Mapping notes\n---\n', 'zoterotag-notetype-mappings property'],
    ["---\nmappings:\n  '^theory': concept\n---\n", 'zoterotag-notetype-mappings property'],
    ['---\nzoterotag-notetype-mappings: [\n---\n', 'Invalid note frontmatter'],
    ["---\nzoterotag-notetype-mappings:\n  '^theory': concept\n", 'unclosed'],
    ['---\nzoterotag-notetype-mappings: true\n---\n', 'tag-to-type mappings'],
    ["---\nzoterotag-notetype-mappings:\n  '[': concept\n---\n", 'regular expression'],
  ])('rejects invalid mapping notes before writes: %s', async (text, message) => {
    const { profile, contexts, vault, exporter } = setup();
    profile.linkedNote.typeSource = 'file'; profile.linkedNote.typeMappingPath = 'Rules.md';
    vault.files.set('Rules.md', text);
    expect((await exporter.export(contexts())).errors[0]).toContain(message);
    expect(vault.writes).toBe(0);
  });

  it('requires a Markdown file in the vault', async () => {
    const { profile } = setup();
    profile.linkedNote.typeSource = 'file'; profile.linkedNote.typeMappingPath = 'Rules.yaml';
    const read = vi.fn(async () => "'^theory': concept");
    await expect(loadTypeRules(profile.linkedNote, read)).rejects.toThrow('Markdown note (.md)');
    profile.linkedNote.typeMappingPath = '../Rules.md';
    await expect(loadTypeRules(profile.linkedNote, read)).rejects.toThrow('cannot escape the vault');
    expect(read).not.toHaveBeenCalled();
  });

  it('validates unused rule syntax before any annotation writes', async () => {
    const { profile, contexts, vault, exporter } = setup();
    profile.linkedNote.typeSource = 'inline';
    profile.linkedNote.typeMappings = "- pattern: '^never['\n  type: removed";
    expect((await exporter.export(contexts())).errors[0]).toContain('regular expression');
    expect(vault.writes).toBe(0);
  });

  it.each(['inline', 'file'] as const)('loads %s rule syntax without plugin or type availability and ignores unavailable unmatched targets', async source => {
    const { profile, contexts, vault, exporter } = setup();
    profile.linkedNote.typeSource = source;
    const mappings = [{ pattern: '^never$', type: 'Classifier--$' }, { pattern: '^theory$', type: 'topic' }];
    profile.linkedNote.typeMappings = stringify(mappings);
    profile.linkedNote.typeMappingPath = 'Rules.md';
    vault.files.set('Rules.md', '---\n' + stringify({ 'zoterotag-notetype-mappings': mappings }) + '---\n');
    expect(await loadTypeRules(profile.linkedNote, path => vault.read(path))).toHaveLength(2);
    expect((await exporter.export([contexts()[0]!])).errors).toEqual([]);
    expect(frontmatter(await vault.read('Typed/theory.md'))['content-type']).toBe('topic');
  });

  it.each(['inline', 'file'] as const)('checks current types at execution after loading %s rules', async source => {
    const { profile, contexts, vault, exporter, client, create } = setup();
    profile.linkedNote.typeSource = source;
    const mappings = [{ pattern: '^theory$', type: 'future' }];
    profile.linkedNote.typeMappings = stringify(mappings);
    profile.linkedNote.typeMappingPath = 'Rules.md';
    vault.files.set('Rules.md', '---\n' + stringify({ 'zoterotag-notetype-mappings': mappings }) + '---\n');
    await loadTypeRules(profile.linkedNote, path => vault.read(path));
    expect((await exporter.export([contexts()[0]!])).errors[0]).toContain('unavailable note type “future”');
    expect(vault.writes).toBe(0); expect(create).not.toHaveBeenCalled();
    client.getNoteTypes = () => ['future'];
    expect((await exporter.export([contexts()[0]!])).errors).toEqual([]);
    expect(frontmatter(await vault.read('Typed/theory.md'))['content-type']).toBe('future');
    client.getNoteTypes = () => [];
    const writes = vault.writes;
    expect((await exporter.export([contexts()[0]!])).errors[0]).toContain('unavailable note type “future”');
    expect(vault.writes).toBe(writes);
  });

  it.each(['skip', 'assign'])('asks once and applies %s to all unmatched tags in this export', async action => {
    const { profile, records, contexts, vault, exporter, integration } = setup();
    records[2]!.data.tags = records[3]!.data.tags = [{ tag: 'one' }, { tag: 'two' }, { tag: 'theory' }];
    profile.linkedNote.typeSource = 'inline';
    profile.linkedNote.typeMappings = "'^theory$': topic";
    integration.chooseUnmatched = vi.fn(async () => ({ applyToAll: true, noteType: action === 'assign' ? 'concept' : undefined }));
    expect((await exporter.export(contexts())).errors).toEqual([]);
    expect(integration.chooseUnmatched).toHaveBeenCalledTimes(1);
    const links = frontmatter(await vault.read('Annotations/ANNOT001.md')).topics;
    expect(links).toContain('[[Typed/theory]]');
    expect(frontmatter(await vault.read('Typed/theory.md'))['content-type']).toBe('topic');
    expect(vault.exists('Typed/one.md')).toBe(action === 'assign');
    expect(vault.exists('Typed/two.md')).toBe(action === 'assign');
    if (action === 'assign') expect(frontmatter(await vault.read('Typed/two.md'))['content-type']).toBe('concept');
    await exporter.export([contexts()[0]!]);
    expect(integration.chooseUnmatched).toHaveBeenCalledTimes(2);
  });

  it('asks separately without apply-to-all and remembers repeated tags during a batch', async () => {
    const { profile, records, contexts, exporter, integration } = setup();
    records[2]!.data.tags = records[3]!.data.tags = [{ tag: 'one' }, { tag: 'two' }];
    profile.linkedNote.typeSource = 'inline';
    integration.chooseUnmatched = vi.fn(async name => ({ applyToAll: false, noteType: name === 'one' ? 'concept' : undefined }));
    expect((await exporter.export(contexts())).errors).toEqual([]);
    expect(integration.chooseUnmatched).toHaveBeenCalledTimes(2);
  });

  it('cancels before writes when an unmatched decision is dismissed', async () => {
    const { profile, contexts, vault, exporter, integration } = setup();
    profile.linkedNote.typeSource = 'inline';
    integration.chooseUnmatched = async () => undefined;
    const result = await exporter.export(contexts());
    expect(result.cancelled).toBe(true); expect(result.errors).toEqual([]); expect(vault.writes).toBe(0);
  });

  it('asks for unmatched types across a clipboard batch without writing files or prompting for paths', async () => {
    const { profile, records, contexts, vault, exporter, integration } = setup();
    records[2]!.data.tags = [{ tag: 'one' }]; records[3]!.data.tags = [{ tag: 'two' }];
    profile.linkedNote.typeSource = 'inline';
    integration.chooseUnmatched = vi.fn(async () => ({ applyToAll: true, noteType: 'concept' }));
    for (const context of contexts()) {
      expect((await exporter.renderMarkdown(context)).text).toContain('[[Typed/');
    }
    expect(integration.chooseUnmatched).toHaveBeenCalledTimes(1);
    expect(vault.writes).toBe(0);
  });

  it('allows a creation profile to follow a link-only profile for the same typed destination', async () => {
    const { settings, profile, contexts, vault, exporter } = setup();
    profile.baseDirectory = 'Typed';
    const linkOnly = structuredClone(profile); linkOnly.propertyName = 'other'; linkOnly.linkedNote.create = false;
    settings.annotationNoteLinks = [linkOnly, profile];
    expect((await exporter.export([contexts()[0]!])).errors).toEqual([]);
    expect(frontmatter(await vault.read('Typed/theory.md'))['content-type']).toBe('topic');
  });

  it('retains written order for regex mapping keys that look like integers', () => {
    const rules = parseTypeRules("'2': concept\n'1': topic");
    expect(rules.find(rule => rule.pattern.test('12'))?.noteType).toBe('concept');
  });

  it('rejects missing or changed rule files before annotation writes', async () => {
    const { profile, contexts, vault, exporter } = setup();
    profile.linkedNote.typeSource = 'file'; profile.linkedNote.typeMappingPath = 'Rules.md';
    expect((await exporter.export(contexts())).errors[0]).toContain('Missing text');
    vault.files.set('Rules.md', "---\nzoterotag-notetype-mappings:\n  '^theory$': removed\n---\n");
    expect((await exporter.export(contexts())).errors[0]).toContain('unavailable');
    expect(vault.writes).toBe(0);
  });

  it('does not discover or select unrelated notes with matching types and titles', async () => {
    const { contexts, vault, exporter, create } = setup();
    const unrelated = '---\ncontent-type: topic\ntitle: theory\n---\nUnrelated';
    vault.files.set('Elsewhere/one.md', unrelated); vault.files.set('Elsewhere/two.md', unrelated);
    expect((await exporter.export([contexts()[0]!])).errors).toEqual([]);
    expect(create).toHaveBeenCalledTimes(1);
    expect(frontmatter(await vault.read('Annotations/ANNOT001.md')).topics).toEqual(['[[Typed/theory]]']);
    expect(await vault.read('Elsewhere/one.md')).toBe(unrelated);
    expect(await vault.read('Elsewhere/two.md')).toBe(unrelated);
  });

  it('applies additional properties to a newly delegated note even when existing-note updates are disabled', async () => {
    const { profile, contexts, vault, exporter } = setup();
    profile.linkedNote.update = false; profile.linkedNote.backlinkEnabled = false;
    profile.linkedNote.properties = [{ name: 'extra', type: 'text', template: 'configured' }];
    expect((await exporter.export([contexts()[0]!])).errors).toEqual([]);
    expect(frontmatter(await vault.read('Typed/theory.md'))).toMatchObject({ extra: 'configured', 'content-type': 'topic', ready: false });
    expect(await vault.read('Typed/theory.md')).toContain('Workflow body');
  });

  it('reuses a chosen workflow destination by path without asking the native operation to overwrite it', async () => {
    const { contexts, vault, exporter, integration, create } = setup();
    vault.files.set('Typed/theory.md', 'Existing workflow body');
    expect((await exporter.export([contexts()[0]!])).errors).toEqual([]);
    expect(create).not.toHaveBeenCalled();
    expect(await vault.read('Typed/theory.md')).toContain('Existing workflow body');
    expect(frontmatter(await vault.read('Annotations/ANNOT001.md')).topics).toEqual(['[[Typed/theory]]']);
  });

  it('leaves disabled property templates unevaluated when reusing the workflow destination', async () => {
    const { profile, contexts, vault, exporter, integration } = setup();
    profile.linkedNote.update = false;
    profile.linkedNote.properties = [{ name: 'ignored', type: 'number', template: 'not a number' }];
    vault.files.set('Typed/theory.md', 'Existing workflow body');
    expect((await exporter.export([contexts()[0]!])).errors).toEqual([]);
    expect(frontmatter(await vault.read('Typed/theory.md'))).toEqual({ evidence: ['[[Annotations/ANNOT001.md]]'] });
  });

});

describe('shared typed destinations across export surfaces', () => {
  const classifierPath = 'Classifiers/Subject/Information theory.md';
  function classifierSetup() {
    const env = setup();
    const { settings, profile, vault, records, client, create } = env;
    const tag = 'Subject > Information theory';
    records[0]!.data.tags = records[2]!.data.tags = records[3]!.data.tags = [{ tag }];
    profile.source = 'annotation-and-reference-tags'; profile.baseDirectory = '';
    profile.propertyName = 'content-classifiers';
    Object.assign(profile.linkedNote, { typeSource: 'file', typeMappingPath: 'Rules.md', backlinkProperty: 'reference-annotations' });
    vault.files.set('Rules.md', '---\n' + stringify({ 'zoterotag-notetype-mappings': [{ pattern: '^\\s*([^>]+?)\\s*>\\s*([^|]+?)\\s*(?:\\|.*)?$', type: 'Classifier--$1', title: '$2' }] }) + '---\n');
    client.getNoteTypes = () => ['Classifier--Subject'];
    client.prepareNote = vi.fn(async options => ({ path: classifierPath, create: async () => {
      await create(classifierPath, '---\n' + stringify({ 'content-type': options.noteType, title: options.title }) + '---\nNative classifier body');
      return { path: classifierPath };
    } }));
    const referenceProfile = structuredClone(profile);
    referenceProfile.source = 'reference-tags'; referenceProfile.linkedNote.backlinkProperty = 'reference-bibliographic-notes';
    settings.bibliographicNoteLinks = [referenceProfile];
    return env;
  }

  it.each(['annotations', 'references', 'combined'] as const)('uses TNW for %s, reuses existing classifiers, and never creates raw-tag duplicates', async surface => {
    const { settings, contexts, vault, exporter, integration, client, create } = classifierSetup();
    const bibliographicNoteExporter = new BibliographicNoteExporter(vault, settings, integration);
    const run = () => surface === 'references' ? bibliographicNoteExporter.export(contexts()) : exporter.export(contexts(),
      surface === 'combined' ? { correspondingBibliographicNotes: { ...defaultCorrespondingBibliographicNotes(settings), enabled: true } } : {});
    const first = await run();
    expect(first.errors).toEqual([]);
    const notes = [...first.notes, ...first.bibliographicNotes?.notes ?? []];
    for (const note of notes) expect(frontmatter(await vault.read(note.path))['content-classifiers']).toEqual(['[[Classifiers/Subject/Information theory]]']);
    const classifier = frontmatter(await vault.read(classifierPath));
    if (surface !== 'references') expect(classifier['reference-annotations']).toEqual(first.notes.map(note => `[[${note.path}]]`));
    if (surface !== 'annotations') expect(classifier['reference-bibliographic-notes']).toEqual((surface === 'references' ? first.notes : first.bibliographicNotes!.notes).map(note => `[[${note.path}]]`));
    expect(client.prepareNote).toHaveBeenCalledExactlyOnceWith({ noteType: 'Classifier--Subject', title: 'Information theory' });
    expect(create).toHaveBeenCalledTimes(1);
    expect(vault.exists('Subject - Information theory.md')).toBe(false);
    const text = await vault.read(classifierPath), writes = vault.writes;
    expect((await run()).errors).toEqual([]);
    expect(await vault.read(classifierPath)).toBe(text);
    expect(vault.writes).toBe(writes);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])('links native destinations without creation (existing=%s), including bibliographic notes and clipboard', async existing => {
    const { profile, settings, contexts, vault, exporter, integration, create } = classifierSetup();
    profile.linkedNote.create = false; settings.bibliographicNoteLinks[0]!.linkedNote.create = false;
    if (existing) vault.files.set(classifierPath, '---\ncontent-type: Classifier--Subject\n---\nKeep existing body');
    expect((await exporter.renderMarkdown(contexts()[0]!)).text).toContain('[[Classifiers/Subject/Information theory]]');
    expect(vault.writes).toBe(0);
    const references = await new BibliographicNoteExporter(vault, settings, integration).export(contexts());
    expect(references.errors).toEqual([]);
    expect(frontmatter(await vault.read(references.notes[0]!.path))['content-classifiers']).toEqual(['[[Classifiers/Subject/Information theory]]']);
    expect(vault.exists(classifierPath)).toBe(existing);
    if (existing) expect(await vault.read(classifierPath)).toContain('Keep existing body');
    expect(create).not.toHaveBeenCalled();
  });

  it('checks reference-output collisions before invoking native creation', async () => {
    const { settings, contexts, vault, integration, client, create } = classifierSetup();
    const exporter = new BibliographicNoteExporter(vault, settings, integration);
    const plan = await exporter.plan(contexts());
    const path = plan.notes[0]!.path;
    client.prepareNote = async () => ({ path, create: async () => { await create(path, 'Must not write'); return { path }; } });
    expect((await exporter.exportPlan(plan)).errors.join()).toContain('collides');
    expect(vault.writes).toBe(0); expect(create).not.toHaveBeenCalled();
  });

  it('deduplicates different tag spellings mapping to the same type and title', async () => {
    const { records, contexts, vault, exporter, client, create } = classifierSetup();
    records[2]!.data.tags = [{ tag: 'Subject > Information theory | claim' }, { tag: 'Subject > Information theory | evidence' }];
    expect((await exporter.export([contexts()[0]!])).errors).toEqual([]);
    expect(client.prepareNote).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledTimes(1);
    expect(frontmatter(await vault.read('Annotations/ANNOT001.md'))['content-classifiers']).toEqual(['[[Classifiers/Subject/Information theory]]']);
  });

  it('rejects competing types that TNW resolves to the same path before creating files', async () => {
    const { settings, profile, contexts, vault, exporter, client, create } = setup();
    const other = structuredClone(profile); other.linkedNote.noteType = 'concept'; settings.annotationNoteLinks.push(other);
    client.prepareNote = async () => ({ path: 'Shared.md', create: async () => { await create('Shared.md', 'No'); return { path: 'Shared.md' }; } });
    expect((await exporter.export([contexts()[0]!])).errors.join()).toContain('same type');
    expect(vault.writes).toBe(0); expect(create).not.toHaveBeenCalled();
  });
});

describe('Typed Note Workflows API adapter', () => {
  const app = (plugin: unknown) => ({ plugins: { plugins: { 'typed-note-workflows': plugin } } }) as unknown as App;
  const api = () => ({ version: 1, getNoteTypes: () => ['topic'], getNoteTypePropertyName: () => 'content-type',
    prepareNote: vi.fn(async () => ({ path: 'Native/note.md', create: vi.fn(async () => ({ path: 'Native/note.md' })) })) });

  it('uses only the public versioned API for discovery, preparation, and native creation', async () => {
    const native = api();
    const client = typedNoteWorkflowsClient(app({ api: native }))!;
    expect(client.getNoteTypes()).toEqual(['topic']); expect(client.getNoteTypePropertyName()).toBe('content-type');
    const plan = await client.prepareNote({ noteType: 'topic', title: 'Theory' });
    expect(native.prepareNote).toHaveBeenCalledExactlyOnceWith({ noteType: 'topic', title: 'Theory' });
    expect(await plan.create()).toEqual({ path: 'Native/note.md' });
  });

  it('rejects missing, old, incomplete, and incompatible integrations without falling back to raw tags', async () => {
    for (const plugin of [undefined, {}, { api: {} }, { createTypedNote: () => undefined },
      { api: { ...api(), version: 2 } }, { api: { ...api(), prepareNote: undefined } }]) {
      expect(typedNoteWorkflowsClient(app(plugin))).toBeUndefined();
    }
  });

  it.each(['/absolute.md', '../escape.md', '.hidden/note.md', 'bad//name.md', 'bad|alias.md', 'bad#heading.md', 'note.txt', 'note.md '])('rejects unusable prepared path %s before creation', async path => {
    const create = vi.fn(async () => ({ path }));
    const client = typedNoteWorkflowsClient(app({ api: { ...api(), prepareNote: async () => ({ path, create }) } }))!;
    await expect(client.prepareNote({ noteType: 'topic', title: 'Theory' })).rejects.toThrow('vault note link');
    expect(create).not.toHaveBeenCalled();
  });

  it('rejects malformed preparations and creation results that depart from the prepared path', async () => {
    const malformed = typedNoteWorkflowsClient(app({ api: { ...api(), prepareNote: async () => ({ path: 'Native/note.md' }) } }))!;
    await expect(malformed.prepareNote({ noteType: 'topic', title: 'Theory' })).rejects.toThrow('invalid prepared note');
    const changed = typedNoteWorkflowsClient(app({ api: { ...api(), prepareNote: async () => ({ path: 'Native/note.md', create: async () => ({ path: 'Other.md' }) }) } }))!;
    await expect((await changed.prepareNote({ noteType: 'topic', title: 'Theory' })).create()).rejects.toThrow('prepared destination');
  });
});

describe('typed creation preflight', () => {
  it.each([false, true])('rejects mixed creation methods for one missing note before either writes (template first=%s)', async templateFirst => {
    const { settings, profile, contexts, vault, exporter, create } = setup();
    const template = structuredClone(profile);
    template.linkedNote.creationMode = 'template'; template.linkedNote.noteType = '';
    template.pathTemplate = '/Typed/theory';
    settings.annotationNoteLinks = templateFirst ? [template, profile] : [profile, template];
    expect((await exporter.export([contexts()[0]!])).errors.join()).toContain('same creation method');
    expect(vault.writes).toBe(0); expect(create).not.toHaveBeenCalled();
  });

  it.each(['annotation', 'reference'] as const)('honors cancellation after preparing a %s linked destination and before creation', async surface => {
    const { settings, profile, contexts, vault, exporter, integration, client, create } = setup();
    const controller = new AbortController();
    const prepare = client.prepareNote;
    client.prepareNote = async options => { const result = await prepare(options); controller.abort(); return result; };
    const referenceProfile = structuredClone(profile); referenceProfile.source = 'reference-tags'; settings.bibliographicNoteLinks = [referenceProfile];
    const result = await (surface === 'annotation' ? exporter : new BibliographicNoteExporter(vault, settings, integration))
      .export([contexts()[0]!], {}, undefined, controller.signal);
    expect(result.cancelled).toBe(true); expect(result.errors).toEqual([]);
    expect(vault.writes).toBe(0); expect(create).not.toHaveBeenCalled();
  });
});
