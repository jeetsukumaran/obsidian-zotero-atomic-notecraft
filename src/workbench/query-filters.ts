import { scopePredicate } from './scope';
import { canonical, compileQuery, describeEvidence, parseQuery, validateQuery, type FieldSchema, type QueryNode } from '../../packages/query-filters/src';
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

export function searchQueryFilters(rows: WorkbenchRow[], references: SearchReference[], graph: QueryGraph, query: WorkbenchQuery): QueryResult {
  const ast = workbenchExpression(query);
  const nodes = graph.nodes.map(node => ({ ...node, fields: { ...node.fields } }));
  const byID = new Map(nodes.map(node => [String(node.id), node]));
  const fields = new Set(graph.fields.map(canonical));
  for (const row of rows) {
    const node = byID.get(row.queryRecordID ?? row.id); if (!node) continue;
    for (const field of Object.keys(row.fields)) {
      const name = canonical(field); fields.add(name);
      // Citation getters are evaluated only when the AST requests that exact field.
      const descriptor = Object.getOwnPropertyDescriptor(row.fields, field)!;
      if (descriptor.get && !containsField(ast, name)) continue;
      node.fields[name] = [row.fields[field]!];
      if (name.startsWith('search.')) { const computed = `computed.${name.slice(7)}`; fields.add(computed); node.fields[computed] = node.fields[name]!; }
      if (name.startsWith('column.')) { const computed = `computed.${name}`; fields.add(computed); node.fields[computed] = node.fields[name]!; }
    }
  }
  const schema: FieldSchema = { fields: [...fields], dates: [...fields].filter(field => /(?:^|\.)(?:dateadded|datemodified|accessdate)$/.test(field)) };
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
  const annotated = new Set(graph.nodes.filter(node => node.kind === 'annotation').flatMap(node => node.relations.reference ?? []).map(String));
  result.referencesWithoutAnnotations = result.referenceMatches.filter(id => !annotated.has(id));
  return result;
}
function containsField(node: QueryNode, field: string): boolean {
  if ((node.kind === 'field' || node.kind === 'exists') && node.field === field) return true;
  if (node.kind === 'and' || node.kind === 'or') return node.children.some(child => containsField(child, field));
  return (node.kind === 'field' || node.kind === 'not') && containsField(node.child, field);
}
