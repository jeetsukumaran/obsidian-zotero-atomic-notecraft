# Agent instructions

## Work in progress

This project is a work in progress. Do not treat legacy support, backward
compatibility, or migration paths as requirements unless the project owner
explicitly requests them.

When changing behavior, names, configuration, or data structures, update the
affected code, defaults, tests, and documentation consistently to the current
model. Do not add or retain obsolete aliases, compatibility branches, or
migration code solely to support previous forms of the changed functionality.

Apply this rule within the requested scope. It does not require an unrelated
project-wide removal of existing compatibility code.

## Domain vocabulary

- **Reference**: any live top-level Zotero item, including standalone attachments
  and standalone Zotero notes, whether or not it has children. Resolve annotation
  and child-note ownership to this item, directly or through attachments.
- **Citation note**: the Obsidian metadata page serving as the anchor
  or landing page for a Reference. Use `citationNote.*` for its rendered
  title and vault path; reserve `reference.*` for Zotero record data.
- **Source key** (default paths): the Reference citation key, falling back to its
  Zotero item key. Citation, Annotation, and Comment notes share
  `Sources/Notes/<source-key>/`; aggregate notes use `Sources/Compilations/`.
- **Annotation note**: the Obsidian note for an individual Zotero annotation.
- **Comment note**: the Obsidian note for a separate Zotero child-note item.
  Annotation-comment text remains part of an Annotation; attachment-stored note
  text remains part of an Attachment. The peer workbenches are References,
  Child notes, Attachments, Annotations, and Tags, in that order. Use Child notes for
  the Zotero items being viewed and Comment notes for generated Obsidian notes.
- Use `comment.*` for Comment template data and `reference-comments` for
  citation-note backlinks to Comment notes.
- Use `reference-citation-note` for the default forward link and
  `reference-annotations` for the citation note's annotation backlinks.
- Except for the source-key path term above, do not use Source/source for a
  Reference. Preserve those words for unrelated concepts such as template source
  text, metadata inputs, and data providers.
