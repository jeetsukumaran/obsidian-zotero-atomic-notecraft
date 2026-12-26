import { describe, expect, it } from 'vitest';
import type { Fields } from '../src/types';
import { buildCatalog } from '../src/catalog';
import { loadSettings, defaultSettings } from '../src/defaults';
import { associatedItems } from '../src/workbench/associated-items';
import { commonEditableFields, editableItems, fieldEditPatches, recordEditPatch, TagEditorDraft, type RecordEditWrite } from '../src/workbench/record-editing';
import type { WorkbenchSnapshot } from '../src/workbench/session';
import { taggedItems } from '../src/workbench/tag-replacement';
import { RecordWriter } from '../src/workbench/writes';
import { itemFixture } from './item-fixtures';
import { isWriteCall, writeAPI } from './write-api-fixture';

const fieldsByType = { journalArticle: ['title', 'abstractNote', 'url', 'date', 'extra'], book: ['title', 'date', 'extra'] };

describe('associated workbench records', () => {
  it('resolves notes across workbenches without broadening attachment annotations or crossing libraries', () => {
    const input = itemFixture(), snapshot = { ...input, references: [] } as WorkbenchSnapshot;
    const reference = input.catalog.references.find(context => context.zt.referenceKey === 'PARENT01')!;
    expect(associatedItems([reference], 'references', snapshot).comments.map(context => context.zt.itemKey)).toEqual(['COMMENT1', 'COMMENT2']);
    expect(associatedItems([input.comments[0]!], 'comments', snapshot).annotations).toHaveLength(2);
    expect(associatedItems([input.attachments.find(context => context.zt.itemKey === 'ATTACH02')!], 'attachments', snapshot).annotations).toHaveLength(0);
    expect(associatedItems([input.attachments[0]!], 'attachments', snapshot).annotations).toHaveLength(2);
    const group = input.records.map(record => ({ ...record, library: { type: 'group' as const, id: 9 } }));
    snapshot.catalog = buildCatalog([...input.records, ...group], input.collections, input.settings);
    expect(associatedItems([reference], 'references', snapshot).annotations).toHaveLength(2);
    expect(associatedItems([input.catalog.annotations[0]!], 'annotations', snapshot).references.map(context => context.zt.referenceKey)).toEqual(['PARENT01']);
    expect(associatedItems([input.attachments.find(context => context.zt.itemKey === 'SOLOFILE')!], 'attachments', snapshot).references.map(context => context.zt.referenceKey)).toEqual(['SOLOFILE']);
  });
  it('preserves selected record order for focal note operations', () => {
    const input = itemFixture(), snapshot = { ...input, references: [] } as WorkbenchSnapshot;
    expect(associatedItems([...input.catalog.annotations].reverse(), 'annotations', snapshot).annotations).toEqual([...input.catalog.annotations].reverse());
    expect(associatedItems([...input.comments].reverse(), 'comments', snapshot).comments).toEqual([...input.comments].reverse());
  });
});

describe('shared field editing', () => {
  it('edits native focal records and supports standalone References without editing their parents', () => {
    const input = itemFixture();
    const contexts = [input.catalog.annotations[0]!, input.comments[0]!, input.attachments[0]!, ...input.catalog.references];
    expect(editableItems(contexts).map(item => item.record.key)).toEqual(['ANNOT001', 'COMMENT1', 'ATTACH01', 'PARENT01', 'SOLONOTE', 'SOLOFILE']);
    expect(commonEditableFields(editableItems(input.comments), fieldsByType).map(field => field.name)).toEqual(['note']);
    expect(commonEditableFields(editableItems(input.attachments), fieldsByType).map(field => field.name)).toEqual(['title', 'url', 'accessDate', 'note']);
    expect(commonEditableFields(editableItems([input.comments[0]!, input.attachments[0]!]), fieldsByType).map(field => field.name)).toEqual(['note']);
    expect(commonEditableFields(editableItems(input.catalog.references), fieldsByType)).toEqual([]);
  });
  it('writes only changed fields, including explicit clearing, with native local API versions', async () => {
    const input = itemFixture(), api = writeAPI(input.records), writer = new RecordWriter(api.client);
    const items = editableItems(structuredClone([input.catalog.annotations[0]!]));
    const operation: RecordEditWrite = { kind: 'edit-records', fieldsByType, patches: fieldEditPatches(items, { annotationText: 'Updated highlight', annotationComment: '' }) };
    items[0]!.record.version = 999;
    const review = await writer.review(items, operation);
    expect(api.calls.some(isWriteCall)).toBe(false);
    expect((await writer.apply(review, () => {}))[0]!.status).toBe('changed');
    expect(JSON.parse(api.calls.find(isWriteCall)!.options!.body!)).toEqual([{
      key: 'ANNOT001', version: 1, annotationText: 'Updated highlight', annotationComment: '',
    }]);
    expect(api.records.find(record => record.key === 'PARENT01')!.data).toEqual(input.records.find(record => record.key === 'PARENT01')!.data);
  });
  it('rejects protected fields and invalid annotation colors', () => {
    const record = itemFixture().records.find(record => record.key === 'ANNOT001')!;
    for (const patch of [{ key: 'OTHER001' }, { parentItem: 'OTHER001' }, { annotationPosition: '{}' }, { annotationColor: 'red' }, { title: 'No annotation title' }] as Fields[]) {
      expect(() => recordEditPatch(record, { kind: 'edit-records', fieldsByType, patches: { id: patch } }, 'id')).toThrow();
    }
  });
  it('rejects stale records and does not replay uncertain writes', async () => {
    for (const failure of ['stale', 'uncertain'] as const) {
      const input = itemFixture(), api = writeAPI(input.records), writer = new RecordWriter(api.client), items = editableItems(input.comments);
      const operation: RecordEditWrite = { kind: 'edit-records', fieldsByType, patches: fieldEditPatches(items, { note: '<p>Edited</p>' }) };
      const review = await writer.review(items, operation);
      if (failure === 'stale') api.records.filter(record => record.data.itemType === 'note').forEach(record => { record.data.note = 'Changed elsewhere'; });
      else api.fail();
      const results = await writer.apply(review, () => {});
      expect(results.every(result => result.status === (failure === 'stale' ? 'failed' : 'unknown'))).toBe(true);
      expect(api.calls.filter(isWriteCall)).toHaveLength(failure === 'stale' ? 0 : 1);
    }
  });
});

describe('combined tag editing', () => {
  function draft() {
    const input = itemFixture();
    const records = input.records.filter(record => ['PARENT01', 'COMMENT1', 'COMMENT2'].includes(record.key));
    records[0]!.data.tags = [{ tag: 'shared', type: 1 }, { tag: 'keep' }];
    records[1]!.data.tags = [{ tag: 'shared', type: 1 }, { tag: 'merge' }];
    records[2]!.data.tags = [{ tag: 'keep', type: 1 }];
    const items = taggedItems(records), selected = items.slice(1).map(item => item.zt.stableID);
    return { draft: new TagEditorDraft(items, selected), items };
  }
  it('assigns partial tags to all selections, unassigns without deleting vocabulary, and creates normalized tags', () => {
    const { draft: editor, items } = draft();
    expect(editor.assignedCount('shared')).toBe(1);
    editor.assign('shared'); expect(editor.assignedCount('shared')).toBe(2);
    editor.unassign('shared'); expect(editor.assignedCount('shared')).toBe(0); expect(editor.names()).toContain('shared');
    editor.assign('  new  ');
    const patches = editor.patches();
    expect(patches[items[0]!.zt.stableID]).toBeUndefined();
    expect(patches[items[1]!.zt.stableID]!.tags).toEqual([{ tag: 'merge' }, { tag: 'new' }]);
    expect(patches[items[2]!.zt.stableID]!.tags).toEqual([{ tag: 'keep', type: 1 }, { tag: 'new' }]);
    editor.reset(); expect(editor.patches()).toEqual({}); expect(editor.names()).not.toContain('new');
  });
  it('counts and applies rename/delete independently for all items or only the selection, preserving manual tag status', () => {
    const { draft: editor, items } = draft();
    expect(editor.affectedCount('shared', 'all')).toBe(2); expect(editor.affectedCount('shared', 'selected')).toBe(1);
    editor.rename('shared', 'merge', 'selected');
    expect(editor.patches()[items[0]!.zt.stableID]).toBeUndefined();
    expect(editor.patches()[items[1]!.zt.stableID]!.tags).toEqual([{ tag: 'merge' }]);
    expect(editor.names()).toContain('shared');
    editor.delete('shared', 'all'); expect(editor.patches()[items[0]!.zt.stableID]!.tags).toEqual([{ tag: 'keep' }]);
    editor.delete('keep', 'selected'); expect(editor.patches()[items[2]!.zt.stableID]!.tags).toEqual([]);
    expect(editor.names()).toContain('keep');
    editor.reset(); editor.rename('shared', 'merge', 'all');
    expect(editor.patches()[items[0]!.zt.stableID]!.tags).toEqual([{ tag: 'merge', type: 1 }, { tag: 'keep' }]);
    expect(editor.names()).not.toContain('shared');
  });
  it('remembers the hide-assigned preference and defaults to showing assigned tags', () => {
    expect(defaultSettings().tagEditorHideAssigned).toBe(false);
    expect(loadSettings({ tagEditorHideAssigned: true }).tagEditorHideAssigned).toBe(true);
  });
});
