import { defaultGlobalFilters } from './filters';
import { loadMetadataPropertyProfile } from './metadata';
import { DEFAULT_WRITE_INTERVAL_SECONDS } from './workbench/write-client';
import { workbenchSearchTargets } from './workbench/configuration';
import { loadNoteLinkMapping } from './note-links';
import type { ColumnHeaderDisplay, Settings, WorkbenchColumn } from './types';
import { COLUMN_CONTENT, REFERENCE_COLUMN_CONTENT, COLUMN_WIDTH_PREFERENCES, DEFAULT_IMAGE_SIZE, displaysImages } from './workbench/columns';
import { REFERENCE_MODES, SEARCH_ENGINES, SEARCH_SYNTAX, referenceSearchEngine } from './workbench/reference-search';
import { DEFAULT_WORKBENCH_SORT, normalizeWorkbenchSort } from './workbench/sorting';
import { tagViewExpression } from './workbench/tag-expression';

export const DEFAULT_CORRESPONDING_BIBLIOGRAPHIC_NOTE_BACKLINK_PROPERTY = 'reference-annotations';

export const DEFAULT_HEADING = `{%- assign title = annotation.highlight | strip_html | single_line -%}
{%- if title == blank -%}{%- assign title = annotation.comment | strip_html | single_line -%}{%- endif -%}
{%- if title != blank -%}{{ title | clip: 120 }}{%- else -%}
{%- assign page = annotation.annotationPageLabel | default: annotation.page -%}
{%- if page != blank -%}Page {{ page }} · {% endif -%}Annotation {{ annotation.annotationSortIndex }}
{%- endif -%}`;

const FILENAME_KEY = '{% assign filenameKey = reference.citationKey | default: reference.creators.raw.first.lastName | default: reference.creators.raw.first.name | default: reference.key | default: attachment.key %}';

export const DEFAULT_BODY = `> [!annotation] @{{ reference.citationKey }}: {{ annotation.annotationPageLabel }}
> {% if zt.referenceURI != blank %}[Reference]({{ zt.referenceURI }}) · {% endif %}[Attachment]({{ zt.attachmentURI }}) · [Annotation]({{ zt.annotationURI }})
> {{ reference.title | single_line }}{% if annotation.annotationPageLabel != blank %}{% if reference.title != blank %} · {% endif %}p. {{ annotation.annotationPageLabel }}{% endif %}
>
{% if annotation.annotationText != blank %}{{ annotation.annotationText | blockquote: 2 }}
>
{% endif %}{% if annotation.image %}> {{ annotation.image | image_embed }}
>
{% endif %}{% for asset in assets %}{% if asset.kind == 'attachment' %}> [[{{ asset.path }}|Original attachment]]
>
{% endif %}{% endfor %}{% if annotation.annotationComment != blank %}{{ annotation.annotationComment | blockquote }}
{% endif %}
^{{ zt.blockID }}`;

function emojiHeader(value: string, headerDisplay: ColumnHeaderDisplay = 'text'): Pick<WorkbenchColumn, 'headerIcon' | 'headerDisplay'> {
  return { headerIcon: { kind: 'emoji', value }, headerDisplay };
}

export function defaultSettings(): Settings {
  return {
    tagWorkbenchGrouping: tagViewExpression(), tagWorkbenchConflation: tagViewExpression(),
    tagWorkbenchColumns: [
      { ...emojiHeader('🏷️'), name: 'Name', template: '{{ tag.name }}', content: 'text', widthPreference: 'extra-long', wrap: false },
      { ...emojiHeader('🎨'), name: 'Color', template: '{{ tag.color }}', content: 'color', widthPreference: 'compact', wrap: false },
      ...(['References', 'Child notes', 'Attachments', 'Annotations'] as const).map((name, index) => ({ ...emojiHeader(['📚', '📝', '📎', '🖍️'][index]!, 'icon'), name,
        template: `{{ tag.counts.${['references', 'comments', 'attachments', 'annotations'][index]} }}`, content: 'number' as const, widthPreference: 'compact' as const, wrap: false })),
    ],
    propertyErrorPolicy: 'skip-log',
    commentMetadataProperties: [],
    commentsBase: 'References/Comments',
    commentFilenameSource: 'inline',
    commentFilenameTemplate: '{{ zt.libraryIdentity }}/{{ comment.key }}',
    commentFilenameTemplatePath: '',
    commentTitleSource: 'inline',
    commentTitleTemplate: '{{ comment.note | strip_html | single_line | clip: 120 }}',
    commentTitleTemplatePath: '',
    commentBodySource: 'inline',
    commentBodyTemplate: '# {{ comment.title }}\n\n[Comment in Zotero]({{ zt.itemURI }}) · [Reference]({{ zt.referenceURI }})\n\n{{ comment.note }}',
    commentBodyTemplatePath: '',
    commentProperties: [
      { name: 'content-type', template: 'Reference--Comment', type: 'text' },
      { name: 'title', template: '{{ comment.title }}', type: 'text' },
      { name: 'comment-key', template: '{{ comment.key }}', type: 'text' },
      { name: 'date-added', template: '{{ comment.dateAdded }}', type: 'datetime' },
      { name: 'date-modified', template: '{{ comment.dateModified }}', type: 'datetime' },
      { name: 'reference-bibliographic-note', template: '[[{{ bibliographicNote.vaultNotePath }}]]', type: 'text' },
      { name: 'keywords', template: '{{ comment.tagsCombined.list }}', type: 'list' },
    ],
    commentNoteLinks: [],
    commentPreserveUnmanagedFields: false,
    commentBacklinkProperty: 'reference-comments',
    autoCreateCommentNote: false,
    tagEditorHideAssigned: false, attachmentRenameFile: true,
    annotationMetadataProperties: [],
    bibliographicNoteMetadataProperties: [],
    renderMarkdown: true,
    maximumDefaultSidebarWidth: 320,
    autoCreateAnnotationNote: false,
    autoCreateBibliographicNote: false,
    referenceWorkbenchDefaultSortField: DEFAULT_WORKBENCH_SORT.field,
    referenceWorkbenchDefaultSortDirection: DEFAULT_WORKBENCH_SORT.direction,
    referenceWorkbenchColumnsVersion: 3,
    referenceWorkbenchColumns: [
      { ...emojiHeader('🔑'), name: 'Key', template: '{{ reference.citationKey | default: reference.key }}', widthPreference: 'short', wrap: false },
      { ...emojiHeader('👥'), name: 'Authors', template: '{{ reference.authors.string | default: reference.creators.string }}', widthPreference: 'default', wrap: false },
      { ...emojiHeader('📅'), name: 'Year', template: '{{ reference.date.year }}', widthPreference: 'compact', wrap: false },
      { ...emojiHeader('📄'), name: 'Title', template: '{{ reference.title }}', widthPreference: 'extra-long', wrap: false },
      { ...emojiHeader('🏷️'), name: 'Tags', template: '{{ reference.tags.list }}', content: 'list', widthPreference: 'default', wrap: false },
      { ...emojiHeader('📥'), name: 'Date added', template: '{{ reference.dateAdded }}', widthPreference: 'short', wrap: false },
      { ...emojiHeader('🕒'), name: 'Date modified', template: '{{ reference.dateModified }}', widthPreference: 'short', wrap: false },
    ],
    referenceWorkbenchSearchFields: [],
    referenceWorkbenchSearchColumns: true,
    referenceWorkbenchSearchReference: true,
    referenceWorkbenchSearchSyntax: 'filters',
    referenceWorkbenchSearchTarget: 'references',
    referenceWorkbenchReferenceMode: 'titleCreatorYear',
    referenceWorkbenchSearchEngine: 'snapshot',
    attachmentWorkbenchSearchFields: [],
    attachmentWorkbenchSearchColumns: true,
    attachmentWorkbenchSearchReference: false,
    attachmentWorkbenchSearchSyntax: 'filters',
    attachmentWorkbenchSearchTarget: 'items',
    attachmentWorkbenchReferenceMode: 'titleCreatorYear',
    attachmentWorkbenchSearchEngine: 'snapshot',
    attachmentWorkbenchColumns: [
      { ...emojiHeader('📄'), name: 'Title', template: '{{ attachment.title | default: attachment.filename | default: attachment.key }}', widthPreference: 'long', wrap: false },
      { ...emojiHeader('🗂️'), name: 'Type', template: '{{ attachment.contentType }}', widthPreference: 'short', wrap: false },
      { ...emojiHeader('📎'), name: 'Filename', template: '{{ attachment.filename }}', widthPreference: 'long', wrap: false },
      { ...emojiHeader('📥'), name: 'Date added', template: '{{ attachment.dateAdded }}', widthPreference: 'short', wrap: false },
      { ...emojiHeader('🕒'), name: 'Date modified', template: '{{ attachment.dateModified }}', widthPreference: 'short', wrap: false },
    ],
    attachmentWorkbenchDefaultGroup: 'none',
    attachmentWorkbenchDefaultSortField: DEFAULT_WORKBENCH_SORT.field,
    attachmentWorkbenchDefaultSortDirection: DEFAULT_WORKBENCH_SORT.direction,
    commentWorkbenchSearchFields: [],
    commentWorkbenchSearchColumns: true,
    commentWorkbenchSearchReference: false,
    commentWorkbenchSearchSyntax: 'filters',
    commentWorkbenchSearchTarget: 'items',
    commentWorkbenchReferenceMode: 'titleCreatorYear',
    commentWorkbenchSearchEngine: 'snapshot',
    commentWorkbenchColumns: [
      { ...emojiHeader('📝'), name: 'Note', template: '{{ comment.note }}', textFormat: 'markdown', widthPreference: 'extra-long', wrap: true },
      { ...emojiHeader('📚'), name: 'Reference', template: '{{ reference.title }}', widthPreference: 'default', wrap: false },
      { ...emojiHeader('📥'), name: 'Date added', template: '{{ comment.dateAdded }}', widthPreference: 'short', wrap: false },
      { ...emojiHeader('🕒'), name: 'Date modified', template: '{{ comment.dateModified }}', widthPreference: 'short', wrap: false },
    ],
    commentWorkbenchDefaultGroup: 'none',
    commentWorkbenchDefaultSortField: DEFAULT_WORKBENCH_SORT.field,
    commentWorkbenchDefaultSortDirection: DEFAULT_WORKBENCH_SORT.direction,
    bulkOpenWarningThreshold: 50,
    annotationWorkbenchDefaultGroup: 'none',
    annotationWorkbenchDefaultSortField: 'column.Order',
    annotationWorkbenchDefaultSortDirection: 'asc',
    annotationWorkbenchColumnsVersion: 4,
    annotationWorkbenchColumns: [
      { ...emojiHeader('📚'), name: 'Reference', template: '{{ reference.citationKey | default: reference.title | default: attachment.title }}', widthPreference: 'short', wrap: false },
      { ...emojiHeader('🖍️'), name: 'Annotation', template: '{{ annotation.combinedHighlightImageComment }}', content: 'text-or-image', imageSize: DEFAULT_IMAGE_SIZE, widthPreference: 'extra-long', wrap: false },
      { ...emojiHeader('🏷️'), name: 'Annotation tags', template: '{{ annotation.tags.list }}', content: 'list', widthPreference: 'default', wrap: false },
      { ...emojiHeader('🏷️'), name: 'Reference tags', template: '{{ reference.tags.list }}', content: 'list', widthPreference: 'default', wrap: false },
      { ...emojiHeader('📥'), name: 'Created', template: '{{ annotation.dateAdded }}', widthPreference: 'short', wrap: false },
      { ...emojiHeader('🕒'), name: 'Modified', template: '{{ annotation.dateModified }}', widthPreference: 'short', wrap: false },
      { ...emojiHeader('🔢'), name: 'Order', template: '{{ annotation.annotationSortIndex }}', widthPreference: 'compact', wrap: false },
    ],
    annotationWorkbenchSearchFields: [],
    annotationWorkbenchSearchColumns: true,
    annotationWorkbenchSearchReference: true,
    annotationWorkbenchSearchSyntax: 'filters',
    annotationWorkbenchSearchTarget: 'references',
    annotationWorkbenchReferenceMode: 'titleCreatorYear',
    annotationWorkbenchSearchEngine: 'snapshot',
    connectionMethod: 'http',
    databaseLibrary: 'all',
    endpoint: 'http://127.0.0.1:23119',
    zoteroWriteIntervalSeconds: DEFAULT_WRITE_INTERVAL_SECONDS,
    libraryType: 'user',
    libraryID: '0',
    betterBibtex: false,
    betterBibtexLibraryID: '',
    zoteroDataDirectory: '',
    annotationsBase: 'References/Annotations',
    bibliographicNotesBase: 'References/Bibliographic notes',
    bibliographicNoteFilenameSource: 'inline',
    bibliographicNoteFilenameTemplate: '{% assign initial = reference.citationKey | default: reference.authors.raw.first.lastName | default: reference.authors.raw.first.name | default: reference.creators.raw.first.lastName | default: reference.creators.raw.first.name | default: reference.key %}{{ initial | slice: 0, 1 | upcase | sanitizeFilepath }}/{% assign filename = reference.citationKey | default: reference.key | sanitizeFilepath %}{% assign prefix = filename | slice: 0, 1 %}{% unless prefix == "@" %}@{% endunless %}{{ filename }}',
    bibliographicNoteFilenameTemplatePath: '',
    bibliographicNoteTitleSource: 'inline',
    bibliographicNoteTitleTemplate: '{{ reference.citation.apaLong | default: reference.title | default: reference.key }}',
    bibliographicNoteTitleTemplatePath: '',
    bibliographicNoteBodySource: 'inline',
    bibliographicNoteBodyTemplate: '',
    bibliographicNoteBodyTemplatePath: '',
    bibliographicNoteProperties: [
      { name: 'citation-key', template: '{{ reference.citationKey }}', type: 'text' },
      { name: 'authors', template: '{{ reference.authors.list | default: reference.creators.list }}', type: 'list' },
      { name: 'title', template: '{{ reference.title }}', type: 'text' },
      { name: 'year', template: '{{ reference.date.year }}', type: 'number' },
      { name: 'abstract', template: '{{ reference.abstractNote }}', type: 'text' },
      { name: 'citation', template: '{{ reference.citation.apaLong }}', type: 'text' },
      { name: 'keywords', template: '{{ reference.tags.list }}', type: 'list', emptyValue: 'keep' },
    ],
    bibliographicNoteLinks: [],
    bibliographicNotePreserveUnmanagedFields: false,
    correspondingBibliographicNoteBacklinkProperty: DEFAULT_CORRESPONDING_BIBLIOGRAPHIC_NOTE_BACKLINK_PROPERTY,
    blockIDTemplate: 'zotero-{{ zt.library.id }}-{{ annotation.key }}',
    filenameSource: 'inline',
    filenameTemplate: FILENAME_KEY + '{% assign directoryKey = reference.citationKey | default: reference.key | default: attachment.key %}{{ directoryKey | slice: 0, 1 | upcase | sanitizeFilepath }}/{{ directoryKey | sanitizeFilepath }}/{{ filenameKey | sanitizeFilepath }}--{{ annotation.annotationSortIndex }}--{{ annotation.heading | sanitizeFilepath }}',
    filenameTemplatePath: '',
    maxFilenameLength: null,
    headingSource: 'inline',
    headingTemplate: DEFAULT_HEADING,
    headingTemplatePath: '',
    importImages: true,
    missingImagePolicy: 'abort',
    importAttachment: false,
    assetPathSource: 'inline',
    assetPathTemplate: FILENAME_KEY + '/{{ annotationsBase }}/_assets/{{ filenameKey | sanitizeFilepath }}-{{ annotation.key }}-{{ asset.key }}',
    assetPathTemplatePath: '',
    properties: [
      { name: 'content-type', template: 'Reference--Annotation', type: 'text' },
      { name: 'date-added', template: '{{ annotation.dateAdded }}', type: 'datetime' },
      { name: 'date-modified', template: '{{ annotation.dateModified }}', type: 'datetime' },
      { name: 'reference-citation-key', template: '{{ reference.citationKey }}', type: 'text' },
      { name: 'reference-citation', template: '{{ reference.citation.apaLong }}', type: 'text' },
      { name: 'reference-authors', template: '{{ reference.authors.list | default: reference.creators.list }}', type: 'list' },
      { name: 'reference-year', template: '{{ reference.date.year }}', type: 'number' },
      { name: 'reference-title', template: '{{ reference.title }}', type: 'text' },
      { name: 'reference-bibliographic-note', template: '[[{{bibliographicNote.vaultNotePath}}]]', type: 'text' },
      { name: 'title', template: '{{ annotation.heading }}', type: 'text' },
      { name: 'annotation-key', template: '{{ annotation.key }}', type: 'text' },
      { name: 'annotation-color', template: '{{ annotation.annotationColor }}', type: 'text' },
      { name: 'annotation-page-label', template: '{{ annotation.annotationPageLabel }}', type: 'text' },
      { name: 'keywords', template: '{{ annotation.tagsCombined.list }}', type: 'list', emptyValue: 'keep' },
    ],
    annotationNoteLinks: [],
    globalFilters: defaultGlobalFilters(),
    preserveUnmanagedFields: false,
    bodySource: 'inline',
    bodyTemplate: DEFAULT_BODY,
    bodyTemplatePath: '',
  };
}

export function migrateCitationName(value: string): string {
  return value.replace(/\breference\.citation\.(apa_long|apa_short|apa)\b/g,
    (_, name: string) => `reference.citation.${name === 'apa_long' ? 'apaLong' : 'apaShort'}`);
}

function migrateCitationSettings(value: unknown): unknown {
  if (typeof value === 'string') return migrateCitationName(value);
  if (Array.isArray(value)) return value.map(migrateCitationSettings);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, field]) => [key, migrateCitationSettings(field)]));
  return value;
}

export function loadSettings(saved: Partial<Settings> | null): Settings {
  saved = migrateCitationSettings(saved) as typeof saved;
  const defaults = defaultSettings();
  const settings = Object.fromEntries(Object.entries(defaults).map(([key, value]) => [key, saved?.[key as keyof Settings] ?? value])) as unknown as Settings;
  if (!['stop', 'ask', 'skip-log', 'skip-warn', 'skip-silent'].includes(settings.propertyErrorPolicy)) settings.propertyErrorPolicy = defaults.propertyErrorPolicy;
  if (!Number.isFinite(settings.zoteroWriteIntervalSeconds) || settings.zoteroWriteIntervalSeconds < 0) settings.zoteroWriteIntervalSeconds = defaults.zoteroWriteIntervalSeconds;
  settings.globalFilters = structuredClone({ ...defaultGlobalFilters(), ...settings.globalFilters });
  settings.commentMetadataProperties = settings.commentMetadataProperties.map(loadMetadataPropertyProfile);
  settings.commentProperties = structuredClone(settings.commentProperties);
  settings.commentNoteLinks = settings.commentNoteLinks.map(loadNoteLinkMapping);
  settings.annotationMetadataProperties = settings.annotationMetadataProperties.map(loadMetadataPropertyProfile);
  settings.bibliographicNoteMetadataProperties = settings.bibliographicNoteMetadataProperties.map(loadMetadataPropertyProfile);
  settings.renderMarkdown = settings.renderMarkdown !== false;
  if (!Number.isInteger(settings.maximumDefaultSidebarWidth) || settings.maximumDefaultSidebarWidth < 180 || settings.maximumDefaultSidebarWidth > 600) settings.maximumDefaultSidebarWidth = defaults.maximumDefaultSidebarWidth;
  if (!Object.hasOwn(workbenchSearchTargets('annotations'), settings.annotationWorkbenchSearchTarget)) settings.annotationWorkbenchSearchTarget = defaults.annotationWorkbenchSearchTarget;
  if (!Object.hasOwn(REFERENCE_MODES, settings.annotationWorkbenchReferenceMode)) settings.annotationWorkbenchReferenceMode = defaults.annotationWorkbenchReferenceMode;
  if (!Object.hasOwn(SEARCH_ENGINES, settings.annotationWorkbenchSearchEngine)) settings.annotationWorkbenchSearchEngine = defaults.annotationWorkbenchSearchEngine;
  settings.annotationWorkbenchSearchEngine = referenceSearchEngine(settings.annotationWorkbenchReferenceMode, settings.annotationWorkbenchSearchEngine);
  if (!Number.isSafeInteger(settings.bulkOpenWarningThreshold) || settings.bulkOpenWarningThreshold < 0) settings.bulkOpenWarningThreshold = defaults.bulkOpenWarningThreshold;
  settings.annotationNoteLinks = settings.annotationNoteLinks.map(loadNoteLinkMapping);
  settings.properties = structuredClone(settings.properties);
  settings.bibliographicNoteProperties = structuredClone(settings.bibliographicNoteProperties);
  settings.bibliographicNoteLinks = settings.bibliographicNoteLinks.map(loadNoteLinkMapping);
  // Rename the built-in column, retaining its presentation and custom columns.
  settings.annotationWorkbenchColumns = settings.annotationWorkbenchColumns.map(field =>
    field.name === 'Tags' && field.template === '{{ annotation.tagsCombined.string }}' ? { ...field, name: 'Keywords' } : field);
  // Upgrade the built-in tag template once; retain custom templates and presentation.
  if ((saved?.annotationWorkbenchColumnsVersion ?? 0) < 4) settings.annotationWorkbenchColumns = settings.annotationWorkbenchColumns.map(field =>
    field.name === 'Keywords' && field.template === '{{ annotation.tagsCombined.string }}' && (field.content ?? 'text') === 'text'
      ? { ...field, template: '{{ annotation.tagsCombined.list }}', content: 'list' } : field);
  settings.annotationWorkbenchColumnsVersion = defaults.annotationWorkbenchColumnsVersion;
  settings.annotationWorkbenchColumns = settings.annotationWorkbenchColumns.map(field => ({ ...field,
    ...(field.content !== undefined ? { content: Object.hasOwn(COLUMN_CONTENT, field.content) ? field.content : 'text' } : {}),
    ...(displaysImages(field.content) ? { imageSize: Number.isSafeInteger(field.imageSize) && field.imageSize! >= 24 && field.imageSize! <= 512 ? field.imageSize : DEFAULT_IMAGE_SIZE } : {}),
    widthPreference: field.widthPreference && Object.hasOwn(COLUMN_WIDTH_PREFERENCES, field.widthPreference) ? field.widthPreference : 'default',
    wrap: field.wrap === true,
  }));
  if (!Object.hasOwn(workbenchSearchTargets('references'), settings.referenceWorkbenchSearchTarget)) settings.referenceWorkbenchSearchTarget = defaults.referenceWorkbenchSearchTarget;
  if (!Object.hasOwn(REFERENCE_MODES, settings.referenceWorkbenchReferenceMode)) settings.referenceWorkbenchReferenceMode = defaults.referenceWorkbenchReferenceMode;
  if (!Object.hasOwn(SEARCH_ENGINES, settings.referenceWorkbenchSearchEngine)) settings.referenceWorkbenchSearchEngine = defaults.referenceWorkbenchSearchEngine;
  settings.referenceWorkbenchSearchEngine = referenceSearchEngine(settings.referenceWorkbenchReferenceMode, settings.referenceWorkbenchSearchEngine);
  if ((saved?.referenceWorkbenchColumnsVersion ?? 0) < 1) settings.referenceWorkbenchColumns = settings.referenceWorkbenchColumns.map(field =>
    field.name === 'Tags' && field.template === '{{ reference.tags.string }}' && (field.content ?? 'text') === 'text'
      ? { ...field, template: '{{ reference.tags.list }}', content: 'list' } : field);
  // Rename the former built-in column without replacing custom templates or names.
  if ((saved?.referenceWorkbenchColumnsVersion ?? 0) < 3 && !settings.referenceWorkbenchColumns.some(field => field.name === 'Tags')) {
    const keywords = settings.referenceWorkbenchColumns.find(field => field.name === 'Keywords' && field.template === '{{ reference.tags.list }}' && field.content === 'list');
    if (keywords) {
      settings.referenceWorkbenchColumns = settings.referenceWorkbenchColumns.map(field => field === keywords ? { ...field, name: 'Tags' } : field);
      if (settings.referenceWorkbenchDefaultSortField === 'column.Keywords' && !settings.referenceWorkbenchColumns.some(field => field.name === 'Keywords')) {
        settings.referenceWorkbenchDefaultSortField = 'column.Tags';
      }
    }
  }
  settings.referenceWorkbenchColumnsVersion = defaults.referenceWorkbenchColumnsVersion;
  settings.referenceWorkbenchColumns = settings.referenceWorkbenchColumns.map(field => ({ ...field,
    ...(field.content !== undefined ? { content: Object.hasOwn(REFERENCE_COLUMN_CONTENT, field.content) ? field.content : 'text' } : {}),
    widthPreference: field.widthPreference && Object.hasOwn(COLUMN_WIDTH_PREFERENCES, field.widthPreference) ? field.widthPreference : 'default', wrap: field.wrap === true }));
  for (const prefix of ['attachmentWorkbench', 'commentWorkbench'] as const) {
    settings[`${prefix}Columns`] = settings[`${prefix}Columns`].map(field => ({ ...field,
      ...(field.content !== undefined ? { content: Object.hasOwn(REFERENCE_COLUMN_CONTENT, field.content) ? field.content : 'text' } : {}),
      widthPreference: field.widthPreference && Object.hasOwn(COLUMN_WIDTH_PREFERENCES, field.widthPreference) ? field.widthPreference : 'default', wrap: field.wrap === true }));
    if (!Object.hasOwn(workbenchSearchTargets(prefix === 'attachmentWorkbench' ? 'attachments' : 'comments'), settings[`${prefix}SearchTarget`])) settings[`${prefix}SearchTarget`] = defaults[`${prefix}SearchTarget`];
    if (!Object.hasOwn(SEARCH_SYNTAX, settings[`${prefix}SearchSyntax`])) settings[`${prefix}SearchSyntax`] = defaults[`${prefix}SearchSyntax`];
    if (!Object.hasOwn(REFERENCE_MODES, settings[`${prefix}ReferenceMode`])) settings[`${prefix}ReferenceMode`] = defaults[`${prefix}ReferenceMode`];
    if (!Object.hasOwn(SEARCH_ENGINES, settings[`${prefix}SearchEngine`])) settings[`${prefix}SearchEngine`] = defaults[`${prefix}SearchEngine`];
    settings[`${prefix}SearchEngine`] = referenceSearchEngine(settings[`${prefix}ReferenceMode`], settings[`${prefix}SearchEngine`]);
    settings[`${prefix}SearchFields`] = structuredClone(settings[`${prefix}SearchFields`]);
    const sort = normalizeWorkbenchSort(settings[`${prefix}DefaultSortField`], settings[`${prefix}DefaultSortDirection`], settings[`${prefix}Columns`]);
    settings[`${prefix}DefaultSortField`] = sort.field; settings[`${prefix}DefaultSortDirection`] = sort.direction;
  }
  for (const columns of [settings.annotationWorkbenchColumns, settings.referenceWorkbenchColumns, settings.attachmentWorkbenchColumns, settings.commentWorkbenchColumns, settings.tagWorkbenchColumns]) {
    for (const column of columns) {
      if (column.textFormat !== undefined && !['auto', 'markdown', 'plain'].includes(column.textFormat)) column.textFormat = 'auto';
      if (column.headerDisplay !== undefined && !['text', 'icon', 'both'].includes(column.headerDisplay)) column.headerDisplay = 'text';
      if (column.headerIcon && (!['emoji', 'lucide'].includes(column.headerIcon.kind) || typeof column.headerIcon.value !== 'string')) delete column.headerIcon;
    }
  }
  settings.tagWorkbenchColumns = settings.tagWorkbenchColumns.map(column => ({ ...column,
    content: column.content && Object.hasOwn(REFERENCE_COLUMN_CONTENT, column.content) ? column.content : 'text',
    widthPreference: column.widthPreference && Object.hasOwn(COLUMN_WIDTH_PREFERENCES, column.widthPreference) ? column.widthPreference : 'default', wrap: column.wrap === true }));
  settings.tagWorkbenchGrouping = tagViewExpression(settings.tagWorkbenchGrouping);
  settings.tagWorkbenchConflation = tagViewExpression(settings.tagWorkbenchConflation);
  const annotationSort = normalizeWorkbenchSort(settings.annotationWorkbenchDefaultSortField, settings.annotationWorkbenchDefaultSortDirection, settings.annotationWorkbenchColumns);
  settings.annotationWorkbenchDefaultSortField = annotationSort.field;
  settings.annotationWorkbenchDefaultSortDirection = annotationSort.direction;
  const referenceSort = normalizeWorkbenchSort(settings.referenceWorkbenchDefaultSortField, settings.referenceWorkbenchDefaultSortDirection, settings.referenceWorkbenchColumns);
  settings.referenceWorkbenchDefaultSortField = referenceSort.field;
  settings.referenceWorkbenchDefaultSortDirection = referenceSort.direction;
  return settings;
}
