import { compileQuery, parseQuery, validateQuery, type QueryRecord } from '../../packages/query-filters/src';
import { matchText, parseSearch } from './text-search';
import type { SearchSyntax } from './reference-search';
import type { TagRow } from './tags';

export const TAG_SEARCH_FIELDS = ['name', 'names', 'color', 'library', 'references', 'childNotes', 'attachments', 'annotations', 'group'];

/** Search the displayed virtual row and its original tag names, with deduplicated direct counts. */
export function tagSearchRecords(rows: TagRow[]): QueryRecord[] {
  return rows.map(row => {
    const fields = { name: [row.name], names: row.names, color: [row.color], library: [row.library], group: [row.group],
      references: [String(row.counts.references)], childnotes: [String(row.counts.comments)],
      attachments: [String(row.counts.attachments)], annotations: [String(row.counts.annotations)] };
    return { id: row.id, kind: 'tag', fields, relations: {}, text: Object.values(fields).flat() };
  });
}

export function searchTags(records: QueryRecord[], text: string, syntax: SearchSyntax): string[] {
  if (syntax === 'text') {
    const terms = parseSearch(text);
    return records.filter(record => matchText(Object.fromEntries(Object.entries(record.fields).map(([key, values]) => [key, values.join('\n')])), terms)).map(record => String(record.id));
  }
  const schema = { fields: TAG_SEARCH_FIELDS, exact: ['references', 'childNotes', 'attachments', 'annotations'] };
  const ast = validateQuery(parseQuery(text), schema);
  const evaluate = compileQuery(ast, records, {}, schema);
  return records.filter(record => evaluate(record).matched === true).map(record => String(record.id));
}
