import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SidebarNameSearch } from '../src/ui/sidebar-name-search';
vi.mock('../src/workbench/name-search-worker.ts?worker', () => ({ default: '' }));
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it('terminates a stalled tag regex, replaces superseded searches, and recovers', async () => {
  vi.useFakeTimers();
  const workers: FakeWorker[] = [];
  class FakeWorker {
    onmessage?: (event: { data: unknown }) => void;
    terminate = vi.fn();
    id?: number;
    postMessage(message: { id: number }): void { this.id = message.id; }
    constructor() { workers.push(this); }
  }
  vi.stubGlobal('Worker', FakeWorker);
  const search = new SidebarNameSearch();
  const timeout = expect(search.run(['aaaa!'], '/(a+)+$/')).rejects.toThrow('Name search exceeded');
  await vi.advanceTimersByTimeAsync(3001); await timeout;
  expect(workers[0]!.terminate).toHaveBeenCalledOnce();
  const obsolete = expect(search.run(['old'], 'o')).rejects.toThrow('superseded');
  const current = search.run(['new'], 'n'); await obsolete;
  expect(workers[1]!.terminate).toHaveBeenCalledOnce();
  workers[2]!.onmessage?.({ data: { id: workers[2]!.id, result: ['new'] } });
  await expect(current).resolves.toEqual(['new']);
  expect(workers[2]!.terminate).not.toHaveBeenCalled();
  await expect(search.run(['all'], '')).resolves.toEqual(['all']);
  expect(workers[2]!.terminate).toHaveBeenCalledOnce();
  search.dispose();
});

// Match the browser window that executes this service in Obsidian.
beforeEach(() => { vi.stubGlobal('window', globalThis); });
