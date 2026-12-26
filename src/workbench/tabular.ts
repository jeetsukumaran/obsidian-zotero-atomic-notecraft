/** Captured workbench values, in view order. Field paths also serve as export headers. */
export interface ExportTable {
  availableFields: string[];
  displayedFields: string[];
  rows: Record<string, string>[];
}

export function renderTabular(rows: Record<string, string>[], fields: string[], format: 'csv' | 'json'): string {
  if (!fields.length) throw new Error('Include at least one field.');
  if (new Set(fields).size !== fields.length) throw new Error('Export fields must be unique.');
  if (format === 'json') return JSON.stringify(rows.map(row => Object.fromEntries(fields.map(field => [field, row[field] ?? '']))), null, 2) + '\n';
  // Quote every value, preserving commas, quotes, Unicode, and embedded newlines.
  const quote = (value: string): string => `"${value.replace(/"/g, '""')}"`;
  return [fields, ...rows.map(row => fields.map(field => row[field] ?? ''))].map(row => row.map(quote).join(',')).join('\r\n') + '\r\n';
}
