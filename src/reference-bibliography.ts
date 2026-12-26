import { Cite } from '@citation-js/core';
import { formatBibtex, referenceCite, validateCitationKey } from './reference-citations';
import { referenceIdentity } from './reference-records';
import type { ReferenceContext } from './types';

export type CitationFormat = 'pandoc' | 'latex';
export type BibliographyFormat = 'bibtex' | 'apa';

/** Resolve labels once for every citation and bibliography format in a selection. */
export function citationEntries(contexts: ReferenceContext[]): { context: ReferenceContext; key: string }[] {
  const unique = [...new Map(contexts.map(context => [referenceIdentity(context), context])).values()];
  const entries = unique.map(context => ({ context, key: context.reference.citationKey?.trim() || context.zt.referenceKey }));
  const counts = new Map<string, number>();
  for (const { key } of entries) counts.set(key, (counts.get(key) ?? 0) + 1);
  for (const entry of entries) if (counts.get(entry.key)! > 1) entry.key = `${entry.context.zt.libraryIdentity}-${entry.key}`;
  // Two records in one library can share an explicit key; item identity disambiguates them.
  const prefixedCounts = new Map<string, number>();
  for (const { key } of entries) prefixedCounts.set(key, (prefixedCounts.get(key) ?? 0) + 1);
  const reserved = new Set<string>();
  for (const entry of [...entries].sort((a, b) => referenceIdentity(a.context).localeCompare(referenceIdentity(b.context)))) {
    let key = entry.key;
    if (prefixedCounts.get(key)! > 1) key = `${key}-${entry.context.zt.referenceKey}`;
    const base = key;
    for (let suffix = 2; reserved.has(key); suffix++) key = `${base}-${suffix}`;
    validateCitationKey(key);
    reserved.add(key); entry.key = key;
  }
  return entries;
}

export function copyCitations(contexts: ReferenceContext[], format: CitationFormat): string {
  const entries = citationEntries(contexts);
  if (!entries.length) throw new Error('Choose at least one reference.');
  return format === 'pandoc' ? `[${entries.map(entry => `@${entry.key}`).join('; ')}]` : `\\cite{${entries.map(entry => entry.key).join(',')}}`;
}

export function referenceBibliography(contexts: ReferenceContext[], format: BibliographyFormat, html = false): string {
  const entries = format === 'apa' ? [...new Map(contexts.map(context => [referenceIdentity(context), context])).values()].map(context => ({ context, key: referenceIdentity(context) })) : citationEntries(contexts);
  if (!entries.length) throw new Error('Choose at least one reference.');
  const data = entries.flatMap(({ context, key }) => referenceCite(context.raw.reference).data.map(record => ({ ...record, id: key, 'citation-key': key })));
  const cite = new Cite(data, { forceType: '@csl/list+object', target: '@csl/list+object', strict: true, generateGraph: false, maxChainLength: 10 });
  if (format === 'bibtex') return formatBibtex(cite);
  // Format the whole bibliography together so CSL sorting and year suffixes agree.
  return cite.format('bibliography', { style: 'apa', lang: 'en-US', format: html ? 'html' : 'text',
    ...(html ? { append: '\n' } : {}) }).trim() + '\n';
}
