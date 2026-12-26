import { ZoteroWriteClient } from '../src/workbench/write-client';
import { describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import { buildCatalog } from '../src/catalog';
import { defaultSettings, loadSettings } from '../src/defaults';
import { AnnotationExporter } from '../src/exporter';
import { BibliographicNoteExporter, defaultCorrespondingBibliographicNotes } from '../src/bibliographic-notes';
import { isReference, referenceOwners } from '../src/reference-records';
import { Templates } from '../src/templates';
import { projectAnnotationCatalog, projectReferenceCatalog } from '../src/workbench/model';
import { searchWorkbench } from '../src/workbench/query';
import { projectReferences } from '../src/workbench/reference-search';
import { ReferenceWriter } from '../src/workbench/writes';
import type { ZoteroRecord } from '../src/types';
import { fixture, MemoryVault } from './fixtures';

function standaloneFixture() {
  const settings = defaultSettings();
  const { records, collections } = fixture(settings);
  delete records[1]!.data.parentItem;
  records[1]!.data.tags = [{ tag: 'standalone' }];
  records[1]!.data.collections = ['COLLECT2'];
  records.push({ key: 'NOTE0001', version: 1, library: records[0]!.library,
    data: { itemType: 'note', note: '<p>Standalone thoughts</p>', tags: [] } });
  return { settings, records, collections };
}

function properties(text: string): Record<string, unknown> {
  return parse(text.split('---')[1]!) as Record<string, unknown>;
}

describe('top-level references', () => {
  it('uses the same reference membership in the catalog, search and reference workbench', async () => {
    const { settings, records, collections } = standaloneFixture();
    const before = structuredClone(records);
    const catalog = buildCatalog(records, collections, settings);
    const references = projectReferences(catalog);
    const rows = await projectReferenceCatalog(catalog, settings, new Templates(new MemoryVault()), references);
    const keys = ['PARENT01', 'ATTACH01', 'NOTE0001'];
    expect(catalog.references.map(context => context.zt.referenceKey)).toEqual(keys);
    expect(references.map(reference => reference.id)).toEqual(keys.map(key => `user-12345:${key}`));
    expect(rows.map(row => row.id)).toEqual(references.map(reference => reference.id));
    expect(rows.map(row => row.annotationCount)).toEqual([0, 2, 0]);
    expect(records).toEqual(before);
    expect(catalog.warnings).toEqual([]);
  });

  it('resolves annotation and child-note metadata through attachments to one top-level item', () => {
    const { records, collections } = fixture();
    records.push({ key: 'CHILD001', version: 1, library: records[0]!.library,
      data: { itemType: 'note', parentItem: 'PARENT01', note: 'directchildterm' } },
    { key: 'CHILD002', version: 1, library: records[0]!.library,
      data: { itemType: 'note', parentItem: 'ATTACH01', note: 'indirectchildterm' } });
    const owners = referenceOwners(records);
    for (const key of ['PARENT01', 'ATTACH01', 'ANNOT001', 'CHILD001', 'CHILD002']) {
      expect(owners.get(`user-12345:${key}`)).toBe('user-12345:PARENT01');
    }
    const references = projectReferences(buildCatalog(records, collections, defaultSettings()));
    expect(references).toHaveLength(1);
    expect(Object.values(references[0]!.metadata)).toEqual(expect.arrayContaining(['directchildterm', 'indirectchildterm']));
  });

  it.each(['missing', 'deleted', 'cycle'] as const)('rejects an annotation whose reference hierarchy is %s', kind => {
    const { records, collections } = fixture();
    if (kind === 'missing') records[1]!.data.parentItem = 'MISSING1';
    if (kind === 'deleted') records[0]!.data.deleted = true;
    if (kind === 'cycle') records[0]!.data.parentItem = 'ATTACH01';
    const catalog = buildCatalog(records, collections, defaultSettings());
    expect(catalog.annotations).toEqual([]);
    expect(referenceOwners(catalog.items).has('user-12345:ANNOT001')).toBe(false);
    expect(catalog.warnings).toHaveLength(2);
    expect(catalog.warnings.every(warning => warning.includes('top-level reference is unavailable'))).toBe(true);
  });

  it('keeps duplicate keys in different libraries distinct and excludes deleted top-level records', () => {
    const { settings, records, collections } = standaloneFixture();
    const group = records.map(record => ({ ...structuredClone(record), library: { type: 'group' as const, id: 12345 } }));
    records[1]!.data.deleted = true;
    const catalog = buildCatalog([...records, ...group], collections, settings);
    expect(catalog.references.map(context => `${context.zt.libraryType}:${context.zt.referenceKey}`))
      .toEqual(['user:PARENT01', 'user:NOTE0001', 'group:PARENT01', 'group:ATTACH01', 'group:NOTE0001']);
    expect(catalog.annotations.every(context => context.zt.libraryType === 'group')).toBe(true);
    expect(isReference({ key: 'INVALID1', version: 1, data: { itemType: 'annotation' } })).toBe(false);
  });

  it('finds standalone references and their annotations through both search modes', async () => {
    const { settings, records, collections } = standaloneFixture();
    const catalog = buildCatalog(records, collections, settings), references = projectReferences(catalog);
    const templates = new Templates(new MemoryVault());
    const annotationRows = await projectAnnotationCatalog(catalog, settings, templates, references);
    const referenceRows = await projectReferenceCatalog(catalog, settings, templates, references);
    const query = { text: 'Article PDF', target: 'references' as const, rules: [], join: 'all' as const };
    expect(searchWorkbench(annotationRows, references, query).matches).toHaveLength(2);
    expect(searchWorkbench(referenceRows, references, query).matches).toEqual(['user-12345:ATTACH01']);
    const note = searchWorkbench(referenceRows, references, { ...query, text: 'Standalone thoughts', referenceMode: 'fields' });
    expect(note.matches).toEqual(['user-12345:NOTE0001']);
    expect(note.referencesWithoutAnnotations).toEqual(['user-12345:NOTE0001']);
    expect(annotationRows.every(row => row.reference.id === 'user-12345:ATTACH01')).toBe(true);
    expect(catalog.annotations[0]!.reference.tags?.list).toEqual(['standalone']);
    expect(catalog.annotations[0]!.collections.map(collection => collection.key)).toEqual(['COLLECT2']);
  });
});

describe('bibliographic notes for every reference', () => {
  it('creates one linked bibliographic note for annotations on a standalone attachment', async () => {
    const { settings, records, collections } = standaloneFixture();
    const catalog = buildCatalog(records, collections, settings), vault = new MemoryVault();
    const exporter = new AnnotationExporter(vault, settings, async () => []);
    const result = await exporter.export(catalog.annotations, { correspondingBibliographicNotes: { ...defaultCorrespondingBibliographicNotes(settings), enabled: true } });
    expect(result.errors).toEqual([]);
    expect(result.bibliographicNotes?.created).toBe(1);
    const path = 'References/Bibliographic notes/A/@ATTACH01.md';
    for (const note of result.notes) {
      expect(properties(await vault.read(note.path))['reference-bibliographic-note']).toBe(`[[${path}]]`);
      expect(properties(await vault.read(note.path))['reference-title']).toBe('Article PDF');
    }
    expect(properties(await vault.read(path))['reference-annotations']).toEqual(result.notes.map(note => `[[${note.path}]]`));
  });

  it('keeps generated-page fields separate from record metadata and exposes them in Liquid', async () => {
    const { catalog } = fixture();
    const settings = defaultSettings(), templates = new Templates(new MemoryVault());
    settings.bibliographicNoteFilenameTemplate = '{{ bibliographicNote.title | sanitizeFilepath }}';
    settings.bibliographicNoteTitleTemplate = '{{ reference.key }} metadata';
    const context = catalog.annotations[0]!;
    const note = await templates.bibliographicNoteDestination(context, settings);
    expect(note.path).toBe('References/Bibliographic notes/PARENT01 metadata.md');
    expect(note.context.bibliographicNote).toEqual({ title: 'PARENT01 metadata', vaultNotePath: note.path });
    expect(note.context.reference).not.toHaveProperty('noteTitle');
    expect(note.context.reference).not.toHaveProperty('vaultNotePath');
    expect(await templates.renderText('{{ bibliographicNote.title }}|{{ bibliographicNote.vaultNotePath }}|{{ reference.title }}', context, settings))
      .toBe(`PARENT01 metadata|${note.path}|The evolution of island diversity`);
  });

  it('uses the reference key when a standalone note has no citation or title', async () => {
    const { settings, records, collections } = standaloneFixture();
    const catalog = buildCatalog(records, collections, settings), vault = new MemoryVault();
    const result = await new BibliographicNoteExporter(vault, settings).export(catalog.references);
    expect(result.errors).toEqual([]);
    expect(result.created).toBe(3);
    const note = result.notes.find(note => note.context.zt.referenceKey === 'NOTE0001')!;
    expect(note.title).toBe('NOTE0001');
    expect(note.path).toBe('References/Bibliographic notes/N/@NOTE0001.md');
    const data = properties(await vault.read(note.path));
    expect(data).not.toHaveProperty('title');
    expect(data).not.toHaveProperty('year');
    expect(catalog.warnings).toEqual([]);
  });

  it('falls back to the item title when no formatted citation is available', async () => {
    const { catalog } = fixture();
    const context = catalog.references[0]!;
    context.reference.citation = { apaLong: '', apaShort: '', bibtex: '' };
    const note = await new Templates(new MemoryVault()).bibliographicNoteDestination(context, defaultSettings());
    expect(note.title).toBe(context.reference.title);
  });

  it('keeps the current column configuration and validates image presentation', () => {
    const settings = defaultSettings();
    expect(settings.annotationWorkbenchColumns.map(column => column.name)).toEqual(['Reference', 'Annotation', 'Annotation tags', 'Reference tags', 'Created', 'Modified', 'Order']);
    const column = { ...settings.annotationWorkbenchColumns[1]!, name: 'My annotation', imageSize: 160, wrap: true };
    expect(loadSettings({ annotationWorkbenchColumns: [column] }).annotationWorkbenchColumns).toEqual([column]);
    expect(loadSettings({ annotationWorkbenchColumns: [{ ...column, imageSize: -1 }] }).annotationWorkbenchColumns[0]!.imageSize).toBe(96);
    expect(settings.properties.find(property => property.name === 'reference-bibliographic-note')?.template).toBe('[[{{bibliographicNote.vaultNotePath}}]]');
  });

  it('does not send unsupported title updates for standalone Zotero notes', async () => {
    const { settings, records, collections } = standaloneFixture();
    const context = buildCatalog(records, collections, settings).references.find(context => context.reference.itemType === 'note')!;
    const request = vi.fn();
    await expect(new ReferenceWriter(new ZoteroWriteClient(settings.endpoint, request)).review([context], { kind: 'set-title', title: 'New title' })).rejects.toThrow('no title field');
    expect(request).not.toHaveBeenCalled();
  });
});
