import { scalarText } from '../scalar-text';
import { ANNOTATION_COLORS } from '../annotation-colors';
import { canonical, dateFields, fieldNames, type QueryRecord } from '../../packages/query-filters/src';
import { referenceOwners } from '../reference-records';
import { isObject, libraryKey, stringValue, type Catalog } from '../types';

export interface QueryGraph { nodes: QueryRecord[]; fields: string[]; }
const relations = ['creator', 'tag', 'collection', 'note', 'comment', 'attachment', 'annotation', 'parent', 'reference', 'related'];
const roles = ['author', 'editor', 'translator', 'contributor', 'bookAuthor', 'seriesEditor', 'reviewedAuthor', 'interviewee', 'interviewer', 'director', 'producer', 'artist', 'performer'];

/** Field help must not allocate a search graph when opening a workbench. */
export function queryGraphFields(catalog: Pick<Catalog, 'items' | 'queryFields' | 'queryFieldsByType' | 'queryFieldMappings'>): string[] {
  const fields = new Set(fieldNames(catalog.queryFields ?? [], roles));
  for (const names of Object.values(catalog.queryFieldsByType ?? {})) for (const name of names) fields.add(canonical(name));
  for (const mappings of Object.values(catalog.queryFieldMappings ?? {})) for (const name of Object.values(mappings)) fields.add(canonical(name));
  for (const item of catalog.items) {
    for (const name of Object.keys(item.data)) fields.add(canonical(name));
    for (const creator of Array.isArray(item.data.creators) ? item.data.creators : []) {
      if (isObject(creator) && typeof creator.creatorType === 'string') fields.add(canonical(creator.creatorType));
    }
  }
  return [...fields];
}

/** Build from native records; the host supplies HTML-to-text conversion. */
export function projectQueryGraph(catalog: Pick<Catalog, 'items' | 'collections' | 'queryFields' | 'queryFieldsByType' | 'queryFieldMappings'>, plainText: (html: string) => string): QueryGraph {
  const owners = referenceOwners(catalog.items);
  const nodes: QueryRecord[] = [];
  const byID = new Map<string, QueryRecord>();
  const available = new Set<string>(fieldNames(catalog.queryFields ?? [], roles));
  const add = (node: QueryRecord, name: string, value: unknown): void => {
    const field = canonical(name); available.add(field); node.fields[field] = [scalarText(value ?? '')];
    if (dateFields.has(field) && !['dateadded', 'datemodified', 'accessdate'].includes(field)) node.dates![field] = [/^(\d{4}-\d{2}-\d{2})(?: |$)/.exec(scalarText(value ?? ''))?.[1] ?? scalarText(value ?? '')];
  };
  const link = (node: QueryRecord, field: string, id: string | number): void => { (node.relations[canonical(field)] ??= []).push(id); };
  const synthetic = (node: QueryRecord, relation: string, text: string, fields: Record<string, string[]> = {}): QueryRecord => {
    const child: QueryRecord = { id: `${node.id}/${relation}/${nodes.length}`, kind: relation, fields: { name: [text], text: [text], ...fields }, relations: {}, text: [text] };
    nodes.push(child); link(node, relation, child.id); return child;
  };
  const collectionMap = new Map(catalog.collections.map(item => [libraryKey(item.library, item.key), item]));
  for (const item of catalog.items) {
    const id = libraryKey(item.library, item.key);
    if (!owners.has(id) || item.data.linkMode === 'embedded_image') continue;
    const type = stringValue(item.data.itemType);
    const node: QueryRecord = { id, kind: ['annotation', 'attachment', 'note'].includes(type) ? type : 'record', isReference: owners.get(id) === id,
      fields: {}, dates: {}, relations: Object.fromEntries([...relations.filter(name => type !== 'annotation' || name !== 'comment'), ...roles.map(canonical)].map(name => [name, []])), text: [] };
    nodes.push(node); byID.set(id, node);
    for (const field of catalog.queryFieldsByType?.[type] ?? []) add(node, field, '');
    for (const [field, value] of Object.entries(item.data)) if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') add(node, field, value);
    for (const [specific, base] of Object.entries(catalog.queryFieldMappings?.[type] ?? {})) add(node, base, item.data[specific] ?? '');
    add(node, 'key', item.key); add(node, 'library', item.library?.name ?? libraryKey(item.library, ''));
    add(node, 'citationKey', item.citationKey || item.data.citationKey || /^Citation Key:\s*(.+)$/im.exec(stringValue(item.data.extra))?.[1]?.trim() || '');
    const rawDate = stringValue(item.meta?.parsedDate) || node.dates!.date?.[0] || node.fields.date?.[0] || '';
    node.dates!.date = [/^\d{4}-\d{2}-\d{2}/.exec(rawDate)?.[0] || /^\d{4}(?:-\d{2})?/.exec(rawDate)?.[0] || ''];
    add(node, 'year', /^\d{4}/.exec(rawDate)?.[0] || '');
    if (type === 'journalArticle') add(node, 'journal', item.data.publicationTitle);
    // Annotation bare text uses its own highlight, comment, and tags.
    if (type === 'annotation') {
      for (const [short, full] of Object.entries({ text: 'annotationText', comment: 'annotationComment', color: 'annotationColor', page: 'annotationPageLabel' })) add(node, short, item.data[full]);
      const color = ANNOTATION_COLORS[stringValue(item.data.annotationColor)]?.toLowerCase(); if (color) node.fields.color!.push(color);
      node.textFields = { text: node.fields.text!, comment: node.fields.comment! }; node.text = Object.values(node.textFields).flat();
      link(node, 'annotation', id);
    } else {
      node.textFields = Object.fromEntries(Object.entries(node.fields).filter(([name]) => !['content', 'note', 'annotationposition'].includes(name)));
      node.text = Object.values(node.textFields).flat();
    }
    for (const person of Array.isArray(item.data.creators) ? item.data.creators : []) {
      if (!isObject(person)) continue;
      const name = stringValue(person.name) || [person.firstName, person.lastName].filter(Boolean).map(scalarText).join(' ');
      const child = synthetic(node, 'creator', name, { firstname: [stringValue(person.firstName)], lastname: [stringValue(person.lastName)], role: [stringValue(person.creatorType)] });
      const role = canonical(stringValue(person.creatorType)); if (role && role !== 'creator') { link(node, role, child.id); available.add(role); }
      (node.textFields.creator ??= []).push(name);
    }
    for (const tag of Array.isArray(item.data.tags) ? item.data.tags : []) {
      if (!isObject(tag)) continue;
      const text = stringValue(tag.tag); synthetic(node, 'tag', text, { tag: [text] });
      (node.textFields.tag ??= []).push(text);
    }
    for (const key of Array.isArray(item.data.collections) ? item.data.collections : []) {
      const collection = collectionMap.get(libraryKey(item.library, scalarText(key))); if (!collection) continue;
      const parts: string[] = []; let current = collection; const visited = new Set<string>();
      while (current && !visited.has(current.key)) {
        visited.add(current.key); parts.unshift(stringValue(current.data.name));
        const parent = collectionMap.get(libraryKey(current.library, stringValue(current.data.parentCollection)));
        if (!parent) break; current = parent;
      }
      const path = parts.join('/'); synthetic(node, 'collection', stringValue(collection.data.name), { key: [collection.key], collectionpath: [path] });
      (node.fields.collectionpath ??= []).push(path);
    }
    if (type === 'note' || type === 'attachment') {
      const text = plainText(stringValue(item.data.note));
      if (type === 'note') { add(node, 'text', text); add(node, 'note', text); node.textFields = { note: [text], tag: node.textFields.tag ?? [] }; link(node, 'note', id); link(node, 'comment', id); }
      else if (text) { synthetic(node, 'note', text); node.textFields.note = [text]; }
    }
    if (type === 'attachment') { link(node, 'attachment', id); node.fields.content = []; node.unavailable = ['content', 'indexed', 'indexstate']; }
  }
  for (const item of catalog.items) {
    const id = libraryKey(item.library, item.key), node = byID.get(id); if (!node) continue;
    const parent = byID.get(libraryKey(item.library, stringValue(item.data.parentItem)));
    if (parent) { link(node, 'parent', parent.id); link(parent, node.kind, id); }
    const reference = byID.get(owners.get(id)!); if (!reference) continue;
    link(node, 'reference', reference.id);
    if (node.id !== reference.id && parent?.id !== reference.id && ['annotation', 'note'].includes(node.kind)) link(reference, node.kind, id);
    if (node.kind === 'note' && node.id !== reference.id) { link(reference, 'comment', id); (reference.textFields!.note ??= []).push(...(node.fields.text ?? [])); }
    if (node.kind === 'attachment' && node.id !== reference.id) {
      reference.unavailable = ['content'];
      for (const noteID of node.relations.note ?? []) link(reference, 'note', noteID);
      (reference.textFields!.note ??= []).push(...(node.textFields?.note ?? []));
    }
    const related = isObject(item.data.relations) ? item.data.relations['dc:relation'] : undefined;
    for (const uri of Array.isArray(related) ? related : related ? [related] : []) {
      const key = /\/items\/([A-Z0-9]{8})$/.exec(scalarText(uri))?.[1];
      const target = key && byID.get(libraryKey(item.library, key)); if (target) link(node, 'related', target.id);
    }
  }
  return { nodes, fields: [...available] };
}
