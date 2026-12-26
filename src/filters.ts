import { errorMessage, type FilterTarget, type FilterRule, type GlobalFilters, type FilterMode, type TargetFilters } from './types';

export const FILTER_TARGETS: Record<FilterTarget, string> = {
  references: 'Reference', comments: 'Child notes', annotations: 'Annotations', tags: 'Tags',
};
export const FILTER_MODES: Record<FilterMode, string> = { inclusions: 'Inclusion filters', exclusions: 'Exclusion filters' };
export const TEXT_PREDICATES = {
  contains: 'Contains', 'not-contains': 'Does not contain', equals: 'Equals', 'not-equals': 'Does not equal',
  'starts-with': 'Starts with', 'ends-with': 'Ends with', 'is-empty': 'Is empty', 'is-not-empty': 'Is not empty',
};
export const COLOR_PREDICATES = { 'is-any-of': 'Is any of', 'is-none-of': 'Is none of' };

export function defaultGlobalFilters(): GlobalFilters {
  const target = (): TargetFilters => ({ inclusions: { enabled: true, rules: [] }, exclusions: { enabled: true, rules: [] } });
  return { enabled: true, references: target(), comments: target(), annotations: target(), tags: target() };
}

export function hasActiveGlobalFilters(settings: GlobalFilters): boolean {
  return settings.enabled && (Object.keys(FILTER_TARGETS) as FilterTarget[]).some(kind =>
    Object.values(settings[kind]).some(set => set.enabled && set.rules.length > 0));
}

type Matcher = (values: string[]) => boolean;

export function compileFilterRule(rule: FilterRule, kind: FilterTarget): Matcher {
  if (!/^[A-Za-z][\w]*(?:\.[A-Za-z][\w]*)*$/.test(rule.field)) throw new Error('Enter a field name, such as title, tags.tag, or annotationColor.');
  if (kind === 'tags' && !['tag', 'type'].includes(rule.field)) throw new Error('Tag filters use the tag or type field.');
  if (rule.field === 'annotationColor') {
    if (kind !== 'annotations' || !Object.hasOwn(COLOR_PREDICATES, rule.predicate) || !Array.isArray(rule.value)
      || !rule.value.length || rule.value.some(color => !/^#[0-9a-f]{6}$/i.test(color))) throw new Error('Choose one or more annotation colors and a color predicate.');
    const selected = new Set(rule.value.map(color => color.toLowerCase()));
    return values => rule.predicate === 'is-any-of' ? values.some(value => selected.has(value.toLowerCase()))
      : values.length > 0 && !values.some(value => selected.has(value.toLowerCase()));
  }
  if (!Object.hasOwn(TEXT_PREDICATES, rule.predicate) || typeof rule.value !== 'string') throw new Error('Choose a text predicate and enter text or /regex/flags.');
  if (rule.predicate === 'is-empty') return values => !values.some(value => value.trim());
  if (rule.predicate === 'is-not-empty') return values => values.some(value => value.trim());
  if (!rule.value) throw new Error('Enter a value, or use the Is empty predicate.');
  let regex: RegExp | undefined;
  if (rule.value.startsWith('/')) {
    const end = rule.value.lastIndexOf('/');
    if (end < 1) throw new Error('Close a regular expression with /, followed by optional flags.');
    const pattern = rule.value.slice(1, end), flags = rule.value.slice(end + 1);
    // Absolute boundaries preserve predicate meaning with multiline flags and trailing newlines.
    const start = '(?<![\\s\\S])', endOfValue = '(?![\\s\\S])';
    const expression = ['equals', 'not-equals'].includes(rule.predicate) ? `${start}(?:${pattern})${endOfValue}`
      : rule.predicate === 'starts-with' ? `${start}(?:${pattern})` : rule.predicate === 'ends-with' ? `(?:${pattern})${endOfValue}` : pattern;
    try { regex = new RegExp(expression, flags); }
    catch (error) { throw new Error(`Invalid filter regex: ${errorMessage(error)}`); }
  }
  const text = rule.value;
  const match = (value: string): boolean => {
    if (regex) { regex.lastIndex = 0; return regex.test(value); }
    if (['equals', 'not-equals'].includes(rule.predicate)) return value === text;
    if (rule.predicate === 'starts-with') return value.startsWith(text);
    if (rule.predicate === 'ends-with') return value.endsWith(text);
    return value.includes(text);
  };
  return values => ['not-contains', 'not-equals'].includes(rule.predicate)
    ? values.length > 0 && !values.some(match) : values.some(match);
}

export function validateGlobalFilters(settings: GlobalFilters): void {
  if (!settings.enabled) return;
  for (const kind of Object.keys(FILTER_TARGETS) as FilterTarget[]) {
    for (const set of Object.values(settings[kind])) {
      if (set.enabled) for (const rule of set.rules) compileFilterRule(rule, kind);
    }
  }
}
