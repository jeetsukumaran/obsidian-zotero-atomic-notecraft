import { scalarText } from './scalar-text';
import { isObject, libraryKey, stringValue, type AnnotationContext, type Catalog, type Fields, type NameValues, type ReferenceContext, type Settings, type ZoteroRecord } from './types';
import { isReference, referenceOwners } from './reference-records';
import { parseReferenceDate } from './reference-date';
import { referenceCitationKey, referenceCitations } from './reference-citations';
import { filterRecords } from './catalog-filters';
import { localDateFields } from './date-time';
import { combinedHighlightImageComment } from './annotation-content';

function objects(value: unknown): Fields[] {
  return Array.isArray(value) ? value.filter(isObject) as Fields[] : [];
}

function names(raw: Fields[], name: (record: Fields) => string): NameValues {
  const list = raw.map(name);
  return { raw, string: list.join(', '), list };
}

function compileText(...parts: string[]): string {
  return parts.map(part => part.trim()).filter(Boolean).join('\n');
}

export function buildCatalog(sourceItems: ZoteroRecord[], collections: ZoteroRecord[], settings: Settings): Catalog {
  const fallbackLibrary = { type: settings.libraryType, id: Number(settings.libraryID) };
  const items = filterRecords(sourceItems.map(item => item.library ? item : { ...item, library: fallbackLibrary }), settings.globalFilters);
  const byKey = new Map(items.map(item => [libraryKey(item.library ?? fallbackLibrary, item.key), item]));
  const owners = referenceOwners(items);
  const collectionByKey = new Map(collections.map(collection => [libraryKey(collection.library ?? fallbackLibrary, collection.key), collection]));
  const collectionPaths = new Map<string, string>();
  const fullPathName = (collection: ZoteroRecord): string => {
    const id = libraryKey(collection.library ?? fallbackLibrary, collection.key);
    const cached = collectionPaths.get(id);
    if (cached !== undefined) return cached;
    const names: string[] = [];
    const seen = new Set<string>();
    let current: ZoteroRecord | undefined = collection;
    while (current) {
      const currentID = libraryKey(current.library ?? fallbackLibrary, current.key);
      if (seen.has(currentID)) throw new Error(`Collection ${collection.key}: cyclic parent hierarchy.`);
      seen.add(currentID);
      names.unshift(stringValue(current.data.name));
      const parent = stringValue(current.data.parentCollection);
      if (!parent) break;
      const parentID = libraryKey(current.library ?? fallbackLibrary, parent);
      current = collectionByKey.get(parentID);
      if (!current) throw new Error(`Collection ${collection.key}: parent collection ${parent} is unavailable.`);
    }
    const path = names.join('/');
    collectionPaths.set(id, path);
    return path;
  };
  const warnings: string[] = [];
  const referenceContexts = new Map<string, ReferenceContext>();
  const contextFor = (reference: ZoteroRecord): ReferenceContext => {
    const id = libraryKey(reference.library, reference.key);
    const cached = referenceContexts.get(id);
    if (cached) return cached;
    const libraryType = reference.library?.type ?? settings.libraryType;
    const libraryID = reference.library?.id ?? Number(settings.libraryID);
    const libraryIdentity = reference.local?.libraryIdentity || `${libraryType}-${libraryID}`;
    const referenceData = reference.data;
    const creatorObjects = objects(referenceData.creators);
    const creatorName = (creator: Fields): string => stringValue(creator.name) || [creator.firstName, creator.lastName].filter(Boolean).map(scalarText).join(' ');
    const creators = names(creatorObjects, creatorName);
    const roles = [reference.primaryCreatorType, 'editor', 'director', 'contributor'];
    const primaryRole = roles.find(role => role && creatorObjects.some(creator => creator.creatorType === role));
    const authors = names(creatorObjects.filter(creator => primaryRole && creator.creatorType === primaryRole), creatorName);
    const referenceTags = objects(referenceData.tags);
    const referenceTagValues = names(referenceTags, tag => stringValue(tag.tag));
    const citationKey = referenceCitationKey(reference);
    const collectionKeys = Array.isArray(referenceData.collections) ? referenceData.collections : [];
    const memberships: Fields[] = collectionKeys.flatMap(key => {
      const collection = collectionByKey.get(libraryKey(reference.library, scalarText(key)));
      return collection ? [{ ...collection.data, key: collection.key, fullPathName: fullPathName(collection) }] : [];
    });
    const collectionNames = memberships.map(collection => stringValue(collection.name));
    const compiledTitleAbstract = compileText(stringValue(referenceData.title), stringValue(referenceData.abstractNote));
    const context: ReferenceContext = {
      reference: { ...localDateFields(referenceData), key: reference.key, version: reference.version,
        citationKey, citation: referenceCitations(reference, error => {
          warnings.push(`Reference ${reference.key}: citations could not be formatted: ${String(error)}`);
        }), authors, creators,
        authorCreators: names(creatorObjects.filter(creator => creator.creatorType === 'author'), creatorName),
        date: parseReferenceDate(stringValue(referenceData.date), stringValue(reference.meta?.parsedDate)),
        tags: referenceTagValues, collectionNames, compiledTitleAbstract,
        compiledTitleAbstractCreators: compileText(compiledTitleAbstract, creators.string),
        compiledTitleAbstractTags: compileText(compiledTitleAbstract, referenceTagValues.string),
        compiledTitleAbstractCollectionNames: compileText(compiledTitleAbstract, collectionNames.join(', ')) },
      collections: memberships,
      zt: { library: { type: libraryType, id: libraryID, ...reference.library as Fields }, libraryType, libraryID, libraryIdentity,
        referenceKey: reference.key, referenceURI: `zotero://select/${libraryType === 'group' ? `groups/${libraryID}` : 'library'}/items/${reference.key}`,
        ...(reference.local ? { referenceID: reference.local.itemID, localLibraryID: reference.local.libraryID } : {}) },
      raw: { reference },
    };
    referenceContexts.set(id, context);
    return context;
  };
  const annotations: AnnotationContext[] = [];
  for (const item of items) {
    if (item.data.itemType !== 'annotation' || item.data.deleted) continue;
    const attachment = byKey.get(libraryKey(item.library ?? fallbackLibrary, stringValue(item.data.parentItem)));
    if (!attachment || attachment.data.deleted || attachment.data.itemType !== 'attachment') {
      warnings.push(`Annotation ${item.key}: containing attachment is unavailable.`);
      continue;
    }
    const reference = byKey.get(owners.get(libraryKey(item.library, item.key)) ?? '');
    if (!reference) {
      warnings.push(`Annotation ${item.key}: top-level reference is unavailable.`);
      continue;
    }
    const libraryType = item.library?.type ?? settings.libraryType;
    const libraryID = item.library?.id ?? Number(settings.libraryID);
    const libraryIdentity = item.local?.libraryIdentity || `${libraryType}-${libraryID}`;
    const stableID = `zotero-${libraryIdentity}-${item.key}`;
    const referenceContext = contextFor(reference);
    const referenceTags = objects(reference?.data.tags);
    const annotationTags = objects(item.data.tags);
    const tagName = (tag: Fields) => stringValue(tag.tag);
    const combinedTags = [...referenceTags, ...annotationTags].filter((tag, index, all) => all.findIndex(other => other.tag === tag.tag) === index);
    const highlight = stringValue(item.data.annotationText);
    const comment = stringValue(item.data.annotationComment);
    const hasImage = ['image', 'ink'].includes(scalarText(item.data.annotationType));
    const uriLibrary = libraryType === 'group' ? `groups/${libraryID}` : 'library';
    let pageIndex: number | undefined;
    try {
      const position: unknown = JSON.parse(stringValue(item.data.annotationPosition) || '{}');
      if (isObject(position) && typeof position.pageIndex === 'number') pageIndex = position.pageIndex;
    } catch { /* Zotero positions may be absent; annotation links still resolve. */ }
    const query = new URLSearchParams({ annotation: item.key });
    if (pageIndex !== undefined) query.set('page', String(pageIndex + 1));
    annotations.push({
      annotation: { ...localDateFields(item.data), key: item.key, version: item.version,
        highlight, comment, compiledText: compileText(highlight, comment),
        combinedHighlightImageComment: combinedHighlightImageComment({ highlight, comment, hasImage }),
        hasImage, image: null,
        heading: '', page: pageIndex === undefined ? null : pageIndex + 1,
        tags: names(annotationTags, tagName), tagsCombined: names(combinedTags, tagName) },
      attachment: { ...localDateFields(attachment.data), key: attachment.key, version: attachment.version },
      reference: referenceContext.reference,
      collections: referenceContext.collections,
      zt: { library: { type: libraryType, id: libraryID, ...item.library as Fields }, libraryType, libraryID, libraryIdentity, itemKey: item.key, attachmentKey: attachment.key, referenceKey: reference.key, stableID, blockID: '',
        ...(item.local ? { itemID: item.local.itemID, localLibraryID: item.local.libraryID } : {}),
        ...(attachment.local ? { attachmentID: attachment.local.itemID } : {}),
        ...(reference?.local ? { referenceID: reference.local.itemID } : {}),
        referenceURI: `zotero://select/${uriLibrary}/items/${reference.key}`,
        attachmentURI: `zotero://open/${uriLibrary}/items/${attachment.key}`,
        annotationURI: `zotero://open/${uriLibrary}/items/${attachment.key}?${query}` },
      raw: { annotation: item, attachment, reference },
    });
  }
  annotations.sort((a, b) => a.zt.referenceKey.localeCompare(b.zt.referenceKey) || stringValue(a.annotation.annotationSortIndex).localeCompare(stringValue(b.annotation.annotationSortIndex)) || a.zt.itemKey.localeCompare(b.zt.itemKey));
  const references = items.filter(isReference).map(contextFor);
  return { items, annotations, references, collections, warnings };
}
