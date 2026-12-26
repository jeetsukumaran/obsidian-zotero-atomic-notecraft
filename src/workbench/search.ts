import { WorkerTask } from './worker-task';
import { usesField } from '../../packages/query-filters/src';
import { workbenchExpression } from './query-filters';
import type { QueryGraph } from './query-data';
import workerSource from './search-worker.ts?worker';
import type { WorkbenchRow } from './model';
import type { QueryResult, WorkbenchQuery } from './query';
import type { ReferenceMode, SearchReference } from './reference-search';
import { serializeSearchRows } from './search-data';

/** A disposable worker contains expensive regexes; failed searches never leave actionable stale matches. */
export class WorkbenchSearch {
  private readonly task;
  private content?: Promise<QueryGraph>;
  private sequence = 0;
  constructor(private readonly rows: WorkbenchRow[], private readonly references: SearchReference[],
    private readonly nativeSearch: (text: string, mode: ReferenceMode, library?: string) => Promise<string[]>, private readonly graph?: QueryGraph, private readonly loadContent?: () => Promise<QueryGraph>) {
    this.task = new WorkerTask<{ query: WorkbenchQuery; graph?: QueryGraph }, QueryResult>(workerSource, 'Search',
      () => ({ graph: this.graph, rows: serializeSearchRows(this.rows), references: this.references }));
  }
  async run(query: WorkbenchQuery): Promise<QueryResult> {
    const id = ++this.sequence;
    if (query.syntax !== 'filters' && query.text.trim() && query.engine === 'zotero' && (!query.target || ['references', 'both'].includes(query.target))) {
      const collectionLibraries = new Set(query.collections?.map(id => id.slice(0, id.indexOf(':') + 1)));
      const libraries = query.libraries ?? (collectionLibraries.size === 1 ? [...collectionLibraries] : [undefined]);
      const referenceIDs = (await Promise.all(libraries.map(library => this.nativeSearch(query.text, query.referenceMode ?? 'titleCreatorYear', library)))).flat();
      query = { ...query, referenceIDs };
    }
    if (id !== this.sequence) throw new Error('Search superseded.');
    let contentGraph: QueryGraph | undefined;
    if (query.syntax === 'filters' && this.loadContent) {
      const ast = workbenchExpression(query);
      if (['content', 'indexed', 'indexstate'].some(field => usesField(ast, field))) {
        this.content ??= this.loadContent().catch(error => { this.content = undefined; throw error; });
        let timer: number | undefined;
        try { contentGraph = await Promise.race([this.content, new Promise<never>((_, reject) => { timer = window.setTimeout(() => reject(new Error('Full-text loading exceeded 30 seconds. Refresh and try again.')), 30_000); })]); }
        finally { window.clearTimeout(timer); }
        if (id !== this.sequence) throw new Error('Search superseded.');
      }
    }
    return this.task.run({ query, graph: contentGraph });
  }
  dispose(): void { this.sequence++; this.task.dispose(); }
}
