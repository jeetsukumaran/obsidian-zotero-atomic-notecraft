import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WorkbenchSearch } from '../src/workbench/search';

vi.mock('../src/workbench/search-worker.ts?worker', () => ({ default: '' }));

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it('allows progressing citation preparation while still terminating stalled searches and recovering', async () => {
  vi.useFakeTimers();
  const workers: FakeWorker[] = [];
  class FakeWorker {
    onmessage?: (event: { data: unknown }) => void;
    onerror?: (event: { message: string }) => void;
    id?: number;
    terminate = vi.fn();
    constructor() { workers.push(this); }
    postMessage(message: { id?: number }): void { if (message.id !== undefined) this.id = message.id; }
    reply(data: object): void { this.onmessage?.({ data: { id: this.id, ...data } }); }
  }
  vi.stubGlobal('Worker', FakeWorker);
  const search = new WorkbenchSearch([], [], async () => []);
  const query = { text: 'Lovelace', rules: [], join: 'all' as const };
  const result = { matches: [], evidence: {}, referenceMatches: [], referencesWithoutAnnotations: [] };
  const preparing = search.run(query);
  for (let batch = 0; batch < 4; batch++) {
    await vi.advanceTimersByTimeAsync(2000);
    workers[0]!.reply({ progress: true });
  }
  expect(workers[0]!.terminate).not.toHaveBeenCalled();
  workers[0]!.reply({ result });
  await expect(preparing).resolves.toEqual(result);

  const timeout = expect(search.run(query)).rejects.toThrow('Search exceeded 3 seconds');
  await vi.advanceTimersByTimeAsync(3001);
  await timeout;
  expect(workers[0]!.terminate).toHaveBeenCalledOnce();
  const recovered = search.run(query);
  await Promise.resolve();
  expect(workers).toHaveLength(2);
  workers[1]!.reply({ result });
  await expect(recovered).resolves.toEqual(result);
  search.dispose();
});

it('limits running Zotero searches to every selected library and performs no request for an empty scope', async () => {
  const sent: unknown[] = [];
  class FakeWorker {
    onmessage?: (event: { data: unknown }) => void;
    terminate(): void {}
    postMessage(message: { id?: number }): void {
      sent.push(message);
      if (message.id !== undefined) queueMicrotask(() => this.onmessage?.({ data: { id: message.id,
        result: { matches: [], evidence: {}, referenceMatches: [], referencesWithoutAnnotations: [] } } }));
    }
  }
  vi.stubGlobal('Worker', FakeWorker);
  const native = vi.fn(async (_text: string, _mode: string, library?: string) => [`${library}MATCH001`]);
  const search = new WorkbenchSearch([], [], native);
  const query = { syntax: 'text' as const, text: 'ecology', rules: [], join: 'all' as const, engine: 'zotero' as const, libraries: ['user-1:', 'group-2:'] };
  await search.run(query);
  expect(native.mock.calls.map(call => call[2])).toEqual(['user-1:', 'group-2:']);
  expect(sent.at(-1)).toMatchObject({ input: { query: { libraries: query.libraries, referenceIDs: ['user-1:MATCH001', 'group-2:MATCH001'] } } });
  native.mockClear();
  await search.run({ ...query, libraries: [] });
  expect(native).not.toHaveBeenCalled();
  expect(sent.at(-1)).toMatchObject({ input: { query: { libraries: [], referenceIDs: [] } } });
  search.dispose();
});

// Match the browser window that executes this service in Obsidian.
beforeEach(() => { vi.stubGlobal('window', globalThis); });
