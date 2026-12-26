import { scopePredicate } from './scope';
import type { WorkbenchRow } from './model';
import type { QueryResult, WorkbenchQuery } from './query';
import type { SearchReference } from './reference-search';

export function searchAll(rows: WorkbenchRow[], references: SearchReference[], query: WorkbenchQuery, annotated?: ReadonlySet<string>): QueryResult {
  const pool = query.pool && new Set(query.pool), inScope = scopePredicate(query), referenceInScope = scopePredicate(query, 'references');
  const matches: string[] = [], poolReferences = pool ? new Set<string>() : undefined;
  for (const row of rows) {
    if (pool && !pool.has(row.id)) continue;
    poolReferences?.add(row.reference.id);
    if (inScope(row)) matches.push(row.id);
  }
  const searchesReferences = query.syntax === 'filters' || !query.target || ['references', 'both'].includes(query.target);
  const referenceMatches = searchesReferences ? references.filter(reference => referenceInScope(reference) && (!poolReferences || poolReferences.has(reference.id))).map(reference => reference.id) : [];
  const hasAnnotations = annotated ?? new Set(rows.filter(row => row.annotationCount === undefined || row.annotationCount > 0).map(row => row.reference.id));
  const evidence = Object.create(null) as QueryResult['evidence'];
  const match = { kind: query.syntax === 'filters' ? 'query' as const : 'literal' as const, reasons: [], ...(query.syntax === 'filters' ? { details: [] } : {}) };
  for (const id of matches) evidence[id] = match;
  return { matches, evidence, referenceMatches, referencesWithoutAnnotations: referenceMatches.filter(id => !hasAnnotations.has(id)), ...(query.syntax === 'filters' ? { unknownCount: 0 } : {}) };
}
