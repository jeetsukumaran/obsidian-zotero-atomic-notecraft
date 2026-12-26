import { describe, expect, it } from 'vitest';
import { RecordEditorData } from '../src/workbench/record-editor-data';
import { editableItems, TagEditorDraft } from '../src/workbench/record-editing';
import { ZoteroWriteClient, WriteCancelled } from '../src/workbench/write-client';
import { RecordWriter } from '../src/workbench/writes';
import { itemFixture } from './item-fixtures';
import { isWriteCall, writeAPI } from './write-api-fixture';

const signal = () => new AbortController().signal;
const progress = () => {};

describe('record editor loading', () => {
  it('loads only selected native items and tag names, independent of library size', async () => {
    const input = itemFixture();
    for (let i = 0; i < 5000; i++) input.records.push({ ...structuredClone(input.records[0]!), key: `X${String(i).padStart(7, '0')}` });
    const api = writeAPI(input.records), reader = new RecordEditorData(api.client);
    const selected = editableItems([input.comments[0]!, input.attachments[0]!]);
    const result = await reader.open(selected, true, signal(), progress);
    expect(result.selected.map(item => item.record.key)).toEqual(selected.map(item => item.record.key));
    expect(result.names.length).toBeGreaterThan(0);
    expect(api.calls).toHaveLength(3); // connect, selected items, tag vocabulary
    expect(api.calls.some(call => new URL(call.url).pathname.endsWith('/items') && !new URL(call.url).searchParams.has('itemKey'))).toBe(false);
    expect(api.calls.some(isWriteCall)).toBe(false);
  });

  it('starts from current API note content and retains subsequent stale-edit checks', async () => {
    const input = itemFixture(), targets = editableItems(structuredClone([input.comments[0]!]));
    targets[0]!.record.data.note = '<div class="zotero-note znv1"><p>Old database text</p></div>';
    const api = writeAPI(input.records), reader = new RecordEditorData(api.client);
    const { selected } = await reader.open(targets, false, signal(), progress);
    expect(selected[0]!.record.data.note).toBe(input.comments[0]!.raw.comment.data.note);
    const writer = new RecordWriter(api.client);
    const operation = { kind: 'edit-records' as const, fieldsByType: {}, patches: { [selected[0]!.zt.stableID]: { note: '<p>Edited</p>' } } };
    const review = await writer.review(selected, operation);
    input.comments[0]!.raw.comment.data.note = '<p>Concurrent edit</p>';
    expect((await writer.apply(review, () => {}))[0]!.status).toBe('failed');
    expect(api.calls.some(isWriteCall)).toBe(false);
  });

  it('rejects moved records before opening an editor', async () => {
    const input = itemFixture(), targets = editableItems(structuredClone([input.comments[0]!]));
    input.comments[0]!.raw.comment.data.parentItem = 'OTHER001';
    const api = writeAPI(input.records);
    await expect(new RecordEditorData(api.client).open(targets, false, signal(), progress)).rejects.toThrow('moved or changed type');
  });

  it('loads a tag scope on demand, preserving staged selection edits and accurate counts', async () => {
    const input = itemFixture();
    for (const record of input.records) record.data.tags = [{ tag: '-shared' }];
    const api = writeAPI(input.records), reader = new RecordEditorData(api.client);
    const { selected, names } = await reader.open(editableItems([input.comments[0]!]), true, signal(), progress);
    const draft = new TagEditorDraft([...selected], selected.map(item => item.zt.stableID), names);
    draft.unassign('-shared'); draft.assign('new');
    draft.include(await reader.tagItems(selected, '-shared', signal(), progress));
    expect(draft.assignedCount('-shared')).toBe(0);
    expect(draft.assignedCount('new')).toBe(1);
    const editableCount = input.records.filter(record => record.data.linkMode !== 'embedded_image').length;
    expect(draft.affectedCount('-shared', 'all')).toBe(editableCount - 1);
    draft.rename('-shared', 'renamed', 'all');
    expect(Object.keys(draft.patches())).toHaveLength(editableCount);
    draft.reset(); expect(draft.patches()).toEqual({}); expect(draft.names()).not.toContain('new');
    expect(api.calls.filter(call => new URL(call.url).searchParams.get('format') === 'keys')).toHaveLength(1);
  });

  it('cancels an in-flight read promptly and releases the client queue', async () => {
    const controller = new AbortController();
    let requested!: () => void;
    const started = new Promise<void>(resolve => { requested = resolve; });
    const client = new ZoteroWriteClient('http://127.0.0.1:23119', async () => { requested(); return new Promise(() => {}); });
    const pending = new RecordEditorData(client).open([], true, controller.signal, progress);
    await started; controller.abort();
    await expect(pending).rejects.toBeInstanceOf(WriteCancelled);
    await expect(client.exclusive(async () => 'released')).resolves.toBe('released');
  });
});
