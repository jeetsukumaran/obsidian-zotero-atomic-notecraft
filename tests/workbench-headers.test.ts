import { columnRendersMarkdown } from '../src/rich-content';
import { describe, expect, it } from 'vitest';
import { defaultSettings, loadSettings } from '../src/defaults';
import type { WorkbenchColumn } from '../src/types';
import { Templates } from '../src/templates';
import { projectAnnotationCatalog } from '../src/workbench/model';
import { queryRows } from '../src/workbench/query';
import { renderTabular } from '../src/workbench/tabular';
import { fixture, MemoryVault } from './fixtures';

const columnKeys = ['referenceWorkbenchColumns', 'commentWorkbenchColumns', 'attachmentWorkbenchColumns', 'annotationWorkbenchColumns', 'tagWorkbenchColumns'] as const;

describe('workbench header preferences', () => {
  it('defaults only the four Tags count headings to icons, with emojis available on every default display column', () => {
    const settings = defaultSettings();
    for (const key of columnKeys) for (const [index, column] of settings[key].entries()) {
      expect(column.headerIcon).toMatchObject({ kind: 'emoji', value: expect.any(String) });
      expect(column.headerDisplay).toBe(key === 'tagWorkbenchColumns' && index >= 2 ? 'icon' : 'text');
    }
    expect(settings.tagWorkbenchColumns.slice(2).map(column => column.name)).toEqual(['References', 'Child notes', 'Attachments', 'Annotations']);
  });

  it.each(columnKeys)('retains emoji, Lucide and display choices for renamed/reordered columns in %s', key => {
    const columns: WorkbenchColumn[] = [
      { name: 'Custom <label>', template: 'value', headerIcon: { kind: 'lucide', value: 'book-open' }, headerDisplay: 'both' },
      { name: 'Second', template: 'other', headerIcon: { kind: 'emoji', value: '📚' }, headerDisplay: 'icon' },
      { name: 'No icon', template: 'text', headerDisplay: 'icon' },
    ];
    const settings = loadSettings({ [key]: [...columns].reverse() });
    expect(settings[key]).toMatchObject([...columns].reverse());
    const invalid = loadSettings(JSON.parse(JSON.stringify({ [key]: [{ name: 'Invalid', template: 'x', headerDisplay: 'unknown', headerIcon: { kind: 'remote', value: 'url' } }] })));
    expect(invalid[key][0]!.headerDisplay).toBe('text');
    expect(invalid[key][0]!.headerIcon).toBeUndefined();
  });

  it.each(columnKeys)('supports explicit numeric and color content in %s without template-specific rendering', key => {
    const columns: WorkbenchColumn[] = [
      { name: 'Any count', template: '{{ arbitrary.count }}', content: 'number', widthPreference: 'compact' },
      { name: 'Any color', template: '{{ arbitrary.color }}', content: 'color', widthPreference: 'compact' },
    ];
    expect(loadSettings({ [key]: columns })[key]).toMatchObject(columns);
    expect(columns.map(column => columnRendersMarkdown({ ...column, textFormat: 'markdown' }, true))).toEqual([false, false]);
    expect(defaultSettings().tagWorkbenchColumns.map(column => column.content)).toEqual(['text', 'color', 'number', 'number', 'number', 'number']);
  });

  it('uses the full column name for field search and CSV/JSON despite icon-only presentation', async () => {
    const settings = defaultSettings();
    settings.annotationWorkbenchColumns = [{ name: 'Readable label', template: 'research', headerIcon: { kind: 'emoji', value: '🖍️' }, headerDisplay: 'icon' }];
    const rows = await projectAnnotationCatalog(fixture().catalog, settings, new Templates(new MemoryVault()));
    expect(queryRows(rows, { target: 'custom', text: '', rules: [{ field: 'column.Readable label', mode: 'contains', value: 'research', negate: false }], join: 'all' })).toEqual(rows.map(row => row.id));
    const data = rows.map(row => row.fields), fields = ['column.Readable label'];
    expect(renderTabular(data, fields, 'csv')).toBe('"column.Readable label"\r\n"research"\r\n"research"\r\n');
    expect(JSON.parse(renderTabular(data, fields, 'json'))).toEqual([{ 'column.Readable label': 'research' }, { 'column.Readable label': 'research' }]);
  });
});
