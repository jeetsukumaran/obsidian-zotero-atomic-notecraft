import { searchQueryFilters } from './query-filters';
import type { QueryGraph } from './query-data';
import { searchWorkbench, type WorkbenchQuery } from './query';
import type { WorkbenchRow } from './model';
import type { SearchReference } from './reference-search';
import { prepareSearchRows, restoreSearchRows } from './search-data';
let graph: QueryGraph = { nodes: [], fields: [] };
let rows: WorkbenchRow[] = [];
let references: SearchReference[] = [];
type SearchMessage = { graph?: QueryGraph; rows?: WorkbenchRow[]; references?: SearchReference[]; id?: number; input?: { query: WorkbenchQuery; graph?: QueryGraph } };
const worker = self as unknown as { onmessage: (event: MessageEvent<SearchMessage>) => void; postMessage: (message: unknown) => void };
async function handleMessage(event: MessageEvent<SearchMessage>): Promise<void> {
  if (event.data.graph) graph = event.data.graph;
  if (event.data.rows) rows = restoreSearchRows(event.data.rows);
  if (event.data.references) references = event.data.references;
  if (event.data.input) {
    if (event.data.input.graph) graph = event.data.input.graph;
    try {
      await prepareSearchRows(rows, event.data.input.query, () => worker.postMessage({ id: event.data.id, progress: true }));
      worker.postMessage({ id: event.data.id, result: event.data.input.query.syntax === 'filters' ? searchQueryFilters(rows, references, graph, event.data.input.query) : searchWorkbench(rows, references, event.data.input.query) });
    }
    catch (error) { worker.postMessage({ id: event.data.id, error: error instanceof Error ? error.message : String(error) }); }
  }
}
worker.onmessage = event => { void handleMessage(event); };
