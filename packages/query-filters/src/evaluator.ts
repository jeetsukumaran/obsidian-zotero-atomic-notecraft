import { canonical, dateFields } from './parser';
import { compareDates } from './dates';
import { normalizeText, similarWord } from './text';
import type { Evaluation, FieldSchema, MatchEvidence, QueryNode, QueryOptions, QueryRecord, QueryResult, RecordID } from './types';

interface Context {
  field?: string; property?: boolean; caseSensitive?: boolean; accentSensitive?: boolean;
  similar?: boolean; negative?: boolean; path: string[]; itemID?: RecordID; itemKind?: string;
}
const no = (): Evaluation => ({ matched: false, evidence: [] });
const unknown = (): Evaluation => ({ matched: null, evidence: [] });

/** Compiles once per search, including regexes. Hosts run this in disposable workers. */
export function compileQuery(ast: QueryNode, nodes: readonly QueryRecord[], options: QueryOptions = {}, schema?: FieldSchema): (record: QueryRecord) => Evaluation {
  const byID = new Map(nodes.map(node => [node.id, node]));
  const dates = new Set([...dateFields, ...(schema?.dates ?? []).map(canonical)]);
  const exact = new Set(['key', 'citationkey', 'itemtype', 'indexed', 'indexstate', 'annotationtype', 'contenttype', 'role', ...(schema?.exact ?? []).map(canonical)]);
  const regexes = new Map<string, RegExp>();
  function match(node: QueryNode, record: QueryRecord, context: Context): Evaluation {
    const evidence = (kind: MatchEvidence['kind'], query: string, value?: string, word?: string, field = context.field ?? 'text'): Evaluation => ({
      matched: true, evidence: [{ recordID: record.id, field, kind, query, ...(value === undefined ? {} : { value }), ...(word === undefined ? {} : { word }), path: context.path }],
    });
    if (node.kind === 'all') return { matched: true, evidence: [] };
    if (node.kind === 'and' || node.kind === 'or') {
      const successful: MatchEvidence[] = []; let missing = false; let expanded: Evaluation | undefined;
      for (const child of node.children) {
        const result = match(child, record, context);
        if (node.kind === 'and' && result.matched === false) return no();
        if (node.kind === 'or' && result.matched === true) {
          if (!result.evidence.some(item => item.kind === 'similar')) return result;
          expanded ??= result;
        }
        missing ||= result.matched === null;
        if (result.matched === true) successful.push(...result.evidence);
      }
      return expanded ?? (missing ? unknown() : node.kind === 'and' ? { matched: true, evidence: successful } : no());
    }
    if (node.kind === 'not') {
      // Expansion must never exclude a result by broadening a negative predicate.
      const result = match(node.child, record, { ...context, negative: true });
      return result.matched === null ? unknown() : result.matched ? no() : evidence('negation', describeQuery(node.child));
    }
    if (node.kind === 'exists') {
      return (record.fields[node.field] ?? []).some(value => value.length > 0) || (record.relations[node.field]?.length ?? 0) > 0
        ? evidence('exists', `[${node.field}]`, undefined, undefined, node.field) : record.unavailable?.includes(node.field) ? unknown() : no();
    }
    if (node.kind === 'field') {
      if (node.field === 'match-case' || node.field === 'ignore-case') return match(node.child, record, { ...context, caseSensitive: node.field === 'match-case' });
      if (node.field === 'match-accent' || node.field === 'ignore-accent') return match(node.child, record, { ...context, accentSensitive: node.field === 'match-accent' });
      if (node.field === 'similar') return match(node.child, record, { ...context, similar: true });
      if (node.field === 'before' || node.field === 'after') {
        if (node.child.kind !== 'literal') return no();
        return match({ ...node.child, value: (node.field === 'before' ? '<' : '>') + node.child.value }, record, context);
      }
      if (Object.hasOwn(record.relations, node.field)) {
        let missing = record.unavailable?.includes(node.field) ?? false;
        const ids = (node.field === context.itemKind || node.field === 'comment' && context.itemKind === 'note') && context.itemID !== undefined
          ? record.relations[node.field]!.filter(id => id === context.itemID) : record.relations[node.field]!;
        for (const id of ids) {
          const target = byID.get(id);
          if (!target) { missing = true; continue; }
          const result = match(node.child, target, { ...context, field: undefined, property: false, path: [...context.path, node.field] });
          if (result.matched) return result;
          missing ||= result.matched === null;
        }
        return missing ? unknown() : no();
      }
      return match(node.child, record, { ...context, field: node.field, property: !!node.property });
    }
    const entries = context.field ? [[context.field, record.fields[context.field] ?? []] as const]
      : Object.entries(record.textFields ?? { text: record.text });
    const unavailable = record.unavailable?.includes(context.field ?? 'text') ?? false;
    if (node.kind === 'literal' && context.property && !node.quoted && node.value === 'null') {
      if (unavailable) return unknown();
      return context.field && Object.hasOwn(record.fields, context.field) && !record.fields[context.field]!.some(value => value.length)
        ? evidence('absence', 'null') : no();
    }
    let regex: RegExp | undefined;
    if (node.kind === 'regex') {
      let flags = node.flags;
      if (context.caseSensitive === false && !flags.includes('i')) flags += 'i';
      if (context.caseSensitive === true) flags = flags.replace('i', '');
      const key = `${flags}\0${node.value}`;
      regex = regexes.get(key);
      if (!regex) { regex = new RegExp(node.value, flags); regexes.set(key, regex); }
    }
    const comparison = context.field && node.kind === 'literal' && !node.quoted && /^(<=|>=|<|>|=)(.+)$/.exec(node.value);
    const term = normalizeText(node.value, context.caseSensitive, context.accentSensitive);
    let expanded: Evaluation | undefined;
    for (const [field, values] of entries) {
      for (const value of dates.has(field) && node.kind === 'literal' && !node.quoted ? record.dates?.[field] ?? values : values) {
        if (regex) { if (regex.test(value)) return evidence('regex', node.value, value, undefined, field); continue; }
        if (dates.has(field) && node.kind === 'literal' && !node.quoted) {
          if (compareDates(value, comparison ? comparison[1]! : '=', comparison ? comparison[2]! : node.value, field === 'year')) return evidence('comparison', node.value, value, undefined, field);
          continue;
        }
        if (comparison) {
          const a = Number(value), b = Number(comparison[2]);
          if (value.trim() && Number.isFinite(a) && Number.isFinite(b) && (comparison[1] === '<' ? a < b : comparison[1] === '>' ? a > b : comparison[1] === '<=' ? a <= b : comparison[1] === '>=' ? a >= b : a === b)) return evidence('comparison', node.value, value, undefined, field);
          continue;
        }
        const normalized = normalizeText(value, context.caseSensitive, exact.has(field) || context.accentSensitive);
        const literalTerm = exact.has(field) ? normalizeText(node.value, context.caseSensitive, true) : term;
        if (exact.has(field) ? normalized === literalTerm : normalized.includes(term)) return evidence('literal', node.value, value, undefined, field);
        if (!expanded && node.kind === 'literal' && !node.quoted && !context.negative && context.similar && !exact.has(field)) {
          const word = similarWord(normalized, term);
          if (word) expanded = evidence('similar', node.value, value, word, field);
        }
      }
    }
    return expanded ?? (unavailable ? unknown() : no());
  }
  return record => match(ast, record, { path: [], similar: options.similar, ...(['annotation', 'attachment', 'note'].includes(record.kind) ? { itemID: record.id, itemKind: record.kind } : {}) });
}

export function evaluateQuery(ast: QueryNode, nodes: readonly QueryRecord[], options: QueryOptions = {}, schema?: FieldSchema): QueryResult {
  const match = compileQuery(ast, nodes, options, schema);
  const result: QueryResult = { ids: [], evidence: Object.create(null) as QueryResult['evidence'], unknownIDs: [] };
  for (const record of nodes) {
    if (options.target === 'annotations' ? record.kind !== 'annotation' : !(record.isReference ?? record.kind === 'record')) continue;
    const evaluation = match(record);
    if (evaluation.matched === null) result.unknownIDs.push(record.id);
    else if (evaluation.matched) { result.ids.push(record.id); result.evidence[String(record.id)] = evaluation.evidence; }
  }
  return result;
}
export function describeQuery(node: QueryNode): string {
  if (node.kind === 'all') return '*';
  if (node.kind === 'literal') return node.quoted ? JSON.stringify(node.value) : node.value;
  if (node.kind === 'regex') return `/${node.value}/${node.flags}`;
  if (node.kind === 'exists') return `[${node.field}]`;
  if (node.kind === 'field') return `${node.field}:(${describeQuery(node.child)})`;
  if (node.kind === 'not') return `-(${describeQuery(node.child)})`;
  return node.children.map(describeQuery).join(node.kind === 'and' ? ' ' : ' OR ');
}
export function describeEvidence(items: readonly MatchEvidence[]): string {
  return items.map(item => `${[...item.path, item.field].join('.')}: ${item.kind === 'negation' ? 'does not match ' : ''}${JSON.stringify(item.query)}${item.kind === 'similar' ? ` → ${JSON.stringify(item.word)}` : ''}`).join('; ');
}
