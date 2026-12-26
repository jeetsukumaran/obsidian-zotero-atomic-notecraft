import { parseQuery } from '../../packages/query-filters/src';
import { normalizeSearch } from './text-search';

/** Names use literal text or fuzzy subsequences; slash-delimited input uses the query regex grammar. */
export function filterNames(names: readonly string[], text: string, mode: 'fuzzy' | 'text' = 'fuzzy'): string[] {
  const query = text.trim();
  if (!query) return [...names];
  if (query.startsWith('/')) {
    const ast = parseQuery(query);
    if (ast.kind !== 'regex') throw new Error('Use one regular expression: /pattern/ or /pattern/i.');
    const pattern = new RegExp(ast.value, ast.flags);
    return names.filter(name => pattern.test(name));
  }
  const needle = normalizeSearch(query);
  if (mode === 'text') return names.filter(name => normalizeSearch(name).includes(needle));
  const score = (name: string): number => {
    const haystack = normalizeSearch(name), literal = haystack.indexOf(needle);
    if (literal >= 0) return literal / (haystack.length + 1);
    let position = 0, gaps = 0;
    for (const character of needle) {
      const next = haystack.indexOf(character, position);
      if (next < 0) return Infinity;
      gaps += next - position; position = next + 1;
    }
    return 1 + gaps;
  };
  return names.map(name => ({ name, score: score(name) })).filter(item => Number.isFinite(item.score))
    .sort((a, b) => a.score - b.score || a.name.localeCompare(b.name)).map(item => item.name);
}
