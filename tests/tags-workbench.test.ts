import { describe, expect, it } from 'vitest';
import { buildCatalog } from '../src/catalog';
import { defaultSettings } from '../src/defaults';
import { Templates } from '../src/templates';
import { buildTagRecords, projectTags, tagID, tagMembers, tagRecordIDs } from '../src/workbench/tags';
import { WorkbenchSession, type WorkbenchSnapshot } from '../src/workbench/session';
import { MemoryVault, fixture } from './fixtures';
import { tagRegexLabels, tagViewExpression } from '../src/workbench/tag-expression';
import { searchTags, tagSearchRecords } from '../src/workbench/tag-search';

const templates = new Templates(new MemoryVault());
const template = (text: string) => tagViewExpression({ template: text });
const regex = async (names: string[], expression: ReturnType<typeof tagViewExpression>) => tagRegexLabels(names, expression);
function taggedFixture() {
  const settings = defaultSettings(), { records, collections } = fixture(settings), library = records[0]!.library!;
  for (const record of records) record.data.tags = [{ tag: 'Topic/A' }, { tag: 'topic/a', type: 1 }];
  records.push(
    { key: 'COMMENT1', version: 1, library, data: { itemType: 'note', parentItem: 'PARENT01', tags: [{ tag: 'Topic/A' }] } },
    { key: 'SOLOFILE', version: 1, library, data: { itemType: 'attachment', tags: [{ tag: 'Topic/A' }] } },
    { key: 'TRASH001', version: 1, library, data: { itemType: 'book', deleted: true, tags: [{ tag: 'trash' }] } },
    { key: 'ORPHAN01', version: 1, library, data: { itemType: 'note', parentItem: 'MISSING1', tags: [{ tag: 'orphan' }] } },
    { key: 'EMBED001', version: 1, library, data: { itemType: 'attachment', parentItem: 'PARENT01', linkMode: 'embedded_image', tags: [{ tag: 'image' }] } },
    { key: 'GROUP001', version: 1, library: { type: 'group', id: 7 }, data: { itemType: 'book', tags: [{ tag: 'Topic/A' }] } },
  );
  const catalog = buildCatalog(records, collections, settings);
  catalog.tagLibraries = [{ library, colors: [{ name: 'Topic/A', color: '#ff0000' }, { name: 'unused', color: '#0000ff' }] }, { library: { type: 'group', id: 7 }, colors: [] }];
  return { settings, catalog, library };
}

describe('Tags workbench projection', () => {
  it('counts direct membership by kind, keeps libraries distinct, and includes colored unused tags', async () => {
    const { catalog, settings, library } = taggedFixture();
    const rows = await projectTags(buildTagRecords(catalog, settings), templates, settings);
    const row = rows.find(row => row.id === tagID({ name: 'Topic/A', library }))!;
    expect(row.counts).toEqual({ references: 2, comments: 1, attachments: 2, annotations: 2 });
    expect(row.color).toBe('#ff0000');
    expect(row.columns).toEqual(['Topic/A', '#ff0000', '2', '1', '2', '2']);
    expect(rows.filter(row => row.name === 'Topic/A')).toHaveLength(2);
    expect(rows.find(row => row.name === 'unused')!.counts).toEqual({ references: 0, comments: 0, attachments: 0, annotations: 0 });
    expect(rows.some(row => ['trash', 'orphan', 'image'].includes(row.name))).toBe(false);
  });

  it('unions distinct record identities within a library and groups the resulting virtual rows without mutation', async () => {
    const { catalog, settings } = taggedFixture(), before = JSON.stringify(catalog);
    const rows = await projectTags(buildTagRecords(catalog, settings), templates, settings, { conflate: template('{{ tag.name | downcase }}'), group: template('{{ tag.name | split: "/" | first }}') });
    const row = rows.find(row => row.members.length === 2)!;
    expect(row.names).toEqual(['Topic/A', 'topic/a']); expect(row.color).toBe('Mixed'); expect(row.group).toBe('topic');
    expect(row.counts).toEqual({ references: 2, comments: 1, attachments: 2, annotations: 2 });
    expect(rows.filter(row => row.name === 'topic/a')).toHaveLength(2);
    expect(tagMembers([row, row])).toHaveLength(2);
    expect(tagRecordIDs([row, row], 'attachments')).toHaveLength(2);
    expect(JSON.stringify(catalog)).toBe(before);
  });

  it('keeps blank conflation results separate and retains native names in the template context', async () => {
    const { catalog, settings } = taggedFixture();
    settings.tagWorkbenchColumns = [{ name: 'Members', template: '{{ tag.names }}', content: 'list' }];
    const tags = buildTagRecords(catalog, settings);
    expect(await projectTags(tags, templates, settings, { conflate: template('{{ missing }}'), group: template('{{ missing }}') })).toMatchObject(tags.map(() => ({ group: 'Ungrouped' })));
    const rows = await projectTags(tags, templates, settings, { conflate: template('{{ tag.name | downcase }}') });
    expect(rows.find(row => row.members.length === 2)!.columns[0]).toEqual(['Topic/A', 'topic/a']);
  });

  it('conflates regex matches only within each library and groups their virtual labels with captures', async () => {
    const { catalog, settings } = taggedFixture(), before = JSON.stringify(catalog);
    const rows = await projectTags(buildTagRecords(catalog, settings), templates, settings, {
      conflate: tagViewExpression({ mode: 'regex', pattern: '^topic/a$', replacement: 'topic/a', flags: 'i' }),
      group: tagViewExpression({ mode: 'regex', pattern: '^(?<prefix>[^/]+)/.*$', replacement: '$<prefix>' }), regex,
    });
    const row = rows.find(row => row.members.length === 2)!;
    expect(row).toMatchObject({ name: 'topic/a', group: 'topic', counts: { references: 2, comments: 1, attachments: 2, annotations: 2 } });
    expect(rows.filter(row => row.name === 'topic/a')).toHaveLength(2);
    expect(rows.find(row => row.name === 'unused')).toMatchObject({ group: 'Ungrouped', names: ['unused'] });
    expect(JSON.stringify(catalog)).toBe(before);
  });

  it('mixes expression modes and clears either operation without changing the other', async () => {
    const { catalog, settings } = taggedFixture(), tags = buildTagRecords(catalog, settings);
    const conflate = template('{{ tag.name | downcase }}');
    const group = tagViewExpression({ mode: 'regex', pattern: '^([^/]+).*$', replacement: '$1', flags: 'g' });
    const combined = await projectTags(tags, templates, settings, { conflate, group, regex });
    expect(combined.find(row => row.members.length === 2)!.group).toBe('topic');
    const grouped = await projectTags(tags, templates, settings, { conflate: tagViewExpression(), group, regex });
    expect(grouped).toHaveLength(tags.length); expect(grouped.every(row => row.members.length === 1)).toBe(true);
    const conflated = await projectTags(tags, templates, settings, { conflate, group: tagViewExpression(), regex });
    expect(conflated).toHaveLength(combined.length); expect(conflated.every(row => row.group === '')).toBe(true);
  });

  it('keeps empty regex labels separate and handles global replacements without state leaking between names', async () => {
    expect(tagRegexLabels(['a-a', 'a-a', 'b'], tagViewExpression({ mode: 'regex', pattern: 'a', replacement: 'x', flags: 'g' }))).toEqual(['x-x', 'x-x', '']);
    const { catalog, settings } = taggedFixture(), tags = buildTagRecords(catalog, settings);
    const rows = await projectTags(tags, templates, settings, { conflate: tagViewExpression({ mode: 'regex', pattern: '^.*$', replacement: '' }), regex });
    expect(rows).toHaveLength(tags.length); expect(rows.every(row => row.members.length === 1)).toBe(true);
    await expect(projectTags(tags, templates, settings, { group: tagViewExpression({ mode: 'regex', pattern: '[' }), regex })).rejects.toThrow();
    await expect(projectTags(tags, templates, settings, { signal: AbortSignal.abort() })).rejects.toThrow();
  });

  it('filters scope and assignment types without inherited membership', () => {
    const { catalog, settings } = taggedFixture();
    const scoped = buildTagRecords(catalog, settings, new Set(['user-12345:SOLOFILE']));
    expect(scoped).toHaveLength(1); expect(scoped[0]!.records.references).toEqual(['user-12345:SOLOFILE']);
    expect(scoped[0]!.records.annotations).toEqual([]);
    expect(buildTagRecords(catalog, settings, undefined, 'automatic').map(tag => tag.name)).toEqual(['topic/a']);
    expect(buildTagRecords(catalog, settings, undefined, 'manual').some(tag => tag.name === 'topic/a')).toBe(false);
  });

  it('retains available assignment identities before scope filtering, including empty types and conflated duplicates', async () => {
    const { catalog, settings } = taggedFixture();
    const scoped = buildTagRecords(catalog, settings, new Set(['user-12345:SOLOFILE']));
    const rows = await projectTags(scoped, templates, settings);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.records).toEqual({ references: ['user-12345:SOLOFILE'], attachments: ['user-12345:SOLOFILE'], comments: [], annotations: [] });
    expect(rows[0]!.availableRecords.comments).toEqual(['user-12345:COMMENT1']);
    expect(rows[0]!.availableRecords.annotations).toEqual(['user-12345:ANNOT001', 'user-12345:ANNOT002']);
    expect(rows[0]!.availableRecords.references).not.toContain('group-7:GROUP001');
    const unions = await projectTags(buildTagRecords(catalog, settings, new Set(['user-12345:PARENT01'])), templates, settings,
      { conflate: template('{{ tag.name | downcase }}') });
    expect(unions[0]!.availableRecords.attachments).toHaveLength(2);
    expect(unions[0]!.records.attachments).toEqual(['user-12345:ATTACH01']);
    const automatic = buildTagRecords(catalog, settings, new Set(['user-12345:PARENT01']), 'automatic');
    expect(automatic[0]!.availableRecords.references).toEqual(['user-12345:PARENT01']);
    expect(automatic[0]!.availableRecords.comments).toEqual([]);
  });

  it('does not restore globally excluded tag names through color settings', () => {
    const { catalog, settings } = taggedFixture();
    settings.globalFilters.tags.exclusions.rules = [{ field: 'tag', predicate: 'equals', value: 'Topic/A' }];
    const filtered = buildCatalog(catalog.items, catalog.collections, settings); filtered.tagLibraries = catalog.tagLibraries;
    expect(buildTagRecords(filtered, settings).some(tag => tag.name === 'Topic/A')).toBe(false);
  });

  it('resolves HTTP personal library aliases and distinguishes unavailable colors', () => {
    const { catalog, settings } = taggedFixture();
    catalog.tagLibraries = [{ library: { type: 'user', id: 0 }, colors: [{ name: 'Topic/A', color: '#ff0000' }] }];
    const tags = buildTagRecords(catalog, settings);
    expect(tags.filter(tag => tag.name === 'Topic/A')).toHaveLength(2);
    expect(tags.find(tag => tag.library.type === 'user' && tag.name === 'Topic/A')!.color).toBe('#ff0000');
    expect(tags.find(tag => tag.library.type === 'group')!.color).toBe('Unavailable');
  });

  it('searches tag fields, numeric counts, Boolean expressions and original union members through the shared query grammar', async () => {
    const { catalog, settings } = taggedFixture();
    const rows = await projectTags(buildTagRecords(catalog, settings), templates, settings, { conflate: template('{{ tag.name | downcase }}') });
    const records = tagSearchRecords(rows), union = rows.find(row => row.members.length === 2)!;
    expect(searchTags(records, 'names:/^Topic\\/A$/ references:>=2 childNotes:>0 attachments:=2 annotations:=2', 'filters')).toEqual([union.id]);
    expect(searchTags(records, 'name:topic/a -references:>=2', 'filters')).toEqual(rows.filter(row => row.name === 'topic/a' && row.counts.references < 2).map(row => row.id));
    expect(searchTags(records, 'color:Mixed OR name:unused', 'filters')).toEqual(rows.filter(row => row.color === 'Mixed' || row.name === 'unused').map(row => row.id));
    expect(searchTags(records, 'library:group-7 name:topic/a', 'filters')).toHaveLength(1);
    expect(searchTags(records, 'references:2', 'filters')).toEqual([union.id]);
    expect(searchTags(records, '-[color]', 'filters')).toHaveLength(1);
    expect(() => searchTags(records, 'unknown:foo', 'filters')).toThrow('Unknown or unavailable field');
    expect(() => searchTags(records, 'references:>=many', 'filters')).toThrow('Comparison requires');
    expect(() => searchTags(records, 'name:/[/', 'filters')).toThrow();
  });

  it('uses shared word and phrase text search semantics and preserves query validation on empty tables', async () => {
    const { catalog, settings } = taggedFixture();
    const rows = await projectTags(buildTagRecords(catalog, settings), templates, settings);
    const records = tagSearchRecords(rows);
    expect(searchTags(records, 'topic "group-7"', 'text')).toHaveLength(1);
    expect(searchTags(records, 'unused "topic"', 'text')).toEqual([]);
    expect(searchTags(records, 'name:unused', 'text')).toEqual([]);
    expect(searchTags([], 'references:>=2', 'filters')).toEqual([]);
    expect(() => searchTags([], 'wrong:field', 'filters')).toThrow();
  });

  it('loads tag settings lazily and refreshes them together with the shared catalog', async () => {
    let loads = 0, colors = 0;
    const session = new WorkbenchSession(async () => { loads++; return { catalog: {}, source: { loadTagLibraries: async () => { colors++; return []; } } } as unknown as WorkbenchSnapshot; }, async () => []);
    await session.ensure('references'); expect(colors).toBe(0);
    await session.ensure('tags'); await session.ensure('tags'); expect(loads).toBe(1); expect(colors).toBe(1);
    await session.refresh(); expect(loads).toBe(2); expect(colors).toBe(2); expect(session.snapshot!.referenceRows).toEqual([]);
  });
});
