/** Read scalar metadata without displaying accidental "[object Object]" values. */
export function scalarText(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint'
    ? String(value) : '';
}
