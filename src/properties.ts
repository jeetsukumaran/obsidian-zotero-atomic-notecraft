import { Temporal } from '@js-temporal/polyfill';
import { obsidianTagNames } from './obsidian-tags';
import { isObject, propertyName, type Json, type LinkedNoteProperty, type NoteProperty, type PropertyType } from './types';

export const PROPERTY_TYPES: Record<PropertyType, string> = {
  text: 'Text', list: 'List', number: 'Number', checkbox: 'Checkbox', date: 'Date', datetime: 'Date & time', tags: 'Tags',
};

export const PROPERTY_DESCRIPTIONS: Record<PropertyType, string> = {
  text: 'Store text exactly, including numbers, punctuation, and links. Lists and objects become JSON text.',
  list: 'Keep a template list, or enter one item per line. Commas stay within an item. Blank input creates an empty list.',
  number: 'Enter a number or a template that produces one. Blank input leaves an empty value.',
  checkbox: 'Enter true, false, or a template that produces either. Blank input leaves an empty value.',
  date: 'Use YYYY-MM-DD or a template that produces a complete date. Blank input leaves an empty value.',
  datetime: 'Use YYYY-MM-DDTHH:mm, optionally with seconds and a timezone offset. Blank input leaves an empty value.',
  tags: 'Keep a template list, or enter one tag per line. Names are converted to Obsidian tags. Only the tags property uses this type.',
};

export function isListProperty(type: PropertyType): boolean {
  return type === 'list' || type === 'tags';
}

export function validatePropertyUpdate(property: LinkedNoteProperty): void {
  if (property.ifExists !== undefined && !['append', 'overwrite', 'skip'].includes(property.ifExists)) throw new Error('Choose how to update an existing property.');
  if (property.ifExists === 'append' && !isListProperty(property.type)) throw new Error('Add value if not already listed is available only for list properties.');
}

export function validateProperty(property: NoteProperty): void {
  if (!Object.hasOwn(PROPERTY_TYPES, property.type)) throw new Error(`Property “${property.name}”: choose a property type.`);
  if (property.emptyValue !== undefined && !['keep', 'skip'].includes(property.emptyValue)) throw new Error('Choose how to handle an empty property value.');
  if (!property.name.trim() || isPropertyTemplate(property.name)) return;
  validateResolvedProperty(property);
}

export function isPropertyTemplate(name: string): boolean {
  return name.includes('{{') || name.includes('{%');
}

export function validateResolvedProperty(property: NoteProperty): void {
  const name = propertyName(property.name);
  if (!Object.hasOwn(PROPERTY_TYPES, property.type)) throw new Error(`Property “${name}”: choose a property type.`);
  if ((name === 'tags') !== (property.type === 'tags')) throw new Error('The tags property requires the Tags type; other property names cannot use Tags.');
  if (['aliases', 'cssclasses'].includes(name) && property.type !== 'list') throw new Error(`Property “${name}” requires the List type.`);
}

/** Validate the final name before a backlink can write frontmatter. */
export function validateBacklinkProperty(value: string, occupied: string[] = []): string {
  const name = propertyName(value);
  if (name === 'tags') throw new Error('Choose a backlink property other than tags.');
  if (occupied.some(property => property.trim() && !isPropertyTemplate(property) && propertyName(property) === name)) {
    throw new Error(`The backlink property “${name}” is already configured for another property. Choose another property.`);
  }
  return name;
}

/** Check literal settings immediately; validate template output with its actual context at execution. */
export function validateBacklinkPropertyTemplate(template: string, occupied: string[] = []): void {
  if (!template.trim()) return;
  if (!template.includes('{{') && !template.includes('{%')) validateBacklinkProperty(template, occupied);
}

/** Serialize data deliberately; never interpret text as YAML or infer its type. */
export function propertyText(value: unknown): string {
  if (value == null) return '';
  if (Array.isArray(value)) return JSON.stringify(value);
  if (isObject(value) && (typeof value.toString !== 'function' || value.toString === Object.prototype.toString)) return JSON.stringify(value);
  // eslint-disable-next-line @typescript-eslint/no-base-to-string -- Plain objects were serialized above; retain custom toString implementations (e.g. dates).
  return String(value);
}

/** Shared list conversion for note properties and workbench columns. */
export function listItems(value: unknown): Json[] {
  const items: unknown[] = value == null || value === '' ? [] : Array.isArray(value) ? value
    : typeof value === 'string' ? value.split(/\r\n?|\n/).filter(item => item.trim() !== '') : [value];
  if (items.some(item => item !== null && !['string', 'number', 'boolean'].includes(typeof item)
    || (typeof item === 'number' && !Number.isFinite(item)))) {
    throw new Error('List items must be text, numbers, booleans, or empty values. Select a .list field, map the required field, or use the json filter for nested data.');
  }
  return [...items] as Json[];
}

/** The same conversion applies to annotation properties and linked-note properties. */
export function propertyValue(property: NoteProperty, value: unknown): Json {
  validateResolvedProperty(property);
  try {
    if (property.type === 'text') return propertyText(value);
    if (isListProperty(property.type)) {
      const items = listItems(value);
      return property.type === 'tags' ? obsidianTagNames(items.filter(item => item != null).map(String)) : items;
    }
    if (value == null || (typeof value === 'string' && !value.trim())) return null;
    if (property.type === 'number') {
      if (typeof value === 'number' && Number.isFinite(value)) return value;
      if (typeof value === 'string' && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim()) && Number.isFinite(Number(value))) return Number(value);
      throw new Error('Enter a finite number or a template that produces one.');
    }
    if (property.type === 'checkbox') {
      if (typeof value === 'boolean') return value;
      if (typeof value === 'string' && ['true', 'false'].includes(value.trim())) return value.trim() === 'true';
      throw new Error('Enter true or false, or a template that produces either.');
    }
    const text = propertyText(value).trim();
    if (property.type === 'date') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) throw new Error('Use a complete date in YYYY-MM-DD format.');
      return Temporal.PlainDate.from(text, { overflow: 'reject' }).toString();
    }
    const normalized = text.replace(/^(\d{4}-\d{2}-\d{2}) /, '$1T');
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})?$/.test(normalized)) {
      throw new Error('Use YYYY-MM-DDTHH:mm, optionally with seconds and a timezone offset.');
    }
    if (/(?:Z|[+-]\d{2}:\d{2})$/.test(normalized)) Temporal.Instant.from(normalized);
    else Temporal.PlainDateTime.from(normalized, { overflow: 'reject' });
    return normalized;
  } catch (error) {
    throw new Error(`Property “${property.name}” (${PROPERTY_TYPES[property.type]}): ${error instanceof Error ? error.message : String(error)}`);
  }
}
