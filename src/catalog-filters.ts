import { scalarText } from './scalar-text';
import { isReference, referenceOwners } from './reference-records';
import { recordTagDigest } from './record-tags';
import { compileFilterRule, FILTER_TARGETS, hasActiveGlobalFilters } from './filters';
import { isObject, libraryKey, type FilterTarget, type FilterSet, type GlobalFilters, type ZoteroRecord } from './types';

/** Arrays match individual values; absent fields supply no values. */
function valuesAt(value: unknown, path: string[]): string[] {
  if (Array.isArray(value)) return value.flatMap(item => valuesAt(item, path));
  if (!path.length) {
    if (isObject(value)) return Object.values(value).flatMap(item => valuesAt(item, []));
    return value === null || value === undefined ? [] : [scalarText(value)];
  }
  return isObject(value) && Object.hasOwn(value, path[0]!) ? valuesAt(value[path[0]!], path.slice(1)) : [];
}

/** The catalog ingestion boundary. Every public view, including raw records, uses this result. */
export function filterRecords(records: ZoteroRecord[], settings: GlobalFilters): ZoteroRecord[] {
  if (!hasActiveGlobalFilters(settings)) return records;
  const compile = (set: FilterSet, target: FilterTarget) => set.enabled
    ? set.rules.map(rule => ({ path: rule.field.split('.'), match: compileFilterRule(rule, target) })) : [];
  const accepts = Object.fromEntries((Object.keys(FILTER_TARGETS) as FilterTarget[]).map(target => {
    const inclusions = compile(settings[target].inclusions, target), exclusions = compile(settings[target].exclusions, target);
    return [target, (value: unknown): boolean =>
      (!inclusions.length || inclusions.some(rule => rule.match(valuesAt(value, rule.path))))
      && !exclusions.some(rule => rule.match(valuesAt(value, rule.path)))];
  })) as Record<FilterTarget, (value: unknown) => boolean>;
  const fields = (record: ZoteroRecord): object => ({ ...record.data, key: record.key, version: record.version,
    library: record.library, citationKey: record.citationKey ?? record.data.citationKey, data: record.data });
  // Record rules see original fields, including tags that tag filters subsequently remove.
  const excluded = new Set(records.filter(record => isReference(record) ? !accepts.references(fields(record))
    : record.data.itemType === 'note' ? !accepts.comments(fields(record))
      : record.data.itemType === 'annotation' && !accepts.annotations(fields(record))).map(record => libraryKey(record.library, record.key)));
  const owners = referenceOwners(records);
  const byID = new Map(records.map(record => [libraryKey(record.library, record.key), record]));
  return records.flatMap(record => {
    const id = libraryKey(record.library, record.key);
    if (excluded.has(id) || excluded.has(owners.get(id) ?? '')) return [];
    let parent = record.data.parentItem;
    const visited = new Set<string>();
    while (typeof parent === 'string' && parent) {
      const parentID = libraryKey(record.library, parent);
      if (excluded.has(parentID)) return [];
      if (visited.has(parentID)) break;
      visited.add(parentID); parent = byID.get(parentID)?.data.parentItem;
    }
    if (!Array.isArray(record.data.tags)) return [record];
    const tags = record.data.tags.filter(tag => accepts.tags(isObject(tag) ? { ...tag, type: tag.type ?? 0 } : tag));
    if (tags.length === record.data.tags.length) return [record];
    return [{ ...record, originalTagDigest: record.originalTagDigest ?? recordTagDigest(record), data: { ...record.data, tags } }];
  });
}
