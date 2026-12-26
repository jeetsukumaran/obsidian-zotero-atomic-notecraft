import { scalarText } from './scalar-text';
import { Cite, plugins } from '@citation-js/core';
import '@citation-js/plugin-bibtex';
import '@citation-js/plugin-csl';
import '@citation-js/plugin-zotero-translation-server';
import { parseReferenceDate } from './reference-date';
import { stringValue, type Fields, type ReferenceCitations, type ZoteroRecord } from './types';

export const CITATION_FORMS = ['apaLong', 'apaShort', 'bibtex'] as const;

export function referenceCitationKey(reference: ZoteroRecord): string {
  return stringValue(reference.data.citationKey) || reference.citationKey || /^Citation Key:\s*(.+)$/im.exec(stringValue(reference.data.extra))?.[1]?.trim() || '';
}

export function validateCitationKey(key: string): void {
  if (!/^[\p{L}\p{N}_][\p{L}\p{N}_.:+-]*$/u.test(key)) throw new Error(`Citation key “${key}” contains characters unsupported by Pandoc/LaTeX and BibTeX. Set a key using letters, numbers, underscores, dots, colons, plus signs, or hyphens in Zotero.`);
}

/** Preserve validated labels instead of allowing Citation.js to regenerate them. */
export function formatBibtex(cite: Cite): string {
  for (const entry of cite.data) validateCitationKey(String(entry['citation-key']));
  const config = plugins.config.get('@bibtex') as { format: { checkLabel: boolean } };
  const previous = config.format.checkLabel;
  try { config.format.checkLabel = false; return cite.format('bibtex', { format: 'text' }); }
  finally { config.format.checkLabel = previous; }
}

/** Format each requested form once, independently of document-specific disambiguation. */
export function referenceCitations(reference: ZoteroRecord, onError?: (error: unknown) => void): ReferenceCitations {
  if (['attachment', 'note'].includes(scalarText(reference.data.itemType)) && !stringValue(reference.data.title).trim()) {
    return { apaLong: '', apaShort: '', bibtex: '' };
  }
  let cite: Cite | undefined;
  let inputError = false;
  const cached: Partial<ReferenceCitations> = {};
  const options = { style: 'apa', lang: 'en-US', format: 'text' };
  const read = (field: keyof ReferenceCitations): string => {
    if (cached[field] !== undefined) return cached[field];
    if (inputError) return '';
    try {
      if (!cite) {
        try { cite = referenceCite(reference); }
        catch (error) { inputError = onError !== undefined; throw error; }
      }
      if (field === 'bibtex') {
        const key = referenceCitationKey(reference).trim() || reference.key;
        const data = cite.data.map(entry => ({ ...entry, id: key, 'citation-key': key }));
        return cached.bibtex = formatBibtex(new Cite(data, { forceType: '@csl/list+object', target: '@csl/list+object', strict: true, generateGraph: false, maxChainLength: 10 })).trim();
      }
      return cached[field] = (field === 'apaLong'
        ? cite.format('bibliography', options)
        : cite.format('citation', { ...options, entry: reference.key, citationsPre: [], citationsPost: [] })).trim();
    } catch (error) {
      if (!onError) throw error;
      cached[field] = '';
      onError(error);
      return '';
    }
  };
  return {
    get apaLong() { return read('apaLong'); },
    get apaShort() { return read('apaShort'); },
    get bibtex() { return read('bibtex'); },
  };
}

export function referenceCite(reference: ZoteroRecord): Cite {
  const data: Fields = { ...reference.data, key: reference.key };
  const date = parseReferenceDate(stringValue(data.date), stringValue(reference.meta?.parsedDate));
  // Local Zotero dates include a sortable prefix; the API supplies a parsed date.
  // Preserve date precision when passing either representation to the CSL adapter.
  if (date && date.kind !== 'text') data.date = String(date);
  return new Cite(data, {
    forceType: '@zotero/record', target: '@csl/list+object',
    strict: true, generateGraph: false, maxChainLength: 10,
  });
}
