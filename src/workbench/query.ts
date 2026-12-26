import { scopePredicate, type WorkbenchScope } from './scope';
import { localDateTime } from '../date-time';
import type { WorkbenchRow } from './model';
import { matchText, normalizeSearch, parseSearch, type MatchEvidence } from './text-search';
import { REFERENCE_MODES, type ReferenceMode, type SearchEngine, type SearchReference, type SearchTarget } from './reference-search';

export const QUERY_MODES = {
  contains: 'Contains', fuzzy: 'Fuzzy', regex: 'Regular expression',
  empty: 'Is empty', 'not-empty': 'Is not empty', before: 'Before', after: 'After',
  'is-true': 'Has image', 'is-false': 'Has no image',
} as const;
export type QueryMode = keyof typeof QUERY_MODES;
export const IMAGE_FIELD = 'annotation.hasImage';
export function needsQueryValue(mode: QueryMode): boolean { return !['empty', 'not-empty', 'is-true', 'is-false'].includes(mode); }
export function isDateMode(mode: QueryMode): boolean { return mode === 'before' || mode === 'after'; }

export interface QueryRule { field: string; mode: QueryMode; value: string; negate: boolean; }
export interface WorkbenchQuery extends WorkbenchScope {
  syntax?: 'filters' | 'text'; text: string; join: 'all' | 'any'; rules: QueryRule[]; pool?: string[];
  target?: SearchTarget; referenceMode?: ReferenceMode; engine?: SearchEngine; similar?: boolean;
  /** Authoritative top-level IDs from running Zotero; an empty array is a valid zero-result search. */
  referenceIDs?: string[];
}
export interface QueryResult {
  unknownCount?: number;
  matches: string[];
  evidence: Record<string, MatchEvidence>;
  referenceMatches: string[];
  referencesWithoutAnnotations: string[];
}

/** Compare displayed local calendar days; explicit offsets are converted to local time. */
function dateDay(value: string): string | undefined {
  const text = value.trim();
  const parts = /^(\d{4}-\d{2}-\d{2})(?:[T ]([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d)?)?$/u.exec(text);
  if (!parts) return undefined;
  const calendar = Date.parse(parts[1]!);
  if (!Number.isFinite(calendar) || new Date(calendar).toISOString().slice(0, 10) !== parts[1]) return undefined;
  if (!parts[2] || !parts[3]) return parts[1];
  const instant = Date.parse(text.replace(' ', 'T'));
  return Number.isFinite(instant) ? localDateTime(new Date(instant)).slice(0, 10) : undefined;
}

export function queryRows(rows: WorkbenchRow[], query: WorkbenchQuery): string[] {
  return searchWorkbench(rows, [...new Map(rows.map(row => [row.reference.id, row.reference])).values()], query).matches;
}

export function searchWorkbench(rows: WorkbenchRow[], references: SearchReference[], query: WorkbenchQuery): QueryResult {
  const pool = query.pool ? new Set(query.pool) : undefined;
  const terms = parseSearch(query.text);
  const target = query.target ?? 'references';
  const mode = query.referenceMode ?? 'titleCreatorYear';
  const searchesReferences = target === 'references' || target === 'both';
  if (searchesReferences && terms.length && query.engine === 'zotero' && query.referenceIDs === undefined) throw new Error('Waiting for Zotero search results.');
  if (searchesReferences && mode === 'everything' && query.engine !== 'zotero') throw new Error('Everything requires Running Zotero. The library snapshot does not include indexed attachment text.');
  const inScope = scopePredicate(query), referenceInScope = scopePredicate(query, 'references');
  const poolReferences = pool ? new Set(rows.filter(row => pool.has(row.id)).map(row => row.reference.id)) : undefined;
  const nativeIDs = query.referenceIDs === undefined ? undefined : new Set(query.referenceIDs);
  const referenceMatches = new Map<string, MatchEvidence>();
  if (searchesReferences) for (const reference of references) {
    if (!referenceInScope(reference) || (poolReferences && !poolReferences.has(reference.id))) continue;
    let match: MatchEvidence | undefined;
    if (!terms.length) match = { kind: 'literal', reasons: [] };
    else if (nativeIDs) {
      if (nativeIDs.has(reference.id)) match = { kind: 'zotero', reasons: [REFERENCE_MODES[mode]] };
    } else {
      const fields = mode === 'titleCreatorYear' ? reference.basic : reference.metadata;
      // Zotero allows complete item keys, without treating key fragments as metadata.
      const key = reference.id.slice(reference.id.lastIndexOf(':') + 1);
      const metadataTerms = terms.filter(term => term.text !== key.toLowerCase());
      match = matchText(fields, metadataTerms);
      if (match && metadataTerms.length !== terms.length) match.reasons.push(`Reference key: ${key}`);
    }
    // Expansion is always marked separately, even when the authoritative engine declined a local literal match.
    if (!match && query.similar) {
      const expanded = matchText(mode === 'titleCreatorYear' ? reference.basic : reference.metadata, terms, true);
      if (expanded?.kind === 'similar') match = expanded;
    }
    if (match) referenceMatches.set(reference.id, match);
  }
  const rules = query.rules.filter(rule => !needsQueryValue(rule.mode) || rule.value !== '').map(rule => {
    const pattern = rule.mode === 'regex' ? new RegExp(rule.value, 'iu') : undefined;
    const value = normalizeSearch(rule.value);
    const date = isDateMode(rule.mode) ? dateDay(rule.value) : undefined;
    if (isDateMode(rule.mode) && (!/^\d{4}-\d{2}-\d{2}$/u.test(rule.value) || !date)) throw new Error('Before/After requires a valid date (YYYY-MM-DD).');
    return (row: WorkbenchRow): boolean => {
      const field = row.fields[rule.field] ?? '';
      let match: boolean;
      switch (rule.mode) {
        case 'empty': match = field.trim() === ''; break;
        case 'not-empty': match = field.trim() !== ''; break;
        case 'is-true': match = field === 'true'; break;
        case 'is-false': match = field === 'false'; break;
        case 'before': case 'after': {
          const day = dateDay(field);
          match = day !== undefined && (rule.mode === 'before' ? day < date! : day > date!);
          break;
        }
        case 'regex': match = pattern!.test(field); break;
        case 'fuzzy': match = matchText({ [rule.field]: field }, parseSearch(rule.value), true) !== undefined; break;
        case 'contains': match = normalizeSearch(field).includes(value); break;
      }
      return rule.negate ? !match : match;
    };
  });
  const matches: string[] = [], expanded: string[] = [];
  const evidence: Record<string, MatchEvidence> = Object.create(null) as Record<string, MatchEvidence>;
  for (const row of rows) {
    if ((pool && !pool.has(row.id)) || !inScope(row) || (rules.length && !(query.join === 'all' ? rules.every(rule => rule(row)) : rules.some(rule => rule(row))))) continue;
    let match = !terms.length ? { kind: 'literal' as const, reasons: [] } : referenceMatches.get(row.reference.id);
    if (terms.length && target !== 'references') {
      const documents = target === 'custom' ? [row.customSearch] : row.itemSearchDocuments ?? [row.itemSearch];
      const ownMatches = documents.flatMap(fields => { const match = matchText(fields, terms, query.similar); return match ? [match] : []; });
      const own = ownMatches.find(match => match.kind !== 'similar') ?? ownMatches[0];
      if (own && (!match || match.kind === 'similar' && own.kind !== 'similar')) match = own;
    }
    if (!match) continue;
    evidence[row.id] = match;
    (match.kind === 'similar' ? expanded : matches).push(row.id);
  }
  const annotated = new Set(rows.filter(row => row.annotationCount === undefined || row.annotationCount > 0).map(row => row.reference.id));
  return { matches: [...matches, ...expanded], evidence, referenceMatches: [...referenceMatches.keys()],
    referencesWithoutAnnotations: [...referenceMatches.keys()].filter(id => !annotated.has(id)) };
}
