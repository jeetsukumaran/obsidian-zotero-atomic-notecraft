import type { TagWorkerInput } from '../workbench/tag-worker';
import workerSource from '../workbench/tag-worker.ts?worker';
import { runWorkerTask } from '../workbench/worker-task';

export function runTagWorker(input: TagWorkerInput, signal: AbortSignal): Promise<string[]> {
  return runWorkerTask(workerSource, input, input.operation === 'labels' ? 'Tag expression' : 'Tag search', signal);
}
