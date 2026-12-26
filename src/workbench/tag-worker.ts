import type { QueryRecord } from '../../packages/query-filters/src';
import type { TagViewExpression } from '../types';
import type { SearchSyntax } from './reference-search';
import { tagRegexLabels } from './tag-expression';
import { searchTags } from './tag-search';

export type TagWorkerInput = { operation: 'labels'; names: string[]; expression: TagViewExpression }
  | { operation: 'search'; records: QueryRecord[]; text: string; syntax: SearchSyntax };
const worker = self as unknown as { onmessage: (event: MessageEvent) => void; postMessage: (message: unknown) => void };
worker.onmessage = (event: MessageEvent<{ id: number; input: TagWorkerInput }>) => {
  const input = event.data.input;
  try { worker.postMessage({ id: event.data.id, result: input.operation === 'labels' ? tagRegexLabels(input.names, input.expression) : searchTags(input.records, input.text, input.syntax) }); }
  catch (error) { worker.postMessage({ id: event.data.id, error: error instanceof Error ? error.message : String(error) }); }
};
