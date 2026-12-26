import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkerTask } from '../src/workbench/worker-task';

class TestWorker {
  static instances: TestWorker[] = [];
  onmessage?: (event: { data: object }) => void;
  onerror?: (event: { message: string }) => void;
  postMessage = vi.fn();
  terminate = vi.fn();
  constructor() { TestWorker.instances.push(this); }
  reply(data: object): void { this.onmessage?.({ data }); }
}

beforeEach(() => { vi.useFakeTimers(); TestWorker.instances = []; vi.stubGlobal('Worker', TestWorker); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('shared workbench worker requests', () => {
  it('initializes once and reuses the worker for completed requests', async () => {
    const task = new WorkerTask<string, string[]>('', 'Search', () => ({ rows: ['one'] }));
    const first = task.run('query'), worker = TestWorker.instances[0]!;
    expect(worker.postMessage.mock.calls).toEqual([[{ rows: ['one'] }], [{ id: 1, input: 'query' }]]);
    worker.reply({ id: 1, result: ['one'] }); expect(await first).toEqual(['one']);
    const second = task.run('another'); worker.reply({ id: 2, result: [] }); expect(await second).toEqual([]);
    expect(TestWorker.instances).toHaveLength(1); task.dispose(); expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it('terminates superseded requests and ignores their late replies', async () => {
    const task = new WorkerTask<string, string[]>('', 'Search');
    const first = task.run('slow'), rejected = expect(first).rejects.toThrow('superseded');
    const old = TestWorker.instances[0]!, next = task.run('fast'), current = TestWorker.instances[1]!;
    await rejected; expect(old.terminate).toHaveBeenCalledOnce();
    old.reply({ id: 1, result: ['stale'] }); old.onerror?.({ message: 'Late error from terminated worker' }); current.reply({ id: 2, result: ['current'] });
    expect(await next).toEqual(['current']); task.dispose();
  });

  it('cancels during a regex and releases its deadline', async () => {
    const task = new WorkerTask<string, string[]>('', 'Tag preview'), controller = new AbortController();
    const pending = task.run('slow', controller.signal), rejected = expect(pending).rejects.toThrow('cancelled');
    controller.abort(); await rejected;
    expect(TestWorker.instances[0]!.terminate).toHaveBeenCalledOnce(); expect(vi.getTimerCount()).toBe(0);
  });

  it('times out unresponsive work while extending the deadline for progress', async () => {
    const task = new WorkerTask<string, string[]>('', 'Search');
    const pending = task.run('slow'), rejected = expect(pending).rejects.toThrow('exceeded 3 seconds');
    await vi.advanceTimersByTimeAsync(2500); TestWorker.instances[0]!.reply({ id: 1, progress: true });
    await vi.advanceTimersByTimeAsync(2500); expect(TestWorker.instances[0]!.terminate).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(500); await rejected;
    expect(TestWorker.instances[0]!.terminate).toHaveBeenCalledOnce();
  });

  it('rejects malformed responses instead of treating them as empty matches', async () => {
    const task = new WorkerTask<string, string[]>('', 'Name search');
    const pending = task.run('query'), rejected = expect(pending).rejects.toThrow('no result');
    TestWorker.instances[0]!.reply({ id: 1 }); await rejected;
    expect(vi.getTimerCount()).toBe(0); task.dispose();
  });
});

// Match the browser window that executes this service in Obsidian.
beforeEach(() => { vi.stubGlobal('window', globalThis); });
