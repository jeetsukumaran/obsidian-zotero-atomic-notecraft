import { writeAPI, isWriteCall } from './write-api-fixture';
import { describe, expect, it } from 'vitest';
import { ReferenceWriter } from '../src/workbench/writes';
import { fixture } from './fixtures';

function localAPI() {
  const { records, catalog } = fixture();
  const contexts = structuredClone(catalog.references);
  const api = writeAPI(records, 'reference-test');
  return { ...api, contexts, writer: new ReferenceWriter(api.client) };
}

describe('reviewed reference writes', () => {
  it('updates only the title using the local API version, preserving tags, creators, and children', async () => {
    const api = localAPI(), before = structuredClone(api.records);
    api.contexts[0]!.raw.reference.version = 999;
    const review = await api.writer.review(api.contexts, { kind: 'set-title', title: 'A revised DNA study' });
    expect(api.calls.some(isWriteCall)).toBe(false);
    expect(await api.writer.apply(review, () => {})).toEqual([expect.objectContaining({ status: 'changed', action: 'set-title' })]);
    const patch = api.calls.find(isWriteCall)!;
    expect(JSON.parse(patch.options!.body!)).toEqual([{ key: 'PARENT01', version: before[0]!.version, title: 'A revised DNA study' }]);
    expect(api.records[0]!.data).toEqual({ ...before[0]!.data, title: 'A revised DNA study' });
    expect(api.records.slice(1)).toEqual(before.slice(1));
  });

  it('converts all distinct targeted titles and skips titles that already match', async () => {
    const api = localAPI();
    const second = structuredClone(api.records[0]!); second.key = 'SECOND01'; second.data.title = 'DNA AND RNA STUDIES';
    api.records.push(second);
    const context = structuredClone(api.contexts[0]!); context.zt.referenceKey = second.key; context.raw.reference = structuredClone(second);
    api.contexts.push(context);
    api.records[0]!.data.title = 'The DNA Study: A New Approach'; api.contexts[0]!.raw.reference.data.title = api.records[0]!.data.title;
    const review = await api.writer.review([...api.contexts, ...api.contexts], { kind: 'sentence-case' });
    expect(await api.writer.apply(review, () => {})).toHaveLength(2);
    expect(api.records[0]!.data.title).toBe('The DNA study: a new approach');
    expect(second.data.title).toBe('Dna and rna studies');
    expect(api.calls.filter(isWriteCall).flatMap(call => JSON.parse(call.options!.body!))).toEqual([
      { key: 'PARENT01', version: 1, title: 'The DNA study: a new approach' }, { key: 'SECOND01', version: 1, title: 'Dna and rna studies' },
    ]);
    const already = localAPI();
    const noChange = await already.writer.review(already.contexts, { kind: 'sentence-case' });
    expect((await already.writer.apply(noChange, () => {}))[0]!.status).toBe('unchanged');
    expect(already.calls.some(isWriteCall)).toBe(false);
  });

  it('rejects empty titles and stale title edits without writing; never retries an uncertain title write', async () => {
    const api = localAPI();
    await expect(api.writer.review(api.contexts, { kind: 'set-title', title: '  ' })).rejects.toThrow('Enter a title');
    expect(api.calls).toHaveLength(0);
    const review = await api.writer.review(api.contexts, { kind: 'set-title', title: 'My edit' });
    api.records[0]!.data.title = 'An edit in Zotero';
    expect((await api.writer.apply(review, () => {}))[0]!.status).toBe('failed');
    expect(api.calls.some(isWriteCall)).toBe(false);
    await expect(api.writer.review(api.contexts, { kind: 'sentence-case' })).rejects.toThrow('changed');
    const uncertain = localAPI();
    const pending = await uncertain.writer.review(uncertain.contexts, { kind: 'set-title', title: 'My edit' });
    uncertain.fail();
    expect((await uncertain.writer.apply(pending, () => {}))[0]!.status).toBe('unknown');
    expect(uncertain.calls.filter(isWriteCall)).toHaveLength(1);
  });

  it('accepts equivalent database/API metadata while using local versions and changing only parent tags', async () => {
    const api = localAPI(), original = api.contexts[0]!.raw.reference;
    original.version = 999; original.data.version = 999;
    original.data.date = '2024-05-01 2024-05-01';
    original.data.tags = [{ tag: 'evolution', type: 0 }, { type: 0, tag: 'islands' }];
    api.records[0]!.data.url = ''; api.records[0]!.data.deleted = false; api.records[0]!.data.inPublications = false;
    original.data.relations = { 'dc:relation': ['urn:b', 'urn:a'] };
    api.records[0]!.data.relations = { 'dc:relation': ['urn:a', 'urn:b'] };
    const review = await api.writer.review([...api.contexts, ...api.contexts], { kind: 'add-tags', tags: ['new', 'islands'] });
    expect(review.items).toHaveLength(1);
    expect(api.calls.some(isWriteCall)).toBe(false);
    expect((await api.writer.apply(review, () => {}))[0]).toMatchObject({ id: 'user-12345:PARENT01', status: 'changed' });
    expect(api.records[0]!.data.tags).toEqual([{ tag: 'islands' }, { tag: 'evolution' }, { tag: 'new' }]);
    expect(api.records[2]!.data.tags).toEqual([{ tag: 'theory' }]);
    expect(api.calls.filter(isWriteCall).map(call => call.url)).toEqual(['http://127.0.0.1:23119/api/users/12345/items']);
  });

  it.each(['title', 'creators', 'collections', 'tags', 'inPublications', 'relations'])('rejects stale %s before confirmation', async field => {
    const api = localAPI();
    api.records[0]!.data[field] = field === 'title' ? 'Changed title' : field === 'inPublications' ? true : field === 'relations' ? { 'dc:relation': ['urn:changed'] } : [];
    await expect(api.writer.review(api.contexts, { kind: 'delete' })).rejects.toThrow('changed');
    expect(api.calls.some(call => call.options?.method === 'DELETE')).toBe(false);
  });

  it('rejects another library and a child item even when the key is identical', async () => {
    const api = localAPI();
    api.records[0]!.library = { type: 'group', id: 12345 };
    await expect(api.writer.review(api.contexts, { kind: 'delete' })).rejects.toThrow('Cannot review');
    api.records[0]!.library = api.contexts[0]!.raw.reference.library;
    api.records[0]!.data.parentItem = 'OTHER001';
    await expect(api.writer.review(api.contexts, { kind: 'delete' })).rejects.toThrow('does not match');
  });

  it('skips metadata edits after review even without a version bump and never retries uncertain deletion', async () => {
    const api = localAPI();
    const review = await api.writer.review(api.contexts, { kind: 'delete' });
    api.records[0]!.data.title = 'Edited during review';
    expect((await api.writer.apply(review, () => {}))[0]!.status).toBe('failed');
    expect(api.calls.some(call => call.options?.method === 'DELETE')).toBe(false);
    const other = localAPI(), deletion = await other.writer.review(other.contexts, { kind: 'delete' });
    other.fail();
    expect((await other.writer.apply(deletion, () => {}))[0]!.status).toBe('unknown');
    expect(other.calls.filter(call => call.options?.method === 'DELETE')).toHaveLength(1);
  });
});
