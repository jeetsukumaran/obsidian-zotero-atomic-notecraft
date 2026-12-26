import { normalizeText, withinDistance, spellingDistance } from '../../packages/query-filters/src';
/** Shared text semantics for the workbench and field filters. */
export interface SearchTerm { text: string; phrase: boolean; }
export interface MatchEvidence { kind: 'literal' | 'similar' | 'zotero' | 'query'; reasons: string[]; details?: import('../../packages/query-filters/src').MatchEvidence[]; }

export function normalizeSearch(value: string): string { return normalizeText(value); }

/** Double quotes preserve phrases; unfinished quotes remain useful while typing. */
export function parseSearch(value: string): SearchTerm[] {
  return [...value.matchAll(/"([^"]*)"|([^\s"]+)/gu)].flatMap(match => {
    const text = normalizeSearch(match[1] ?? match[2]!.replace(/^'+|'+$/gu, ''));
    return text ? [{ text, phrase: match[1] !== undefined }] : [];
  });
}

/** Spelling expansion compares whole words, never scattered letters or quoted phrases. */
export function matchText(fields: Record<string, string>, terms: SearchTerm[], similar = false): MatchEvidence | undefined {
  const values = Object.entries(fields).map(([name, value]) => ({ name, value: normalizeSearch(value) }));
  const reasons: string[] = [];
  let expanded = false;
  for (const term of terms) {
    const literal = values.find(field => field.value.includes(term.text));
    if (literal) { reasons.push(`${literal.name}: “${term.text}”`); continue; }
    const distance = spellingDistance(term.text);
    if (!similar || term.phrase || !distance || !/^[\p{L}\p{N}]+$/u.test(term.text)) return undefined;
    let reason: string | undefined;
    for (const field of values) {
      const word = field.value.match(/[\p{L}\p{N}]+/gu)?.find(word => withinDistance(term.text, word, distance));
      if (word) { reason = `${field.name}: “${term.text}” → “${word}”`; break; }
    }
    if (!reason) return undefined;
    expanded = true; reasons.push(reason);
  }
  return { kind: expanded ? 'similar' : 'literal', reasons };
}

export function describeMatch(match: MatchEvidence): string {
  return `${match.kind === 'similar' ? 'Similar spelling' : match.kind === 'zotero' ? 'Zotero' : match.kind === 'query' ? 'Query filters' : 'Literal'} · ${match.reasons.join('; ')}`;
}
