import { scalarText } from './scalar-text';
import { parseTagColors } from './tag-colors';
import { readFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import type { DatabaseSync, SQLOutputValue } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { buildCatalog } from './catalog';
import { openSnapshot } from './database-snapshot';
import { stringValue, type Catalog, type DatabaseReadMode, type Fields, type LibraryChoice, type Settings, type ZoteroRecord, type ZoteroSource, type QueryContent } from './types';
import type { ZoteroLocation } from './zotero-profile';

type Row = Record<string, SQLOutputValue>;
const ANNOTATION_TYPES: Record<number, string> = { 1: 'highlight', 2: 'note', 3: 'image', 4: 'ink', 5: 'underline', 6: 'text' };
const LINK_MODES: Record<number, string> = { 0: 'imported_file', 1: 'imported_url', 2: 'linked_file', 3: 'linked_url', 4: 'embedded_image' };

function number(row: Row, field: string): number {
  const value = row[field];
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) throw new Error(`Invalid Zotero database value for ${field}.`);
  return value;
}

function isoDate(value: SQLOutputValue | undefined): string {
  return String(value ?? '').replace(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})$/, '$1T$2Z');
}

export interface DatabaseRecords {
  items: ZoteroRecord[];
  collections: ZoteroRecord[];
  libraries: LibraryChoice[];
  tagLibraries: import('./types').TagLibrary[];
}

/** Follow Zotero.Item.toJSON(): source fields only, with type-specific members. */
export function readDatabaseRecords(db: DatabaseSync, scope: string): DatabaseRecords {
  const query = (sql: string): Row[] => db.prepare(sql).all();
  const hasTable = (name: string) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type IN ('table', 'view') AND name = ?").get(name);
  for (const table of ['items', 'itemAnnotations', 'itemAttachments', 'libraries', 'fieldsCombined', 'itemTypesCombined', 'itemTypeCreatorTypes']) {
    if (!hasTable(table)) throw new Error(`Unsupported Zotero database: missing ${table}. Select a Zotero 7 or later data directory.`);
  }
  const account = new Map(query("SELECT key, value FROM settings WHERE setting = 'account'").map(row => [String(row.key), row.value]));
  const userID = Number(account.get('userID')) || 0;
  const localUserKey = String(account.get('localUserKey') ?? '');
  const libraries = new Map<number, NonNullable<ZoteroRecord['library']>>();
  const identities = new Map<number, string>();
  const choices: LibraryChoice[] = [];
  for (const row of query('SELECT l.*, g.groupID, g.name FROM libraries l LEFT JOIN groups g USING (libraryID) WHERE l.type IN (\'user\', \'group\')')) {
    const type = row.type === 'group' ? 'group' : 'user';
    const id = type === 'group' ? number(row, 'groupID') : userID;
    const value = type === 'group' ? `group-${id}` : 'user';
    const name = type === 'group' ? String(row.name || `Group ${id}`) : 'My library';
    choices.push({ value, name });
    if (scope !== 'all' && scope !== value) continue;
    const localID = number(row, 'libraryID');
    libraries.set(localID, { type, id, name });
    identities.set(localID, type === 'user' && !userID && localUserKey ? `user-local-${localUserKey}` : `${type}-${id}`);
  }
  if (scope !== 'all' && !choices.some(choice => choice.value === scope)) throw new Error('The selected Zotero library is unavailable. Refresh the connection and choose a library.');
  const items = new Map<number, ZoteroRecord>();
  const primaryRoles = new Map(query('SELECT it.itemTypeID, ct.creatorType FROM itemTypeCreatorTypes it JOIN creatorTypes ct USING (creatorTypeID) WHERE it.primaryField = 1')
    .map(row => [number(row, 'itemTypeID'), String(row.creatorType)]));
  for (const row of query('SELECT i.*, t.typeName, d.itemID AS deletedID FROM items i JOIN itemTypesCombined t USING (itemTypeID) LEFT JOIN deletedItems d USING (itemID)')) {
    const library = libraries.get(number(row, 'libraryID'));
    if (!library) continue;
    const itemID = number(row, 'itemID');
    const key = String(row.key);
    if (!/^[A-Z0-9]{8}$/.test(key)) throw new Error('Zotero database contains an invalid item key.');
    const version = number(row, 'version');
    const itemType = String(row.typeName);
    const data: Fields = { key, version, itemType, tags: [], relations: {} };
    if (row.dateAdded) data.dateAdded = isoDate(row.dateAdded);
    if (row.dateModified) data.dateModified = isoDate(row.dateModified);
    if (row.deletedID !== null) data.deleted = true;
    if (!['annotation', 'attachment', 'note'].includes(itemType)) data.creators = [];
    items.set(itemID, { key, version, library, data, primaryCreatorType: primaryRoles.get(number(row, 'itemTypeID')) ?? null,
      local: { itemID, libraryID: number(row, 'libraryID'), libraryIdentity: identities.get(number(row, 'libraryID'))! } });
  }
  for (const row of query('SELECT d.itemID, f.fieldName, v.value FROM itemData d JOIN fieldsCombined f USING (fieldID) JOIN itemDataValues v USING (valueID)')) {
    const item = items.get(number(row, 'itemID'));
    if (item && row.value !== null) item.data[String(row.fieldName)] = row.fieldName === 'accessDate' ? isoDate(row.value) : String(row.value);
  }
  for (const row of query('SELECT ic.itemID, c.*, ct.creatorType FROM itemCreators ic JOIN creators c USING (creatorID) JOIN creatorTypes ct USING (creatorTypeID) ORDER BY ic.itemID, ic.orderIndex')) {
    const item = items.get(number(row, 'itemID'));
    if (!item || !Array.isArray(item.data.creators)) continue;
    const creator: Fields = { creatorType: String(row.creatorType) };
    if (row.fieldMode === 1) creator.name = String(row.lastName ?? '');
    else { creator.firstName = String(row.firstName ?? ''); creator.lastName = String(row.lastName ?? ''); }
    (item.data.creators as Fields[]).push(creator);
  }
  for (const row of query('SELECT it.itemID, it.type, t.name FROM itemTags it JOIN tags t USING (tagID) ORDER BY it.itemID, t.name')) {
    const item = items.get(number(row, 'itemID'));
    if (item) (item.data.tags as Fields[]).push({ tag: String(row.name), type: number(row, 'type') });
  }
  for (const row of query('SELECT * FROM itemAttachments')) {
    const item = items.get(number(row, 'itemID'));
    if (!item) continue;
    const parent = items.get(Number(row.parentItemID));
    if (parent) item.data.parentItem = parent.key;
    const mode = Number(row.linkMode);
    item.data.linkMode = LINK_MODES[mode] ?? 'unknown';
    item.data.contentType = String(row.contentType ?? '');
    if (mode !== 4) {
      const charset = hasTable('charsets') && row.charsetID ? db.prepare('SELECT charset FROM charsets WHERE charsetID = ?').get(row.charsetID)?.charset : '';
      item.data.charset = String(charset ?? '');
    }
    const path = String(row.path ?? '');
    item.local!.attachmentPath = path;
    if (mode === 2) item.data.path = path;
    else if (mode !== 3) item.data.filename = path.replace(/^storage:/, '').split(/[\\/]/).at(-1) ?? '';
    if (row.storageModTime != null && [0, 1, 4].includes(mode)) item.data.mtime = Number(row.storageModTime);
    if (row.storageHash != null && [0, 1, 4].includes(mode)) item.data.md5 = String(row.storageHash);
    if (row.lastRead && item.library?.type === 'user') item.data.lastRead = number(row, 'lastRead');
  }
  for (const row of query('SELECT * FROM itemAnnotations')) {
    const item = items.get(number(row, 'itemID'));
    if (!item) continue;
    const type = ANNOTATION_TYPES[Number(row.type)] ?? 'unknown';
    Object.assign(item.data, { parentItem: items.get(Number(row.parentItemID))?.key ?? '', annotationType: type });
    for (const field of ['comment', 'color', 'pageLabel', 'sortIndex', 'position', 'authorName']) item.data[`annotation${field[0]!.toUpperCase()}${field.slice(1)}`] = String(row[field] ?? '');
    if (['highlight', 'underline'].includes(type)) item.data.annotationText = String(row.text ?? '');
  }
  if (hasTable('itemNotes')) for (const row of query('SELECT * FROM itemNotes')) {
    const item = items.get(number(row, 'itemID'));
    if (!item) continue;
    if (row.note || item.data.itemType === 'note') {
      // Zotero.Items._loadNotes removes the storage wrapper before Item.toJSON().
      item.data.note = String(row.note ?? '').replace(/^<div class="zotero-note znv[0-9]+">([\s\S]*)<\/div>$/, '$1');
    }
    // An attachment's embedded note does not define the attachment's parent.
    if (item.data.itemType === 'note' && row.parentItemID) item.data.parentItem = items.get(Number(row.parentItemID))?.key ?? false;
  }
  if (hasTable('itemRelations') && hasTable('relationPredicates')) for (const row of query('SELECT r.itemID, p.predicate, r.object FROM itemRelations r JOIN relationPredicates p USING (predicateID)')) {
    const item = items.get(number(row, 'itemID'));
    if (!item) continue;
    const relations = item.data.relations as Fields;
    const predicate = String(row.predicate);
    const values = relations[predicate] as string[] | undefined;
    relations[predicate] = [...(values ?? []), String(row.object)];
  }
  const collections = new Map<number, ZoteroRecord>();
  // Zotero hides an entire deleted branch, even when a descendant has no deletion marker.
  const deleted = hasTable('deletedCollections') ? `WHERE c.collectionID NOT IN (
    WITH RECURSIVE deletedCollectionTree(collectionID) AS (
      SELECT collectionID FROM deletedCollections
      UNION
      SELECT child.collectionID FROM collections child
      JOIN deletedCollectionTree parent ON child.parentCollectionID = parent.collectionID
    )
    SELECT collectionID FROM deletedCollectionTree
  )` : '';
  for (const row of query(`SELECT c.*, p.key AS parentKey FROM collections c LEFT JOIN collections p ON c.parentCollectionID = p.collectionID ${deleted}`)) {
    const library = libraries.get(number(row, 'libraryID'));
    if (!library) continue;
    const data: Fields = { key: String(row.key), version: number(row, 'version'), name: String(row.collectionName), parentCollection: row.parentKey ? String(row.parentKey) : false, relations: {} };
    collections.set(number(row, 'collectionID'), { key: String(row.key), version: number(row, 'version'), library, data });
  }
  for (const item of items.values()) {
    if (!item.data.parentItem && item.data.itemType !== 'annotation' && item.data.linkMode !== 'embedded_image') item.data.collections = [];
    if (item.data.linkMode === 'embedded_image') { delete item.data.tags; delete item.data.relations; }
  }
  if (hasTable('publicationsItems')) for (const row of query('SELECT itemID FROM publicationsItems')) {
    const item = items.get(number(row, 'itemID'));
    if (item) item.data.inPublications = true;
  }
  for (const row of query('SELECT collectionID, itemID FROM collectionItems ORDER BY collectionID, orderIndex')) {
    const item = items.get(number(row, 'itemID'));
    const collection = collections.get(number(row, 'collectionID'));
    if (item && collection && Array.isArray(item.data.collections)) item.data.collections.push(collection.key);
  }
  const tagLibraries = [...libraries].map(([id, library]) => {
    const row = db.prepare("SELECT value FROM syncedSettings WHERE libraryID = ? AND setting = 'tagColors'").get(id);
    return { library, colors: row ? parseTagColors(JSON.parse(String(row.value))) : [] };
  });
  return { items: [...items.values()], collections: [...collections.values()], libraries: choices, tagLibraries };
}

function within(base: string, suffix: string): string {
  if (!base || !isAbsolute(base) || !suffix || isAbsolute(suffix) || /^[A-Za-z]:/.test(suffix) || suffix.split(/[\\/]/).includes('..')) throw new Error('Zotero attachment has an invalid relative file path.');
  const path = resolve(base, suffix);
  if (relative(base, path).startsWith('..')) throw new Error('Zotero attachment path escapes its storage directory.');
  return path;
}

export class ZoteroDatabase implements ZoteroSource {
  readonly dataDirectory: string;
  libraries: LibraryChoice[] = [];
  activeReadMode: Exclude<DatabaseReadMode, 'auto'> | undefined;

  constructor(private readonly settings: Settings, readonly location: ZoteroLocation, private readonly readMode: DatabaseReadMode) {
    this.dataDirectory = location.dataDirectory;
  }

  async loadCatalog(): Promise<Catalog> {
    const snapshot = await openSnapshot(this.location.databasePath, this.readMode);
    try {
      const records = readDatabaseRecords(snapshot.database, this.settings.databaseLibrary);
      this.libraries = records.libraries;
      this.activeReadMode = snapshot.mode;
      const catalog = buildCatalog(records.items, records.collections, this.settings);
      catalog.tagLibraries = records.tagLibraries;
      catalog.queryFields = [...snapshot.database.prepare("SELECT fieldName AS name FROM fieldsCombined").all(), ...snapshot.database.prepare("SELECT creatorType AS name FROM creatorTypes").all()].map(row => String(row.name));
      const db = snapshot.database;
      catalog.queryFieldMappings = {}; catalog.queryFieldsByType = {};
      if (db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'baseFieldMappingsCombined'").get()) {
        for (const row of db.prepare('SELECT t.typeName, f.fieldName, b.fieldName AS baseName FROM baseFieldMappingsCombined m JOIN itemTypesCombined t USING (itemTypeID) JOIN fieldsCombined f ON f.fieldID=m.fieldID JOIN fieldsCombined b ON b.fieldID=m.baseFieldID').all()) {
          (catalog.queryFieldMappings[String(row.typeName)] ??= {})[String(row.fieldName)] = String(row.baseName);
        }
      }
      if (db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'itemTypeFieldsCombined'").get()) {
        for (const row of db.prepare('SELECT t.typeName, f.fieldName FROM itemTypeFieldsCombined tf JOIN itemTypesCombined t USING (itemTypeID) JOIN fieldsCombined f USING (fieldID)').all()) {
          (catalog.queryFieldsByType[String(row.typeName)] ??= []).push(String(row.fieldName));
        }
      }
      catalog.warnings.unshift(...this.location.warnings, ...snapshot.warnings);
      return catalog;
    } finally { await snapshot.close(); }
  }

  async queryContent(items: ZoteroRecord[]): Promise<QueryContent[]> {
    const snapshot = await openSnapshot(this.location.databasePath, this.readMode);
    try {
      const db = snapshot.database;
      const available = db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'fulltextItems'").get();
      const result: QueryContent[] = [];
      for (const item of items) {
        if (!item.local || !/^[A-Z0-9]{8}$/.test(item.key) || !available) { result.push({ item, indexState: 'unavailable' }); continue; }
        const current = db.prepare('SELECT dateModified FROM items WHERE itemID = ? AND key = ?').get(item.local.itemID, item.key);
        if (!current || isoDate(current.dateModified) !== item.data.dateModified) throw new Error('Zotero changed. Refresh the workbench before searching full text.');
        const stats = db.prepare('SELECT indexedPages, totalPages, indexedChars, totalChars FROM fulltextItems WHERE itemID = ?').get(item.local.itemID);
        if (!stats) { result.push({ item, indexState: 'unindexed' }); continue; }
        try {
          const content = await readFile(join(this.dataDirectory, 'storage', item.key, '.zotero-ft-cache'), 'utf8');
          const partial = (Number(stats.totalPages) > Number(stats.indexedPages)) || (Number(stats.totalChars) > Number(stats.indexedChars));
          result.push({ item, content, indexState: partial ? 'partial' : 'indexed' });
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
          result.push({ item, indexState: 'unavailable' });
        }
      }
      return result;
    } finally { await snapshot.close(); }
  }

  async attachmentFileURL(item: ZoteroRecord): Promise<string> {
    const key = item.key;
    if (item.data.itemType !== 'attachment' || !/^[A-Z0-9]{8}$/.test(key)) throw new Error('The Zotero attachment is invalid.');
    const mode = item.data.linkMode;
    const path = mode === 'linked_file' ? stringValue(item.data.path) : item.local?.attachmentPath ?? `storage:${stringValue(item.data.filename)}`;
    let absolute: string;
    if (['imported_file', 'imported_url', 'embedded_image'].includes(scalarText(mode)) && path.startsWith('storage:')) absolute = within(join(this.dataDirectory, 'storage', key), path.slice(8));
    else if (mode === 'linked_file' && path.startsWith('attachments:')) absolute = within(this.location.baseAttachmentPath, path.slice(12));
    else if (mode === 'linked_file' && isAbsolute(path)) absolute = path;
    else throw new Error('This Zotero attachment has no resolvable local file. Check the file and linked-attachment base directory in Zotero.');
    return pathToFileURL(absolute).href;
  }
}
