import { describe, expect, it } from 'vitest';
import { Cite } from '@citation-js/core';
import { buildCatalog } from '../src/catalog';
import { defaultSettings, loadSettings } from '../src/defaults';
import { referenceCitations } from '../src/reference-citations';
import { Templates } from '../src/templates';
import type { Fields, ZoteroRecord } from '../src/types';
import { fixture, MemoryVault } from './fixtures';

const author = { creatorType: 'author', firstName: 'Ada', lastName: 'Lovelace' };
function reference(data: Fields = {}): ZoteroRecord {
  return { key: 'ITEM01', version: 1, data: {
    itemType: 'journalArticle', title: 'Island diversity', date: '2024', creators: [author], ...data,
  } };
}

describe('Reference citation fields', () => {
  it('exposes a parseable BibTeX entry with the reference citation key and bibliographic metadata', async () => {
    const record = reference({ extra: 'Citation Key: lovelace:2024-study', publicationTitle: 'Ecology', DOI: '10.1234/example' });
    const before = structuredClone(record);
    const citations = referenceCitations(record);
    expect(citations.bibtex).toMatch(/^@article\{lovelace:2024-study,/);
    const parsed = new Cite(citations.bibtex).data[0]!;
    expect(parsed).toMatchObject({ title: 'Island diversity', DOI: '10.1234/example', author: [{ family: 'Lovelace', given: 'Ada' }] });
    expect(referenceCitations(reference()).bibtex).toMatch(/^@article\{ITEM01,/);
    const context = fixture().catalog.annotations[0]!;
    expect(await new Templates(new MemoryVault()).renderText('{{ reference.citation.bibtex }}', context)).toContain('@article{lovelace2024,');
    expect(record).toEqual(before);
  });

  it('reports an invalid BibTeX key without disabling valid APA forms', () => {
    const errors: unknown[] = [];
    const citations = referenceCitations(reference({ citationKey: 'invalid key' }), error => errors.push(error));
    expect(citations.bibtex).toBe('');
    expect(citations.bibtex).toBe('');
    expect(errors).toHaveLength(1);
    expect(citations.apaShort).toBe('(Lovelace, 2024)');
  });

  it('migrates old citation names in saved templates without mutating the saved settings', () => {
    const saved = { bibliographicNoteTitleTemplate: '{{ reference.citation.apa_long }}',
      bodyTemplate: '{{ reference.citation.apa }} {{ reference.citation.apa_short }}',
      bibliographicNoteProperties: [{ name: 'citation', type: 'text' as const, template: '{{ reference.citation.apa_long }}' }] };
    const before = structuredClone(saved), loaded = loadSettings(saved);
    expect(loaded.bibliographicNoteTitleTemplate).toBe('{{ reference.citation.apaLong }}');
    expect(loaded.bodyTemplate).toBe('{{ reference.citation.apaShort }} {{ reference.citation.apaShort }}');
    expect(loaded.bibliographicNoteProperties[0]!.template).toBe('{{ reference.citation.apaLong }}');
    expect(saved).toEqual(before);
    expect(loadSettings(loaded)).toEqual(loaded);
  });
  it('includes journal metadata and DOI in the full citation, with a parenthetical short form', () => {
    expect(referenceCitations(reference({ publicationTitle: 'Ecology', volume: '12', issue: '3', pages: '1-10', DOI: '10.1234/example' }))).toMatchObject({
      apaLong: 'Lovelace, A. (2024). Island diversity. Ecology, 12(3), 1–10. https://doi.org/10.1234/example',
      apaShort: '(Lovelace, 2024)',
    });
  });

  it.each([
    [[author, { creatorType: 'author', firstName: 'Charles', lastName: 'Darwin' }], '(Lovelace & Darwin, 2024)'],
    [[author, { creatorType: 'author', firstName: 'Charles', lastName: 'Darwin' }, { creatorType: 'author', firstName: 'Alfred Russel', lastName: 'Wallace' }], '(Lovelace et al., 2024)'],
  ])('uses APA author rules for %j', (creators, short) => {
    expect(referenceCitations(reference({ creators })).apaShort).toBe(short);
  });

  it('handles organizational authors, missing authors, and missing dates', () => {
    expect(referenceCitations(reference({ creators: [{ creatorType: 'author', name: 'Island Research Institute' }], date: '' }))).toMatchObject({
      apaLong: 'Island Research Institute. (n.d.). Island diversity.', apaShort: '(Island Research Institute, n.d.)',
    });
    expect(referenceCitations(reference({ itemType: 'book', creators: [], date: '' }))).toMatchObject({
      apaLong: 'Island diversity. (n.d.).', apaShort: '(Island Diversity, n.d.)',
    });
  });

  it('uses editor roles for books and chapter containers', () => {
    expect(referenceCitations(reference({ itemType: 'book', publisher: 'Example Press', creators: [{ ...author, creatorType: 'editor' }] })).apaLong)
      .toBe('Lovelace, A. (Ed.). (2024). Island diversity. Example Press.');
    expect(referenceCitations(reference({ itemType: 'bookSection', bookTitle: 'Collected studies', pages: '10-20', publisher: 'Example Press',
      creators: [author, { creatorType: 'editor', firstName: 'Charles', lastName: 'Darwin' }] })).apaLong)
      .toBe('Lovelace, A. (2024). Island diversity. In C. Darwin (Ed.), Collected studies (pp. 10–20). Example Press.');
  });

  it('preserves date precision from local and API records without modifying source data', () => {
    const local = reference({ itemType: 'webpage', date: '2024-05-01 May 1, 2024', websiteTitle: 'Island research', url: 'https://example.org/study' });
    const before = structuredClone(local);
    const api = { ...local, data: { ...local.data, date: 'May 1, 2024' }, meta: { parsedDate: '2024-05-01' } };
    expect(referenceCitations(local)).toEqual(referenceCitations(api));
    expect(referenceCitations(local).apaLong).toBe('Lovelace, A. (2024, May 1). Island diversity. Island Research. https://example.org/study');
    expect(referenceCitations(reference({ date: '2024-00-00 2024' })).apaShort).toBe('(Lovelace, 2024)');
    expect(local).toEqual(before);
  });

  it('exposes both fields to Liquid templates and serializable workbench contexts', async () => {
    const { catalog } = fixture();
    const context = structuredClone(catalog.annotations[0]!);
    expect(await new Templates(new MemoryVault()).renderText('{{ reference.citation.apaLong }}\n{{ reference.citation.apaShort }}', context))
      .toBe('Lovelace, A. (2024). The evolution of island diversity.\n(Lovelace, 2024)');
  });

  it('formats each distinct library reference and refreshes changed metadata', () => {
    const settings = defaultSettings(), { records, collections } = fixture(settings);
    const other = records.map(record => ({ ...structuredClone(record), library: { type: 'group' as const, id: 2 } }));
    other[0]!.data.date = '2025';
    const catalog = buildCatalog([...records, ...other], collections, settings);
    expect(new Set(catalog.annotations.map(context => context.reference.citation?.apaShort))).toEqual(new Set(['(Lovelace, 2024)', '(Lovelace, 2025)']));
    records[0]!.data.date = '2026';
    expect(buildCatalog(records, collections, settings).annotations[0]!.reference.citation?.apaShort).toBe('(Lovelace, 2026)');
  });

  it('reports formatting failures once per parent without losing annotations', () => {
    const { records, collections } = fixture();
    records[0]!.data.creators = [null];
    const catalog = buildCatalog(records, collections, defaultSettings());
    expect(catalog.annotations).toHaveLength(2);
    expect(catalog.warnings).toEqual([]);
    expect(catalog.annotations[0]!.reference.citation).toEqual({ apaLong: '', apaShort: '', bibtex: '' });
    expect(catalog.annotations[1]!.reference.citation).toEqual({ apaLong: '', apaShort: '', bibtex: '' });
    expect(catalog.warnings).toEqual([expect.stringContaining('Reference PARENT01: citations could not be formatted')]);
  });
});
