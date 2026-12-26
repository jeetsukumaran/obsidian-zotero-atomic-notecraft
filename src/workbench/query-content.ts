import type { QueryGraph } from './query-data';
import type { Catalog, QueryContent, ZoteroSource } from '../types';
import { libraryKey } from '../types';

/** Fetch only on demand; each WorkbenchSearch caches this for its catalog snapshot. */
export async function loadQueryContent(graph: QueryGraph, catalog: Catalog, source: ZoteroSource): Promise<QueryGraph> {
  if (!source.queryContent) return graph;
  const attachments = new Set(graph.nodes.filter(node => node.kind === 'attachment').map(node => node.id));
  const values = await source.queryContent(catalog.items.filter(item => attachments.has(libraryKey(item.library, item.key))));
  return applyQueryContent(graph, values);
}
export function applyQueryContent(graph: QueryGraph, values: QueryContent[]): QueryGraph {
  const nodes = graph.nodes.map(node => ({ ...node, fields: { ...node.fields }, unavailable: [...(node.unavailable ?? [])] }));
  const byID = new Map(nodes.map(node => [String(node.id), node]));
  for (const value of values) {
    const node = byID.get(libraryKey(value.item.library, value.item.key)); if (!node) continue;
    node.fields.content = value.content === undefined ? [] : [value.content];
    node.fields.indexed = [String(value.indexState === 'indexed' || value.indexState === 'partial')];
    node.fields.indexstate = [value.indexState];
    node.unavailable = value.content === undefined || value.indexState === 'partial' ? ['content'] : [];
    if (value.indexState === 'unavailable') node.unavailable.push('indexed');
  }
  for (const node of nodes) if (node.isReference && node.kind !== 'attachment') node.unavailable = node.unavailable.filter(field => field !== 'content');
  for (const node of nodes) {
    if (node.kind !== 'attachment') continue;
    for (const id of node.relations.reference ?? []) {
      const reference = byID.get(String(id)); if (!reference || reference === node) continue;
      (reference.fields.content ??= []).push(...(node.fields.content ?? []));
      if (node.unavailable.includes('content') && !reference.unavailable.includes('content')) reference.unavailable.push('content');
    }
  }
  return { ...graph, nodes };
}
