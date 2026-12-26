import { isObject } from '../types';
import type { HttpOptions, HttpResponse } from '../zotero';
import { ZoteroWriteClient, WRITE_BATCH_SIZE, WriteStoppedError, type WriteProgress } from './write-client';

export interface BatchResult { status: 'changed' | 'unchanged' | 'failed' | 'unknown'; detail: string; }
export interface PreparedBatch {
  url: string;
  options: HttpOptions;
  /** Item POSTs return indexed outcomes; DELETEs and settings writes return 204. */
  keys?: string[];
  rollback?(): Promise<void>;
  complete(response: HttpResponse, results: BatchResult[]): Promise<boolean | void> | boolean | void;
}
export interface WriteBatch {
  label: string;
  prepare(signal?: AbortSignal, progress?: WriteProgress): Promise<PreparedBatch | undefined>;
  failed(error: unknown, uncertain: boolean): Promise<void> | void;
  skipped?(): void;
}

export function itemBatches<T>(items: T[]): T[][] {
  return Array.from({ length: Math.ceil(items.length / WRITE_BATCH_SIZE) }, (_, index) => items.slice(index * WRITE_BATCH_SIZE, (index + 1) * WRITE_BATCH_SIZE));
}

/** All workbench writes share serialization, pacing, retries, and uncertain-result stopping. */
export async function executeWriteBatches(client: ZoteroWriteClient, server: string, batches: WriteBatch[], signal?: AbortSignal, progress?: WriteProgress): Promise<void> {
  await client.exclusive(async () => {
    if (server !== client.server) throw new WriteStoppedError('The reviewed Zotero instance is no longer active.');
    let stopped = false;
    for (const [index, batch] of batches.entries()) {
      if (stopped || signal?.aborted) { batch.skipped?.(); continue; }
      const update: WriteProgress = message => progress?.(`Batch ${index + 1} of ${batches.length} · ${batch.label} · ${message}`);
      for (let attempt = 0; ; attempt++) {
        let sent = false;
        try {
          update('Preparing batch…');
          await client.beginBatch(signal, update);
          const request = await batch.prepare(signal, update);
          if (!request) break;
          client.checkCancelled(signal);
          update('Sending changes to Zotero…');
          sent = true;
          const response = await client.write(request.url, request.options);
          if (response.status === 401 || response.status === 429) {
            sent = false;
            await request.rollback?.();
            if (response.status === 401) {
              client.invalidateAuthorization();
              if (attempt >= 1) throw new WriteStoppedError('Zotero authorization was rejected again (HTTP 401). Refresh and authorize again.');
              update('Zotero authorization expired. Requesting permission again…');
            } else await client.rateLimited(response, attempt, signal, update);
            continue;
          }
          if (response.status !== (request.keys ? 200 : 204)) {
            sent = response.status >= 500 || (response.status >= 200 && response.status < 300);
            throw new WriteStoppedError(sent
              ? `Zotero did not confirm the batch (HTTP ${response.status}). Check in Zotero before retrying.`
              : `Zotero rejected the batch (HTTP ${response.status}). Refresh and review remaining changes.`);
          }
          const results = request.keys ? batchResults(response, request.keys) : [];
          const proceed = await request.complete(response, results);
          stopped = proceed === false || results.some(result => result.status === 'unknown');
          update('Batch complete.');
          break;
        } catch (error) {
          client.invalidateAuthorization();
          stopped = true;
          await batch.failed(error, sent);
          break;
        }
      }
    }
  });
}

/** A missing or contradictory result is unconfirmed, never inferred to be successful. */
export function batchResults(response: HttpResponse, keys: string[]): BatchResult[] {
  let data: unknown;
  try { data = JSON.parse(response.text); } catch { data = undefined; }
  const unknown = { status: 'unknown' as const, detail: 'Zotero returned an incomplete or invalid batch result. Check in Zotero before retrying.' };
  if (!isObject(data) || !isObject(data.successful) || !isObject(data.unchanged) || !isObject(data.failed)) return keys.map(() => unknown);
  const { successful, unchanged, failed } = data;
  return keys.map((key, index) => {
    const i = String(index), success = successful[i], failure = failed[i];
    if ([successful, unchanged, failed].filter(group => Object.hasOwn(group, i)).length !== 1) return unknown;
    if (isObject(success) && success.key === key) return { status: 'changed', detail: 'Item updated.' };
    if (unchanged[i] === key) return { status: 'unchanged', detail: 'Item already matches.' };
    if (isObject(failure) && failure.key === key && typeof failure.code === 'number' && Number.isInteger(failure.code) && typeof failure.message === 'string') {
      return { status: Number(failure.code) >= 500 ? 'unknown' : 'failed', detail: `HTTP ${failure.code}: ${failure.message}` };
    }
    return unknown;
  });
}
