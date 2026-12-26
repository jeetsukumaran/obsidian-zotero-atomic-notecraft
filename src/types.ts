import type { ReferenceDate } from './reference-date';
import type { ReferenceMode, SearchEngine, SearchTarget, SearchSyntax } from './workbench/reference-search';
import type { WorkbenchSortField, WorkbenchSortDirection } from './workbench/sorting';
import type { AnnotationContent } from './annotation-content';

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type Fields = Record<string, Json>;

export interface ZoteroRecord {
  /** Opaque original-tag comparison for Zotero writes after catalog filtering. */
  originalTagDigest?: string;
  key: string;
  version: number;
  data: Fields;
  library?: { type: 'user' | 'group'; id: number; name?: string; [key: string]: Json | undefined };
  meta?: Fields;
  links?: Fields;
  /** Local reader details; never part of Zotero metadata export. */
  local?: { itemID: number; libraryID: number; libraryIdentity: string; attachmentPath?: string };
  /** Optional Better BibTeX lookup, separate from Zotero's own fields. */
  citationKey?: string;
  /** Primary creator role from Zotero's item-type schema, separate from item metadata. */
  primaryCreatorType?: string | null;
}

export interface NameValues { raw: Fields[]; string: string; list: string[]; }

export interface ReferenceCitations { apaLong: string; apaShort: string; bibtex: string; }

export interface ReferenceFields extends Record<string, unknown> {
  citation?: ReferenceCitations;
  authors?: NameValues;
  creators?: NameValues;
  authorCreators?: NameValues;
  tags?: NameValues;
  date?: ReferenceDate | null;
  collectionNames?: string[];
  citationKey?: string;
  compiledTitleAbstract?: string;
  compiledTitleAbstractCreators?: string;
  compiledTitleAbstractTags?: string;
  compiledTitleAbstractCollectionNames?: string;
}

/** Resolved Obsidian page fields, separate from the Zotero reference metadata. */
export interface BibliographicNoteFields {
  title?: string;
  /** Configured vault-relative destination, including .md; does not imply existence. */
  vaultNotePath?: string;
}

export interface AnnotationContext {
  annotationsBase?: string;
  bibliographicNotesBase?: string;
  annotation: Record<string, unknown> & {
    vaultNotePath?: string;
    highlight: string; comment: string; compiledText: string; heading: string; page: number | null;
    combinedHighlightImageComment: AnnotationContent;
    hasImage: boolean;
    image: { path: string } | null;
    tags: NameValues; tagsCombined: NameValues;
  };
  attachment: Fields;
  reference: ReferenceFields;
  bibliographicNote?: BibliographicNoteFields;
  collections: Fields[];
  zt: {
    library: Fields;
    libraryType: 'user' | 'group';
    libraryID: number;
    libraryIdentity: string;
    itemKey: string;
    attachmentKey: string;
    referenceKey: string;
    stableID: string;
    blockID: string;
    referenceURI: string;
    attachmentURI: string;
    annotationURI: string;
    itemID?: number;
    attachmentID?: number;
    referenceID?: number;
    localLibraryID?: number;
  };
  raw: { annotation: ZoteroRecord; attachment: ZoteroRecord; reference?: ZoteroRecord };
}

export interface Catalog {
  tagLibraries?: TagLibrary[];
  queryFields?: string[];
  queryFieldsByType?: Record<string, string[]>;
  queryFieldMappings?: Record<string, Record<string, string>>;
  /** Complete source records, including references with no annotations. */
  items: ZoteroRecord[];
  annotations: AnnotationContext[];
  references: ReferenceContext[];
  comments?: CommentContext[];
  attachments?: AttachmentContext[];
  collections: ZoteroRecord[];
  warnings: string[];
}

export interface TagColor { name: string; color: string; }
export interface TagLibrary { library: NonNullable<ZoteroRecord['library']>; colors?: TagColor[]; }

/** Reference rendering does not inherit values from an arbitrary selected annotation. */
export interface ReferenceContext {
  reference: ReferenceFields;
  bibliographicNote?: BibliographicNoteFields;
  collections: Fields[];
  bibliographicNotesBase?: string;
  zt: Pick<AnnotationContext['zt'], 'library' | 'libraryType' | 'libraryID' | 'libraryIdentity' | 'referenceKey' | 'referenceURI' | 'referenceID' | 'localLibraryID'>;
  raw: { reference: ZoteroRecord };
}

export interface ItemFields extends Record<string, unknown> {
  key: string; version: number; tags: NameValues; tagsCombined: NameValues;
}

/** A separate Zotero note item; annotation comments and attachment note fields are not Comment rows. */
export interface CommentContext extends ReferenceContext {
  comment: ItemFields & { note: string; title: string; vaultNotePath?: string };
  commentsBase?: string;
  zt: ReferenceContext['zt'] & { stableID: string; itemKey: string; itemURI: string };
  raw: ReferenceContext['raw'] & { comment: ZoteroRecord };
}

export interface AttachmentContext extends ReferenceContext {
  attachment: ItemFields;
  zt: ReferenceContext['zt'] & { stableID: string; itemKey: string; itemURI: string; attachmentKey: string; attachmentURI: string };
  raw: ReferenceContext['raw'] & { attachment: ZoteroRecord };
}

export type ItemContext = CommentContext | AttachmentContext;
export type NoteLinkContext = AnnotationContext | ReferenceContext | ItemContext;

export type PropertyType = 'text' | 'list' | 'number' | 'checkbox' | 'date' | 'datetime' | 'tags';

export interface NoteProperty {
  name: string;
  template: string;
  type: PropertyType;
  emptyValue?: 'keep' | 'skip';
}

export interface LinkedNoteProperty extends NoteProperty {
  ifExists?: 'append' | 'overwrite' | 'skip';
}

export type NoteLinkSource = 'comment-tags' | 'comment-and-reference-tags' | 'annotation-tags' | 'annotation-and-reference-tags' | 'reference-tags' | 'reference-collections';

export type PropertyErrorPolicy = 'stop' | 'ask' | 'skip-log' | 'skip-warn' | 'skip-silent';

export interface MetadataSelection {
  source: NoteLinkSource;
  includeManualTags: boolean;
  includeAutomaticTags: boolean;
  inclusionPatterns?: string[];
  exclusionPatterns: string[];
}

export interface MetadataPropertyProfile extends MetadataSelection {
  name: string;
  properties: NoteProperty[];
}

export interface NoteLinkMapping extends MetadataSelection {
  propertyName: string;
  baseDirectory: string;
  pathTemplate: string;
  titleTemplate: string;
  linkedNote: LinkedNoteSettings;
}

export interface LinkedNoteSettings {
  create: boolean;
  update: boolean;
  creationMode: 'template' | 'typed-note-workflows';
  noteType: string;
  typeSource: 'fixed' | 'inline' | 'file';
  typeMappings: string;
  typeMappingPath: string;
  titleTemplate: string;
  source: TemplateSource;
  template: string;
  templatePath: string;
  properties: LinkedNoteProperty[];
  backlinkProperty: string;
  backlinkEnabled: boolean;
}

export interface WorkbenchField { name: string; template: string; }
export type ColumnWidthPreference = 'default' | 'compact' | 'short' | 'long' | 'extra-long';
export type ColumnContent = 'text' | 'number' | 'color' | 'list' | 'image' | 'highlight-or-image' | 'text-or-image' | 'has-image';
export type ColumnHeaderDisplay = 'text' | 'icon' | 'both';
export interface ColumnHeaderIcon { kind: 'emoji' | 'lucide'; value: string; }
export interface WorkbenchColumn extends WorkbenchField {
  headerIcon?: ColumnHeaderIcon;
  headerDisplay?: ColumnHeaderDisplay;
  textFormat?: 'auto' | 'markdown' | 'plain';
  content?: ColumnContent;
  imageSize?: number;
  widthPreference?: ColumnWidthPreference;
  wrap?: boolean;
}

export type FilterTarget = 'references' | 'comments' | 'annotations' | 'tags';
export interface FilterRule {
  field: string;
  predicate: 'contains' | 'not-contains' | 'equals' | 'not-equals' | 'starts-with' | 'ends-with' | 'is-empty' | 'is-not-empty' | 'is-any-of' | 'is-none-of';
  value: string | string[];
}
export interface FilterSet { enabled: boolean; rules: FilterRule[]; }
export type FilterMode = 'inclusions' | 'exclusions';
export type TargetFilters = Record<FilterMode, FilterSet>;
export type GlobalFilters = { enabled: boolean } & Record<FilterTarget, TargetFilters>;

export type TemplateSource = 'inline' | 'file';
export type TemplateKind = 'heading' | 'filename' | 'assetPath' | 'body' | 'bibliographicNoteFilename' | 'bibliographicNoteTitle' | 'bibliographicNoteBody' | 'commentFilename' | 'commentTitle' | 'commentBody';
export type MissingImagePolicy = 'abort' | 'export';

export interface TagViewExpression {
  mode: 'template' | 'regex';
  template: string;
  pattern: string;
  replacement: string;
  flags: string;
}

export interface Settings {
  tagWorkbenchColumns: WorkbenchColumn[];
  tagWorkbenchGrouping: TagViewExpression;
  tagWorkbenchConflation: TagViewExpression;
  propertyErrorPolicy: PropertyErrorPolicy;
  commentMetadataProperties: MetadataPropertyProfile[];
  annotationMetadataProperties: MetadataPropertyProfile[];
  bibliographicNoteMetadataProperties: MetadataPropertyProfile[];
  renderMarkdown: boolean;
  maximumDefaultSidebarWidth: number;
  autoCreateAnnotationNote: boolean;
  autoCreateBibliographicNote: boolean;
  referenceWorkbenchDefaultSortField: WorkbenchSortField;
  referenceWorkbenchDefaultSortDirection: WorkbenchSortDirection;
  referenceWorkbenchColumnsVersion: number;
  referenceWorkbenchColumns: WorkbenchColumn[];
  referenceWorkbenchSearchFields: WorkbenchField[];
  referenceWorkbenchSearchColumns: boolean;
  referenceWorkbenchSearchReference: boolean;
  referenceWorkbenchSearchSyntax: SearchSyntax;
  referenceWorkbenchSearchTarget: SearchTarget;
  referenceWorkbenchReferenceMode: ReferenceMode;
  referenceWorkbenchSearchEngine: SearchEngine;
  attachmentWorkbenchSearchFields: WorkbenchField[];
  attachmentWorkbenchSearchColumns: boolean;
  attachmentWorkbenchSearchReference: boolean;
  attachmentWorkbenchSearchSyntax: SearchSyntax;
  attachmentWorkbenchSearchTarget: SearchTarget;
  attachmentWorkbenchReferenceMode: ReferenceMode;
  attachmentWorkbenchSearchEngine: SearchEngine;
  attachmentWorkbenchColumns: WorkbenchColumn[];
  attachmentWorkbenchDefaultGroup: 'none' | 'reference';
  attachmentWorkbenchDefaultSortField: WorkbenchSortField;
  attachmentWorkbenchDefaultSortDirection: WorkbenchSortDirection;
  commentWorkbenchSearchFields: WorkbenchField[];
  commentWorkbenchSearchColumns: boolean;
  commentWorkbenchSearchReference: boolean;
  commentWorkbenchSearchSyntax: SearchSyntax;
  commentWorkbenchSearchTarget: SearchTarget;
  commentWorkbenchReferenceMode: ReferenceMode;
  commentWorkbenchSearchEngine: SearchEngine;
  commentWorkbenchColumns: WorkbenchColumn[];
  commentWorkbenchDefaultGroup: 'none' | 'reference';
  commentWorkbenchDefaultSortField: WorkbenchSortField;
  commentWorkbenchDefaultSortDirection: WorkbenchSortDirection;
  bulkOpenWarningThreshold: number;
  annotationWorkbenchDefaultGroup: 'none' | 'reference';
  annotationWorkbenchDefaultSortField: WorkbenchSortField;
  annotationWorkbenchDefaultSortDirection: WorkbenchSortDirection;
  annotationWorkbenchColumnsVersion: number;
  annotationWorkbenchColumns: WorkbenchColumn[];
  annotationWorkbenchSearchFields: WorkbenchField[];
  annotationWorkbenchSearchColumns: boolean;
  annotationWorkbenchSearchReference: boolean;
  annotationWorkbenchSearchSyntax: SearchSyntax;
  annotationWorkbenchSearchTarget: SearchTarget;
  annotationWorkbenchReferenceMode: ReferenceMode;
  annotationWorkbenchSearchEngine: SearchEngine;
  connectionMethod: 'database' | 'http';
  databaseLibrary: string;
  endpoint: string;
  zoteroWriteIntervalSeconds: number;
  libraryType: 'user' | 'group';
  libraryID: string;
  betterBibtex: boolean;
  betterBibtexLibraryID: string;
  zoteroDataDirectory: string;
  commentsBase: string;
  commentFilenameSource: TemplateSource;
  commentFilenameTemplate: string;
  commentFilenameTemplatePath: string;
  commentTitleSource: TemplateSource;
  commentTitleTemplate: string;
  commentTitleTemplatePath: string;
  commentBodySource: TemplateSource;
  commentBodyTemplate: string;
  commentBodyTemplatePath: string;
  commentProperties: NoteProperty[];
  commentNoteLinks: NoteLinkMapping[];
  commentPreserveUnmanagedFields: boolean;
  commentBacklinkProperty: string;
  autoCreateCommentNote: boolean;
  attachmentRenameFile: boolean;
  tagEditorHideAssigned: boolean;
  annotationsBase: string;
  correspondingBibliographicNoteBacklinkProperty: string;
  bibliographicNotesBase: string;
  bibliographicNoteFilenameSource: TemplateSource;
  bibliographicNoteFilenameTemplate: string;
  bibliographicNoteFilenameTemplatePath: string;
  bibliographicNoteTitleSource: TemplateSource;
  bibliographicNoteTitleTemplate: string;
  bibliographicNoteTitleTemplatePath: string;
  bibliographicNoteBodySource: TemplateSource;
  bibliographicNoteBodyTemplate: string;
  bibliographicNoteBodyTemplatePath: string;
  bibliographicNoteProperties: NoteProperty[];
  bibliographicNoteLinks: NoteLinkMapping[];
  bibliographicNotePreserveUnmanagedFields: boolean;
  blockIDTemplate: string;
  filenameSource: TemplateSource;
  filenameTemplate: string;
  filenameTemplatePath: string;
  maxFilenameLength: number | null;
  headingSource: TemplateSource;
  headingTemplate: string;
  headingTemplatePath: string;
  importImages: boolean;
  missingImagePolicy: MissingImagePolicy;
  importAttachment: boolean;
  assetPathSource: TemplateSource;
  assetPathTemplate: string;
  assetPathTemplatePath: string;
  properties: NoteProperty[];
  annotationNoteLinks: NoteLinkMapping[];
  globalFilters: GlobalFilters;
  preserveUnmanagedFields: boolean;
  bodySource: TemplateSource;
  bodyTemplate: string;
  bodyTemplatePath: string;
}

export type DatabaseReadMode = 'auto' | 'reflink' | 'copy' | 'immutable';

/** Absolute machine paths are stored in Obsidian's device-local storage. */
export interface DeviceSettings {
  profileDirectory: string;
  dataDirectory: string;
  readMode: DatabaseReadMode;
}

export interface LibraryChoice { value: string; name: string; }

export interface QueryContent { item: ZoteroRecord; content?: string; indexState: 'indexed' | 'partial' | 'unindexed' | 'unavailable'; }

export interface ZoteroSource {
  loadTagLibraries?(): Promise<TagLibrary[]>;
  queryContent?(items: ZoteroRecord[]): Promise<QueryContent[]>;
  readonly dataDirectory?: string;
  loadCatalog(): Promise<Catalog>;
  attachmentFileURL(item: ZoteroRecord): Promise<string>;
}

export function libraryKey(library: { type: string; id: number } | undefined, key: string): string {
  return `${library?.type ?? 'user'}-${library?.id ?? 0}:${key}`;
}

export interface Asset {
  key: string;
  kind: 'image' | 'attachment';
  extension: string;
  bytes: Uint8Array;
}

export interface NoteDestination {
  path: string;
  title: string;
}

export interface AnnotationNoteDestination extends NoteDestination {
  context?: AnnotationContext;
  annotationsBase?: string;
}

/** Vault storage operations used by exports; paths are vault-relative. */
export interface VaultStore {
  exists(path: string): boolean;
  read(path: string): Promise<string>;
  readBinary(path: string): Promise<Uint8Array>;
  create(path: string, text: string): Promise<void>;
  createBinary(path: string, bytes: Uint8Array): Promise<void>;
  writeBinary(path: string, bytes: Uint8Array): Promise<void>;
  process(path: string, update: (text: string) => string): Promise<void>;
  processFrontMatter(path: string, update: (properties: Record<string, unknown>) => void): Promise<void>;
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function stringValue(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function propertyName(value: string): string {
  const name = value.trim();
  // eslint-disable-next-line no-control-regex -- Deliberately reject forbidden control characters in user-provided names and paths.
  if (!name || /[\r\n\x00]/.test(name)) throw new Error('Property names must be nonempty and contain no newlines.');
  return name;
}
