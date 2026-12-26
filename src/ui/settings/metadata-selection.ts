import type { MetadataSelection, NoteLinkSource } from '../../types';
import { NOTE_LINK_SOURCES } from '../../note-links';
import { selectField, textField, toggleField } from './editor';

/** Tags and collections have separate editors, sharing selection and processing controls. */
export function metadataSelectionFields(container: HTMLElement, draft: MetadataSelection, kind: 'annotation' | 'bibliographic' | 'comment',
  validate: () => void): void {
  const collections = draft.source === 'reference-collections';
  if (!collections) {
    const choices = Object.fromEntries(Object.entries(NOTE_LINK_SOURCES)
      .filter(([source]) => source !== 'reference-collections' && (source.startsWith(kind + '-') || source === 'reference-tags')));
    selectField(container, 'Tag source', draft.source, choices, value => { draft.source = value as NoteLinkSource; validate(); });
    toggleField(container, 'Include manual tags', draft.includeManualTags, value => { draft.includeManualTags = value; });
    toggleField(container, 'Include automatic tags', draft.includeAutomaticTags, value => { draft.includeAutomaticTags = value; });
  }
  textField(container, 'Inclusion constraint patterns', (draft.inclusionPatterns ?? []).join('\n'), value => {
    draft.inclusionPatterns = value.split(/\r?\n/).filter(pattern => pattern.trim()); validate();
  }, `One case-sensitive regex per line, without / delimiters. If given, ${collections ? 'full collection paths' : 'tag names'} must match at least one pattern.`, 3);
  textField(container, 'Exclusion patterns', draft.exclusionPatterns.join('\n'), value => {
    draft.exclusionPatterns = value.split(/\r?\n/).filter(pattern => pattern.trim()); validate();
  }, 'Exclude any item matching any pattern. Exclusion takes precedence over inclusion.', 3);
}
