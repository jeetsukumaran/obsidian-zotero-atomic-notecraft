import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ColumnComponent, RowComponent } from 'tabulator-tables';
import { buildCatalog } from '../src/catalog';
import { localDateTime } from '../src/date-time';
import { defaultSettings } from '../src/defaults';
import { Templates } from '../src/templates';
import { projectAnnotationCatalog, projectReferenceCatalog } from '../src/workbench/model';
import { queryRows } from '../src/workbench/query';
import { workbenchColumnDateSorter } from '../src/workbench/sorting';
import { fixture, MemoryVault } from './fixtures';

beforeEach(() => vi.stubEnv('TZ', 'America/Los_Angeles'));
afterEach(() => vi.unstubAllEnvs());

describe('local timestamp display', () => {
  it('formats UTC, offset, and database instants to local seconds across seasonal offsets and midnight', () => {
    expect(localDateTime('2024-01-01T00:00:00Z')).toBe('2023-12-31T16:00:00');
    expect(localDateTime('2024-07-01T00:00:00.123Z')).toBe('2024-06-30T17:00:00');
    expect(localDateTime('2024-07-01 00:00:00')).toBe('2024-06-30T17:00:00');
    expect(localDateTime('2024-07-01T02:00:00+02:00')).toBe('2024-06-30T17:00:00');
    expect(localDateTime('2024-03-10T09:59:59Z')).toBe('2024-03-10T01:59:59');
    expect(localDateTime('2024-03-10T10:00:00Z')).toBe('2024-03-10T03:00:00');
    for (const value of ['', 'unknown', '2024-01-01', '2024-01-01T25:00:00Z']) expect(localDateTime(value)).toBe(value);
  });

  it('uses local timestamps in both workbenches, templates and properties while preserving source records', async () => {
    const settings = defaultSettings(), { records, collections } = fixture(settings);
    for (const record of records) {
      record.data.dateAdded = '2024-07-01T00:00:00Z';
      record.data.dateModified = '2024-01-01 00:00:00';
    }
    records[0]!.data.accessDate = '2024-07-01T00:00:00Z';
    const before = structuredClone(records);
    const catalog = buildCatalog(records, collections, settings), templates = new Templates(new MemoryVault());
    const annotations = await projectAnnotationCatalog(catalog, settings, templates);
    const references = await projectReferenceCatalog(catalog, settings, templates);
    for (const [rows, prefix] of [[annotations, 'annotation'], [references, 'reference']] as const) {
      const columns = prefix === 'annotation' ? settings.annotationWorkbenchColumns : settings.referenceWorkbenchColumns;
      expect(['dateAdded', 'dateModified'].map(field => rows[0]!.columns[columns.findIndex(column => column.template === `{{ ${prefix}.${field} }}`)]))
        .toEqual(['2024-06-30T17:00:00', '2023-12-31T16:00:00']);
      expect(rows[0]!.fields[`${prefix}.dateAdded`]).toBe('2024-06-30T17:00:00');
      expect(rows[0]!.dateAdded).toBe('2024-07-01T00:00:00Z');
      expect(queryRows(rows, { text: '', join: 'all', rules: [{ field: `${prefix}.dateAdded`, mode: 'before', value: '2024-07-01', negate: false }] })).toHaveLength(rows.length);
    }
    expect(await templates.renderText('{{ attachment.dateAdded }} / {{ reference.accessDate }}', catalog.annotations[0]!))
      .toBe('2024-06-30T17:00:00 / 2024-06-30T17:00:00');
    expect(await templates.renderProperties([{ name: 'created', type: 'datetime', template: '{{ annotation.dateAdded }}' }], catalog.annotations[0]!))
      .toEqual({ created: '2024-06-30T17:00:00' });
    expect(records).toEqual(before);
    expect(catalog.annotations[0]!.raw.annotation.data.dateAdded).toBe('2024-07-01T00:00:00Z');
  });

  it('sorts repeated local clock times by their original instants during the autumn DST transition', () => {
    const earlier = '2024-11-03T08:45:00Z', later = '2024-11-03T09:15:00Z';
    expect(localDateTime(earlier)).toBe('2024-11-03T01:45:00');
    expect(localDateTime(later)).toBe('2024-11-03T01:15:00');
    const row = (dateAdded: string) => ({ getData: () => ({ dateAdded }) }) as unknown as RowComponent;
    const sorter = workbenchColumnDateSorter('dateAdded');
    if (typeof sorter !== 'function') throw new Error('Expected a timestamp sorter.');
    expect(sorter(localDateTime(earlier), localDateTime(later), row(earlier), row(later), {} as ColumnComponent, 'asc', {})).toBeLessThan(0);
  });
});
