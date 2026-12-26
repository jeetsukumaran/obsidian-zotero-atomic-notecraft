import { isObject, type NoteLinkContext } from './types';

export interface TemplateField { name: string; type: string; description: string; }

const descriptions: Record<string, string> = {
  annotation: 'The annotation, including native Zotero fields and computed text and tag views.',
  reference: 'The top-level Zotero item. A standalone attachment or note is itself a reference.',
  bibliographicNote: 'The Obsidian metadata page for the reference, with its rendered title and configured destination.',
  attachment: 'The attachment in an attachment table, or the attachment containing an annotation or child note.',
  comment: 'A separate Zotero child-note item. Annotation comments and attachment note fields are separate.',
  'comment.key': 'Zotero item key of the child note.',
  'comment.version': 'Zotero version number of the child note.',
  'comment.title': 'Rendered Comment title template. Used in generated notes and filenames.',
  'comment.vaultNotePath': 'Configured destination for the generated Comment note. Does not imply the file exists.',
  'commentsBase': 'Rendered base folder for Comment notes.',
  'comment.tags': 'Retained tags belonging to the child note, with .raw, .list, and .string views.',
  'comment.tagsCombined': 'Child-note and owning Reference tags, deduplicated by name.',
  'zt.itemURI': 'Zotero selection link for a child note or attachment.',
  'raw.comment': 'Zotero child-note record.',
  'comment.note': 'Child notes workbench columns: full Zotero note content, rendered with Markdown and HTML formatting when enabled.',
  'comment.dateAdded': 'Child notes workbench columns: local creation timestamp (YYYY-MM-DDTHH:mm:ss).',
  'comment.dateModified': 'Child notes workbench columns: local modification timestamp (YYYY-MM-DDTHH:mm:ss).',
  collections: 'Direct collection memberships of the reference. Loop over this list to read each collection.',
  'collections.name': 'Name of a direct reference collection. Available as collection.name in metadata profiles or a collection loop.',
  'collections.fullPathName': 'Full collection hierarchy, including the collection itself, with parent names separated by /.',
  zt: 'Library and item identifiers and links computed for this annotation.',
  raw: 'Zotero records, after global filters, before template-friendly fields are added.',
  'raw.annotation': 'Annotation record, including its data, version, and library metadata.',
  'raw.attachment': 'Containing attachment record.',
  'raw.reference': 'Top-level Zotero record, including standalone attachments and notes.',
  'annotation.key': 'Zotero item key of this annotation.',
  'annotation.version': 'Zotero version number of this annotation.',
  'annotation.itemType': 'Zotero item type; annotation for these records.',
  'annotation.parentItem': 'Zotero key of the containing attachment.',
  'annotation.annotationType': 'Annotation kind, such as highlight, underline, image, ink, or text.',
  'annotation.hasImage': 'True for image and ink annotations, independently of cached PNG availability or image importing. Available in all annotation templates and field filters.',
  'annotation.image': 'Exportable image object in body/property templates; empty before asset loading, when importing is disabled, or when a missing image is skipped. Render with {{ annotation.image | image_embed }} or image_embed: 160 for a thumbnail display.',
  'annotation.image.path': 'Vault-relative image destination in body/property templates, after the asset-path template is resolved. Also available through the assets list.',
  'annotation.annotationText': 'Highlighted or underlined text; absent for other annotation types.',
  'annotation.annotationComment': 'Comment entered on the annotation in Zotero.',
  'annotation.annotationColor': 'Annotation color as a hexadecimal color string.',
  'annotation.annotationPageLabel': 'Page label displayed by Zotero, which can differ from the physical page number.',
  'annotation.annotationPosition': 'Zotero position data encoded as JSON text.',
  'annotation.dateAdded': 'Local timestamp when this annotation was added to Zotero (YYYY-MM-DDTHH:mm:ss).',
  'annotation.dateModified': 'Local timestamp of the latest Zotero annotation edit (YYYY-MM-DDTHH:mm:ss).',
  'annotation.highlight': 'Highlighted text (annotationText).',
  'annotation.comment': 'User comment (annotationComment).',
  'annotation.compiledText': 'Highlight and comment, trimmed and joined with a newline; empty components are omitted.',
  'annotation.combinedHighlightImageComment': 'Highlight, image, and comment sections for Text or image columns. Only comments have a display label; empty sections are omitted. Text templates, search, and tabular exports use the highlight and comment text.',
  'annotation.combinedHighlightImageComment.string': 'Highlight and comment text without images or display labels, joined with a newline.',
  'annotation.heading': 'Rendered Heading template from settings; available after heading rendering.',
  'annotation.annotationSortIndex': 'Native Zotero text sort key for reading order within the attachment, preserved unchanged.',
  'annotation.page': 'One-based page from annotationPosition.pageIndex, or null.',
  'annotation.tagsCombined': 'Combined retained Reference and annotation tags, unique by name. Reference tags come first; first source record wins.',
  'reference.key': 'Zotero item key of the top-level reference.',
  'reference.version': 'Zotero version number of the top-level reference.',
  'reference.itemType': 'Zotero item type of the top-level reference, including journalArticle, book, attachment, or note.',
  'reference.title': 'Title of the top-level reference.',
  'reference.shortTitle': 'Abbreviated title entered in Zotero.',
  'reference.abstractNote': 'Abstract or summary entered in Zotero.',
  'reference.publicationTitle': 'Journal or other publication containing the reference.',
  'reference.journalAbbreviation': 'Abbreviated journal name.',
  'reference.volume': 'Publication volume.',
  'reference.issue': 'Publication issue.',
  'reference.pages': 'Page range of the reference.',
  'reference.publisher': 'Publisher of the reference.',
  'reference.place': 'Place of publication.',
  'reference.edition': 'Publication edition.',
  'reference.language': 'Language recorded for the reference.',
  'reference.DOI': 'Digital object identifier of the reference.',
  'reference.ISBN': 'International Standard Book Number.',
  'reference.ISSN': 'International Standard Serial Number.',
  'reference.url': 'Web address of the reference.',
  'reference.accessDate': 'Date the online reference was accessed.',
  'reference.extra': 'Free-form Extra field from Zotero.',
  'reference.dateAdded': 'Local timestamp when the reference was added to Zotero (YYYY-MM-DDTHH:mm:ss).',
  'reference.dateModified': 'Local timestamp of the latest Zotero reference edit (YYYY-MM-DDTHH:mm:ss).',
  'reference.authors': 'First populated role: item-type primary creator role, then editor, director, contributor (ZotLit convention).',
  'reference.creators': 'All reference creators in Zotero order.',
  'reference.authorCreators': 'Only reference creators with creatorType author.',
  'reference.collections': 'Native Zotero collection keys.',
  'reference.collectionNames': 'List of names of the reference’s collections.',
  'reference.compiledTitleAbstract': 'Title and abstractNote, trimmed and joined with a newline; empty components are omitted.',
  'reference.compiledTitleAbstractCreators': 'Title, abstractNote, and all creator names (comma-separated), joined with newlines; empty components are omitted.',
  'reference.compiledTitleAbstractTags': 'Title, abstractNote, and native reference tag names (comma-separated), joined with newlines; empty components are omitted.',
  'reference.compiledTitleAbstractCollectionNames': 'Title, abstractNote, and direct collection names (comma-separated), joined with newlines; empty components are omitted.',
  'reference.citationKey': 'Native citation key, then Better BibTeX (when enabled), then Citation Key in Extra. Empty if unavailable.',
  'reference.citation': 'Citation forms computed from Zotero metadata. Select .apaLong, .apaShort, or .bibtex.',
  'reference.citation.apaLong': 'Full APA 7 reference as plain text, including publication details when available. Used in the default bibliographic-note title when available.',
  'reference.citation.bibtex': 'BibTeX entry using the citation key, falling back to the Zotero item key.',
  'reference.citation.apaShort': 'APA 7 parenthetical citation as plain text, such as (Lovelace, 2024). Formatted independently of other references.',
  'bibliographicNote.title': 'Rendered Note title template from Bibliographic notes settings. Available wherever the parent reference is available, including annotation and bibliographic-note templates.',
  'reference.date': 'Parsed Zotero date, preserving precision and original text; direct rendering gives ISO date or original text.',
  'reference.date.raw': 'Original Zotero date string.',
  'reference.date.kind': 'date, yearMonth, year, or text.',
  'reference.date.year': 'Numeric year, or null when absent. Text dates may supply an extracted year.',
  'reference.date.month': 'Month 1–12, or null when absent.',
  'reference.date.day': 'Day of month, or null when absent.',
  'reference.date.value': 'Temporal.PlainDate or Temporal.PlainYearMonth; null for year and text kinds. Use the date filter for formatting.',
  'reference.date.text': 'Text kind only: user date text without the database date prefix.',
  'attachment.key': 'Zotero item key of the containing attachment.',
  'attachment.version': 'Zotero version number of the containing attachment.',
  'attachment.itemType': 'Zotero item type; attachment for these records.',
  'attachment.parentItem': 'Zotero key of the immediate parent item; absent for standalone attachments.',
  'attachment.title': 'Title of the containing attachment.',
  'attachment.filename': 'Filename of the attachment when supplied by Zotero.',
  'attachment.contentType': 'Attachment MIME type, such as application/pdf.',
  'attachment.linkMode': 'Zotero storage or link mode of the attachment.',
  'attachment.path': 'Native linked-file path, when supplied by Zotero.',
  'attachment.url': 'Source web address of the attachment, when available.',
  'zt.library': 'Zotero library metadata: type, id, and name when available.',
  'zt.library.type': 'Library type: user or group.',
  'zt.library.id': 'User account or group identifier.',
  'zt.library.name': 'Display name of the Zotero library, when available.',
  'zt.libraryType': 'Library type: user or group.',
  'zt.libraryID': 'User account or group identifier; distinct from the local database library ID.',
  'zt.libraryIdentity': 'Library identity used to distinguish annotation identities across libraries.',
  'zt.itemKey': 'Zotero key of this annotation.',
  'zt.attachmentKey': 'Zotero key of the containing attachment.',
  'zt.referenceKey': 'Zotero key of the top-level reference.',
  'zt.itemID': 'Local database item ID of the annotation; database connections only.',
  'zt.attachmentID': 'Local database item ID of the attachment; database connections only.',
  'zt.referenceID': 'Local database item ID of the reference; database connections only.',
  'zt.localLibraryID': 'Local Zotero database library ID; database connections only.',
  'zt.referenceURI': 'Select the top-level reference in Zotero.',
  'zt.attachmentURI': 'Open the containing attachment in Zotero.',
  'zt.annotationURI': 'Open this annotation inside its attachment in Zotero.',
  'zt.stableID': 'Library identity and annotation key combined into an identifier.',
  'zt.blockID': 'Rendered Block ID template from settings; used by the default body for block links. Derived fields may depend on it unless that creates a circular dependency.',
};

const fieldTypes: Record<string, string> = {
  annotation: 'Object', reference: 'Object', attachment: 'Object', comment: 'Object', 'comment.version': 'Number', collections: 'List', zt: 'Object', raw: 'Object',
  'raw.annotation': 'Object', 'raw.attachment': 'Object', 'raw.reference': 'Object',
  'annotation.version': 'Number', 'annotation.page': 'Number or empty',
  'annotation.hasImage': 'Boolean', 'annotation.image': 'Object or empty',
  'reference.version': 'Number', 'attachment.version': 'Number', 'reference.collections': 'List', 'reference.collectionNames': 'List',
  'reference.citation': 'Object',
  bibliographicNote: 'Object',
  'annotation.combinedHighlightImageComment': 'Object',
  'reference.date': 'Object or empty', 'zt.library': 'Object', 'zt.library.id': 'Number', 'zt.libraryID': 'Number',
  'zt.itemID': 'Number', 'zt.attachmentID': 'Number', 'zt.referenceID': 'Number', 'zt.localLibraryID': 'Number',
};

/** Reading fields never adds export properties or writes settings. */
export function templateFields(contexts: NoteLinkContext[]): TemplateField[] {
  const fields = new Map<string, TemplateField>();
  const add = (name: string, type: string, description = '') => {
    const previous = fields.get(name);
    fields.set(name, { name, type: previous && previous.type !== type ? 'Varies' : type,
      description: descriptions[name] ?? description });
  };
  const visit = (value: unknown, name: string): void => {
    const type = Array.isArray(value) ? 'List' : isObject(value) ? 'Object' : value === null ? 'Empty' : typeof value === 'number' ? 'Number' : typeof value === 'boolean' ? 'Boolean' : 'Text';
    add(name, type, name.startsWith('raw.') ? `Zotero record field (${name.slice(4)}).`
      : name.startsWith('zt.') ? 'Zotero library or item identification.' : `Native Zotero field (${name}). Availability depends on item type and data.`);
    if (isObject(value)) for (const [key, child] of Object.entries(value)) visit(child, `${name}.${key}`);
    if (Array.isArray(value)) for (const entry of value) {
      if (isObject(entry)) for (const [key, child] of Object.entries(entry)) visit(child, `${name}.${key}`);
    }
  };
  for (const context of contexts) {
    for (const scope of ['annotation', 'comment', 'reference', 'attachment', 'zt', 'collections', 'raw'] as const) {
      if (scope in context) visit((context as unknown as Record<string, unknown>)[scope], scope);
    }
  }
  for (const name of ['annotation.compiledText', 'reference.compiledTitleAbstract', 'reference.compiledTitleAbstractCreators',
    'reference.compiledTitleAbstractTags', 'reference.compiledTitleAbstractCollectionNames']) add(name, 'Text');
  for (const prefix of ['comment.tags', 'comment.tagsCombined', 'reference.authors', 'reference.creators', 'reference.authorCreators', 'reference.tags', 'annotation.tags', 'annotation.tagsCombined']) {
    const creators = ['reference.authors', 'reference.creators', 'reference.authorCreators'].includes(prefix);
    add(prefix, 'Object', creators ? 'Creator names and source records.' : 'Tag names and source records.');
    add(prefix + '.raw', 'List', creators ? 'Native creator records, including creatorType and firstName/lastName or name.'
      : prefix.endsWith('Processed') ? 'Retained tag records with transformed tag names and original metadata such as type.' : 'Native tag records with tag and type when present.');
    add(prefix + '.string', 'Text', 'Names joined with comma and space.');
    add(prefix + '.list', 'List', 'Names as separate strings. Choose the List property type and use a direct expression such as {{ annotation.tagsCombined.list }} to preserve the items.');
  }
  for (const field of ['raw', 'kind', 'text', 'year', 'month', 'day', 'value']) {
    const name = 'reference.date.' + field;
    if (!fields.has(name)) add(name, ['year', 'month', 'day'].includes(field) ? 'Number or empty' : field === 'value' ? 'Temporal or empty' : 'Text');
  }
  for (const name of Object.keys(descriptions)) if (!fields.has(name)) add(name, fieldTypes[name] ?? 'Text');
  fields.set('annotation.image', { name: 'annotation.image', type: 'Object or empty', description: descriptions['annotation.image']! });
  add('annotation.vaultNotePath', 'Text', 'Configured vault-relative annotation note destination, including .md, whether or not the note exists. Available in annotation templates, workbench fields, and Liquid-enabled settings. Circular destination dependencies report an error.');
  add('targetPath', 'Text', 'Linked-note content/property templates only: resolved vault-relative linked note path, including .md.');
  add('targetTitle', 'Text', 'Linked-note content/property templates only: rendered link title, or the destination filename without .md when the title is blank.');
  add('annotationsBase', 'Text', 'Resolved annotation base folder; available after rendering the base-folder template.');
  add('bibliographicNotesBase', 'Text', 'Resolved bibliographic-note base directory. Available in annotation and bibliographic-note templates when a parent reference exists.');
  add('bibliographicNote.vaultNotePath', 'Text', 'Configured vault-relative bibliographic note destination, including .md, whether or not the note exists. Available in annotation and bibliographic-note templates, workbench fields, and Liquid-enabled settings. Circular destination dependencies report an error.');
  add('tag', 'Object', 'Tags workbench: current tag or virtual union row. Metadata profile links: current native tag record with name and type added.');
  add('tag.name', 'Text', 'Tags workbench: displayed tag name or conflation label. Tag metadata profiles: current selected tag name after global filters and profile selection.');
  add('tag.names', 'List', 'Tags workbench: distinct original Zotero tag names represented by the row.');
  add('tag.color', 'Text', 'Tags workbench: hex color, empty when uncolored, Mixed for different union member colors, or Unavailable when the reader cannot supply colors.');
  add('tag.library', 'Text', 'Tags workbench: library display name, or qualified identity when unnamed.');
  add('tag.libraries', 'List', 'Tags workbench: stable library identities for the row. Conflation stays within each library.');
  add('tag.members', 'List', 'Tags workbench: original tags, each with name, color, and a library object containing type, id, and optional name.');
  add('tag.counts', 'Object', 'Tags workbench: distinct direct assignments in the current scope. No inherited assignments.');
  for (const kind of ['references', 'comments', 'attachments', 'annotations']) add(`tag.counts.${kind}`, 'Number', `Tags workbench: directly assigned ${kind === 'comments' ? 'Child notes' : kind}. Standalone attachments count in both References and Attachments.`);
  add('tag.type', 'Number', 'Metadata profiles: 0 for manual tags (including missing native type), 1 for automatic tags.');
  add('collection', 'Object', 'Annotation and bibliographic note links with Reference collections: current collection, including native fields and fullPathName.');
  add('collection.name', 'Text', 'Current collection name in a metadata profile, or when looping over collections.');
  add('collection.fullPathName', 'Text', 'Current collection name preceded by all parent collection names, separated by /.');
  add('name', 'Text', 'Metadata profiles: current tag.name or collection.name.');
  add('assets', 'List', 'Imported assets in body/property templates. Each entry has key, kind, extension, and path; loop with {% for asset in assets %}.');
  for (const field of ['key', 'kind', 'extension']) add(`asset.${field}`, 'Text', 'Available in the asset-path template, or when looping over assets.');
  add('asset.path', 'Text', 'Available when looping over imported assets in body/property templates.');
  add('document.title', 'Text', 'Aggregate annotation document filename and base-folder templates: title entered in the generation dialog.');
  add('document.count', 'Number', 'Aggregate annotation document filename and base-folder templates: number of selected annotations.');
  return [...fields.values()].sort((a, b) => a.name.localeCompare(b.name));
}
