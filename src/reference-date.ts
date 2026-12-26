import { scalarText } from './scalar-text';
import { Temporal } from '@js-temporal/polyfill';
import { isObject } from './types';

type DateParts =
  | { kind: 'date'; value: Temporal.PlainDate; year: number; month: number; day: number }
  | { kind: 'yearMonth'; value: Temporal.PlainYearMonth; year: number; month: number; day: null }
  | { kind: 'year'; value: null; year: number; month: null; day: null }
  | { kind: 'text'; value: null; text: string; year: number | null; month: null; day: null };

export type ReferenceDate = DateParts & { raw: string; toString(): string };

/** ZotLit date precision, accepting both database multipart and API ISO dates. */
export function parseReferenceDate(raw: string, parsed = ''): ReferenceDate | null {
  if (!raw) return null;
  const multipart = /^(\d{4})-(0\d|1[0-2])-(0\d|[12]\d|3[01]) ([\s\S]*)$/.exec(raw);
  const parts = multipart ?? /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(parsed || raw);
  const year = parts ? Number(parts[1]) : 0;
  const month = Number(parts?.[2] ?? 0);
  const day = Number(parts?.[3] ?? 0);
  let date: DateParts & { raw: string };
  if (!year) {
    const text = multipart?.[4] ?? raw;
    date = { raw, kind: 'text', value: null, text, year: Number(/\b[12]\d{3}\b/.exec(text)?.[0]) || null, month: null, day: null };
  } else {
    let value: Temporal.PlainDate | Temporal.PlainYearMonth | undefined;
    if (month && day) {
      try { value = Temporal.PlainDate.from({ year, month, day }, { overflow: 'reject' }); }
      catch { /* Retain the valid year/month when the day is invalid. */ }
    }
    if (!value && month) {
      try { value = Temporal.PlainYearMonth.from({ year, month }, { overflow: 'reject' }); }
      catch { /* Retain the year when the month is invalid. */ }
    }
    date = value instanceof Temporal.PlainDate ? { raw, kind: 'date', value, year, month, day }
      : value ? { raw, kind: 'yearMonth', value, year, month, day: null }
      : { raw, kind: 'year', value: null, year, month: null, day: null };
  }
  return Object.defineProperty(date, 'toString', { value() {
    return date.value?.toString() ?? (date.kind === 'text' ? date.text : String(date.year));
  } });
}

/** Calendar dates need conversion before Liquid's strftime filter. Text stays text. */
export function liquidDate(value: unknown): string | Date {
  if (isObject(value) && value.kind === 'text' && typeof value.text === 'string') return value.text;
  if (value instanceof Temporal.PlainDate || value instanceof Temporal.PlainYearMonth ||
      (isObject(value) && ['date', 'yearMonth', 'year'].includes(String(value.kind)) && typeof value.year === 'number')) {
    const date = new Date(0);
    date.setFullYear(Number(value.year), Number(value.month ?? 1) - 1, Number('day' in value ? value.day ?? 1 : 1));
    date.setHours(0, 0, 0, 0);
    return date;
  }
  return value instanceof Date ? value : scalarText(value ?? '');
}
