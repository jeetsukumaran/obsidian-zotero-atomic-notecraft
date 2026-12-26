import { localDateTime } from '../src/date-time';
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { defaultSettings } from '../src/defaults';
import { openSnapshot } from '../src/database-snapshot';
import { readDatabaseRecords, ZoteroDatabase } from '../src/zotero-database';
import { RecordWriter } from '../src/workbench/writes';
import { taggedItems } from '../src/workbench/tag-replacement';
import { writeAPI } from './write-api-fixture';
import { parsePreferences, parseProfiles, resolveZoteroLocation, type ZoteroLocation } from '../src/zotero-profile';
import { selectAnnotations, selectionRows } from '../src/selection';
import { createAssetLoader } from '../src/assets';
import { AnnotationExporter } from '../src/exporter';
import { parse } from 'yaml';
import { createDatabaseFixture } from './database-fixture';
import { MemoryVault, png } from './fixtures';

const directories: string[] = [];
afterEach(async () => { for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true }); });
async function temporary() { const directory = await mkdtemp(join(tmpdir(), 'zan-db-test-')); directories.push(directory); return directory; }
function location(directory: string): ZoteroLocation {
  return { dataDirectory: directory, databasePath: join(directory, 'zotero.sqlite'), profileDirectory: '', baseAttachmentPath: join(directory, 'linked'), httpPort: 23119, profiles: [], warnings: [] };
}

describe('profile discovery', () => {
  it('parses relative and absolute profiles and reads preferences as data', () => {
    expect(parseProfiles('[Profile0]\nName=default\nPath=abc.default\nIsRelative=1\nDefault=1\n[General]\nStartWithLastProfile=1\n[Profile1]\nPath=/other\nIsRelative=0', '/profiles')).toEqual([
      { name: 'default', directory: '/profiles/abc.default', isDefault: true }, { name: '/other', directory: '/other', isDefault: false },
    ]);
    const prefs = parsePreferences('user_pref("extensions.zotero.dataDir", "C:\\\\Data\\\\Zotero");\nuser_pref("extensions.zotero.useDataDir", true);\nuser_pref("evil", process.exit());');
    expect(prefs.get('extensions.zotero.dataDir')).toBe('C:\\Data\\Zotero');
    expect(prefs.has('evil')).toBe(false);
  });

  it('discovers the default profile, honors useDataDir and device overrides, and resolves the configured HTTP port', async () => {
    const directory = await temporary();
    const root = join(directory, 'profiles'); const data = join(directory, 'data');
    await mkdir(join(root, 'default'), { recursive: true }); await mkdir(data);
    await writeFile(join(data, 'zotero.sqlite'), 'fixture');
    await writeFile(join(root, 'profiles.ini'), '[Profile0]\nPath=default\nIsRelative=1\nDefault=1');
    await writeFile(join(root, 'default/prefs.js'), `user_pref("extensions.zotero.dataDir", ${JSON.stringify(data)});\nuser_pref("extensions.zotero.useDataDir", true);\nuser_pref("extensions.zotero.httpServer.port", 23120);`);
    const device = { profileDirectory: '', dataDirectory: '', readMode: 'auto' as const };
    const found = await resolveZoteroLocation(device, { home: directory, profilesRoot: root });
    expect(found.dataDirectory).toBe(data); expect(found.httpPort).toBe(23120);
    expect(found.profileDirectory).toBe(join(root, 'default'));
    await writeFile(join(root, 'default/prefs.js'), 'user_pref("extensions.zotero.useDataDir", false);');
    await expect(resolveZoteroLocation(device, { home: directory, profilesRoot: root })).rejects.toThrow('database not found');
    expect((await resolveZoteroLocation({ ...device, dataDirectory: data }, { home: directory, profilesRoot: root })).dataDirectory).toBe(data);
  });
});

describe('safe database snapshots', () => {
  it.each(['auto', 'reflink', 'copy'] as const)('%s includes committed WAL edits under exclusive locking, permits no writes, and removes the snapshot', async mode => {
    const directory = await temporary(); const path = join(directory, 'zotero.sqlite');
    const writer = createDatabaseFixture(path);
    try {
      const originals = await Promise.all([readFile(path), readFile(`${path}-wal`)]);
      const times = await Promise.all([stat(path), stat(`${path}-wal`)]);
      const snapshot = await openSnapshot(path, mode);
      const snapshotPath = snapshot.database.location()!;
      expect(snapshot.database.prepare('SELECT text FROM itemAnnotations WHERE itemID = 3').get()?.text).toBe('Committed in WAL');
      expect(() => snapshot.database.exec('DELETE FROM items')).toThrow();
      await snapshot.close();
      await expect(stat(dirname(snapshotPath))).rejects.toMatchObject({ code: 'ENOENT' });
      expect(await Promise.all([readFile(path), readFile(`${path}-wal`)])).toEqual(originals);
      expect((await Promise.all([stat(path), stat(`${path}-wal`)])).map(s => s.mtimeMs)).toEqual(times.map(s => s.mtimeMs));
    } finally { writer.close(); }
  });

  it('warns when immutable mode omits committed WAL edits and rejects a hot rollback journal', async () => {
    const directory = await temporary(); const path = join(directory, 'zotero.sqlite');
    const writer = createDatabaseFixture(path);
    try {
      const snapshot = await openSnapshot(path, 'immutable');
      try {
        expect(snapshot.database.prepare('SELECT text FROM itemAnnotations WHERE itemID = 3').get()?.text).toBe('Checkpointed text');
        expect(snapshot.warnings[0]).toContain('write-ahead log');
      } finally { await snapshot.close(); }
      const journal = Buffer.alloc(1024); Buffer.from('d9d505f920a163d7', 'hex').copy(journal);
      await writeFile(`${path}-journal`, journal);
      await expect(openSnapshot(path, 'copy')).rejects.toThrow('Zotero changed');
      await rm(`${path}-journal`);
    } finally { writer.close(); }
  });
});

describe('database catalog and assets', () => {
  it('reads ordered tag colors using local library IDs and exposes only the selected libraries', async () => {
    const directory = await temporary(), db = createDatabaseFixture(join(directory, 'zotero.sqlite'));
    try {
      const colors = [{ name: 'theory', color: '#FF0000' }, { name: 'unused', color: '#0000FF' }];
      db.prepare('INSERT INTO syncedSettings VALUES (?, ?, ?, ?)').run('tagColors', 1, JSON.stringify(colors), 8);
      db.prepare('INSERT INTO syncedSettings VALUES (?, ?, ?, ?)').run('tagColors', 3, JSON.stringify([{ name: 'theory', color: '#00FF00' }]), 9);
      const all = readDatabaseRecords(db, 'all').tagLibraries;
      expect(all).toEqual([
        { library: { type: 'user', id: 12345, name: 'My library' }, colors: [{ name: 'theory', color: '#ff0000' }, { name: 'unused', color: '#0000ff' }] },
        { library: { type: 'group', id: 77, name: 'Group research' }, colors: [{ name: 'theory', color: '#00ff00' }] },
      ]);
      expect(readDatabaseRecords(db, 'group-77').tagLibraries).toEqual([all[1]]);
      expect((await new ZoteroDatabase(defaultSettings(), location(directory), 'copy').loadCatalog()).tagLibraries).toEqual(all);
    } finally { db.close(); }
  });

  it('filters database records before building any context', async () => {
    const directory = await temporary(), writer = createDatabaseFixture(join(directory, 'zotero.sqlite'));
    try {
      const settings = defaultSettings();
      settings.globalFilters.tags.exclusions.rules = [{ field: 'tag', predicate: 'is-not-empty', value: '' }];
      const source = new ZoteroDatabase(settings, location(directory), 'copy');
      const catalog = await source.loadCatalog();
      expect(catalog.items.some(item => Array.isArray(item.data.tags) && item.data.tags.length > 0)).toBe(false);
      expect(catalog.annotations.length).toBeGreaterThan(0);
      settings.globalFilters.references.exclusions.rules = [{ field: 'key', predicate: 'is-not-empty', value: '' }];
      expect((await source.loadCatalog()).items).toEqual([]);
    } finally { writer.close(); }
  });

  it('removes only Zotero storage wrappers so note and attachment records match native API reviews', async () => {
    const directory = await temporary(), db = createDatabaseFixture(join(directory, 'zotero.sqlite'));
    try {
      db.exec(`INSERT INTO itemTypesCombined VALUES (4,'note');
        INSERT INTO items(itemID,itemTypeID,libraryID,key) VALUES (21,4,1,'COMMENT1');
        INSERT INTO itemNotes VALUES (21,1,'<div class="zotero-note znv1"><div data-schema-version="9"><p>Note</p></div></div>');`);
      const records = readDatabaseRecords(db, 'all').items;
      const comment = records.find(record => record.key === 'COMMENT1')!;
      expect(comment.data.note).toBe('<div data-schema-version="9"><p>Note</p></div>');
      const items = taggedItems(records).filter(item => item.record.key === 'COMMENT1' || item.record.key === 'ATTACH01' && item.zt.libraryType === 'user');
      const native = structuredClone(records);
      native.find(record => record.key === 'COMMENT1')!.data.note = '<div data-schema-version="9"><p>Note</p></div>';
      native.find(record => record.key === 'ATTACH01')!.data.note = '<p>Attachment contents</p>';
      const writer = new RecordWriter(writeAPI(native).client);
      const review = await writer.review(items, { kind: 'edit-records', fieldsByType: {},
        patches: Object.fromEntries(items.map(item => [item.zt.stableID, { note: '<p>Edited</p>' }])) });
      expect(review.items).toHaveLength(2);
    } finally { db.close(); }
  });

  it('exports Zotero annotation JSON fields only, omits absent fields, and preserves the reference behind an embedded attachment note', async () => {
    const directory = await temporary(); const writer = createDatabaseFixture(join(directory, 'zotero.sqlite'));
    try {
      const settings = defaultSettings();
      writer.exec('ALTER TABLE itemAttachments ADD COLUMN lastRead INTEGER; UPDATE itemAttachments SET lastRead = 1704067200');
      const catalog = await new ZoteroDatabase(settings, location(directory), 'copy').loadCatalog();
      const highlight = catalog.annotations.find(row => row.zt.itemKey === 'ANNOT001' && row.zt.libraryType === 'user')!;
      // Zotero.Item.toJSON(), chrome/content/zotero/xpcom/data/item.js:
      // creators only for regular items; collections only for top-level items;
      // annotationText only for highlights and underlines.
      expect(Object.keys(highlight.raw.annotation.data).sort()).toEqual([
        'key', 'version', 'itemType', 'parentItem', 'annotationType', 'annotationAuthorName', 'annotationText',
        'annotationComment', 'annotationColor', 'annotationPageLabel', 'annotationSortIndex', 'annotationPosition',
        'tags', 'relations', 'dateAdded', 'dateModified',
      ].sort());
      expect(highlight.annotation.annotationAuthorName).toBe('');
      expect(highlight.annotation.dateAdded).toBe(localDateTime('2024-01-01T00:00:00Z'));
      expect(highlight.raw.annotation.data.dateAdded).toBe('2024-01-01T00:00:00Z');
      expect(highlight.reference.key).toBe('PARENT01');
      expect(highlight.attachment.parentItem).toBe('PARENT01');
      expect(highlight.attachment.note).toBe('<p>Attachment contents</p>');
      expect(highlight.attachment.filename).toBe('paper.pdf');
      expect(highlight.attachment.lastRead).toBe(1704067200);
      expect(catalog.annotations.find(row => row.zt.libraryType === 'group')!.attachment).not.toHaveProperty('lastRead');
      expect(highlight.attachment).not.toHaveProperty('path');
      expect(highlight.attachment).not.toHaveProperty('creators');
      expect(highlight.attachment).not.toHaveProperty('collections');
      expect(Object.keys(highlight.zt.library).sort()).toEqual(['id', 'name', 'type']);
      const image = catalog.annotations.find(row => row.zt.itemKey === 'ANNOT002')!;
      expect(image.annotation).not.toHaveProperty('annotationText');
      const vault = new MemoryVault();
      const result = await new AnnotationExporter(vault, settings, async () => []).export([highlight, image]);
      expect(result.errors).toEqual([]);
      const properties = parse((await vault.read(result.notes[0]!.path)).split('---\n')[1]!);
      expect(Object.keys(properties)).toEqual(settings.properties.map(row => row.name));
      expect(properties['date-added']).toBe(localDateTime('2024-01-01T00:00:00Z'));
      expect(properties['reference-title']).toBe('Personal reference');
      expect(properties['reference-citation-key']).toBe('native2024');
      const imageProperties = parse((await vault.read(result.notes[1]!.path)).split('---\n')[1]!);
      expect(imageProperties).not.toHaveProperty('zotero-annotation-annotationText');
      expect(Object.keys(properties).some(key => /itemID|itemTypeID|libraryID|clientVersion|synced|parentItemID|linkModeID|IsExternal/.test(key))).toBe(false);
    } finally { writer.close(); }
  });

  it('keeps parent and collection selections inside their libraries and exposes native IDs and citation keys', async () => {
    const directory = await temporary(); const writer = createDatabaseFixture(join(directory, 'zotero.sqlite'));
    try {
      const source = new ZoteroDatabase(defaultSettings(), location(directory), 'auto');
      const catalog = await source.loadCatalog();
      expect(catalog.annotations).toHaveLength(3);
      expect(source.libraries).toEqual([{ value: 'user', name: 'My library' }, { value: 'group-77', name: 'Group research' }]);
      const personal = catalog.annotations.find(row => row.zt.stableID === 'zotero-user-12345-ANNOT001')!;
      const group = catalog.annotations.find(row => row.zt.libraryType === 'group')!;
      expect(personal.reference.title).toBe('Personal reference'); expect(group.reference.title).toBe('Group reference');
      expect(personal.reference.citationKey).toBe('native2024');
      expect(personal.reference.authors?.list).toEqual(['Ada Lovelace', 'Institute of Research']);
      expect(personal.zt.itemID).toBe(3); expect(personal.zt.localLibraryID).toBe(1);
      expect(personal.annotation.annotationText).toBe('Committed in WAL');
      expect(group.zt.annotationURI).toContain('groups/77');
      expect(selectionRows(catalog.annotations, catalog.collections, 'reference')).toHaveLength(2);
      expect(selectAnnotations(catalog.annotations, 'collection', new Set(['user-12345:COLLECT1']), catalog.collections, true)).toHaveLength(2);
      expect(selectAnnotations(catalog.annotations, 'collection', new Set(['group-77:COLLECT1']), catalog.collections, true)).toEqual([group]);
      expect(selectAnnotations(catalog.annotations, 'reference', new Set(['group-77:PARENT01']), catalog.collections, true)).toEqual([group]);
      const settings = defaultSettings(); settings.databaseLibrary = 'group-77';
      expect((await new ZoteroDatabase(settings, location(directory), 'copy').loadCatalog()).annotations).toHaveLength(1);
      settings.databaseLibrary = 'user';
      const personalCatalog = await new ZoteroDatabase(settings, location(directory), 'copy').loadCatalog();
      expect(personalCatalog.annotations).toHaveLength(2);
      expect(personalCatalog.annotations.every(annotation => annotation.zt.libraryType === 'user')).toBe(true);
      expect(personalCatalog.collections.length).toBeGreaterThan(0);
      expect(personalCatalog.collections.every(collection => collection.library?.type === 'user')).toBe(true);
      writer.exec('INSERT INTO deletedItems VALUES (1)');
      expect((await source.loadCatalog()).annotations).toHaveLength(1);
    } finally { writer.close(); }
  });

  it.each([
    { name: 'a deleted root', deletedIDs: [20] },
    { name: 'a deleted intermediate collection', deletedIDs: [21] },
    { name: 'two deleted ancestors', deletedIDs: [20, 21] },
  ])('excludes descendants of $name from the catalog and reference memberships', async ({ deletedIDs }) => {
    const directory = await temporary(); const writer = createDatabaseFixture(join(directory, 'zotero.sqlite'));
    try {
      writer.exec(`
        INSERT INTO collections VALUES
          (20,'Old collections',NULL,1,'OLDROOT1',1),
          (21,'Old project',20,1,'OLDPROJ1',1),
          (22,'Unmarked child',21,1,'OLDCHLD1',1),
          (23,'Unmarked grandchild',22,1,'OLDCHLD2',1),
          (30,'Live group collection',NULL,3,'OLDCHLD1',1);
      `);
      for (const id of deletedIDs) writer.prepare('INSERT INTO deletedCollections VALUES (?)').run(id);
      const source = new ZoteroDatabase(defaultSettings(), location(directory), 'copy');
      const catalog = await source.loadCatalog();
      const expectedPersonalKeys = ['COLLECT1', 'COLLECT2', ...(deletedIDs.includes(20) ? [] : ['OLDROOT1'])];
      expect(catalog.collections.filter(collection => collection.library?.type === 'user').map(collection => collection.key)).toEqual(expectedPersonalKeys);
      expect(catalog.collections.filter(collection => collection.library?.type === 'group').map(collection => collection.key)).toEqual(['COLLECT1', 'OLDCHLD1']);

      // Membership in a hidden collection must neither hide the Reference nor break its collection paths.
      writer.exec('INSERT INTO collectionItems VALUES (22,1,1),(23,1,2),(30,11,1)');
      const refreshed = await source.loadCatalog();
      const personal = refreshed.references.find(reference => reference.zt.libraryType === 'user')!;
      expect(personal.raw.reference.data.collections).toEqual(['COLLECT2']);
      expect(personal.collections.map(collection => collection.fullPathName)).toEqual(['Ecology/Island biogeography']);
      expect(refreshed.references).toHaveLength(2);
      expect(refreshed.annotations).toHaveLength(3);
      const group = refreshed.references.find(reference => reference.zt.libraryType === 'group')!;
      expect(group.raw.reference.data.collections).toEqual(['COLLECT1', 'OLDCHLD1']);
    } finally { writer.close(); }
  });

  it('resolves image caches and stored, absolute, and base-relative linked attachments without HTTP', async () => {
    const directory = await temporary(); const writer = createDatabaseFixture(join(directory, 'zotero.sqlite'));
    try {
      const settings = defaultSettings(); settings.importAttachment = true;
      const source = new ZoteroDatabase(settings, location(directory), 'copy');
      const catalog = await source.loadCatalog();
      const image = catalog.annotations.find(row => row.zt.itemKey === 'ANNOT002')!;
      await mkdir(join(directory, 'cache/library'), { recursive: true });
      await mkdir(join(directory, 'storage/ATTACH01'), { recursive: true });
      await writeFile(join(directory, 'cache/library/ANNOT002.png'), png);
      await writeFile(join(directory, 'storage/ATTACH01/paper.pdf'), '%PDF-1.7');
      expect((await createAssetLoader(settings, source)(image, '')).map(asset => asset.extension)).toEqual(['png', 'pdf']);
      const group = catalog.annotations.find(row => row.zt.libraryType === 'group')!;
      expect(fileURLToPath(await source.attachmentFileURL({ ...group.raw.attachment, data: group.attachment }))).toBe(join(directory, 'linked/group/paper.pdf'));
      group.attachment.path = join(directory, 'absolute.pdf');
      expect(fileURLToPath(await source.attachmentFileURL({ ...group.raw.attachment, data: group.attachment }))).toBe(join(directory, 'absolute.pdf'));
      group.attachment.path = 'attachments:../../escape.pdf';
      await expect(source.attachmentFileURL({ ...group.raw.attachment, data: group.attachment })).rejects.toThrow('invalid relative');
    } finally { writer.close(); }
  });

  it('uses Zotero’s persisted local user key for unsynced selection identities and keeps groups distinct', async () => {
    const directory = await temporary(); const writer = createDatabaseFixture(join(directory, 'zotero.sqlite'));
    try {
      writer.exec("DELETE FROM settings WHERE key = 'userID'");
      const settings = defaultSettings();
      const source = new ZoteroDatabase(settings, location(directory), 'copy');
      expect((await source.loadCatalog()).annotations.find(row => row.zt.libraryType === 'user')?.zt.stableID).toBe('zotero-user-local-LOCALKEY-ANNOT001');
      expect((await source.loadCatalog()).annotations.find(row => row.zt.libraryType === 'group')?.zt.stableID).toBe('zotero-group-77-ANNOT001');
    } finally { writer.close(); }
  });
});
