import { SEARCH_TARGETS } from './reference-search';
import type { Settings } from '../types';

export type WorkbenchKind = 'annotations' | 'references' | 'comments' | 'attachments';
export type WorkbenchViewKind = WorkbenchKind | 'tags';
export type WorkbenchTableKind = WorkbenchKind;
export const WORKBENCH_PREFIXES = { annotations: 'annotationWorkbench', references: 'referenceWorkbench', attachments: 'attachmentWorkbench', 'comments': 'commentWorkbench' } as const;
export const WORKBENCH_ITEM_FIELDS = { annotations: 'annotation', references: 'reference', attachments: 'attachment', 'comments': 'comment' } as const;

export function workbenchSearchTargets(kind: WorkbenchKind): Record<string, string> {
  return kind === 'comments' || kind === 'attachments'
    ? { items: 'This item', references: 'References', both: 'References or this item', custom: 'Custom fields' }
    : Object.fromEntries(Object.entries(SEARCH_TARGETS).filter(([key]) => key !== 'items'));
}

/** Column layout and sorting are shared by embedded and standalone tables. */
export function workbenchTableConfiguration(settings: Settings, kind: WorkbenchTableKind) {
  const prefix = WORKBENCH_PREFIXES[kind];
  return { columns: settings[`${prefix}Columns`], sort: { field: settings[`${prefix}DefaultSortField`], direction: settings[`${prefix}DefaultSortDirection`] } };
}

/** Resolve the settings for a view without changing the shared catalog settings. */
export function workbenchConfiguration(settings: Settings, kind: WorkbenchKind) {
  const prefix = WORKBENCH_PREFIXES[kind];
  return { ...workbenchTableConfiguration(settings, kind), fields: settings[`${prefix}SearchFields`],
    group: kind === 'references' ? 'none' : settings[`${WORKBENCH_PREFIXES[kind]}DefaultGroup`],
    syntax: settings[`${prefix}SearchSyntax`], target: settings[`${prefix}SearchTarget`],
    mode: settings[`${prefix}ReferenceMode`], engine: settings[`${prefix}SearchEngine`],
  };
}

/** Identity and presentation shared by standalone and embedded workbenches. */
export const RECORD_WORKBENCH_DEFINITIONS = {
  references: { title: 'References', noun: 'reference', icon: 'library', view: 'zotero-atomic-notecraft-reference-workbench' },
  comments: { title: 'Child notes', noun: 'child note', icon: 'message-square', view: 'zotero-atomic-notecraft-comment-workbench' },
  attachments: { title: 'Attachments', noun: 'attachment', icon: 'paperclip', view: 'zotero-atomic-notecraft-attachment-workbench' },
  annotations: { title: 'Annotations', noun: 'annotation', icon: 'highlighter', view: 'zotero-atomic-notecraft-annotation-workbench' },
} as const;
export const WORKBENCH_DEFINITIONS = { ...RECORD_WORKBENCH_DEFINITIONS,
  tags: { title: 'Tags', noun: 'tag', icon: 'tags', view: 'zotero-atomic-notecraft-tags-workbench' },
} as const;
