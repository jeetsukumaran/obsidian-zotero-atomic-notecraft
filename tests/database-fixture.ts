import { DatabaseSync } from 'node:sqlite';

/** Reduced Zotero schema with a native citation key and colliding keys in a group. */
export function createDatabaseFixture(path: string): DatabaseSync {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA locking_mode = EXCLUSIVE;
    PRAGMA journal_mode = WAL;
    PRAGMA wal_autocheckpoint = 0;
    CREATE TABLE settings (setting TEXT, key TEXT, value);
    CREATE TABLE syncedSettings (setting TEXT, libraryID INTEGER, value TEXT, version INTEGER);
    CREATE TABLE libraries (libraryID INTEGER PRIMARY KEY, type TEXT);
    CREATE TABLE groups (groupID INTEGER, libraryID INTEGER, name TEXT);
    CREATE TABLE itemTypesCombined (itemTypeID INTEGER PRIMARY KEY, typeName TEXT);
    CREATE TABLE fieldsCombined (fieldID INTEGER PRIMARY KEY, fieldName TEXT);
    CREATE TABLE items (itemID INTEGER PRIMARY KEY, itemTypeID INTEGER, libraryID INTEGER, key TEXT, version INTEGER DEFAULT 1, dateAdded TEXT DEFAULT '2024-01-01 00:00:00', dateModified TEXT DEFAULT '2024-01-01 00:00:00');
    CREATE TABLE itemData (itemID INTEGER, fieldID INTEGER, valueID INTEGER);
    CREATE TABLE itemDataValues (valueID INTEGER PRIMARY KEY, value TEXT);
    CREATE TABLE creators (creatorID INTEGER, firstName TEXT, lastName TEXT, fieldMode INTEGER);
    CREATE TABLE creatorTypes (creatorTypeID INTEGER, creatorType TEXT);
    CREATE TABLE itemTypeCreatorTypes (itemTypeID INTEGER, creatorTypeID INTEGER, primaryField INTEGER);
    CREATE TABLE itemCreators (itemID INTEGER, creatorID INTEGER, creatorTypeID INTEGER, orderIndex INTEGER);
    CREATE TABLE tags (tagID INTEGER, name TEXT);
    CREATE TABLE itemTags (itemID INTEGER, tagID INTEGER, type INTEGER);
    CREATE TABLE itemAttachments (itemID INTEGER, parentItemID INTEGER, linkMode INTEGER, contentType TEXT, path TEXT);
    CREATE TABLE itemAnnotations (itemID INTEGER, parentItemID INTEGER, type INTEGER, text TEXT, comment TEXT, color TEXT, pageLabel TEXT, sortIndex TEXT, position TEXT, authorName TEXT, isExternal INTEGER);
    CREATE TABLE itemNotes (itemID INTEGER, parentItemID INTEGER, note TEXT);
    CREATE TABLE collections (collectionID INTEGER PRIMARY KEY, collectionName TEXT, parentCollectionID INTEGER, libraryID INTEGER, key TEXT, version INTEGER DEFAULT 1);
    CREATE TABLE collectionItems (collectionID INTEGER, itemID INTEGER, orderIndex INTEGER DEFAULT 0);
    CREATE TABLE deletedItems (itemID INTEGER);
    CREATE TABLE deletedCollections (collectionID INTEGER);
    INSERT INTO settings VALUES ('account','userID',12345),('account','localUserKey','LOCALKEY');
    INSERT INTO libraries VALUES (1,'user'),(3,'group');
    INSERT INTO groups VALUES (77,3,'Group research');
    INSERT INTO itemTypesCombined VALUES (1,'journalArticle'),(2,'attachment'),(3,'annotation');
    INSERT INTO fieldsCombined VALUES (1,'title'),(2,'citationKey'),(3,'date');
    INSERT INTO items(itemID,itemTypeID,libraryID,key) VALUES
      (1,1,1,'PARENT01'),(2,2,1,'ATTACH01'),(3,3,1,'ANNOT001'),(4,3,1,'ANNOT002'),
      (11,1,3,'PARENT01'),(12,2,3,'ATTACH01'),(13,3,3,'ANNOT001');
    INSERT INTO itemDataValues VALUES (1,'Personal reference'),(2,'native2024'),(3,'2024-05-01'),(4,'Group reference'),(5,'group2024');
    INSERT INTO itemData VALUES (1,1,1),(1,2,2),(1,3,3),(11,1,4),(11,2,5);
    INSERT INTO creators VALUES (1,'Ada','Lovelace',0),(2,'','Institute of Research',1);
    INSERT INTO creatorTypes VALUES (1,'author');
    INSERT INTO itemTypeCreatorTypes VALUES (1,1,1);
    INSERT INTO itemCreators VALUES (1,1,1,0),(1,2,1,1);
    INSERT INTO tags VALUES (1,'theory');
    INSERT INTO itemTags VALUES (1,1,0),(3,1,1);
    INSERT INTO itemAttachments VALUES (2,1,0,'application/pdf','storage:paper.pdf'),(12,11,2,'application/pdf','attachments:group/paper.pdf');
    INSERT INTO itemNotes VALUES (2,NULL,'<div class="zotero-note znv1"><p>Attachment contents</p></div>');
    INSERT INTO itemAnnotations VALUES
      (3,2,1,'Checkpointed text','Personal highlight','#ffd400','12','00012|00001','{"pageIndex":11}',NULL,0),
      (4,2,3,NULL,'Personal image','#ffd400','14','00014|00001','{"pageIndex":13}',NULL,0),
      (13,12,1,'Group text','Group highlight','#ffd400','2','00002|00001','{"pageIndex":1}',NULL,0);
    INSERT INTO collections VALUES (1,'Ecology',NULL,1,'COLLECT1',1),(2,'Island biogeography',1,1,'COLLECT2',1),(11,'Group collection',NULL,3,'COLLECT1',1);
    INSERT INTO collectionItems VALUES (2,1,0),(11,11,0);
    PRAGMA wal_checkpoint(TRUNCATE);
    UPDATE itemAnnotations SET text = 'Committed in WAL' WHERE itemID = 3;
  `);
  return db;
}
