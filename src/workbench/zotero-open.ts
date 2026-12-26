import type { NoteLinkContext } from '../types';

export type ZoteroOpenKind = 'annotations' | 'references';
export interface ZoteroOpenPlan { count: number; uris: string[]; unavailableReason?: string; }

/** Zotero selects references within one library and keeps one reader location per attachment. */
export function planZoteroOpen(contexts: NoteLinkContext[], kind: ZoteroOpenKind): ZoteroOpenPlan {
  const uris = [...new Set(contexts.map(context => kind === 'annotations' ? ('annotation' in context ? context.zt.annotationURI : '') : context.zt.referenceURI).filter(Boolean))];
  const count = uris.length;
  if (!count) return { count, uris: [] };
  if (kind === 'annotations') {
    const attachments = new Set(uris.map(uri => uri.split('?')[0]));
    if (attachments.size !== count) return { count, uris: [], unavailableReason: 'Choose at most one annotation per attachment; Zotero reuses its reader location.' };
    return { count, uris };
  }
  const items = uris.map(uri => /^(zotero:\/\/select\/(?:library|groups\/\d+)\/items)\/([A-Z0-9]{8})$/.exec(uri));
  if (items.some(item => !item)) return { count, uris: [], unavailableReason: 'These references do not have supported Zotero links.' };
  const libraries = new Set(items.map(item => item![1]));
  if (libraries.size !== 1) return { count, uris: [], unavailableReason: 'Choose references from one library; Zotero cannot select across libraries in one operation.' };
  // The itemKey query selects the whole set; separate single-item links would replace each other's selection.
  return { count, uris: count === 1 ? uris : [`${items[0]![1]}?itemKey=${items.map(item => item![2]).join(',')}`] };
}
