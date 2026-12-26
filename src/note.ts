import { Document, isMap, parseDocument } from 'yaml';
import { propertyValue } from './properties';
import { propertyName, type Json, type LinkedNoteProperty } from './types';

export function parseNote(text: string) {
  const match = /^(?:\uFEFF)?---\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)(?:\r?\n|$)/.exec(text);
  if (!match && /^(?:\uFEFF)?---(?:\r?\n|$)/.test(text)) throw new Error('The note has unclosed YAML frontmatter.');
  const document = match ? parseDocument(match[1]!) : new Document({});
  if (document.errors.length) throw new Error(`Invalid note frontmatter: ${document.errors[0]!.message}`);
  if (document.contents !== null && !isMap(document.contents)) throw new Error('Note frontmatter must be a property map.');
  return { document, body: match ? text.slice(match[0].length) : text, hasFrontmatter: !!match };
}

function noteParts(text: string) {
  const parts = parseNote(text);
  const properties = (parts.document.toJS({ maxAliasCount: 50 }) ?? {}) as Record<string, Json>;
  return { ...parts, properties };
}

export function renderNote(existing: string | undefined, note: { body: string; properties: Record<string, Json> }, preserveUnmanagedFields = false): string {
  const properties = new Document(note.properties);
  if (preserveUnmanagedFields && existing) {
    for (const [key, value] of Object.entries(noteParts(existing).properties)) if (!Object.hasOwn(note.properties, key)) properties.set(key, value);
  }
  return `---\n${properties.toString({ lineWidth: 0 })}---\n\n${note.body.trim()}\n`;
}

export interface Backlink { property: string; link: string; }

export function appendBacklinks(previous: unknown, incoming: string[], property: string): string[] {
  const links = previous == null ? [] : Array.isArray(previous) ? previous : [previous];
  if (links.some(value => typeof value !== 'string')) throw new Error(`Backlink property “${property}” must contain a string or a list of strings.`);
  return [...new Set([...links as string[], ...incoming])];
}

/** Apply the same property policies to previews and the host's current frontmatter. */
export function updateProperties(properties: Record<string, unknown>, values: Record<string, Json>, backlink?: Backlink, rules: LinkedNoteProperty[] = []): boolean {
  const updates = Object.assign(Object.create(null) as Record<string, Json>, values);
  for (const rule of rules) {
    const key = propertyName(rule.name);
    if (!Object.hasOwn(updates, key)) continue;
    if (rule.ifExists === 'skip' && Object.hasOwn(properties, key)) { delete updates[key]; continue; }
    let value = updates[key]!;
    if (rule.ifExists === 'append') {
      const incoming = value as Json[];
      const previous = Object.hasOwn(properties, key) ? properties[key] : undefined;
      const retained: unknown[] = previous == null ? [] : Array.isArray(previous) ? previous : [previous];
      const items = propertyValue(rule, [...retained, ...incoming]) as Json[];
      value = [...new Map(items.map(item => [JSON.stringify(item), item])).values()];
    }
    updates[key] = value;
  }
  if (backlink) {
    const previous = Object.hasOwn(properties, backlink.property) ? properties[backlink.property] : undefined;
    updates[backlink.property] = appendBacklinks(previous, [backlink.link], backlink.property);
  }
  let changed = false;
  for (const [key, value] of Object.entries(updates)) {
    const name = propertyName(key);
    if (Object.hasOwn(properties, name) && JSON.stringify(properties[name]) === JSON.stringify(value)) continue;
    // Property names such as __proto__ are literal YAML keys, never prototype setters.
    Object.defineProperty(properties, name, { value, writable: true, enumerable: true, configurable: true });
    changed = true;
  }
  return changed;
}

/** Prepare new notes and validate previews; existing-note commits use processFrontMatter. */
export function updateNoteProperties(text: string, values: Record<string, Json>, backlink?: Backlink, rules: LinkedNoteProperty[] = []): string {
  const { properties, body, hasFrontmatter } = noteParts(text);
  if (!updateProperties(properties, values, backlink, rules)) return text;
  return `---\n${new Document(properties).toString({ lineWidth: 0 })}---\n${hasFrontmatter ? body : `\n${body}`}`;
}
