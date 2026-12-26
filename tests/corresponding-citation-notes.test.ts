import { describe, expect, it } from 'vitest';
import { defaultSettings, loadSettings } from '../src/defaults';
import { AnnotationExporter } from '../src/exporter';
import { parseNote } from '../src/note';
import { defaultNoteLinkMapping } from '../src/note-links';
import { defaultCorrespondingCitationNotes, CitationNoteExporter } from '../src/citation-notes';
import type { CorrespondingCitationNoteOptions } from '../src/citation-notes';
import { fixture, MemoryVault } from './fixtures';

const propertyOrder = ['content-type', 'date-added', 'date-modified', 'reference-citation-key', 'reference-citation', 'reference-authors', 'reference-year', 'reference-title',
  'reference-citation-note', 'title', 'annotation-key', 'annotation-color', 'annotation-page-label', 'keywords'];
const properties = (text: string) => parseNote(text).document.toJS();
const referencePath = 'Sources/Notes/lovelace2024/@lovelace2024.md';
function setup(overrides: Partial<CorrespondingCitationNoteOptions> = {}) {
  const settings = defaultSettings(), vault = new MemoryVault(), contexts = fixture(settings).catalog.annotations;
  settings.propertyErrorPolicy = 'stop';
  const correspondingCitationNotes = { ...defaultCorrespondingCitationNotes(settings), enabled: true, ...overrides };
  const exporter = () => new AnnotationExporter(vault, settings, async () => []);
  return { settings, vault, contexts, correspondingCitationNotes, exporter,
    run: () => exporter().export(contexts, { correspondingCitationNotes }) };
}

describe('corresponding citation notes', () => {
  it('loads a configurable backlink default and renders it for each exported annotation', async () => {
    expect(loadSettings(null).correspondingCitationNoteBacklinkProperty).toBe('reference-annotations');
    expect(loadSettings({}).correspondingCitationNoteBacklinkProperty).toBe('reference-annotations');
    const template = 'reference-annotations-{{ annotation.annotationType | downcase }}';
    const settings = loadSettings({ correspondingCitationNoteBacklinkProperty: template });
    expect(loadSettings(JSON.parse(JSON.stringify(settings))).correspondingCitationNoteBacklinkProperty).toBe(template);
    const vault = new MemoryVault(), contexts = fixture(settings).catalog.annotations;
    const result = await new AnnotationExporter(vault, settings, async () => []).export(contexts, {
      correspondingCitationNotes: { ...defaultCorrespondingCitationNotes(settings), enabled: true },
    });
    expect(result.errors).toEqual([]);
    expect(result.citationNotes?.errors).toEqual([]);
    expect(properties(await vault.read(referencePath))).toMatchObject({
      'reference-annotations-highlight': [`[[${result.notes[0]!.path}]]`],
      'reference-annotations-image': [`[[${result.notes[1]!.path}]]`],
    });
  });

  it('exports the requested default properties in order and preserves explicitly saved mappings', async () => {
    const { settings, vault, exporter, contexts } = setup();
    expect(settings.properties.map(row => row.name)).toEqual(propertyOrder);
    expect(loadSettings({ properties: [] }).properties).toEqual([]);
    const result = await exporter().export(contexts);
    const annotationNoteProperties = properties(await vault.read(result.notes[0]!.path));
    expect(Object.keys(annotationNoteProperties)).toEqual(propertyOrder.filter(name => !['date-added', 'date-modified'].includes(name)));
    expect(annotationNoteProperties).toMatchObject({ 'content-type': 'Reference--Annotation', 'reference-citation-note': `[[${referencePath}]]` });
    expect(vault.exists(referencePath)).toBe(false);
    expect(result.citationNotes).toBeUndefined();
  });

  it('previews unique references and whether their exact configured destinations exist without writes', async () => {
    const { settings, vault, contexts } = setup();
    const exporter = new CitationNoteExporter(vault, settings);
    let plan = await exporter.plan([...contexts, contexts[0]!]);
    expect(plan).toMatchObject({ skipped: 0, errors: [], notes: [{ path: referencePath, exists: false }] });
    expect(plan.notes).toHaveLength(1);
    expect(vault.writes).toBe(0);
    vault.files.set(referencePath, '# Existing');
    plan = await exporter.plan(contexts);
    expect(plan.notes[0]!.exists).toBe(true);
    expect(vault.writes).toBe(0);
  });

  it('creates a single parent note, sets forward links in order, and appends backlinks once', async () => {
    const { vault, run } = setup();
    const result = await run();
    expect(result).toMatchObject({ created: 2, errors: [], citationNotes: { created: 1, errors: [] } });
    for (const annotationNote of result.notes) {
      const values = properties(await vault.read(annotationNote.path));
      expect(values['reference-citation-note']).toBe(`[[${referencePath}]]`);
      expect(Object.keys(values)).toEqual(propertyOrder.filter(name => !['date-added', 'date-modified', ...(values['annotation-key'] === 'ANNOT002' ? ['annotation-color'] : [])].includes(name)));
    }
    expect(properties(await vault.read(referencePath))['reference-annotations']).toEqual(result.notes.map(annotationNote => `[[${annotationNote.path}]]`));
    const writes = vault.writes;
    expect(await run()).toMatchObject({ unchanged: 2, errors: [], citationNotes: { unchanged: 1 } });
    expect(vault.writes).toBe(writes);
  });

  it('retains earlier backlinks and rechecks them against current text when updating a reference', async () => {
    const { vault, run, settings } = setup();
    vault.files.set(referencePath, '---\nreference-annotations: "[[Earlier.md]]"\ncustom: remove\n---\nOld body');
    settings.citationNoteBodyTemplate = 'New citation-note body';
    const original = vault.process.bind(vault);
    vault.process = async (path, update) => {
      if (path === referencePath) vault.files.set(path, '---\nreference-annotations: ["[[Earlier.md]]", "[[Concurrent.md]]"]\n---\nConcurrent body');
      await original(path, update);
    };
    const result = await run();
    expect(result.errors).toEqual([]);
    const text = await vault.read(referencePath);
    expect(properties(text)['reference-annotations']).toEqual(['[[Earlier.md]]', '[[Concurrent.md]]', ...result.notes.map(annotationNote => `[[${annotationNote.path}]]`)]);
    expect(properties(text)).not.toHaveProperty('custom');
    expect(parseNote(text).body.trim()).toBe('New citation-note body');
  });

  it.each([[false, true], [true, false], [false, false]])('applies forward link=%s and backlink=%s independently', async (forward, backward) => {
    const { vault, run } = setup({ setAnnotationProperty: forward, addBacklinks: backward });
    const result = await run();
    expect(result.errors).toEqual([]);
    expect(result.citationNotes?.created).toBe(1);
    expect(Object.hasOwn(properties(await vault.read(result.notes[0]!.path)), 'reference-citation-note')).toBe(forward);
    expect(Object.hasOwn(properties(await vault.read(referencePath)), 'reference-annotations')).toBe(backward);
  });

  it('uses custom property names and actual overridden annotation paths without changing settings', async () => {
    const { vault, exporter, contexts, settings, correspondingCitationNotes } = setup({ annotationProperty: ' parent ', backlinkProperty: ' extracts ' });
    const before = structuredClone(settings);
    const result = await exporter().export(contexts, { correspondingCitationNotes, baseOverride: 'Batches' });
    expect(result.errors).toEqual([]);
    expect(properties(await vault.read(result.notes[0]!.path)).parent).toBe(`[[${referencePath}]]`);
    expect(properties(await vault.read(referencePath)).extracts).toEqual(result.notes.map(annotationNote => `[[${annotationNote.path}]]`));
    expect(result.notes.every(annotationNote => annotationNote.path.startsWith('Batches/'))).toBe(true);
    expect(settings).toEqual(before);
  });

  it('treats inherited object names as literal backlink property names', async () => {
    const { vault, run } = setup({ backlinkProperty: 'constructor' });
    vault.files.set(referencePath, '# Existing reference');
    const result = await run();
    expect(result.errors).toEqual([]);
    expect(properties(await vault.read(referencePath)).constructor).toEqual(result.notes.map(annotationNote => `[[${annotationNote.path}]]`));
  });

  it('groups corresponding-citation-note backlinks by each annotation template result and preserves concurrent links', async () => {
    const { vault, run, settings } = setup({ backlinkProperty: 'reference-annotations-{{ annotation.annotationType | downcase }}' });
    const first = await run();
    expect(first.errors).toEqual([]);
    expect(properties(await vault.read(referencePath))).toMatchObject({
      'reference-annotations-highlight': [`[[${first.notes[0]!.path}]]`],
      'reference-annotations-image': [`[[${first.notes[1]!.path}]]`],
    });
    const writes = vault.writes;
    expect((await run()).errors).toEqual([]);
    expect(vault.writes).toBe(writes);
    settings.citationNoteBodyTemplate = 'Updated body';
    const process = vault.process.bind(vault);
    vault.process = async (path, update) => {
      if (path === referencePath) vault.files.set(path, '---\nreference-annotations-highlight: ["[[Concurrent]]"]\nreference-annotations-image: "[[Earlier]]"\n---\nConcurrent body');
      await process(path, update);
    };
    expect((await run()).errors).toEqual([]);
    expect(properties(await vault.read(referencePath))).toMatchObject({
      'reference-annotations-highlight': ['[[Concurrent]]', `[[${first.notes[0]!.path}]]`],
      'reference-annotations-image': ['[[Earlier]]', `[[${first.notes[1]!.path}]]`],
    });
  });

  it('uses resolved annotation-note and citation-note paths in corresponding-citation-note backlink templates', async () => {
    const { exporter, contexts, correspondingCitationNotes, vault } = setup({
      backlinkProperty: ' {{ annotation.vaultNotePath | split: "/" | first }}-{{ citationNote.vaultNotePath | split: "/" | last }} ',
    });
    const result = await exporter().export(contexts, { correspondingCitationNotes, baseOverride: 'Batches' });
    expect(result.errors).toEqual([]);
    expect(properties(await vault.read(referencePath))['Batches-@lovelace2024.md']).toEqual(result.notes.map(annotationNote => `[[${annotationNote.path}]]`));
  });

  it.each([false, true])('honors reference preservation=%s for previously rendered names absent from a subset export', async preserve => {
    const { run, settings, contexts, vault } = setup({ backlinkProperty: 'reference-{{ annotation.annotationType }}' });
    settings.citationNotePreserveUnmanagedFields = preserve;
    expect((await run()).errors).toEqual([]);
    const previous = properties(await vault.read(referencePath))['reference-image'];
    contexts.pop();
    expect((await run()).errors).toEqual([]);
    const current = properties(await vault.read(referencePath));
    expect(Object.hasOwn(current, 'reference-image')).toBe(preserve);
    if (preserve) expect(current['reference-image']).toEqual(previous);
    expect(current['reference-highlight']).toHaveLength(1);
  });

  it.each(['{{ "tags" }}', '{{ "title" }}', '{{ annotation.comment }}', '{{ annotation.key | unknown_filter }}', '{% if annotation %}'])(
    'rejects invalid corresponding-citation-note backlink template %s before writing', async backlinkProperty => {
      const { run, vault, contexts } = setup({ backlinkProperty });
      for (const context of contexts) context.annotation.comment = 'bad\nname';
      expect((await run()).errors.length).toBeGreaterThan(0);
      expect(vault.writes).toBe(0);
    });

  it('rejects a rendered backlink name occupied by a reference metadata link profile', async () => {
    const { run, vault, settings } = setup({ backlinkProperty: '{{ "subjects" }}' });
    const profile = defaultNoteLinkMapping('reference-tags'); profile.propertyName = 'subjects';
    settings.citationNoteLinks = [profile];
    expect((await run()).errors.join()).toContain('already configured');
    expect(vault.writes).toBe(0);
  });

  it('supports rendered prototype names and ignores disabled templates', async () => {
    const { run, vault, correspondingCitationNotes } = setup({ backlinkProperty: '{{ "__proto__" }}' });
    const result = await run();
    expect(result.errors).toEqual([]);
    expect(properties(await vault.read(referencePath)).__proto__).toEqual(result.notes.map(annotationNote => `[[${annotationNote.path}]]`));
    correspondingCitationNotes.addBacklinks = false;
    correspondingCitationNotes.backlinkProperty = '{{ broken';
    expect((await run()).errors).toEqual([]);
  });

  it('excludes failed and create-only skipped annotations from reference backlinks', async () => {
    const { vault, settings, contexts, correspondingCitationNotes, exporter } = setup();
    const original = await exporter().export([contexts[0]!]);
    const result = await exporter().export(contexts, { correspondingCitationNotes, createOnly: true });
    expect(result).toMatchObject({ created: 1, skipped: 1, errors: [], citationNotes: { created: 1 } });
    expect(properties(await vault.read(referencePath))['reference-annotations']).toEqual([`[[${result.notes[0]!.path}]]`]);
    expect(properties(await vault.read(referencePath))['reference-annotations']).not.toContain(`[[${original.notes[0]!.path}]]`);
    vault.files.clear();
    const failed = await new AnnotationExporter(vault, settings, async context => {
      if (context.zt.itemKey === contexts[0]!.zt.itemKey) throw new Error('Missing image');
      return [];
    }).export(contexts, { correspondingCitationNotes });
    expect(failed.errors).toHaveLength(1);
    expect(properties(await vault.read(referencePath))['reference-annotations']).toEqual([`[[${failed.notes[0]!.path}]]`]);
  });

  it('exports standalone attachment annotations without inventing references or empty forward links', async () => {
    const { contexts, vault, run } = setup();
    for (const context of contexts) { delete context.raw.reference; context.zt.referenceKey = ''; context.reference = {}; }
    const result = await run();
    expect(result).toMatchObject({ created: 2, errors: [], citationNotes: { created: 0 } });
    expect(result.warnings[0]).toContain('no parent reference');
    expect(properties(await vault.read(result.notes[0]!.path))).not.toHaveProperty('reference-citation-note');
  });

  it('rejects annotation/reference destination collisions before writing either', async () => {
    const { settings, vault, run } = setup();
    settings.filenameTemplate = '/Sources/Notes/lovelace2024/@lovelace2024';
    expect((await run()).errors.join()).toContain('collides');
    expect(vault.writes).toBe(0);
  });

  it('keeps identical item keys in different libraries separate in previews and backlinks', async () => {
    const { settings, vault, contexts, run } = setup();
    const other = structuredClone(contexts[0]!);
    other.zt.libraryIdentity = 'group-2'; other.zt.libraryType = 'group'; other.zt.libraryID = 2;
    other.zt.stableID = 'zotero-group-2-ANNOT001';
    contexts.push(other);
    expect((await run()).errors.join()).toContain('Multiple references');
    expect(vault.writes).toBe(0);
    settings.citationNoteFilenameTemplate = '{{ zt.libraryIdentity }}/{{ reference.key }}';
    settings.filenameTemplate = '{{ zt.libraryIdentity }}/{{ annotation.key }}';
    const path = 'Sources/Notes/user-12345/PARENT01.md';
    vault.files.set(path, '# Existing');
    const plan = await new CitationNoteExporter(vault, settings).plan(contexts);
    expect(plan.notes.map(note => note.exists)).toEqual([true, false]);
    const result = await run();
    expect(result).toMatchObject({ errors: [], created: 3, citationNotes: { created: 1, updated: 1 } });
    expect(properties(await vault.read(path))['reference-annotations']).toHaveLength(2);
    expect(properties(await vault.read('Sources/Notes/group-2/PARENT01.md'))['reference-annotations'])
      .toEqual(['[[Sources/Notes/group-2/ANNOT001.md]]']);
  });

  it('protects reference destinations from annotation metadata linked-note writes', async () => {
    const { settings, vault, run } = setup();
    const profile = defaultNoteLinkMapping(); profile.propertyName = 'topics';
    profile.pathTemplate = '/Sources/Notes/lovelace2024/@lovelace2024'; profile.linkedNote.create = true;
    settings.annotationNoteLinks = [profile];
    const result = await run();
    expect(result.errors.join()).toContain('collides');
    expect(vault.exists(referencePath)).toBe(true); // The other annotation succeeds and creates its parent.
    expect(properties(await vault.read(referencePath))).toHaveProperty('citation-key', 'lovelace2024');
    expect(properties(await vault.read(referencePath))['reference-annotations']).toEqual(result.notes.map(annotationNote => `[[${annotationNote.path}]]`));
  });

  it.each([false, true])('shares a metadata note between annotation and reference exports (existing=%s)', async existing => {
    const { settings, vault, run } = setup();
    const sharedPath = 'Classifiers/Subject/Information theory.md';
    const annotationProfile = defaultNoteLinkMapping('reference-tags');
    annotationProfile.propertyName = 'subjects';
    annotationProfile.pathTemplate = '/Classifiers/Subject/Information theory';
    annotationProfile.exclusionPatterns = ['^evolution$'];
    Object.assign(annotationProfile.linkedNote, { create: true, update: true, backlinkProperty: 'sources', template: '# Shared subject',
      properties: [{ name: 'from-annotations', type: 'text', template: '{{ reference.citationKey }}' }] });
    const referenceProfile = structuredClone(annotationProfile);
    referenceProfile.linkedNote.properties = [{ name: 'from-reference', type: 'text', template: '{{ reference.citationKey }}' }];
    settings.annotationNoteLinks = [annotationProfile]; settings.citationNoteLinks = [referenceProfile];
    if (existing) vault.files.set(sharedPath, '---\ncustom: keep\nsources: ["[[Earlier.md]]"]\n---\n# User subject');

    const result = await run();
    expect(result).toMatchObject({ created: 2, errors: [], citationNotes: { created: 1, errors: [] } });
    const shared = await vault.read(sharedPath);
    expect(properties(shared)).toEqual({ ...(existing ? { custom: 'keep' } : {}),
      'from-annotations': 'lovelace2024', 'from-reference': 'lovelace2024',
      sources: [...(existing ? ['[[Earlier.md]]'] : []), ...result.notes.map(annotationNote => `[[${annotationNote.path}]]`), `[[${referencePath}]]`] });
    expect(parseNote(shared).body.trim()).toBe(existing ? '# User subject' : '# Shared subject');
    for (const path of [...result.notes.map(annotationNote => annotationNote.path), referencePath]) {
      expect(properties(await vault.read(path)).subjects).toEqual(['[[Classifiers/Subject/Information theory]]']);
    }
    const writes = vault.writes;
    expect(await run()).toMatchObject({ unchanged: 2, errors: [], citationNotes: { unchanged: 1, errors: [] } });
    expect(vault.writes).toBe(writes);
  });

  it.each(['annotation', 'asset'])('protects %s outputs from reference metadata linked-note writes', async output => {
    const { settings, vault, contexts, correspondingCitationNotes } = setup();
    settings.annotationsBase = 'Annotations'; settings.filenameTemplate = '{{ annotation.key }}';
    settings.assetPathTemplate = '_assets/{{ asset.key }}';
    const protectedPath = output === 'annotation' ? 'Annotations/ANNOT001.md' : 'Annotations/_assets/attachment.md';
    const profile = defaultNoteLinkMapping('reference-tags'); profile.propertyName = 'subjects';
    profile.pathTemplate = `/${protectedPath}`;
    profile.linkedNote.create = true; profile.linkedNote.update = true;
    settings.citationNoteLinks = [profile];
    const bytes = new Uint8Array([1, 2, 3]);
    const result = await new AnnotationExporter(vault, settings,
      async () => output === 'asset' ? [{ key: 'attachment', kind: 'attachment', extension: 'md', bytes }] : [])
      .export(contexts, { correspondingCitationNotes });
    expect(result.created).toBe(2);
    expect(result.citationNotes).toMatchObject({ created: 0, errors: [expect.stringContaining('collides')] });
    expect(vault.exists(referencePath)).toBe(false);
    if (output === 'annotation') expect(properties(await vault.read(protectedPath))['content-type']).toBe('Reference--Annotation');
    else expect(await vault.readBinary(protectedPath)).toEqual(bytes);
  });

  it.each([{ annotationProperty: 'tags' }, { backlinkProperty: 'bad\nname' }, { backlinkProperty: 'title' }])(
    'rejects invalid or competing operation properties %j before writing', async overrides => {
      const { run, vault } = setup(overrides);
      expect((await run()).errors).toHaveLength(1);
      expect(vault.writes).toBe(0);
    });

  it('reports invalid existing backlinks without overwriting the reference', async () => {
    const { run, vault } = setup();
    const original = '---\nreference-annotations: 42\n---\nKeep this body';
    vault.files.set(referencePath, original);
    const result = await run();
    expect(result.errors.join()).toContain('must contain a string or a list');
    expect(await vault.read(referencePath)).toBe(original);
  });

  it('honors cancellation before any writes', async () => {
    const { exporter, contexts, correspondingCitationNotes, vault } = setup();
    const controller = new AbortController(); controller.abort();
    expect(await exporter().export(contexts, { correspondingCitationNotes }, undefined, controller.signal)).toMatchObject({ cancelled: true });
    expect(vault.writes).toBe(0);
  });
});
