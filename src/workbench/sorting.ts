import { zoteroTimestamp } from '../date-time';
import type { ColumnDefinition } from 'tabulator-tables';
import type { WorkbenchColumn } from '../types';
import { WORKBENCH_ITEM_FIELDS, type WorkbenchViewKind, type WorkbenchTableKind } from './configuration';

export type WorkbenchSortField = 'dateAdded' | 'dateModified' | `column.${string}`;
export type WorkbenchSortDirection = 'asc' | 'desc';
export interface WorkbenchSort { field: WorkbenchSortField; direction: WorkbenchSortDirection; }

export const DEFAULT_WORKBENCH_SORT: WorkbenchSort = { field: 'dateAdded', direction: 'desc' };
export const WORKBENCH_SORT_DIRECTIONS = { asc: 'Ascending (oldest first, A–Z)', desc: 'Descending (newest first, Z–A)' };

export function workbenchSortOptions(columns: WorkbenchColumn[]): Record<string, string> {
  return { dateAdded: 'Date added', dateModified: 'Date modified',
    ...Object.fromEntries(columns.map(column => [`column.${column.name}`, `Column: ${column.name}`])) };
}

/** Removed or renamed sort columns fall back to the default date order. */
export function normalizeWorkbenchSort(field: unknown, direction: unknown, columns: WorkbenchColumn[]): WorkbenchSort {
  if (typeof field !== 'string' || !Object.hasOwn(workbenchSortOptions(columns), field)) return { ...DEFAULT_WORKBENCH_SORT };
  return { field: field as WorkbenchSortField, direction: direction === 'asc' || direction === 'desc' ? direction : DEFAULT_WORKBENCH_SORT.direction };
}

/** Recognize unformatted native dates independently of the display column's name. */
export function workbenchDateColumn(column: WorkbenchColumn, kind: WorkbenchViewKind): 'dateAdded' | 'dateModified' | undefined {
  if (kind === 'tags') return undefined;
  if (column.content && column.content !== 'text') return undefined;
  const match = /^\{\{\s*(annotation|reference|attachment|comment)\.(dateAdded|dateModified)\s*\}\}$/.exec(column.template.trim());
  return match?.[1] === WORKBENCH_ITEM_FIELDS[kind] ? match[2] as 'dateAdded' | 'dateModified' : undefined;
}

/** Prefer a visible native date column; hidden dates also support customized layouts. */
export function workbenchInitialSort(columns: WorkbenchColumn[], kind: WorkbenchTableKind, sort: WorkbenchSort): { column: string; dir: WorkbenchSortDirection }[] {
  const resolved = normalizeWorkbenchSort(sort.field, sort.direction, columns);
  const index = columns.findIndex(column => resolved.field === `column.${column.name}` || resolved.field === workbenchDateColumn(column, kind));
  return [{ column: index < 0 ? resolved.field : `c${index}`, dir: resolved.direction }];
}

// Tabulator swaps the arguments for descending sorts. Direction is needed only
// to keep missing dates at the bottom in both directions.
export const workbenchDateSorter: Exclude<ColumnDefinition['sorter'], string | undefined> = (a: unknown, b: unknown, _aRow, _bRow, _column, direction) => {
  const first = zoteroTimestamp(a), second = zoteroTimestamp(b);
  if (!Number.isFinite(first)) return !Number.isFinite(second) ? 0 : direction === 'asc' ? 1 : -1;
  if (!Number.isFinite(second)) return direction === 'asc' ? -1 : 1;
  return first - second;
};

/** Visible timestamp cells use local text but sort by their original instants. */
export function workbenchColumnDateSorter(field: 'dateAdded' | 'dateModified'): ColumnDefinition['sorter'] {
  return (_a, _b, aRow, bRow, column, direction, params) =>
    workbenchDateSorter(aRow.getData()[field], bRow.getData()[field], aRow, bRow, column, direction, params);
}
