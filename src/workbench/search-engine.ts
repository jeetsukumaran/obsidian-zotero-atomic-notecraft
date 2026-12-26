import { WorkerTask } from './worker-task';
import workerSource from './search-worker.ts?worker';
import { serializeSearchRows } from './search-data';
import type { WorkbenchRow } from './model';
import type { QueryGraph } from './query-data';
import type { QueryResult, WorkbenchQuery } from './query';
import type { SearchReference } from './reference-search';
import type { Catalog, QueryContent } from '../types';

export type QueryCatalog = Pick<Catalog, 'items' | 'collections' | 'queryFields' | 'queryFieldsByType' | 'queryFieldMappings'>;
export interface SearchInput { query?: WorkbenchQuery; append?: boolean; dataset: number; rows?: WorkbenchRow[]; graph?: QueryGraph; catalog?: QueryCatalog; content?: QueryContent[]; fields?: string[]; }

/** One worker per snapshot. Serialize concurrent views without cancelling each other's queries. */
export class SearchEngine {
  private readonly task;
  private tail: Promise<unknown> = Promise.resolve();
  private readonly datasets = new WeakMap<WorkbenchRow[], number>();
  private readonly sent = new Set<number>();
  private nextDataset = 0;
  private graphSent = false;
  private contentSent?: QueryContent[];
  private clients = 0;
  constructor(references: SearchReference[], private readonly graph?: () => QueryGraph,
    private readonly catalog?: () => QueryCatalog) {
    this.task = new WorkerTask<SearchInput, QueryResult>(workerSource, 'Search', () => ({ references }));
  }
  retain(): () => void {
    this.clients++;
    let released = false;
    return () => { if (!released) { released = true; if (!--this.clients) this.task.dispose(); } };
  }
  run(rows: WorkbenchRow[], query: WorkbenchQuery, signal: AbortSignal, content?: QueryContent[], fields?: string[]): Promise<QueryResult> {
    const execute = async (): Promise<QueryResult> => {
      if (signal.aborted) throw new Error('Search superseded.');
      if (!this.task.initialized) { this.sent.clear(); this.graphSent = false; this.contentSent = undefined; }
      let dataset = this.datasets.get(rows);
      if (dataset === undefined) { dataset = ++this.nextDataset; this.datasets.set(rows, dataset); }
      const input: SearchInput = { dataset, query, fields };
      if (!this.sent.has(dataset)) {
        // Bound structured-clone stalls on the UI thread; only the worker retains the complete payload.
        for (let offset = 0; offset < rows.length; offset += 500) {
          if (signal.aborted) throw new Error('Search superseded.');
          await this.task.run({ dataset, rows: serializeSearchRows(rows.slice(offset, offset + 500)), append: offset > 0 }, signal);
          await new Promise<void>(resolve => window.setTimeout(resolve, 0));
        }
        if (!rows.length) input.rows = [];
      }
      if (query.syntax === 'filters' && !this.graphSent) {
        if (this.graph) input.graph = this.graph();
        else if (this.catalog) input.catalog = this.catalog();
      }
      if (content && content !== this.contentSent) input.content = content;
      const result = await this.task.run(input, signal);
      this.sent.add(dataset);
      if (input.graph || input.catalog) this.graphSent = true;
      if (content) this.contentSent = content;
      return result;
    };
    const result = this.tail.then(execute, execute);
    this.tail = result.catch(() => {});
    return result;
  }
}
