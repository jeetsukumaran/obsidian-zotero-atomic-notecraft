import { scopePredicate } from './scope';
import { canonical, compileQuery, describeEvidence, parseQuery, validateQuery, type FieldSchema, type QueryNode, type QueryRecord } from '../../packages/query-filters/src';
import { needsQueryValue, type QueryResult, type QueryRule, type WorkbenchQuery } from './query';
import type { QueryGraph } from './query-data';
import type { WorkbenchRow } from './model';
import type { SearchReference } from './reference-search';
import { parseSearch } from './text-search';

/** Graphical rules produce the same AST as typed expressions. */
export function ruleExpression(rule: QueryRule): QueryNode {
  const field = canonical(rule.field), pos = 0;
  const literal = (value: string, quoted = true): QueryNode => ({ kind: 'literal', value, quoted, pos });
  const scoped = (child: QueryNode): QueryNode => ({ kind: 'field', field, child, pos });
  let node: QueryNode;
  if (rule.mode === 'empty' || rule.mode === 'not-empty') {
    node = { kind: 'exists', field, pos };
    if (rule.mode === 'empty') node = { kind: 'not', child: node };
  } else if (rule.mode === 'regex') {
    // Graphical regex values have no delimiter syntax.
    new RegExp(rule.value, 'iu');
    node = scoped({ kind: 'regex', value: rule.value, flags: 'iu', pos });
  } else if (rule.mode === 'before' || rule.mode === 'after') {
    node = scoped({ kind: 'field', field: rule.mode, child: literal(rule.value, false), pos });
  } else if (rule.mode === 'fuzzy') {
    const children = parseSearch(rule.value).map(term => literal(term.text, term.phrase));
    node = scoped({ kind: 'field', field: 'similar', child: children.length ? { kind: 'and', children } : { kind: 'all' }, pos });
  } else node = scoped(literal(rule.mode === 'is-true' ? 'true' : rule.mode === 'is-false' ? 'false' : rule.value));
  return rule.negate ? { kind: 'not', child: node } : node;
}
export function workbenchExpression(query: WorkbenchQuery): QueryNode {
  const rules = query.rules.filter(rule => !needsQueryValue(rule.mode) || rule.value !== '').map(ruleExpression);
  const text = parseQuery(query.text);
  return rules.length ? { kind: 'and', children: [text, { kind: query.join === 'all' ? 'and' : 'or', children: rules }] } : text;
}

interface PreparedGraph {
  nodes: QueryRecord[];
  byID: Map<string, QueryRecord>;
  schema: FieldSchema;
  annotated: Set<string>;
  lazy: { node: QueryRecord; row: WorkbenchRow; field: string; names: string[] }[];
}
const prepared = new WeakMap<QueryGraph, WeakMap<WorkbenchRow[], PreparedGraph>>();
function prepareGraph(rows: WorkbenchRow[], graph: QueryGraph, extraFields: readonly string[]): PreparedGraph {
  let datasets = prepared.get(graph);
  if (!datasets) { datasets = new WeakMap(); prepared.set(graph, datasets); }
  const cached = datasets.get(rows); if (cached) return cached;
  const byID = new Map(graph.nodes.map(node => [String(node.id), node]));
  const fields = new Set([...graph.fields, ...extraFields].map(canonical)), lazy: PreparedGraph['lazy'] = [];
  for (const row of rows) {
    const original = byID.get(row.queryRecordID ?? row.id); if (!original) continue;
    const node = { ...original, fields: { ...original.fields } };
    byID.set(String(node.id), node);
    for (const field of Object.keys(row.fields)) {
      const name = canonical(field), names = [name];
      if (name.startsWith('search.')) names.push(`computed.${name.slice(7)}`);
      if (name.startsWith('column.')) names.push(`computed.${name}`);
      for (const name of names) fields.add(name);
      const descriptor = Object.getOwnPropertyDescriptor(row.fields, field)!;
      if (descriptor.get) lazy.push({ node, row, field, names });
      else for (const name of names) node.fields[name] = [row.fields[field]!];
    }
  }
  const value: PreparedGraph = { nodes: graph.nodes.map(node => byID.get(String(node.id))!), byID, lazy,
    schema: { fields: [...fields], dates: [...fields].filter(field => /(?:^|\.)(?:dateadded|datemodified|accessdate)$/.test(field)) },
    annotated: new Set(graph.nodes.filter(node => node.kind === 'annotation').flatMap(node => node.relations.reference ?? []).map(String)) };
  datasets.set(rows, value); return value;
}

export function searchQueryFilters(rows: WorkbenchRow[], references: SearchReference[], graph: QueryGraph, query: WorkbenchQuery, extraFields: readonly string[] = []): QueryResult {
  const ast = workbenchExpression(query);
  const { nodes, byID, schema, lazy, annotated } = prepareGraph(rows, graph, extraFields);
  for (const entry of lazy) {
    const requested = entry.names.some(name => containsField(ast, name));
    for (const name of entry.names) {
      if (requested) entry.node.fields[name] = [entry.row.fields[entry.field]!];
      else delete entry.node.fields[name];
    }
  }
  validateQuery(ast, schema);
  const evaluate = compileQuery(ast, nodes, { similar: query.similar }, schema);
  const pool = query.pool ? new Set(query.pool) : undefined;
  const inScope = scopePredicate(query), referenceInScope = scopePredicate(query, 'references');
  const result: QueryResult = { matches: [], evidence: Object.create(null) as QueryResult['evidence'], referenceMatches: [], referencesWithoutAnnotations: [], unknownCount: 0 };
  for (const row of rows) {
    if (!inScope(row) || (pool && !pool.has(row.id))) continue;
    const node = byID.get(row.queryRecordID ?? row.id); if (!node) continue;
    const evaluation = evaluate(node);
    if (evaluation.matched === null) { result.unknownCount!++; continue; }
    if (!evaluation.matched) continue;
    result.matches.push(row.id);
    result.evidence[row.id] = { kind: evaluation.evidence.some(item => item.kind === 'similar') ? 'similar' : 'query', reasons: [describeEvidence(evaluation.evidence)], details: evaluation.evidence };
  }
  const poolReferences = pool ? new Set(rows.filter(row => pool.has(row.id)).map(row => row.reference.id)) : undefined;
  for (const reference of references) {
    if (!referenceInScope(reference) || (poolReferences && !poolReferences.has(reference.id))) continue;
    const node = byID.get(reference.id); if (node && evaluate(node).matched === true) result.referenceMatches.push(reference.id);
  }
  result.referencesWithoutAnnotations = result.referenceMatches.filter(id => !annotated.has(id));
  return result;
}
function containsField(node: QueryNode, field: string): boolean {
  if ((node.kind === 'field' || node.kind === 'exists') && node.field === field) return true;
  if (node.kind === 'and' || node.kind === 'or') return node.children.some(child => containsField(child, field));
  return (node.kind === 'field' || node.kind === 'not') && containsField(node.child, field);
}
