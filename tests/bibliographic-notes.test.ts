import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { buildCatalog } from '../src/catalog';
import { defaultSettings, loadSettings } from '../src/defaults';
import { defaultNoteLinkMapping } from '../src/note-links';
import { parseNote } from '../src/note';
import { BibliographicNoteExporter, bibliographicNoteTargets } from '../src/bibliographic-notes';
import { fixture, MemoryVault } from './fixtures';

const properties = (text: string): Record<string, unknown> => parse(text.split('---\n')[1]!);

function setup() {
  const settings = defaultSettings(), vault = new MemoryVault();
  settings.propertyErrorPolicy = 'stop';
  const { records, collections } = fixture(settings);
  records[0]!.data.abstractNote = 'An abstract: with YAML punctuation.';
  const contexts = () => buildCatalog(records, collections, settings).annotations;
  return { settings, vault, records, collections, contexts, exporter: () => new BibliographicNoteExporter(vault, settings) };
}

describe('bibliographic notes', () => {
  it('creates one note per parent reference with the requested defaults and no annotation assets', async () => {
    const { exporter, contexts, vault } = setup();
    const result = await exporter().export(contexts());
    expect(result).toMatchObject({ created: 1, updated: 0, skipped: 0, errors: [], warnings: [] });
    expect([...vault.files.keys()]).toEqual(['References/Bibliographic notes/L/@lovelace2024.md']);
    const text = await vault.read(result.notes[0]!.path);
    expect(properties(text)).toEqual({
      'citation-key': 'lovelace2024', authors: ['Ada Lovelace'], title: 'The evolution of island diversity',
      year: 2024, abstract: 'An abstract: with YAML punctuation.', citation: 'Lovelace, A. (2024). The evolution of island diversity.',
      keywords: ['islands', 'evolution'],
    });
    expect(parseNote(text).body.trim()).toBe('');
    expect((await exporter().export(contexts())).unchanged).toBe(1);
    expect(vault.writes).toBe(1);
  });

  it('uses the author initial and Zotero key when no citation key exists', async () => {
    const { records, exporter, contexts } = setup();
    records[0]!.data.extra = '';
    expect((await exporter().export(contexts())).notes[0]!.path).toBe('References/Bibliographic notes/L/@PARENT01.md');
    records[0]!.data.creators = [];
    expect((await exporter().export(contexts())).notes[0]!.path).toBe('References/Bibliographic notes/P/@PARENT01.md');
  });

  it('formats metadata as APA regardless of a source citation and handles missing bibliographic fields', async () => {
    const { records, contexts, exporter, vault } = setup();
    records[0]!.data.citation = 'A supplied citation';
    let result = await exporter().export(contexts());
    expect(properties(await vault.read(result.notes[0]!.path)).citation).toBe('Lovelace, A. (2024). The evolution of island diversity.');
    records[0]!.data = { itemType: 'book' };
    result = await exporter().export(contexts());
    expect(result.errors).toEqual([]);
    expect(properties(await vault.read(result.notes[0]!.path))).toEqual({ 'citation-key': '', authors: [], citation: '(N.d.).', keywords: [] });
  });

  it('renders independent file templates, catalog tags, and resolved paths without annotation values', async () => {
    const { settings, vault, exporter, contexts } = setup();
    settings.bibliographicNoteTitleSource = 'file'; settings.bibliographicNoteTitleTemplatePath = 'Templates/title.md';
    settings.bibliographicNoteFilenameSource = 'file'; settings.bibliographicNoteFilenameTemplatePath = 'Templates/filename.md';
    settings.bibliographicNoteBodySource = 'file'; settings.bibliographicNoteBodyTemplatePath = 'Templates/body.md';
    vault.files.set('Templates/title.md', '{{ reference.citationKey | upcase }}');
    vault.files.set('Templates/filename.md', '/References/{{ bibliographicNote.title }}');
    vault.files.set('Templates/body.md', '{{ bibliographicNote.title }}\n{{ bibliographicNote.vaultNotePath }}\n{{ reference.tags.string }}\n{{ annotation.key }}');
    const captured = contexts();
    settings.headingTemplate = '{{ missing | nonexistent_filter }}'; settings.blockIDTemplate = 'invalid ^';
    const before = JSON.stringify(captured);
    const result = await exporter().export(captured);
    expect(result.errors).toEqual([]);
    expect(result.notes[0]!.path).toBe('References/LOVELACE2024.md');
    expect(parseNote(await vault.read(result.notes[0]!.path)).body.trim()).toBe('LOVELACE2024\nReferences/LOVELACE2024.md\nislands, evolution');
    expect(JSON.stringify(captured)).toBe(before);
  });

  it('keeps bibliographic-note generation independent of annotation mappings and preserves optional unmanaged fields', async () => {
    const { settings, exporter, contexts, vault } = setup();
    settings.properties = [{ name: 'unrelated', type: 'text', template: 'annotation' }];
    const path = 'References/Bibliographic notes/L/@lovelace2024.md';
    vault.files.set(path, '---\ncustom: keep\ntitle: old\n---\nOld body');
    settings.bibliographicNotePreserveUnmanagedFields = true;
    settings.bibliographicNoteBodyTemplate = 'New body';
    expect((await exporter().export(contexts())).updated).toBe(1);
    expect(properties(await vault.read(path))).toMatchObject({ custom: 'keep', title: 'The evolution of island diversity' });
    expect(properties(await vault.read(path))).not.toHaveProperty('unrelated');
    await exporter().export(contexts(), { preserveUnmanagedFields: false });
    expect(properties(await vault.read(path))).not.toHaveProperty('custom');
    expect(parseNote(await vault.read(path)).body.trim()).toBe('New body');
  });

  it('distinguishes libraries and refuses colliding reference destinations before writing either', async () => {
    const { contexts, exporter, settings, vault } = setup();
    const original = contexts()[0]!, other = structuredClone(original);
    other.zt.libraryIdentity = 'group-2'; other.zt.libraryID = 2; other.zt.libraryType = 'group';
    other.zt.stableID = 'zotero-group-2-ANNOT001';
    expect(bibliographicNoteTargets([original, original, other]).references).toHaveLength(2);
    expect((await exporter().export([original, other])).errors).toHaveLength(2);
    expect(vault.writes).toBe(0);
    settings.bibliographicNoteFilenameTemplate = '{{ zt.libraryIdentity }}/{{ reference.key }}';
    expect((await exporter().export([original, other])).created).toBe(2);
  });

  it('reports standalone attachment annotations as skipped and honors cancellation', async () => {
    const { contexts, exporter, vault } = setup();
    const orphan = contexts()[0]!;
    delete orphan.raw.reference; orphan.reference = {}; orphan.zt.referenceKey = '';
    const result = await exporter().export([orphan, orphan]);
    expect(result).toMatchObject({ created: 0, skipped: 1, errors: [] });
    expect(result.warnings[0]).toContain('no parent reference');
    const controller = new AbortController(); controller.abort();
    expect((await exporter().export(contexts(), {}, undefined, controller.signal)).cancelled).toBe(true);
    expect(vault.writes).toBe(0);
  });

  it('supports reference tag and collection links, linked-note creation, and reference backlinks', async () => {
    const { settings, exporter, contexts, vault } = setup();
    const tags = defaultNoteLinkMapping('reference-tags'); tags.propertyName = 'topics'; tags.baseDirectory = 'Topics';
    tags.linkedNote.create = true; tags.linkedNote.backlinkProperty = 'reference-bibliographic-notes';
    tags.linkedNote.properties = [{ name: 'reference-path', template: '{{ bibliographicNote.vaultNotePath }}', type: 'text' }];
    const collections = defaultNoteLinkMapping('reference-collections'); collections.propertyName = 'collections';
    settings.bibliographicNoteLinks = [tags, collections];
    const result = await exporter().export(contexts());
    expect(result.errors).toEqual([]);
    expect(properties(await vault.read(result.notes[0]!.path))).toMatchObject({
      topics: ['[[Topics/islands]]', '[[Topics/evolution]]'], collections: ['[[Ecology/Island biogeography]]'],
    });
    expect(vault.exists('Topics/theory.md')).toBe(false);
    expect(properties(await vault.read('Topics/islands.md'))).toEqual({
      'reference-path': result.notes[0]!.path, 'reference-bibliographic-notes': [`[[${result.notes[0]!.path}]]`],
    });
    await exporter().export(contexts());
    expect(properties(await vault.read('Topics/islands.md'))['reference-bibliographic-notes']).toHaveLength(1);
  });

  it('rejects annotation link sources, duplicate property writers, and linked-note path collisions', async () => {
    const { settings, exporter, contexts, vault } = setup();
    const profile = defaultNoteLinkMapping(); profile.propertyName = 'topics';
    settings.bibliographicNoteLinks = [profile];
    expect((await exporter().export(contexts())).errors[0]).toContain('require reference tags');
    profile.source = 'reference-tags'; profile.propertyName = 'title';
    expect((await exporter().export(contexts())).errors[0]).toContain('more than once');
    profile.propertyName = 'topics'; profile.linkedNote.create = true;
    profile.pathTemplate = '/References/Bibliographic notes/L/@lovelace2024';
    expect((await exporter().export(contexts())).errors[0]).toContain('collides');
    expect(vault.writes).toBe(0);
  });

  it.each(['reference-tags', 'reference-collections'] as const)('renders backlink names for %s in bibliographic-note profiles', async source => {
    const { settings, exporter, contexts, vault } = setup();
    const profile = defaultNoteLinkMapping(source);
    profile.propertyName = 'subjects'; profile.pathTemplate = '/Subjects/Shared';
    profile.linkedNote.create = true;
    profile.linkedNote.backlinkProperty = 'reference-{{ reference.key }}-{{ name | downcase }}';
    settings.bibliographicNoteLinks = [profile];
    const result = await exporter().export(contexts());
    expect(result.errors).toEqual([]);
    const names = source === 'reference-tags' ? ['islands', 'evolution'] : ['island biogeography'];
    expect(properties(await vault.read('Subjects/Shared.md'))).toEqual(Object.fromEntries(
      names.map(name => [`reference-PARENT01-${name}`, [`[[${result.notes[0]!.path}]]`]])));
    const writes = vault.writes;
    expect((await exporter().export(contexts())).errors).toEqual([]);
    expect(vault.writes).toBe(writes);
  });

  it('loads independent bibliographic-note defaults and retains configured annotation settings', () => {
    const saved = { annotationsBase: 'Custom', properties: [{ name: 'custom', type: 'text' as const, template: 'keep' }] };
    const loaded = loadSettings(saved);
    expect(loaded.annotationsBase).toBe('Custom');
    expect(loaded.properties).toEqual(saved.properties);
    expect(loaded.bibliographicNotesBase).toBe('References/Bibliographic notes');
    expect(loaded.bibliographicNoteProperties.map(property => property.name)).toEqual(['citation-key', 'authors', 'title', 'year', 'abstract', 'citation', 'keywords']);
    expect(loaded.bibliographicNoteBodyTemplate).toBe('');
    expect(loaded.bibliographicNoteTitleTemplate).toBe('{{ reference.citation.apaLong | default: reference.title | default: reference.key }}');
    expect(loadSettings({ bibliographicNoteTitleTemplate: '{{ reference.citation.apaShort }}' }).bibliographicNoteTitleTemplate).toBe('{{ reference.citation.apaShort }}');
    const restored = loadSettings({ ...loaded, bibliographicNoteBodyTemplate: '', bibliographicNoteProperties: [], bibliographicNoteLinks: [] });
    expect(restored.bibliographicNoteProperties).toEqual([]);
    expect(restored.bibliographicNoteBodyTemplate).toBe('');
  });
});
