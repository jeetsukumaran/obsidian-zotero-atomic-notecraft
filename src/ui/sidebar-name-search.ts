import workerSource from '../workbench/name-search-worker.ts?worker';
import { WorkerTask } from '../workbench/worker-task';

/** Name filters use the shared worker lifecycle independently of row searches. */
export class SidebarNameSearch {
  private readonly task = new WorkerTask<{ names: string[]; text: string; mode: 'fuzzy' | 'text' }, string[]>(workerSource, 'Name search');
  run(names: string[], text: string, mode: 'fuzzy' | 'text' = 'fuzzy'): Promise<string[]> {
    if (!text.trim()) { this.dispose(); return Promise.resolve(names); }
    return this.task.run({ names, text, mode });
  }
  dispose(): void { this.task.dispose(); }
}
