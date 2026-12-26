import { aliases, canonical, controls, dateFields, QueryError, specialFields } from './parser';
import { dateInterval } from './dates';
import type { FieldSchema, QueryNode } from './types';

export function fieldNames(nativeFields: readonly string[] = [], creatorRoles: readonly string[] = []): string[] {
  return [...new Set([...nativeFields, ...creatorRoles, ...specialFields, ...Object.keys(aliases)])].sort();
}
export function validateQuery(ast: QueryNode, schema: FieldSchema | readonly string[]): QueryNode {
  const resolved: FieldSchema = Array.isArray(schema) ? { fields: schema } : schema as FieldSchema;
  const known = new Set(resolved.fields.map(canonical));
  const dates = new Set([...dateFields, ...(resolved.dates ?? []).map(canonical)]);
  function visit(node: QueryNode, field = '', property = false): void {
    if (node.kind === 'field' || node.kind === 'exists') {
      if (!controls.has(node.field) && !known.has(node.field)) throw new QueryError(`Unknown or unavailable field '${node.field}'`, node.pos);
      if (node.kind === 'exists') {
        if (controls.has(node.field)) throw new QueryError('A search control is not a field', node.pos);
        return;
      }
      if (['before', 'after'].includes(node.field)) {
        if (!dates.has(field)) throw new QueryError('before/after requires a date or year field', node.pos);
        if (node.child.kind !== 'literal' || node.child.quoted) throw new QueryError('before/after requires a year or ISO date', node.pos);
      }
      visit(node.child, controls.has(node.field) ? field : node.field, !!node.property);
    } else if (node.kind === 'and' || node.kind === 'or') node.children.forEach(child => visit(child, field, property));
    else if (node.kind === 'not') visit(node.child, field, property);
    else if (node.kind === 'literal' && !node.quoted && !(property && node.value === 'null')) {
      const value = node.value.replace(/^(<=|>=|<|>|=)/, '');
      if (dates.has(field)) {
        if (!dateInterval(value) || (field === 'year' && !/^\d{4}$/.test(value))) throw new QueryError('Use YYYY, YYYY-MM, or YYYY-MM-DD for dates', node.pos);
      } else if (field && /^(?:[<>]=?|=)/.test(node.value) && (!value.trim() || !Number.isFinite(Number(value)))) {
        throw new QueryError('Comparison requires a number or date', node.pos);
      }
    }
  }
  visit(ast);
  return ast;
}
export function usesField(ast: QueryNode, field: string): boolean {
  if ((ast.kind === 'field' || ast.kind === 'exists') && ast.field === canonical(field)) return true;
  if (ast.kind === 'and' || ast.kind === 'or') return ast.children.some(child => usesField(child, field));
  return (ast.kind === 'field' || ast.kind === 'not') && usesField(ast.child, field);
}
