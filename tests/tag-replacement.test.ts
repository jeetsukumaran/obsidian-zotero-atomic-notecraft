import { describe, expect, it } from 'vitest';
import { previewTagReplacement, recordTagNames, replaceRecordTags, taggedItems, tagReplacementInput } from '../src/workbench/tag-replacement';
import { fixture } from './fixtures';

describe('Zotero tag replacement', () => {
  it('supports full regex, named/numbered captures, lookarounds, flags, and replacement escapes', () => {
    const preview = (pattern: string, replacement: string, flags = '') => previewTagReplacement(['Topic/one', 'Topic/two', 'untouched'], { pattern, replacement, flags });
    expect(preview('^Topic/(?<name>.*)$', 'Subject/$<name> ($1) $$')).toEqual([
      { before: 'Topic/one', after: 'Subject/one (one) $', matched: true },
      { before: 'Topic/two', after: 'Subject/two (two) $', matched: true },
      { before: 'untouched', after: 'untouched', matched: false },
    ]);
    expect(preview('(?<=topic/)one', '[$&]', 'i')[0]!.after).toBe('Topic/[one]');
    expect(previewTagReplacement(['aba', 'aca'], { pattern: 'a', replacement: 'x', flags: 'g' }).map(row => row.after)).toEqual(['xbx', 'xcx']);
    expect(previewTagReplacement(['aba', 'aca'], { pattern: 'a', replacement: 'x', flags: 'y' }).map(row => row.after)).toEqual(['xba', 'xca']);
    expect(previewTagReplacement(['ÉCOLOGY'], { pattern: '\\p{L}+', replacement: 'ecology', flags: 'u' })[0]!.after).toBe('ecology');
    expect(preview('Topic/', '')[0]!.after).toBe('one');
  });

  it('counts distinct names, leaves empty Find inert, and rejects invalid regex/flags and empty results', () => {
    expect(previewTagReplacement(['keep', 'keep'], { pattern: '', replacement: 'x', flags: 'g' })).toEqual([{ before: 'keep', after: 'keep', matched: false }]);
    expect(previewTagReplacement(['keep'], { pattern: '.', replacement: '$&', flags: 'g' })).toEqual([{ before: 'keep', after: 'keep', matched: true }]);
    for (const input of [{ pattern: '[' }, { flags: 'gg' }, { flags: 'q' }]) {
      expect(() => previewTagReplacement([], { pattern: 'a', replacement: 'b', flags: '', ...input })).toThrow('Invalid regular expression or flags');
    }
    expect(() => previewTagReplacement(['erase'], { pattern: '.*', replacement: ' ', flags: '' })).toThrow('empty');
    expect(previewTagReplacement(['old'], { pattern: 'old', replacement: ' e\u0301 ', flags: '' })[0]!.after).toBe('é');
  });

  it('prefills an exact literal tag match and preserves replacement dollar signs', () => {
    const name = 'Topic/[a.b]+($1)\\path';
    const input = tagReplacementInput(name);
    const preview = previewTagReplacement([name, `${name} other`, 'Topic/axb'], input);
    expect(preview.every(row => row.before === row.after)).toBe(true);
    expect(preview.filter(row => row.matched)).toEqual([{ before: name, after: name, matched: true }]);
    expect(previewTagReplacement([name, `${name} other`, 'Topic/axb'], { ...input, replacement: 'renamed' }).filter(row => row.before !== row.after)).toEqual([{ before: name, after: 'renamed', matched: true }]);
  });

  it.each(['', 'g', 'y', 'gy'])('distinguishes matches from changes and resets regex state with flags "%s"', flags => {
    expect(previewTagReplacement(['a', 'ab', 'ac', 'b'], { pattern: 'a.', replacement: 'ab', flags })).toEqual([
      { before: 'a', after: 'a', matched: false },
      { before: 'ab', after: 'ab', matched: true },
      { before: 'ac', after: 'ab', matched: true },
      { before: 'b', after: 'b', matched: false },
    ]);
  });

  it('counts zero-width matches and matches whose replacement normalizes to the original name', () => {
    expect(previewTagReplacement(['keep'], { pattern: '^', replacement: '', flags: 'g' })).toEqual([
      { before: 'keep', after: 'keep', matched: true },
    ]);
    expect(previewTagReplacement(['é'], { pattern: '^é$', replacement: ' e\u0301 ', flags: '' })).toEqual([
      { before: 'é', after: 'é', matched: true },
    ]);
  });

  it('merges simultaneous replacements without cascading, retaining tag types and unrelated metadata', () => {
    const { records } = fixture(), record = records[0]!;
    record.data.tags = [{ tag: 'a', type: 1 }, { tag: 'b', type: 1 }, { tag: 'c' }, { tag: 'keep', type: 1 }];
    const before = structuredClone(record);
    expect(replaceRecordTags(record, [{ before: 'a', after: 'b' }, { before: 'b', after: 'c' }])).toEqual([
      { tag: 'b', type: 1 }, { tag: 'c' }, { tag: 'keep', type: 1 },
    ]);
    expect(record).toEqual(before);
  });

  it('includes every live item kind once and excludes other libraries, trash, deleted ancestors, and orphans', () => {
    const { records } = fixture(), library = records[0]!.library;
    records.push(
      { key: 'COMMENT1', version: 1, library, data: { itemType: 'note', parentItem: 'PARENT01', tags: [{ tag: 'theory' }] } },
      { key: 'SOLOPDF1', version: 1, library, data: { itemType: 'attachment', tags: [{ tag: 'theory' }] } },
      { key: 'SOLONOTE', version: 1, library, data: { itemType: 'note', tags: [{ tag: 'theory' }] } },
      { key: 'GROUPREF', version: 1, library: { type: 'group', id: 99 }, data: { itemType: 'book', tags: [{ tag: 'theory' }] } },
      { key: 'TRASH001', version: 1, library, data: { itemType: 'book', deleted: true, tags: [{ tag: 'theory' }] } },
      { key: 'TRASH002', version: 1, library, data: { itemType: 'note', parentItem: 'TRASH001', tags: [{ tag: 'theory' }] } },
      { key: 'ORPHAN01', version: 1, library, data: { itemType: 'note', parentItem: 'MISSING1', tags: [{ tag: 'theory' }] } },
    );
    const items = taggedItems([...records, records[0]!], ['user-12345:']);
    expect(items.map(item => item.record.key)).toEqual(['PARENT01', 'ATTACH01', 'ANNOT001', 'ANNOT002', 'COMMENT1', 'SOLOPDF1', 'SOLONOTE']);
    expect(taggedItems(records, [])).toEqual([]);
    const preview = previewTagReplacement(items.flatMap(item => recordTagNames(item.record)), { pattern: '^theory$', replacement: 'model', flags: '' });
    expect(preview.filter(row => row.before !== row.after)).toHaveLength(1);
  });
});
