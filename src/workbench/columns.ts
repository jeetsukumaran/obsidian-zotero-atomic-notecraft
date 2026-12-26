import type { Templates } from '../templates';
import type { AnnotationContent } from '../annotation-content';
import type { ColumnContent, ColumnHeaderDisplay, ColumnWidthPreference, Settings, WorkbenchColumn } from '../types';

export const COLUMN_CONTENT: Record<ColumnContent, string> = { text: 'Text', number: 'Number', color: 'Color', list: 'List', image: 'Annotation image', 'highlight-or-image': 'Highlight or image', 'text-or-image': 'Text or image', 'has-image': 'Has image' };
export const REFERENCE_COLUMN_CONTENT = { text: COLUMN_CONTENT.text, number: COLUMN_CONTENT.number, color: COLUMN_CONTENT.color, list: COLUMN_CONTENT.list };
export const DEFAULT_IMAGE_SIZE = 96;
export const COLUMN_HEADER_DISPLAY: Record<ColumnHeaderDisplay, string> = { text: 'Text only', icon: 'Icon only', both: 'Icon and text' };

export type ColumnValue = string | string[] | AnnotationContent;

/** Search, field filters, and tabular exports use readable text for every column. */
export function columnText(value: ColumnValue): string {
  return Array.isArray(value) ? value.join('\n') : typeof value === 'string' ? value : value.string;
}

export async function renderTemplateColumn(field: WorkbenchColumn, context: object, settings: Settings, templates: Templates): Promise<ColumnValue> {
  try {
    return field.content === 'list' ? await templates.renderList(field.template, context, settings)
      : field.content === 'text-or-image' ? await templates.renderContent(field.template, context, settings)
      : await templates.renderText(field.template, context, settings);
  } catch (error) {
    throw new Error(`Column “${field.name}”: ${error instanceof Error ? error.message : String(error)}`);
  }
}

export function displaysImages(content: ColumnContent | undefined): boolean {
  return content === 'image' || content === 'highlight-or-image' || content === 'text-or-image';
}

/** Starting widths, independent of a column's name, template, or position. */
export const COLUMN_WIDTH_PREFERENCES: Record<ColumnWidthPreference, { label: string; width: number | 'timestamp' }> = {
  default: { label: 'Default', width: 240 },
  compact: { label: 'Compact', width: 64 },
  short: { label: 'Short', width: 'timestamp' },
  long: { label: 'Long', width: 360 },
  'extra-long': { label: 'Extra long', width: 540 },
};
