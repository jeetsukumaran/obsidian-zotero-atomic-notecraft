import * as batches from '../src/workbench/write-batches';
import { describe, expect, it, vi } from 'vitest';
import type { TagColor, ZoteroRecord } from '../src/types';
import { parseTagColors } from '../src/tag-colors';
import { changedLibraryColors, resolvedTagColors, libraryTagPlan, LibraryTagWriter, type LibraryTagChange } from '../src/workbench/library-tags';
import { ZoteroWriteClient } from '../src/workbench/write-client';
import type { HttpRequest } from '../src/zotero';

const library = { type: 'user' as const, id: 1 };
const change = (name = 'old', next = 'new'): LibraryTagChange => ({ tag: { name, library }, kind: 'rename', name: next });
function api(count = 1, interval = 0) {
  const records: ZoteroRecord[] = Array.from({ length: count }, (_, i): ZoteroRecord => ({ key: `ITEM${String(i).padStart(4, '0')}`, version: 1, library,
    data: { itemType: ['book', 'note', 'attachment', 'annotation'][i % 4]!, deleted: i % 2 === 1, tags: [{ tag: 'old', type: 1 }, { tag: 'keep' }] } }));
  const calls: { url: URL; method: string; body: unknown }[] = [];
  const state = { version: 1, colorVersion: 1, colors: [{ name: 'old', color: '#ff0000' }] as TagColor[], failure: 0, writeCount: 0, failAt: 1, partial: false, changeDuringRead: false, total: undefined as string | undefined, colorsSupported: true, colorsMissing: false };
  const request: HttpRequest = async (address, options) => {
    const url = new URL(address), method = options?.method ?? 'GET', body = options?.body ? JSON.parse(options.body) : undefined;
    calls.push({ url, method, body });
    const reply = (status: number, value: unknown, headers: Record<string, string> = {}) => ({ status, text: JSON.stringify(value), headers: { 'Zotero-Server-ID': 'tags-instance', 'Last-Modified-Version': String(state.version), ...headers } });
    if (url.pathname.endsWith('/api/')) return reply(200, {});
    if (url.pathname.endsWith('/authorize')) return reply(200, { key: 'A'.repeat(32), remember: true });
    if (method !== 'GET') {
      state.writeCount++;
      expect(options?.headers).toMatchObject({ 'Zotero-API-Key': 'A'.repeat(32), 'Zotero-Server-ID': 'tags-instance' });
      if (state.writeCount === state.failAt && state.failure) return reply(state.failure, {});
      if (url.pathname.endsWith('/items')) {
        if (options?.headers?.['If-Unmodified-Since-Version'] !== String(state.version)) return reply(412, {});
        expect(body.length).toBeLessThanOrEqual(50);
        const result = { successful: {} as Record<string, ZoteroRecord>, unchanged: {}, failed: {} as Record<string, object> };
        for (const [i, patch] of body.entries()) {
          const record = records.find(record => record.key === patch.key)!;
          if (state.partial && i === 0) { result.failed[i] = { key: patch.key, code: 412, message: 'Changed' }; continue; }
          expect(patch.version).toBe(record.version); expect(Object.keys(patch).sort()).toEqual(['key', 'tags', 'version']);
          record.data.tags = patch.tags; record.version = ++state.version; result.successful[i] = record;
        }
        return reply(200, result);
      }
      expect(url.pathname).toMatch(/settings\/tagColors$/);
      if (method === 'DELETE') { expect(options?.headers?.['If-Unmodified-Since-Version']).toBe(String(state.colorVersion)); state.colors = []; }
      else { expect(body.version).toBe(state.colorVersion); state.colors = body.value; }
      state.colorVersion = ++state.version; return reply(204, {});
    }
    if (url.pathname.endsWith('/settings/tagColors')) return !state.colorsSupported ? { status: 404, text: 'No endpoint found\n', headers: {} }
      : state.colorsMissing ? reply(404, 'Setting not found') : reply(200, { value: state.colors, version: state.colorVersion });
    if (url.pathname.endsWith('/tags')) return reply(200, [{ tag: 'old' }]);
    expect(url.searchParams.get('includeTrashed')).toBe('1');
    if (state.changeDuringRead) state.version++;
    if (url.searchParams.get('format') === 'versions') return reply(200, {});
    const tag = url.searchParams.get('tag');
    const term = url.searchParams.get('q')?.slice(1, -1);
    expect(tag || term).toBeTruthy();
    expect(url.searchParams.has('limit')).toBe(false);
    const names = tag?.replace(/^\\-/, '-').split('||').map(name => name.trim());
    const matching = records.filter(record => (record.data.tags as { tag: string }[]).some(value => names ? names.includes(value.tag) : value.tag.includes(term!)));
    return reply(200, matching, { 'Total-Results': state.total ?? String(matching.length) });
  };
  return { records, calls, state, writer: new LibraryTagWriter(new ZoteroWriteClient('http://127.0.0.1:23119', request, () => interval)) };
}

describe('library-wide Zotero tag changes', () => {
  it('queries only assigned native records including trash, then writes at most 50 per request before colors', async () => {
    const service = api(105), before = structuredClone(service.records);
    const review = await service.writer.review([change()]);
    expect(review.libraries[0]!.items).toHaveLength(105); expect(service.state.writeCount).toBe(0);
    expect(service.calls.filter(call => call.url.searchParams.get('format') === 'json').map(call => call.url.searchParams.get('tag'))).toEqual(['old']);
    const results = await service.writer.apply(review);
    expect(results).toHaveLength(106); expect(results.every(result => result.status === 'changed')).toBe(true);
    expect(service.calls.filter(call => call.method === 'POST' && call.url.pathname.endsWith('/items')).map(call => (call.body as unknown[]).length)).toEqual([50, 50, 5]);
    service.records.forEach((record, i) => expect(record.data).toEqual({ ...before[i]!.data, tags: [{ tag: 'new', type: 1 }, { tag: 'keep' }] }));
    expect(service.state.colors).toEqual([{ name: 'new', color: '#ff0000' }]);
  });

  it('paces the color write after assignment batches through the shared executor', async () => {
    vi.useFakeTimers();
    const execute = vi.spyOn(batches, 'executeWriteBatches');
    try {
      const service = api(51, 25), review = await service.writer.review([change()]);
      const pending = service.writer.apply(review);
      await vi.advanceTimersByTimeAsync(0); expect(service.state.writeCount).toBe(1);
      await vi.advanceTimersByTimeAsync(25_000); expect(service.state.writeCount).toBe(2);
      expect(service.state.colors[0]!.name).toBe('old');
      await vi.advanceTimersByTimeAsync(25_000);
      expect((await pending).every(result => result.status === 'changed')).toBe(true);
      expect(service.state.writeCount).toBe(3); expect(service.state.colors[0]!.name).toBe('new');
      expect(execute).toHaveBeenCalledTimes(1);
      expect(execute.mock.calls[0]![2]).toHaveLength(3);
    } finally { vi.useRealTimers(); execute.mockRestore(); }
  });

  it('deletes assignments and colors without deleting records', async () => {
    const service = api(4), review = await service.writer.review([{ ...change(), kind: 'delete' }]);
    expect((await service.writer.apply(review)).every(result => result.status === 'changed')).toBe(true);
    expect(service.records).toHaveLength(4); expect(service.records.every(record => JSON.stringify(record.data.tags) === '[{"tag":"keep"}]')).toBe(true);
    expect(service.state.colors).toEqual([]);
    expect(service.calls.filter(call => call.method === 'DELETE').map(call => call.url.pathname)).toEqual(['/api/users/1/settings/tagColors']);
  });

  it('sets and clears color without touching assignments', async () => {
    const service = api(), before = structuredClone(service.records);
    const review = await service.writer.review([{ ...change(), kind: 'color', color: '#00FF00' }]);
    expect(service.calls.some(call => call.url.pathname.endsWith('/items'))).toBe(false);
    await service.writer.apply(review); expect(service.records).toEqual(before); expect(service.state.colors[0]!.color).toBe('#00ff00');
    const clear = await service.writer.review([{ ...change(), kind: 'color', color: null }]);
    await service.writer.apply(clear); expect(service.records).toEqual(before); expect(service.state.colors).toEqual([]);
  });

  it('refuses stale or incomplete reviews and concurrent changes after review', async () => {
    const changing = api(); changing.state.changeDuringRead = true;
    await expect(changing.writer.review([change()])).rejects.toThrow('changed');
    const incomplete = api(); incomplete.state.total = '2';
    await expect(incomplete.writer.review([change()])).rejects.toThrow('incomplete');
    const stale = api(), review = await stale.writer.review([change()]); stale.state.version++;
    expect((await stale.writer.apply(review)).map(result => result.status)).toEqual(['failed', 'not-attempted']); expect(stale.state.writeCount).toBe(0);
  });

  it.each([412, 500])('stops remaining batches and colors after HTTP %d without retrying', async status => {
    const service = api(55), review = await service.writer.review([change()]); service.state.failure = status;
    const results = await service.writer.apply(review);
    expect(results.slice(0, 50).every(result => result.status === (status === 500 ? 'unknown' : 'failed'))).toBe(true);
    expect(results.slice(50).every(result => result.status === 'not-attempted')).toBe(true); expect(service.state.writeCount).toBe(1);
    expect(service.state.colors[0]!.name).toBe('old');
  });

  it('stops on partial batch failure and honors cancellation', async () => {
    const service = api(55), review = await service.writer.review([change()]); service.state.partial = true;
    const results = await service.writer.apply(review); expect(results[0]!.status).toBe('failed'); expect(results[1]!.status).toBe('changed');
    expect(results.slice(50).every(result => result.status === 'not-attempted')).toBe(true); expect(service.state.writeCount).toBe(1);
    const cancelled = api(), controller = new AbortController(); controller.abort();
    await expect(cancelled.writer.review([change()], controller.signal)).rejects.toThrow('cancelled'); expect(cancelled.calls).toHaveLength(0);
  });

  it('reauthorizes a rejected write once and checks the version again', async () => {
    const service = api(), review = await service.writer.review([change()]); service.state.failure = 401;
    expect((await service.writer.apply(review)).every(result => result.status === 'changed')).toBe(true);
    expect(service.calls.filter(call => call.url.pathname.endsWith('/authorize'))).toHaveLength(2);
  });

  it('does not treat /users/0 and the actual user ID as two libraries when loading tag names', async () => {
    const service = api();
    const tags = await service.writer.tags([{ type: 'user', id: 0 }, library]);
    expect(tags).toEqual([{ name: 'old', library }]);
    expect(service.calls.map(call => call.url.pathname)).toEqual(['/api/', '/api/users/1/tags']);
  });

  it('does not read unrelated records, and batches many tag lookups into one request', async () => {
    const service = api(7300);
    service.records.forEach((record, index) => { record.data.tags = [{ tag: index < 3 ? `selected${index}` : 'unrelated' }]; });
    const review = await service.writer.review([change('selected0'), change('selected1'), change('selected2')]);
    expect(review.libraries[0]!.items).toHaveLength(3);
    const reads = service.calls.filter(call => call.url.pathname.endsWith('/items'));
    expect(reads).toHaveLength(2);
    expect(reads[0]!.url.searchParams.get('tag')).toBe('selected0 || selected1 || selected2');
    expect(reads[1]!.url.searchParams.get('itemKey')).toBe('ITEM0000');
    expect(reads.every(call => call.url.searchParams.has('tag') || call.url.searchParams.has('itemKey'))).toBe(true);
  });

  it('continues rename and delete without colors on a headerless unsupported endpoint', async () => {
    for (const kind of ['rename', 'delete'] as const) {
      const service = api(4); service.state.colorsSupported = false;
      const review = await service.writer.review([{ ...change(), kind }]);
      expect(review.libraries[0]!.colors).toBeUndefined();
      expect((await service.writer.apply(review)).every(result => result.status === 'changed')).toBe(true);
      expect(service.calls.filter(call => call.method !== 'GET' && call.url.pathname.endsWith('/settings/tagColors'))).toHaveLength(0);
      expect(service.state.colors).toEqual([{ name: 'old', color: '#ff0000' }]);
    }
  });

  it('fails unsupported color operations immediately without reading or writing records', async () => {
    const service = api(7300); service.state.colorsSupported = false;
    await expect(service.writer.review([{ ...change(), kind: 'color', color: '#00ff00' }])).rejects.toThrow('tag-color settings endpoint (HTTP 404)');
    expect(service.calls.map(call => call.url.pathname)).toEqual(['/api/', '/api/users/1/settings/tagColors']);
    expect(service.state.writeCount).toBe(0);
  });

  it('distinguishes a missing color setting from an unsupported endpoint and creates its first color', async () => {
    const service = api(); service.state.colorsMissing = true; service.state.colors = []; service.state.colorVersion = 0;
    const review = await service.writer.review([{ ...change(), kind: 'color', color: '#00ff00' }]);
    expect(review.libraries[0]!.colors?.before).toEqual([]);
    expect(service.calls.some(call => call.url.pathname.endsWith('/items'))).toBe(false);
    expect((await service.writer.apply(review))[0]!.status).toBe('changed');
  });

  it('matches literal operators, backslashes, and leading minus without touching near matches', async () => {
    const service = api(6);
    const names = ['-minus', 'a||b', '\\-literal', 'a', 'b', 'other||tag'];
    service.records.forEach((record, index) => { record.data.tags = [{ tag: names[index]! }]; });
    const review = await service.writer.review(names.slice(0, 3).map(name => change(name, 'new')));
    expect(review.libraries[0]!.items.map(item => item.record.key)).toEqual(['ITEM0000', 'ITEM0001', 'ITEM0002']);
    await service.writer.apply(review);
    expect(service.records.slice(3).map(record => record.data.tags)).toEqual(names.slice(3).map(tag => [{ tag }]));
  });

  it('requires conflict resolution before any write and does not reread records to resolve colors', async () => {
    const service = api(); service.state.colors.push({ name: 'new', color: '#00ff00' });
    const review = await service.writer.review([change()]);
    const calls = service.calls.length;
    await expect(service.writer.apply(review)).rejects.toThrow('Choose a color');
    expect(service.calls).toHaveLength(calls);
    review.libraries[0]!.colors!.choices[0]!.color = '#00ff00';
    expect((await service.writer.apply(review)).every(result => result.status === 'changed')).toBe(true);
    expect(service.calls.filter(call => call.url.searchParams.get('format') === 'json')).toHaveLength(1);
  });

  it('renames literal special-character names and merges manual assignments without cascading', () => {
    const record: ZoteroRecord = { key: 'ITEM0001', version: 1, library, data: { itemType: 'book', tags: [{ tag: 'a||b', type: 1 }, { tag: 'next' }, { tag: 'keep', type: 1 }] } };
    const plan = libraryTagPlan([record], [change('a||b', 'next'), change('next', 'end')]);
    expect(plan.items[0]!.tags).toEqual([{ tag: 'next', type: 1 }, { tag: 'end' }, { tag: 'keep', type: 1 }]);
    const merged = libraryTagPlan([record], [change('a||b', 'next')]);
    expect(merged.items[0]!.tags).toEqual([{ tag: 'next' }, { tag: 'keep', type: 1 }]);
    expect(libraryTagPlan([record], [{ ...change(), kind: 'color', color: '#ff0000' }]).items).toEqual([]);
  });
});

describe('tag color conflicts', () => {
  const colors = [{ name: 'a', color: '#ff0000' }, { name: 'b', color: '#00ff00' }, { name: 'target', color: '#0000ff' }];
  const changes = [change('a', 'target'), change('b', 'target')];
  it('requires choices only for real conflicts and resolves them locally', () => {
    const choices = changedLibraryColors(colors, changes);
    expect(choices).toEqual([{ name: 'target', candidates: ['#ff0000', '#00ff00', '#0000ff'], color: undefined }]);
    expect(() => resolvedTagColors(choices)).toThrow('Choose a color');
    choices[0]!.color = '#0000ff'; expect(resolvedTagColors(choices)).toEqual([colors[2]]);
    choices[0]!.color = null; expect(resolvedTagColors(choices)).toEqual([]);
    expect(resolvedTagColors(changedLibraryColors([colors[0]!], [change('a', 'uncolored')]))).toEqual([{ name: 'uncolored', color: '#ff0000' }]);
    expect(resolvedTagColors(changedLibraryColors([colors[0]!, { name: 'b', color: '#ff0000' }], [change('a', 'b')]))).toEqual([{ name: 'b', color: '#ff0000' }]);
  });
  it('preserves ordered color slots and enforces nine colored names', () => {
    expect(resolvedTagColors(changedLibraryColors(colors, [change('a', 'renamed')]))).toEqual([{ name: 'renamed', color: '#ff0000' }, ...colors.slice(1)]);
    const nine = Array.from({ length: 9 }, (_, i) => ({ name: String(i), color: '#000000' }));
    expect(() => changedLibraryColors(nine, [{ ...change(), kind: 'color', color: '#ffffff' }])).toThrow('nine');
  });
  it('validates persisted color values', () => {
    expect(parseTagColors([{ name: 'é', color: '#FF0000' }])).toEqual([{ name: 'é', color: '#ff0000' }]);
    for (const value of [{}, [{ name: 'a', color: 'red' }], [{ name: 'a', color: '#ff0000' }, { name: 'a', color: '#00ff00' }]]) expect(() => parseTagColors(value)).toThrow();
  });
});
