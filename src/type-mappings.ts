import { parseDocument } from 'yaml';
import { templatePath } from './paths';
import { parseNote } from './note';
import { isObject, type LinkedNoteSettings } from './types';

export const TYPE_MAPPINGS_PROPERTY = 'zoterotag-notetype-mappings';

export interface TypeRule { pattern: RegExp; noteType: string; title?: string; }
export interface TypeMapping { pattern: string; type: string; flags?: string; title?: string; }
export interface MappedNote { noteType: string; title?: string; }

/** Read editable mappings without requiring their patterns or target types to be valid yet. */
export function readTypeMappings(text: string): TypeMapping[] {
  if (!text.trim()) return [];
  const fenced = /^\s*```ya?ml\s*\n([\s\S]*?)\n```\s*$/i.exec(text);
  const document = parseDocument(fenced?.[1] ?? text);
  if (document.errors.length) throw new Error(`Invalid tag-to-type YAML: ${document.errors[0]!.message}`);
  const value: unknown = document.toJS({ maxAliasCount: 0, mapAsMap: true });
  return mappingEntries(value);
}

function mappingEntries(value: unknown): TypeMapping[] {
  // Lists express rule order. Continue reading previously saved shorthand mappings.
  const rows: unknown[] | undefined = Array.isArray(value) ? value.map((row: unknown) => row instanceof Map ? Object.fromEntries(row as Map<string, unknown>) : row) : value instanceof Map
    ? [...value as Map<unknown, unknown>].map(([pattern, type]) => ({ pattern, type })) : undefined;
  if (!rows) throw new Error('Enter YAML tag-to-type mappings as a list of pattern, type, and optional title and flags fields.');
  return rows.map((row: unknown, index: number) => {
    const prefix = `Tag-to-type rule ${index + 1}`;
    if (!isObject(row) || typeof row.pattern !== 'string'
      || typeof row.type !== 'string') throw new Error(`${prefix}: pattern and type must be text.`);
    if (Object.keys(row).some(key => !['pattern', 'type', 'title', 'flags'].includes(key))) throw new Error(`${prefix}: use only pattern, type, title, and flags.`);
    if (row.flags !== undefined && typeof row.flags !== 'string') throw new Error(`${prefix}: flags must be text.`);
    if (row.title !== undefined && typeof row.title !== 'string') throw new Error(`${prefix}: title must be text.`);
    return { pattern: row.pattern, type: row.type, ...(row.flags === undefined ? {} : { flags: row.flags }),
      ...(row.title === undefined ? {} : { title: row.title }) };
  });
}

/** Regexes are stateless so repeated annotations resolve consistently. */
export function parseTypeRules(text: string): TypeRule[] {
  return compileTypeRules(readTypeMappings(text));
}

function compileTypeRules(mappings: TypeMapping[]): TypeRule[] {
  return mappings.map((row, index) => {
    const prefix = `Tag-to-type rule ${index + 1}`;
    if (!row.pattern.trim() || !row.type.trim()) throw new Error(`${prefix}: pattern and type must be nonempty text.`);
    if (row.flags !== undefined && !/^[imsu]*$/.test(row.flags)) throw new Error(`${prefix}: supported flags are i, m, s, and u.`);
    try { return { pattern: new RegExp(row.pattern, row.flags), noteType: row.type, ...(row.title?.trim() ? { title: row.title } : {}) }; }
    catch (error) { throw new Error(`${prefix}: invalid regular expression (${String(error)}).`); }
  });
}

/** Resolve type and title from the same first matching rule, using the selected tag name. */
export function resolveMappedNote(rules: TypeRule[], tag: string, availableTypes: string[]): MappedNote | undefined {
  for (const [index, rule] of rules.entries()) {
    const match = rule.pattern.exec(tag);
    if (!match) continue;
    // Native replacement preserves JavaScript capture and lookaround semantics. Remove
    // the unchanged surrounding tag text so only the expanded value remains.
    const suffixLength = tag.length - match.index - match[0].length;
    const expand = (template: string): string => {
      const replaced = tag.replace(rule.pattern, template);
      return replaced.slice(match.index, replaced.length - suffixLength);
    };
    const noteType = expand(rule.noteType);
    if (!availableTypes.includes(noteType)) {
      throw new Error(`Tag-to-type rule ${index + 1}: tag “${tag}” expands type “${rule.noteType}” to unavailable note type “${noteType}”.`);
    }
    return { noteType, ...(rule.title === undefined ? {} : { title: expand(rule.title) }) };
  }
  return undefined;
}

/** Load and check rule syntax independently of the installed plugin and its current types. */
export async function loadTypeRules(settings: LinkedNoteSettings, read: (path: string) => Promise<string>): Promise<TypeRule[]> {
  if (settings.creationMode !== 'typed-note-workflows' || settings.typeSource === 'fixed') return [];
  if (settings.typeSource === 'inline') return parseTypeRules(settings.typeMappings);
  const path = templatePath(settings.typeMappingPath);
  if (!/\.md$/i.test(path)) throw new Error('Choose a Markdown note (.md) in this vault for tag-to-type mappings.');
  const { document } = parseNote(await read(path));
  const properties: unknown = document.toJS({ maxAliasCount: 0, mapAsMap: true });
  if (!(properties instanceof Map) || !properties.has(TYPE_MAPPINGS_PROPERTY)) {
    throw new Error(`Add a ${TYPE_MAPPINGS_PROPERTY} property to the mapping note's YAML frontmatter.`);
  }
  return compileTypeRules(mappingEntries(properties.get(TYPE_MAPPINGS_PROPERTY)));
}
