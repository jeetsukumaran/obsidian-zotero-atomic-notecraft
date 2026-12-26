import { expect } from 'vitest';
import type { ZoteroRecord } from '../src/types';
import type { HttpOptions, HttpRequest } from '../src/zotero';
import { ZoteroWriteClient } from '../src/workbench/write-client';

export interface WriteCall { url: string; options?: HttpOptions; at: number; }
export const isWriteCall = (call: WriteCall): boolean => ['POST', 'DELETE'].includes(call.options?.method ?? '') && !call.url.endsWith('/authorize');

/** Models the local API's per-request grants, version domains and indexed batch results. */
export function writeAPI(records: ZoteroRecord[], server = 'test-instance', remember = true) {
  const calls: WriteCall[] = [], authorizations: number[] = [];
  const versions = new Map<string, number>();
  let grant = false, failure: 'none' | 'rejected' | 'unknown' = 'none';
  const prefix = (record: ZoteroRecord) => `/api/${record.library?.type === 'group' ? 'groups' : 'users'}/${record.library?.id ?? 0}/items`;
  for (const record of records) versions.set(prefix(record), Math.max(versions.get(prefix(record)) ?? 0, record.version));
  const request: HttpRequest = async (url, options) => {
    calls.push({ url, options, at: Date.now() });
    const parsed = new URL(url), path = parsed.pathname;
    const response = (status: number, data: unknown, extra: Record<string, string> = {}) => ({ status, text: JSON.stringify(data), headers: { 'Zotero-Server-ID': server, ...extra } });
    if (path.endsWith('/api/')) return response(200, {});
    if (path.endsWith('/authorize')) {
      authorizations.push(Date.now()); grant = true;
      return response(200, { key: 'A'.repeat(32), remember });
    }
    const library = records.filter(record => prefix(record) === path);
    if (options?.method === 'POST' || options?.method === 'DELETE') {
      expect(options.headers).toMatchObject({ 'Zotero-API-Key': 'A'.repeat(32), 'Zotero-Server-ID': server });
      if (!grant) return response(401, {});
      if (!remember) grant = false;
      if (failure === 'unknown') throw new Error('Connection lost');
      if (failure === 'rejected') return response(412, {});
      if (options.method === 'DELETE') {
        if (Number(options.headers?.['If-Unmodified-Since-Version']) !== versions.get(path)) return response(412, {});
        const keys = parsed.searchParams.get('itemKey')!.split(','); expect(keys.length).toBeLessThanOrEqual(50);
        for (const record of library.filter(record => keys.includes(record.key))) records.splice(records.indexOf(record), 1);
        versions.set(path, (versions.get(path) ?? 0) + 1); return response(204, {});
      }
      const body = JSON.parse(options.body!); expect(Array.isArray(body)).toBe(true); expect(body.length).toBeLessThanOrEqual(50);
      const result: { successful: Record<string, unknown>; success: Record<string, string>; unchanged: Record<string, string>; failed: Record<string, unknown> } = { successful: {}, success: {}, unchanged: {}, failed: {} };
      for (const [i, entry] of body.entries()) {
        const { key, version, ...patch } = entry, record = library.find(record => record.key === key);
        if (!record || record.version !== version) { result.failed[i] = { key, code: record ? 412 : 404, message: 'Item changed' }; continue; }
        const next = (versions.get(path) ?? record.version) + 1;
        Object.assign(record.data, patch); record.version = next; versions.set(path, next);
        result.successful[i] = structuredClone(record); result.success[i] = key;
      }
      return response(200, result, { 'Last-Modified-Version': String(versions.get(path)) });
    }
    if (path.endsWith('/settings/tagColors')) return { status: 404, text: 'No endpoint found', headers: {} };
    if (path.endsWith('/tags')) {
      const names = [...new Set(records.filter(record => prefix(record) === path.replace(/\/tags$/, '/items')).flatMap(record =>
        (record.data.tags as { tag: string }[] ?? []).map(tag => tag.tag)))];
      return response(200, names.map(tag => ({ tag })), { 'Total-Results': String(names.length) });
    }
    if (path.endsWith('/items')) {
      const headers = { 'Last-Modified-Version': String(versions.get(path) ?? 1) };
      if (parsed.searchParams.get('format') === 'versions') return response(200, {}, headers);
      const keys = parsed.searchParams.get('itemKey')?.split(',');
      const tag = parsed.searchParams.get('tag')?.replace(/^\\-/, '-');
      const matches = library.filter(record => (!record.data.deleted || parsed.searchParams.get('includeTrashed') === '1') && (!keys || keys.includes(record.key))
        && (!tag || (record.data.tags as { tag: string }[] ?? []).some(value => value.tag === tag)));
      const result = response(200, matches, { ...headers, 'Total-Results': String(matches.length) });
      if (parsed.searchParams.get('format') === 'keys') result.text = matches.map(record => record.key).join('\n');
      return result;
    }
    const record = records.find(record => path === `${prefix(record)}/${record.key}`);
    return response(record ? 200 : 404, record ?? {});
  };
  return { records, calls, authorizations, request, versions,
    client: new ZoteroWriteClient('http://127.0.0.1:23119', request, () => 0),
    changeServer: () => { server = 'instance-B'; }, fail: (value: typeof failure = 'unknown') => { failure = value; } };
}
