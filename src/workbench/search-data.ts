import { scopePredicate } from './scope';
import { usesField } from '../../packages/query-filters/src';
import { workbenchExpression } from './query-filters';
import { CITATION_FORMS, referenceCitations } from '../reference-citations';
import type { ReferenceCitations } from '../types';
import type { WorkbenchRow } from './model';
import { needsQueryValue, type WorkbenchQuery } from './query';

const citationFields = CITATION_FORMS.map(field => `reference.citation.${field}`);

/** postMessage would otherwise evaluate every enumerable citation getter on the UI thread. */
function storedFields(fields: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(Object.getOwnPropertyDescriptors(fields))
    .filter(([, descriptor]) => descriptor.enumerable && 'value' in descriptor)
    .map(([name, descriptor]) => [name, descriptor.value as string]));
}

/** Rendered columns stay with the UI; their searchable text is already in fields. */
export function serializeSearchRows(rows: WorkbenchRow[]): WorkbenchRow[] {
  return rows.map(row => ({ ...row, columns: [], fields: storedFields(row.fields), customSearch: storedFields(row.customSearch) }));
}

/** The worker retains its own per-reference cache across searches. */
export function restoreSearchRows(rows: WorkbenchRow[]): WorkbenchRow[] {
  const references = new Map<string, ReferenceCitations>();
  for (const row of rows) {
    if (!row.citationSource) continue;
    let citations = references.get(row.reference.id);
    if (!citations) {
      citations = referenceCitations(row.citationSource, error => console.warn('[Zotero Atomic Notecraft] Citation search field could not be formatted', error));
      references.set(row.reference.id, citations);
    }
    const cached = citations;
    for (const field of CITATION_FORMS) {
      const name = `reference.citation.${field}`;
      const descriptor = { enumerable: true, get: () => cached[field] };
      if (!Object.hasOwn(row.fields, name)) Object.defineProperty(row.fields, name, descriptor);
      if (row.searchCitationFields && !Object.hasOwn(row.customSearch, name)) Object.defineProperty(row.customSearch, name, descriptor);
    }
  }
  return rows;
}

/** Format requested citations in yielding batches, before the regex time limit starts. */
export async function prepareSearchRows(rows: WorkbenchRow[], query: WorkbenchQuery, progress: () => void): Promise<void> {
  const fields = new Set(query.rules.filter(rule => !needsQueryValue(rule.mode) || rule.value !== '').map(rule => rule.field)
    .filter(field => citationFields.includes(field)));
  if (query.syntax === 'filters') { const ast = workbenchExpression(query); for (const field of citationFields) if (usesField(ast, field)) fields.add(field); }
  const custom = query.syntax !== 'filters' && query.target === 'custom' && query.text.trim() !== '';
  if (!fields.size && !custom) return;
  const pool = query.pool ? new Set(query.pool) : undefined;
  const inScope = scopePredicate(query);
  let prepared = 0;
  progress();
  for (const row of rows) {
    if ((pool && !pool.has(row.id)) || !inScope(row)) continue;
    for (const field of fields) void row.fields[field];
    if (custom) for (const field of citationFields) void row.customSearch[field];
    if (++prepared % 25 === 0) {
      progress();
      await new Promise<void>(resolve => self.setTimeout(resolve, 0));
    }
  }
  progress();
}
