import type { WorkbenchIndexes } from './indexes';
import { setTimeout as delay } from 'node:timers/promises';
import { localDateFields } from '../date-time';
import { referenceOwners } from '../reference-records';
import { isObject, libraryKey, stringValue, type AttachmentContext, type Catalog, type CommentContext, type Fields, type ItemContext, type ItemFields, type NoteLinkContext, type Settings } from '../types';
import type { Templates } from '../templates';
import { columnText, renderTemplateColumn } from './columns';
import { WORKBENCH_PREFIXES, workbenchConfiguration } from './configuration';
import { flattenFields, type WorkbenchRow } from './model';
import { projectReferences } from './reference-search';

export function contextID(context: NoteLinkContext): string {
  return 'stableID' in context.zt ? context.zt.stableID : libraryKey({ type: context.zt.libraryType, id: context.zt.libraryID }, context.zt.referenceKey);
}

/** Project real items only. Ownership, deletion, and library boundaries have one authority. */
export function projectItemContexts(catalog: Catalog, settings: Settings, onlyIDs?: ReadonlySet<string>, index?: WorkbenchIndexes): { comments: CommentContext[]; attachments: AttachmentContext[] } {
  const owners = index?.owners ?? referenceOwners(catalog.items);
  const references = index?.references ?? new Map(catalog.references.map(context => [contextID(context), context]));
  const comments: CommentContext[] = [], attachments: AttachmentContext[] = [];
  const records = onlyIDs && index ? [...onlyIDs].flatMap(id => index.items.get(id) ?? []) : catalog.items;
  for (const record of records) {
    if (onlyIDs && !onlyIDs.has(libraryKey(record.library, record.key))) continue;
    if (!['note', 'attachment'].includes(stringValue(record.data.itemType)) || record.data.linkMode === 'embedded_image') continue;
    const id = libraryKey(record.library, record.key), owner = owners.get(id), reference = references.get(owner ?? '');
    if (!reference || record.data.itemType === 'note' && owner === id) continue;
    const tags = (Array.isArray(record.data.tags) ? record.data.tags.filter(isObject) : []) as Fields[];
    const combined = [...tags, ...(reference.reference.tags?.raw ?? [])].filter((tag, index, all) => all.findIndex(other => other.tag === tag.tag) === index);
    const names = (raw: Fields[]) => ({ raw, list: raw.map(tag => stringValue(tag.tag)), string: raw.map(tag => stringValue(tag.tag)).join(', ') });
    const fields: ItemFields = { ...localDateFields(record.data), key: record.key, version: record.version,
      tags: names(tags), tagsCombined: names(combined) };
    const uriLibrary = reference.zt.libraryType === 'group' ? `groups/${reference.zt.libraryID}` : 'library';
    const zt = { ...reference.zt, stableID: id, itemKey: record.key, itemURI: `zotero://select/${uriLibrary}/items/${record.key}` };
    const common = { ...reference, zt };
    if (record.data.itemType === 'note') comments.push({ ...common,
      comment: { ...fields, note: stringValue(record.data.note), title: '' }, raw: { ...reference.raw, comment: record } });
    else attachments.push({ ...common, attachment: fields,
      zt: { ...zt, attachmentKey: record.key, attachmentURI: `zotero://open/${uriLibrary}/items/${record.key}` }, raw: { ...reference.raw, attachment: record } });
  }
  return { comments, attachments };
}

export async function projectItemCatalog(catalog: Catalog, kind: 'comments' | 'attachments', settings: Settings, templates: Templates, searchReferences = projectReferences(catalog), onlyIDs?: ReadonlySet<string>, index?: WorkbenchIndexes): Promise<WorkbenchRow[]> {
  const contexts = projectItemContexts(catalog, settings, onlyIDs, index);
  const items: ItemContext[] = contexts[kind];
  if (kind === 'comments') {
    for (const context of contexts.comments) context.comment.title = await templates.renderTextTemplate('commentTitle', settings, context);
    catalog.comments = contexts.comments;
  } else catalog.attachments = contexts.attachments;
  const configuration = workbenchConfiguration(settings, kind), prefix = WORKBENCH_PREFIXES[kind];
  for (const fields of [configuration.columns, configuration.fields]) {
    const names = fields.map(field => field.name.trim().toLowerCase());
    if (names.some(name => !name) || new Set(names).size !== names.length) throw new Error(`${kind} workbench field names must be nonempty and unique.`);
  }
  const searchable = new Map(searchReferences.map(reference => [reference.id, reference]));
  const rows: WorkbenchRow[] = [];
  for (const context of items) {
    const record = 'comment' in context ? context.raw.comment : context.raw.attachment;
    const reference = searchable.get(libraryKey(record.library, context.zt.referenceKey));
    if (!reference) throw new Error(`Reference for ${context.zt.stableID} is unavailable. Refresh the catalog.`);
    const columns = await Promise.all(configuration.columns.map(field => renderTemplateColumn(field, context, settings, templates)));
    const hidden = await Promise.all(configuration.fields.map(field => templates.renderText(field.template, context, settings)));
    const fields = flattenFields({ ...('comment' in context ? { comment: context.comment } : { attachment: context.attachment }), reference: context.reference, zt: context.zt });
    configuration.columns.forEach((field, i) => { fields[`column.${field.name}`] = columnText(columns[i]!); });
    configuration.fields.forEach((field, i) => { fields[`search.${field.name}`] = hidden[i]!; });
    const own = 'comment' in context ? { 'Child note': context.comment.note.replace(/<[^>]*>/g, ' ') }
      : Object.fromEntries<string>(['title', 'filename', 'contentType', 'url', 'note'].map(field => [`Attachment ${field}`, stringValue(record.data[field]).replace(/<[^>]*>/g, ' ')]));
    const customSearch = Object.fromEntries<string>([
      ...(settings[`${prefix}SearchColumns`] ? configuration.columns.map((field, i) => [`Column ${field.name}`, columnText(columns[i]!)] as const) : []),
      ...configuration.fields.map((field, i) => [`Custom ${field.name}`, hidden[i]!] as const),
    ]);
    if (settings[`${prefix}SearchReference`]) for (const key of Object.keys(fields).filter(key => key.startsWith('reference.'))) Object.defineProperty(customSearch, key, Object.getOwnPropertyDescriptor(fields, key)!);
    rows.push({ id: context.zt.stableID, dateAdded: stringValue(record.data.dateAdded), dateModified: stringValue(record.data.dateModified),
      library: reference.library, group: reference.id, groupLabel: stringValue(context.reference.title) || context.zt.referenceKey,
      columns, fields, reference, collections: reference.collections, itemSearch: own, customSearch,
      citationSource: context.raw.reference, searchCitationFields: settings[`${prefix}SearchReference`] });
    if (rows.length % 100 === 0) await delay(0);
  }
  return rows;
}
