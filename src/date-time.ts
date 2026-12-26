import { scalarText } from './scalar-text';
import type { Fields } from './types';

/** Zone-free Zotero database timestamps represent UTC. */
export function zoteroTimestamp(value: unknown): number {
  const text = scalarText(value ?? '').trim().replace(' ', 'T');
  return Date.parse(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(text) ? `${text}Z` : text);
}

/** Display an instant in the device's local timezone with second precision. */
export function localDateTime(value: string | Date): string {
  if (typeof value === 'string' && !/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(value)) return value;
  const date = value instanceof Date ? value : new Date(zoteroTimestamp(value));
  if (!Number.isFinite(date.getTime())) return String(value);
  const pad = (part: number): string => String(part).padStart(2, '0');
  return `${String(date.getFullYear()).padStart(4, '0')}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/** Normalize display fields once; source records retain their original timestamps. */
export function localDateFields(data: Fields): Fields {
  const result = { ...data };
  for (const field of ['dateAdded', 'dateModified', 'accessDate']) {
    if (typeof data[field] === 'string') result[field] = localDateTime(data[field]);
  }
  return result;
}
