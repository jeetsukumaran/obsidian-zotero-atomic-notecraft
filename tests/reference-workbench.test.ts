import { localDateTime } from '../src/date-time';
import { describe, expect, it } from 'vitest';
import { buildCatalog } from '../src/catalog';
import { defaultSettings, loadSettings } from '../src/defaults';
import { Templates } from '../src/templates';
import { BibliographicNoteExporter } from '../src/bibliographic-notes';
import { projectReferenceCatalog, WorkbenchFlags } from '../src/workbench/model';
import { searchWorkbench } from '../src/workbench/query';
import { projectReferences } from '../src/workbench/reference-search';
import { copyCitations, citationEntries, referenceBibliography } from '../src/reference-bibliography';
import { fixture, MemoryVault } from './fixtures';

function setup() {
  const settings = defaultSettings(), vault = new MemoryVault(), { records, collections } = fixture();
  records.push({ key: 'NOANNOT1', version: 1, library: records[0]!.library, primaryCreatorType: 'author',
    data: { itemType: 'book', title: 'Unannotated study', creators: [{ creatorType: 'author', name: 'Research Institute' }], date: '2025', tags: [{ tag: 'other' }], dateAdded: '2025-01-02T00:00:00Z', dateModified: '2025-02-03T04:05:06Z', collections: [] } });
  const catalog = buildCatalog(records, collections, settings);
  return { settings, vault, records, collections, catalog };
}

describe('references workbench', () => {
  it('includes all live top-level references without duplicate rows or child and deleted items', async () => {
    const { settings, vault, records, collections } = setup();
    records.push({ key: 'STAND001', version: 1, library: records[0]!.library, data: { itemType: 'attachment' } },
      { key: 'NOTE0001', version: 1, data: { itemType: 'note' } },
      { key: 'DELETED1', version: 1, data: { itemType: 'book', deleted: true } });
    const catalog = buildCatalog(records, collections, settings);
    const rows = await projectReferenceCatalog(catalog, settings, new Templates(vault));
    expect(rows.map(row => row.id)).toEqual(['user-12345:PARENT01', 'user-12345:NOANNOT1', 'user-12345:STAND001', 'user-0:NOTE0001']);
    expect(rows.map(row => row.annotationCount)).toEqual([2, 0, 0, 0]);
    expect(rows[0]!.columns).toEqual(['lovelace2024', 'Ada Lovelace', '2024', 'The evolution of island diversity', ['islands', 'evolution'], '', '']);
    expect(rows[1]!.columns).toEqual(['NOANNOT1', 'Research Institute', '2025', 'Unannotated study', ['other'], localDateTime('2025-01-02T00:00:00Z'), localDateTime('2025-02-03T04:05:06Z')]);
    expect(catalog.references[0]!.reference).toEqual(catalog.annotations[0]!.reference);
    expect(catalog.references[1]).not.toHaveProperty('annotation');
    expect(catalog.references[1]!.reference.citation?.apaLong).toContain('Research Institute');
  });

  it('shares query rules and scope constraints while retaining references without annotations', async () => {
    const { catalog, settings, vault } = setup();
    const references = projectReferences(catalog), rows = await projectReferenceCatalog(catalog, settings, new Templates(vault), references);
    const query = { text: '', rules: [], join: 'all' as const };
    const run = (input: Partial<typeof query> & Record<string, unknown>) => searchWorkbench(rows, references, { ...query, ...input });
    expect(run({ text: 'unannotated' }).matches).toEqual([rows[1]!.id]);
    expect(run({ text: 'unannotated' }).referencesWithoutAnnotations).toEqual([rows[1]!.id]);
    expect(run({ text: 'islands', referenceMode: 'fields' }).matches).toEqual([rows[0]!.id]);
    expect(run({ collections: ['user-12345:COLLECT2'] }).matches).toEqual([rows[0]!.id]);
    expect(run({ pool: [rows[1]!.id], text: 'lovelace' }).matches).toEqual([]);
    expect(run({ libraries: ['group-2:'] }).matches).toEqual([]);
    expect(run({ text: 'diversity', target: 'annotations' }).matches).toEqual([rows[0]!.id]);
    expect(run({ text: 'diversity richness', target: 'annotations' }).matches).toEqual([]);
    expect(run({ engine: 'zotero', text: 'full text', referenceIDs: [rows[1]!.id] }).matches).toEqual([rows[1]!.id]);
    expect(searchWorkbench(rows, references, { ...query, rules: [{ field: 'reference.dateAdded', mode: 'after', value: '2024-12-31', negate: false }] }).matches).toEqual([rows[1]!.id]);
  });

  it('keeps reference column and custom search settings independent from annotation settings', async () => {
    const { catalog, settings, vault } = setup();
    settings.annotationWorkbenchColumns = [{ name: 'Annotation', template: 'unrelated' }];
    settings.referenceWorkbenchColumns = [{ name: 'Short', template: '{{ reference.title | clip: 2 }}' }];
    settings.referenceWorkbenchSearchFields = [{ name: 'Long', template: '{{ reference.title | upcase }}' }];
    const rows = await projectReferenceCatalog(catalog, loadSettings(settings), new Templates(vault));
    expect(rows[1]!.columns[0]).not.toContain('Unannotated');
    expect(searchWorkbench(rows, projectReferences(catalog), { target: 'custom', text: 'unannotated', rules: [], join: 'all' }).matches).toEqual([rows[1]!.id]);
    expect(loadSettings({ referenceWorkbenchColumns: [], referenceWorkbenchSearchFields: [] }).referenceWorkbenchColumns).toEqual([]);
    settings.referenceWorkbenchColumns = [{ name: 'Same', template: '' }, { name: 'Same', template: '' }];
    await expect(projectReferenceCatalog(catalog, settings, new Templates(vault))).rejects.toThrow('unique');
  });

  it('retains date precision and rendering after a dialog captures reference contexts', async () => {
    const { catalog, settings, vault } = setup();
    settings.bibliographicNoteFilenameTemplate = '{{ reference.date }}/{{ reference.key }}';
    settings.bibliographicNoteBodyTemplate = '{{ reference.date }} | {{ reference.date.value | date: "%Y-%m-%d" }}';
    const result = await new BibliographicNoteExporter(vault, settings).export(structuredClone([catalog.references[0]!]));
    expect(result.errors).toEqual([]);
    expect(result.notes[0]!.path).toBe('References/Bibliographic notes/2024-05-01/PARENT01.md');
    expect(await vault.read(result.notes[0]!.path)).toContain('2024-05-01 | 2024-05-01');
  });

  it('keeps independent reference flags constrained to the child pool and visible action target', () => {
    const { catalog } = setup();
    const contexts = new Map(catalog.references.map(context => [context.zt.referenceKey, context]));
    const flags = new WorkbenchFlags(['NOANNOT1']), other = new WorkbenchFlags();
    flags.flag(['PARENT01', 'NOANNOT1'], true);
    expect(flags.targets(['PARENT01', 'NOANNOT1'], contexts, 'flagged')).toEqual([catalog.references[1]]);
    expect(other.flagged('NOANNOT1')).toBe(false);
    expect(flags.targets(['PARENT01', 'NOANNOT1'], contexts, 'mouse-selected', new Set(['PARENT01']))).toEqual([]);
  });

  it('creates missing unannotated bibliographic notes without regenerating existing notes', async () => {
    const { catalog, settings, vault } = setup();
    const exporter = new BibliographicNoteExporter(vault, settings), plan = await exporter.plan(catalog.references);
    await vault.create(plan.notes[0]!.path, 'User-owned body');
    const result = await exporter.exportPlan(plan, { createOnly: true });
    expect(result).toMatchObject({ created: 1, unchanged: 1, errors: [] });
    expect(await vault.read(plan.notes[0]!.path)).toBe('User-owned body');
    expect(await vault.read(plan.notes[1]!.path)).toContain('Unannotated study');
    expect([...vault.files.keys()]).toEqual(plan.notes.map(note => note.path));
  });
});

describe('reference citations and bibliographies', () => {
  it('uses identical keys and selection order in Pandoc, LaTeX, and BibTeX, including missing citation keys', () => {
    const { catalog } = setup();
    const contexts = [...catalog.references].reverse();
    expect(copyCitations(contexts, 'pandoc')).toBe('[@NOANNOT1; @lovelace2024]');
    expect(copyCitations(contexts, 'latex')).toBe('\\cite{NOANNOT1,lovelace2024}');
    const bib = referenceBibliography(contexts, 'bibtex');
    expect(bib).toMatch(/@book\{NOANNOT1,/);
    expect(bib).toMatch(/@article\{lovelace2024,/);
    expect(bib.indexOf('NOANNOT1')).toBeLessThan(bib.indexOf('lovelace2024'));
    expect(bib).toContain('Research Institute');
    expect(citationEntries([contexts[0]!, contexts[0]!])).toHaveLength(1);
  });

  it('disambiguates collisions across and within libraries consistently without changing source records', () => {
    const { catalog } = setup();
    const original = structuredClone(catalog.references[0]!);
    original.reference.citationKey = 'author:2024-1';
    const other = structuredClone(original); other.zt.libraryIdentity = 'group-2'; other.zt.libraryType = 'group'; other.zt.libraryID = 2;
    const before = JSON.stringify([original, other]);
    const keys = citationEntries([original, other]).map(entry => entry.key);
    expect(keys).toEqual(['user-12345-author:2024-1', 'group-2-author:2024-1']);
    const bib = referenceBibliography([original, other], 'bibtex');
    for (const key of keys) expect(bib).toContain(`{${key},`);
    expect(JSON.stringify([original, other])).toBe(before);
    other.zt.libraryIdentity = original.zt.libraryIdentity; other.zt.referenceKey = 'OTHER001';
    const entries = citationEntries([original, other]);
    expect(new Set(entries.map(entry => entry.key)).size).toBe(2);
    expect(citationEntries([other, original]).map(entry => entry.key)).toEqual(entries.map(entry => entry.key).reverse());
  });

  it('formats an APA bibliography as a whole with style ordering and rich text for Markdown export', () => {
    const { catalog } = setup();
    catalog.references[1]!.raw.reference.data.publisher = 'Example Press';
    const text = referenceBibliography([...catalog.references].reverse(), 'apa');
    expect(text.indexOf('Lovelace')).toBeLessThan(text.indexOf('Research Institute'));
    expect(referenceBibliography(catalog.references, 'apa', true)).toContain('<i>');
    catalog.references[1]!.reference.citationKey = 'unsafe{key}';
    expect(() => copyCitations(catalog.references, 'latex')).toThrow('unsupported');
    expect(referenceBibliography(catalog.references, 'apa')).toContain('Research Institute');
  });
});
