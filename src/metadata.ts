import { errorMessage, stringValue, type Fields, type MetadataPropertyProfile, type MetadataSelection, type NoteLinkContext, type NoteLinkSource } from './types';

export function defaultMetadataPropertyProfile(source: NoteLinkSource): MetadataPropertyProfile {
  return { name: '', source, includeManualTags: true, includeAutomaticTags: false,
    inclusionPatterns: [], exclusionPatterns: [], properties: [] };
}

export function loadMetadataPropertyProfile(saved: MetadataPropertyProfile): MetadataPropertyProfile {
  const defaults = defaultMetadataPropertyProfile(saved.source);
  return structuredClone(Object.fromEntries(Object.entries(defaults).map(([key, value]) =>
    [key, saved[key as keyof MetadataPropertyProfile] ?? value])) as unknown as MetadataPropertyProfile);
}

function compilePatterns(patterns: string[], label: string): RegExp[] {
  return patterns.flatMap((pattern, index) => {
    if (!pattern.trim()) return [];
    try { return [new RegExp(pattern)]; }
    catch (error) { throw new Error(`${label} line ${index + 1}: ${errorMessage(error)}`); }
  });
}

export function validateMetadataSelection(mapping: MetadataSelection): { inclusions: RegExp[]; exclusions: RegExp[] } {
  if (!['comment-tags', 'comment-and-reference-tags', 'annotation-tags', 'annotation-and-reference-tags', 'reference-tags', 'reference-collections'].includes(mapping.source)) throw new Error('Choose a supported metadata source.');
  return { inclusions: compilePatterns(mapping.inclusionPatterns ?? [], 'Profile inclusion'),
    exclusions: compilePatterns(mapping.exclusionPatterns, 'Profile exclusion') };
}

/** Select items once for both link profiles and property profiles. Collections never use tag rules. */
export function metadataValues(mapping: MetadataSelection, context: NoteLinkContext): { tag?: Fields; collection?: Fields; name: string }[] {
  const { inclusions, exclusions } = validateMetadataSelection(mapping);
  const include = (name: string): boolean => (!inclusions.length || inclusions.some(regex => regex.test(name)))
    && !exclusions.some(regex => regex.test(name));
  if (mapping.source === 'reference-collections') {
    return context.collections.filter(collection => include(stringValue(collection.fullPathName)))
      .map(collection => ({ collection, name: stringValue(collection.name) }));
  }
  if (mapping.source.startsWith('comment') && !('comment' in context)) throw new Error('Comment metadata requires a Comment note.');
  if (mapping.source.startsWith('annotation') && !('annotation' in context)) throw new Error('Bibliographic notes require reference tags or reference collections.');
  const annotationTags = 'annotation' in context ? context.annotation.tags.raw : [];
  const commentTags = 'comment' in context ? context.comment.tags.raw : [];
  const tags = mapping.source === 'comment-tags' ? commentTags : mapping.source === 'comment-and-reference-tags' ? [...(context.reference.tags?.raw ?? []), ...commentTags] : mapping.source === 'reference-tags' ? context.reference.tags?.raw ?? [] : mapping.source === 'annotation-tags' ? annotationTags
    : [...(context.reference.tags?.raw ?? []), ...annotationTags];
  let selected = tags.filter(tag => tag.type === 1 ? mapping.includeAutomaticTags : mapping.includeManualTags);
  selected = selected.filter(tag => include(stringValue(tag.tag)));
  const seen = new Set<string>();
  return selected.flatMap(tag => {
    const name = stringValue(tag.tag);
    if (!name.trim() || seen.has(name)) return [];
    seen.add(name);
    return [{ name, tag: { ...tag, name, type: tag.type ?? 0 } }];
  });
}
