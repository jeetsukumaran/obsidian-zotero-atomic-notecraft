import { LibraryTagWriter } from '../src/workbench/library-tags';
import * as batches from '../src/workbench/write-batches';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ZoteroRecord } from '../src/types';
import type { HttpRequest } from '../src/zotero';
import { AnnotationWriter, RecordWriter } from '../src/workbench/writes';
import { taggedItems, replaceRecordTags, type TaggedItem } from '../src/workbench/tag-replacement';
import { ZoteroWriteClient } from '../src/workbench/write-client';
import { defaultSettings, loadSettings } from '../src/defaults';
import { fixture } from './fixtures';
import { isWriteCall, writeAPI } from './write-api-fixture';

const operation = (items: TaggedItem[], before = 'old', after = 'new') => ({ kind: 'edit-records' as const, fieldsByType: {},
  patches: Object.fromEntries(items.map(item => [item.zt.stableID, { tags: replaceRecordTags(item.record, [{ before, after }]) }])) });
const response = (status: number, text = '{}', headers: Record<string, string> = {}) => ({ status, text, headers: { 'Zotero-Server-ID': 'batch-test', ...headers } });
function setup(count: number, remember = true, interval = 0) {
  const records: ZoteroRecord[] = Array.from({ length: count }, (_, i) => ({ key: `R${String(i).padStart(7, '0')}`, version: 1,
    library: { type: 'user', id: 1, name: 'My library' }, data: { itemType: 'book', title: `Title ${i}`, tags: [{ tag: 'old' }] } }));
  const api = writeAPI(records, 'batch-test', remember);
  let intercept: HttpRequest | undefined;
  const client = new ZoteroWriteClient('http://localhost:23119', (url, options) => intercept ? intercept(url, options) : api.request(url, options), () => interval);
  const writer = new RecordWriter(client);
  return { ...api, client, writer, items: () => taggedItems(structuredClone(records)), intercept: (hook: HttpRequest) => { intercept = hook; } };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('shared Zotero batch writes', () => {
  it('preserves headerless HTTP errors without misreporting a changed Zotero instance', async () => {
    const api = setup(1);
    await api.client.read(`${api.client.origin}/api/`, undefined, undefined, true);
    api.intercept(async () => ({ status: 404, text: 'No endpoint found', headers: {} }));
    expect(await api.client.read(`${api.client.origin}/api/users/1/settings/tagColors`)).toMatchObject({ status: 404, text: 'No endpoint found' });
    expect(api.client.server).toBe('batch-test');
    api.intercept(async () => ({ status: 500, text: 'Server error', headers: {} }));
    expect((await api.client.read(`${api.client.origin}/api/users/1/items`)).status).toBe(500);
  });

  it('still rejects successful responses without identity and responses from another instance', async () => {
    const api = setup(1);
    await api.client.read(`${api.client.origin}/api/`, undefined, undefined, true);
    api.intercept(async () => ({ status: 200, text: '{}', headers: {} }));
    await expect(api.client.read(`${api.client.origin}/api/users/1/items`)).rejects.toThrow('without its server identity');
    api.intercept(async () => response(404, 'Missing', { 'Zotero-Server-ID': 'different' }));
    await expect(api.client.read(`${api.client.origin}/api/users/1/items`)).rejects.toThrow('instance changed');
  });

  it('honors headerless HTTP 429 responses before retrying a read', async () => {
    let calls = 0;
    const client = new ZoteroWriteClient('http://localhost:23119', async () => ++calls === 1
      ? { status: 429, text: 'Try later', headers: { 'Retry-After': '2' } } : response(200));
    const pending = client.read(`${client.origin}/api/`, undefined, undefined, true);
    await vi.advanceTimersByTimeAsync(1999); expect(calls).toBe(1);
    await vi.advanceTimersByTimeAsync(1); expect((await pending).status).toBe(200); expect(calls).toBe(2);
  });

  it('updates the reported 22 items with one ordinary Allow and one write request', async () => {
    const api = setup(22, false), before = structuredClone(api.records);
    const review = await api.writer.review(api.items(), operation(api.items()));
    const progress: string[] = [];
    const results = await api.writer.apply(review, () => {}, undefined, message => progress.push(message));
    expect(results).toHaveLength(22); expect(results.every(result => result.status === 'changed')).toBe(true);
    expect(api.authorizations).toHaveLength(1); expect(api.calls.filter(isWriteCall)).toHaveLength(1);
    expect(JSON.parse(api.calls.find(isWriteCall)!.options!.body!)).toEqual(before.map(record => ({ key: record.key, version: 1, tags: [{ tag: 'new' }] })));
    expect(progress.some(message => message.includes('Batch 1 of 1') && message.includes('22 items'))).toBe(true);
  });

  it('splits at 50, waits 25 seconds between requests and reports cancellable progress', async () => {
    const api = setup(101, false, 25), review = await api.writer.review(api.items(), operation(api.items())), progress: string[] = [];
    const pending = api.writer.apply(review, () => {}, undefined, message => progress.push(message));
    await vi.advanceTimersByTimeAsync(0);
    expect(api.calls.filter(isWriteCall)).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(24_999); expect(api.calls.filter(isWriteCall)).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1); expect(api.calls.filter(isWriteCall)).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(25_000);
    expect(await pending).toHaveLength(101);
    expect(api.calls.filter(isWriteCall).map(call => JSON.parse(call.options!.body!).length)).toEqual([50, 50, 1]);
    expect(api.authorizations).toHaveLength(3);
    expect(progress.some(message => message.includes('Batch 2 of 3') && message.includes('waiting 25 seconds'))).toBe(true);
  });

  it('keeps libraries separate and preserves all item identities in the outcome order', async () => {
    const api = setup(3, false); api.records[1]!.library = { type: 'group', id: 99, name: 'Group' };
    const items = api.items(), review = await api.writer.review(items, operation(items));
    expect((await api.writer.apply(review, () => {})).map(result => result.id)).toEqual(items.map(item => item.zt.stableID));
    expect(api.calls.filter(isWriteCall).map(call => [new URL(call.url).pathname, JSON.parse(call.options!.body!).length])).toEqual([
      ['/api/users/1/items', 2], ['/api/groups/99/items', 1],
    ]);
    expect(api.authorizations).toHaveLength(2);
  });

  it('shares grants and write spacing between different workbench writers', async () => {
    const { records, catalog } = fixture(), api = writeAPI(records, 'batch-test');
    const client = new ZoteroWriteClient('http://localhost:23119', api.request, () => 25);
    const tags = new RecordWriter(client), annotations = new AnnotationWriter(client);
    const first = await tags.review(taggedItems(structuredClone(records)), operation(taggedItems(records), 'islands', 'island'));
    await tags.apply(first, () => {});
    const second = await annotations.review(catalog.annotations, { kind: 'add-tags', tags: ['new'] });
    const pending = annotations.apply(second, () => {});
    await vi.advanceTimersByTimeAsync(0); expect(api.calls.filter(isWriteCall)).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(25_000); await pending;
    expect(api.authorizations).toHaveLength(1); expect(api.calls.filter(isWriteCall)).toHaveLength(2);
  });

  it('runs library tag and record updates through one executor and serializes their batches', async () => {
    const execute = vi.spyOn(batches, 'executeWriteBatches');
    const api = setup(52, false, 25);
    api.records[51]!.data.tags = [{ tag: 'separate' }];
    const tags = new LibraryTagWriter(api.client);
    const tagReview = await tags.review([{ tag: { name: 'old', library: api.records[0]!.library! }, kind: 'rename', name: 'new' }]);
    const last = api.items().slice(-1);
    const recordReview = await api.writer.review(last, operation(last, 'separate', 'edited'));
    const tagWrite = tags.apply(tagReview), recordWrite = api.writer.apply(recordReview, () => {});
    await vi.advanceTimersByTimeAsync(0);
    expect(api.calls.filter(isWriteCall)).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(25_000);
    expect(api.calls.filter(isWriteCall)).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(25_000);
    expect((await tagWrite).every(result => result.status === 'changed')).toBe(true);
    expect((await recordWrite).map(result => result.status)).toEqual(['changed']);
    expect(execute).toHaveBeenCalledTimes(2);
    expect(api.calls.filter(isWriteCall).map(call => JSON.parse(call.options!.body!).length)).toEqual([50, 1, 1]);
    expect(api.authorizations).toHaveLength(3);
    expect(api.records[51]!.data.tags).toEqual([{ tag: 'edited' }]);
  });

  it('limits ordinary permission prompts to five per minute even with the optional interval disabled', async () => {
    const api = setup(251, false), review = await api.writer.review(api.items(), operation(api.items()));
    const pending = api.writer.apply(review, () => {});
    await vi.advanceTimersByTimeAsync(0); expect(api.authorizations).toHaveLength(5);
    await vi.advanceTimersByTimeAsync(59_999); expect(api.authorizations).toHaveLength(5);
    await vi.advanceTimersByTimeAsync(1); expect(await pending).toHaveLength(251);
    expect(api.authorizations[5]! - api.authorizations[0]!).toBeGreaterThanOrEqual(60_000);
  });

  it('cancels a throttle wait without authorizing or writing the next batch', async () => {
    const api = setup(51, false, 25), review = await api.writer.review(api.items(), operation(api.items())), controller = new AbortController();
    const pending = api.writer.apply(review, () => {}, controller.signal);
    await vi.advanceTimersByTimeAsync(0); controller.abort();
    expect(await pending).toHaveLength(50); expect(api.calls.filter(isWriteCall)).toHaveLength(1); expect(api.authorizations).toHaveLength(1);
    expect(api.records[50]!.data.tags).toEqual([{ tag: 'old' }]);
  });

  it.each(['authorize', 'write'])('honors Retry-After on %s HTTP 429, rechecks items and retries only a rejected request', async phase => {
    const api = setup(2, false), review = await api.writer.review(api.items(), operation(api.items()));
    let rejected = false, attempts = 0;
    api.intercept(async (url, options) => {
      if (phase === 'authorize' ? url.endsWith('/authorize') : isWriteCall({ url, options, at: 0 })) {
        attempts++;
        if (!rejected) { rejected = true; return response(429, '', { 'Retry-After': '7' }); }
      }
      return api.request(url, options);
    });
    const progress: string[] = [], pending = api.writer.apply(review, () => {}, undefined, message => progress.push(message));
    await vi.advanceTimersByTimeAsync(0); expect(attempts).toBe(1);
    await vi.advanceTimersByTimeAsync(6_999); expect(attempts).toBe(1);
    api.records[0]!.version++;
    await vi.advanceTimersByTimeAsync(1);
    const outcomes = await pending;
    expect(outcomes.map(outcome => outcome.status)).toEqual(['failed', 'changed']);
    expect(progress.some(message => message.includes('HTTP 429') && message.includes('7 seconds'))).toBe(true);
    expect(api.calls.filter(isWriteCall)).toHaveLength(1);
    expect(api.records[0]!.data.tags).toEqual([{ tag: 'old' }]);
  });

  it('stops repeated HTTP 429 after three retries and allows cancellation during Retry-After', async () => {
    const api = setup(1), review = await api.writer.review(api.items(), operation(api.items())); let attempts = 0;
    api.intercept(async (url, options) => {
      if (url.endsWith('/authorize')) { attempts++; return response(429, '', { 'Retry-After': '1' }); }
      return api.request(url, options);
    });
    const pending = api.writer.apply(review, () => {}); await vi.runAllTimersAsync();
    expect((await pending)[0]!.detail).toContain('HTTP 429'); expect(attempts).toBe(4); expect(api.calls.filter(isWriteCall)).toHaveLength(0);
    const controller = new AbortController(), cancelled = api.writer.apply(review, () => {}, controller.signal);
    await vi.advanceTimersByTimeAsync(0); controller.abort(); expect(await cancelled).toEqual([]);
  });

  it('honors an HTTP-date retry delay and uses a one-minute fallback when Retry-After is absent', async () => {
    const api = setup(1), start = Date.now();
    const dated = api.client.rateLimited(response(429, '', { 'Retry-After': new Date(start + 10_000).toUTCString() }), 0);
    await vi.advanceTimersByTimeAsync(10_000); await dated;
    const messages: string[] = [], fallback = api.client.rateLimited(response(429), 0, undefined, message => messages.push(message));
    await vi.advanceTimersByTimeAsync(60_000); await fallback;
    expect(messages[0]).toContain('60 seconds');
  });

  it('reports mixed batch results by index and never retries failed items', async () => {
    const api = setup(3), review = await api.writer.review(api.items(), operation(api.items()));
    api.intercept(async (url, options) => isWriteCall({ url, options, at: 0 }) ? response(200, JSON.stringify({
      successful: { 0: { key: api.records[0]!.key } }, unchanged: { 1: api.records[1]!.key }, failed: { 2: { key: api.records[2]!.key, code: 412, message: 'Changed in Zotero' } },
    })) : api.request(url, options));
    expect((await api.writer.apply(review, () => {})).map(outcome => outcome.status)).toEqual(['changed', 'unchanged', 'failed']);
  });

  it.each(['lost response', 'invalid JSON', 'missing result', 'wrong key', 'HTTP 500'])('stops after %s without replaying the batch or starting the next', async mode => {
    const api = setup(51), review = await api.writer.review(api.items(), operation(api.items())); let writes = 0;
    api.intercept(async (url, options) => {
      if (!isWriteCall({ url, options, at: 0 })) return api.request(url, options);
      writes++; if (mode === 'lost response') throw new Error('Connection lost');
      if (mode === 'invalid JSON') return response(200, 'bad JSON');
      if (mode === 'HTTP 500') return response(500);
      const result = await api.request(url, options), data = JSON.parse(result.text);
      if (mode === 'missing result') delete data.successful[0]; else data.successful[0].key = 'WRONG001';
      return { ...result, text: JSON.stringify(data) };
    });
    const outcomes = await api.writer.apply(review, () => {});
    expect(writes).toBe(1); expect(outcomes).toHaveLength(50); expect(outcomes[0]!.status).toBe('unknown');
    expect(api.records[50]!.data.tags).toEqual([{ tag: 'old' }]);
  });

  it('batches deletion using a freshly captured library version and rejects intervening library edits', async () => {
    for (const conflict of [false, true]) {
      const { records, catalog } = fixture();
      const contexts = Array.from({ length: 51 }, (_, i) => {
        const context = structuredClone(catalog.annotations[0]!);
        context.zt.itemKey = `A${String(i).padStart(7, '0')}`;
        context.zt.stableID = `user-12345:${context.zt.itemKey}`;
        context.raw.annotation.key = context.zt.itemKey;
        records.push(structuredClone(context.raw.annotation)); return context;
      });
      const api = writeAPI(records, 'batch-test', false);
      const client = new ZoteroWriteClient('http://localhost:23119', async (url, options) => {
        if (conflict && options?.method === 'DELETE') {
          const path = new URL(url).pathname; api.versions.set(path, api.versions.get(path)! + 1);
        }
        return api.request(url, options);
      }, () => 0);
      const writer = new AnnotationWriter(client), review = await writer.review(contexts, { kind: 'delete' });
      const outcomes = await writer.apply(review, () => {});
      expect(api.calls.filter(isWriteCall).map(call => new URL(call.url).searchParams.get('itemKey')!.split(',').length)).toEqual(conflict ? [50] : [50, 1]);
      expect(outcomes.every(outcome => outcome.status === (conflict ? 'failed' : 'changed'))).toBe(true);
      expect(records.some(record => record.key === contexts[0]!.zt.itemKey)).toBe(conflict);
      expect(records.some(record => record.key === 'PARENT01')).toBe(true);
    }
  });

  it('reauthorizes an explicitly rejected HTTP 401 once and does not replay an accepted request', async () => {
    const api = setup(2), review = await api.writer.review(api.items(), operation(api.items())); let writes = 0;
    api.intercept(async (url, options) => {
      if (isWriteCall({ url, options, at: 0 }) && ++writes === 1) return response(401);
      return api.request(url, options);
    });
    expect((await api.writer.apply(review, () => {})).every(outcome => outcome.status === 'changed')).toBe(true);
    expect(writes).toBe(2); expect(api.calls.filter(isWriteCall)).toHaveLength(1); expect(api.authorizations).toHaveLength(2);
  });

  it('finishes an in-flight batch after Stop, then leaves later batches unattempted', async () => {
    const api = setup(51), review = await api.writer.review(api.items(), operation(api.items())), controller = new AbortController();
    let release!: () => void;
    api.intercept(async (url, options) => {
      if (isWriteCall({ url, options, at: 0 })) await new Promise<void>(resolve => { release = resolve; });
      return api.request(url, options);
    });
    const pending = api.writer.apply(review, () => {}, controller.signal);
    await vi.advanceTimersByTimeAsync(0); controller.abort(); release();
    const outcomes = await pending;
    expect(outcomes).toHaveLength(50); expect(outcomes.every(outcome => outcome.status === 'changed')).toBe(true);
    expect(api.calls.filter(isWriteCall)).toHaveLength(1);
  });

  it('marks every submitted item unconfirmed after a timeout and never starts another batch', async () => {
    const api = setup(51), review = await api.writer.review(api.items(), operation(api.items())); let writes = 0;
    api.intercept(async (url, options) => {
      if (isWriteCall({ url, options, at: 0 })) { writes++; return new Promise(() => {}); }
      return api.request(url, options);
    });
    const pending = api.writer.apply(review, () => {}); await vi.advanceTimersByTimeAsync(30_000);
    const outcomes = await pending;
    expect(outcomes).toHaveLength(50); expect(outcomes.every(outcome => outcome.status === 'unknown')).toBe(true); expect(writes).toBe(1);
  });

  it('loads a 25-second default and accepts zero while rejecting invalid intervals', () => {
    expect(defaultSettings().zoteroWriteIntervalSeconds).toBe(25);
    expect(loadSettings({ zoteroWriteIntervalSeconds: 0 }).zoteroWriteIntervalSeconds).toBe(0);
    expect(loadSettings({ zoteroWriteIntervalSeconds: -1 }).zoteroWriteIntervalSeconds).toBe(25);
  });
});
