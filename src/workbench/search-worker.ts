import { searchQueryFilters } from './query-filters';
import { projectQueryGraph, type QueryGraph } from './query-data';
import { applyQueryContent } from './query-content';
import { searchWorkbench } from './query';
import type { WorkbenchRow } from './model';
import type { SearchReference } from './reference-search';
import { prepareSearchRows, restoreSearchRows } from './search-data';
import type { SearchInput } from './search-engine';
let graph: QueryGraph = { nodes: [], fields: [] };
const datasets = new Map<number, WorkbenchRow[]>();
const restored = new Set<number>();
let references: SearchReference[] = [];
type SearchMessage = { references?: SearchReference[]; id?: number; input?: SearchInput };
const worker = self as unknown as { onmessage: (event: MessageEvent<SearchMessage>) => void; postMessage: (message: unknown) => void };
async function handleMessage(event: MessageEvent<SearchMessage>): Promise<void> {
  if (event.data.references) references = event.data.references;
  const input = event.data.input;
  if (!input) return;
  const progress = () => worker.postMessage({ id: event.data.id, progress: true });
  try {
    progress();
    if (input.catalog) graph = projectQueryGraph(input.catalog, text => text);
    if (input.graph) graph = input.graph;
    if (input.content) graph = applyQueryContent(graph, input.content);
    if (input.rows) {
      if (input.append) datasets.get(input.dataset)!.push(...input.rows);
      else datasets.set(input.dataset, input.rows);
      restored.delete(input.dataset);
    }
    if (!input.query) { worker.postMessage({ id: event.data.id, result: { matches: [], evidence: {}, referenceMatches: [], referencesWithoutAnnotations: [] } }); return; }
    const rows = datasets.get(input.dataset);
    if (!rows) throw new Error('Search dataset is unavailable. Retry the query.');
    if (!restored.has(input.dataset)) { restoreSearchRows(rows); restored.add(input.dataset); }
    await prepareSearchRows(rows, input.query, progress);
    progress();
    const result = input.query.syntax === 'filters' ? searchQueryFilters(rows, references, graph, input.query, input.fields) : searchWorkbench(rows, references, input.query);
    worker.postMessage({ id: event.data.id, result });
  } catch (error) { worker.postMessage({ id: event.data.id, error: error instanceof Error ? error.message : String(error) }); }
}
worker.onmessage = event => { void handleMessage(event); };
