import { filterNames } from './name-search';
const worker = self as unknown as { onmessage: (event: MessageEvent) => void; postMessage: (message: unknown) => void };
worker.onmessage = (event: MessageEvent<{ id: number; input: { names: string[]; text: string; mode: 'fuzzy' | 'text' } }>) => {
  try { worker.postMessage({ id: event.data.id, result: filterNames(event.data.input.names, event.data.input.text, event.data.input.mode) }); }
  catch (error) { worker.postMessage({ id: event.data.id, error: error instanceof Error ? error.message : String(error) }); }
};
