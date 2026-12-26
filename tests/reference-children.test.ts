import { projectItemCatalog } from '../src/workbench/items';
import { describe, expect, it } from 'vitest';
import { buildCatalog } from '../src/catalog';
import { defaultSettings } from '../src/defaults';
import { projectReferenceChildren } from '../src/workbench/reference-children';
import { Templates } from '../src/templates';
import type { ZoteroRecord } from '../src/types';
import { fixture, MemoryVault } from './fixtures';

describe('Reference child tables', () => {
  it('collects each child set under its owning Reference and renders configured item scopes without mutating records', async () => {
    const { records, collections } = fixture(), settings = defaultSettings(), library = records[0]!.library;
    records[1]!.data.note = '<p>Attachment memo</p>';
    records.push(
      { key: 'NOTE0001', version: 1, library, data: { itemType: 'note', parentItem: 'PARENT01', note: '<p>Research questions</p>' } },
      { key: 'NOTE0002', version: 1, library, data: { itemType: 'note', parentItem: 'ATTACH01', note: '<p>Reading notes</p>' } },
      { key: 'ATTACH02', version: 1, library, data: { itemType: 'attachment', parentItem: 'PARENT01', title: 'Supplement', contentType: 'text/plain' } },
    );
    const before = structuredClone(records), catalog = buildCatalog(records, collections, settings);
    const map = projectReferenceChildren(catalog), children = map.get('user-12345:PARENT01')!;
    expect([...map.keys()]).toEqual(['user-12345:PARENT01']);
    expect(children.attachments.map(item => item.key)).toEqual(['ATTACH01', 'ATTACH02']);
    expect(children.annotations.map(context => context.zt.itemKey)).toEqual(['ANNOT001', 'ANNOT002']);
    expect(children.notes.map(note => note.id)).toEqual(['user-12345:NOTE0001', 'user-12345:NOTE0002']);
    settings.commentWorkbenchColumns = [{ name: 'Context', template: '{{ reference.title }}: {{ comment.note | strip_html }}' }];
    const notes = await projectItemCatalog(catalog, 'comments', settings, new Templates(new MemoryVault()));
    expect(notes[0]!.columns).toEqual(['The evolution of island diversity: Research questions']);
    expect(notes[1]!.columns).toEqual(['The evolution of island diversity: Reading notes']);
    expect(records).toEqual(before);
  });

  it('keeps standalone attachments as References and separates identical keys in different libraries', () => {
    const { records, collections } = fixture();
    records.push(...structuredClone(records).map(item => ({ ...item, library: { type: 'group' as const, id: 77 } })));
    delete records[5]!.data.parentItem;
    const children = projectReferenceChildren(buildCatalog(records, collections, defaultSettings()));
    expect([...children.keys()].sort()).toEqual(['group-77:ATTACH01', 'user-12345:PARENT01']);
    expect(children.get('group-77:ATTACH01')!.attachments).toHaveLength(0);
    expect(children.get('group-77:ATTACH01')!.annotations.map(context => context.zt.itemKey)).toEqual(['ANNOT001', 'ANNOT002']);
    expect(children.get('user-12345:PARENT01')!.attachments).toHaveLength(1);
  });

  it('excludes deleted ancestors, missing parents, cycles, and embedded note images', () => {
    const { records, collections } = fixture(), library = records[0]!.library;
    const extra = (key: string, parentItem: string, data: ZoteroRecord['data'] = {}): ZoteroRecord => ({ key, library, version: 1, data: { itemType: 'attachment', parentItem, ...data } });
    records.push(extra('DELETED1', 'PARENT01', { deleted: true }), extra('DELETED2', 'DELETED1'),
      extra('MISSING1', 'UNKNOWN1'), extra('CYCLE001', 'CYCLE002'), extra('CYCLE002', 'CYCLE001'), extra('EMBED001', 'PARENT01', { linkMode: 'embedded_image' }));
    const children = projectReferenceChildren(buildCatalog(records, collections, defaultSettings()));
    expect(children.get('user-12345:PARENT01')!.attachments.map(record => record.key)).toEqual(['ATTACH01']);
    records[0]!.data.deleted = true;
    expect(projectReferenceChildren(buildCatalog(records, collections, defaultSettings())).size).toBe(0);
  });
});
