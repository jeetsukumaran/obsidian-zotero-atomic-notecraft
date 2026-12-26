# Zotero Atomic Notecraft

Think, write, and synthesize in Obsidian with atomic anchor notes for concepts highlighted and tagged in Zotero.

[Documentation](#documentation) · [Tutorials](#quick-start) · [Installation](#installation)

![Browse References, Child notes, Attachments, Annotations, and Tags in Obsidian](docs/assets/workbench-tour.gif)

## Overview

Highlight and tag individual concepts as you read in Zotero, then develop your thinking and writing in Obsidian. Zotero Atomic Notecraft turns each annotation into an atomic anchor note you can link to or embed in arguments, comparisons, and syntheses. Tags, collections, and bibliographic metadata carry through into configurable properties and links, keeping each idea connected to its context.

Your Zotero tag keywords and classifications can become connections in the vault.
Map tags and collections to note metadata properties and links using LiquidJS or regular expressions.
Backlinks created on note generation resulting in bilateral networking of ideas to sources and vice versa.
A concept then leads to its supporting passages across papers, and each passage leads back to the concept, with provenance of ideas tracked with links throughout from root to fruit.

- **Atomic notes, connected context.** Generate an Annotation note for each highlight or image, a Comment note for each Zotero child note, and a Citation note anchoring each Reference.
- **Metadata that fits your vault.** Map tags, collections, and other record metadata into properties, titles, and paths with Liquid templates. Tag and collection mappings can preserve hierarchies in linked-note paths.
- **Hierarchical views for rediscovery.** Browse collection trees, expand References into their related records, and expand tags into assigned materials organized by type. Group tag names to bring related topics together.
- **Naming and tag management.** Control generated note titles, folders, and filenames; preview Zotero tag renames, find-and-replace operations, deletions, and color changes.
- **Selections across papers.** Combine filters, queries, previews, and flags to gather material, then generate notes and documents. Copy citations and bibliographies; export Markdown, HTML, PDF, slides, CSV, and JSON where supported.
- **Local access.** Use Zotero's local HTTP API, or select local database access to browse with Zotero closed. No other Obsidian plugin is required.

<details>
<summary>How this compares with ZotLit and ZotFlow</summary>

All three plugins connect Zotero material to writing in Obsidian, with different emphases:

- **Zotero Atomic Notecraft:** Read, annotate, and tag in Zotero; search, atomize, link, and synthesize in Obsidian in fine-grained note units (citation, child note, annotation).
- **[ZotLit](https://zotlit.com/):** Read and annotate in Obsidian, work with literature notes and live query views, and bring excerpts and citations into drafts.
- **[ZotFlow](https://zotflow.peterduan.dev/concepts):** Read and annotate in Obsidian, synchronize Zotero edits, and write in preserved sections of per-item notes or separate notes linked to them.

</details>

## Workbenches

Five workbenches offer filters, search, previews, configurable columns, and actions for the current selection. Open several in tabs or separate windows to keep different reading questions in view.

### References

Start with the paper, book, or other top-level Zotero item. A Reference can also be a standalone attachment or note.

- Expand any Reference to switch between Child notes, Attachments, and Annotations tabs, including empty types.
- Generate Citation notes, copy citations, and export bibliographies.

![References workbench with an expanded Reference and its related records](docs/assets/references.png)

### Child notes

Bring the longer notes written in Zotero into the same workspace as your developing ideas.

- Search and preview formatted child-note content across References.
- Generate separate Comment notes, gather them into a document, or copy their Markdown.

![Child notes workbench showing a linked table of contents and its Reference preview](docs/assets/child-notes.png)

### Attachments

Find the file behind a passage and see how it relates to the rest of your reading.

- Inspect PDFs, other files, and URL attachments, including local availability and associated annotations.
- Open or copy files, export metadata, and review title or filename changes.

![Attachments workbench with file metadata and associated annotations](docs/assets/attachments.png)

### Annotations

Turn the concepts you highlighted and tagged in Zotero into reusable anchors for your thinking and writing.

- Filter, flag, and group annotations while previewing text, images, and mathematics.
- Generate individual Annotation notes to link or embed, with links back to Zotero and configurable topic-note links and backlinks.
- Assemble selections into a reading document or slide deck.

![Annotations workbench showing passages, comments, tags, and a preview](docs/assets/annotations.png)

![Filter annotations and generate linked notes in Obsidian](docs/assets/annotation-to-notes.gif)

### Tags

Resurface material by concept or category, and manage the names that organize your library.

- See assignment counts and expand a tag into References, Child notes, Attachments, and Annotations tabs.
- Group tags by name components or combine names virtually without changing Zotero; preview library-wide renames, find-and-replace operations, deletions, and color changes.

![Tags workbench with assignment counts and expanded annotations](docs/assets/tags.png)

Each record tab shows **shown/available** counts. All tabs remain visible, while
only the selected tab prepares and displays its records. A new expansion selects the first tab
with matching records; subsequent filtering, refreshes, and workspace restoration
retain your chosen tab, even if it becomes empty. Use Left/Right or Home/End to
move between tab buttons, then Enter or Space to select one.

For References, the available count includes that Reference's children before
sidebar tag filtering. For Tags, it includes direct assignments to the represented
tag names before collection and sidebar tag filtering, using the selected
assignment type. Both counts use the catalog after global filters. Empty tabs
distinguish absent records from records hidden by sidebar tag or collection
filters. Search text and query rules select parent rows; they do not filter the
records inside these tabs and are not reported as a cause of empty tabs.

Open workbenches share the library snapshot and search indexes. Refresh prepares
only the workbench types currently open; closed types are prepared when reopened.

## Installation

Requires **Obsidian 1.15.1 or newer on desktop**.

Install through Obsidian's [community plugins](https://obsidian.md/help/community-plugins):

1. Open **Settings → Community plugins**. Select **Turn on community plugins** if prompted.
2. Select **Browse** and search for **Zotero Atomic Notecraft**.
3. Open the plugin's listing, select **Install**, then **Enable**.
4. In Zotero's advanced settings, enable **Allow other applications on this computer to communicate with Zotero** and keep Zotero running.
5. Open the plugin settings. Under **Connection**, keep the default **Local HTTP API** and select **Connect / refresh** to load your library.

**Backup connection:** Select **Local database (auto-detect)** under **Connection** to browse your library while Zotero is closed. This mode requires a recent Obsidian desktop installer. Changes to Zotero still require Zotero to be running with API access enabled.

### Quick start

1. In Zotero, highlight a few passages around a concept and give those annotations a shared tag.
2. In Obsidian, run **Zotero Atomic Notecraft: Open Zotero references workbench** from the command palette. Choose a collection or search for a paper; expand a Reference to inspect related records.
3. In the **Annotations** workbench sidebar, enable **Annotations** under both **Tag sources** and **Filter scope**, then mark your tag **Include (+)**. Select a few rows with Ctrl/Cmd-click and set **Apply to** to **Mouse-selected**.
4. Choose **Actions… → Annotation notes → Generate atomic annotation notes**. Check the destinations and generate the notes.
5. Open the resulting Annotation notes, then link or embed them in your own writing.

To carry your classifications into the vault, configure tag and collection mappings for properties, linked topic notes, and backlinks. **Citation notes**, **Comment notes**, and **Annotation notes** settings control the generated notes. Explicit regeneration updates existing generated content.

## Default note locations

All paths are relative to the vault. The **source key** is the Reference's citation key, falling back to that top-level Zotero item's key. Citation, Annotation, and Comment notes share the same source folder.

| Output | Default path |
| --- | --- |
| Citation note | `Sources/Notes/<source-key>/@<source-key>.md` |
| Annotation note | `Sources/Notes/<source-key>/<source-key>__<attachment-key>__<sort-index>__<heading>.md` |
| Comment note | `Sources/Notes/<source-key>/<source-key>--YYYYMMDDHHmmss__<title>.md` |
| Aggregate annotations note | `Sources/Compilations/Annotations.md` |
| Aggregate comment note | `Sources/Compilations/Zotero export.md` |

Comment filenames use the child note's creation timestamp in the device's local timezone. An empty title omits the `__<title>` suffix. Filename components are sanitized, including Zotero sort-index separators. Each primary note type has configurable base and filename templates; **Compilation base folder** sets the shared starting folder for both aggregate-note actions, whose dialogs allow destination changes.

Use `citationNote.title` and `citationNote.vaultNotePath` in templates. Annotation and Comment notes link to the Citation note through the default `reference-citation-note` property.

## License

Copyright © 2026 Jeet Sukumaran. Licensed under [AGPL-3.0-or-later](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.md) for bundled components.
