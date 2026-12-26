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

- **Atomic notes, connected context.** Generate an Annotation note for each highlight or image, a Comment note for each Zotero child note, and a Bibliographic note anchoring each Reference.
- **Metadata that fits your vault.** Map tags, collections, and other record metadata into properties, titles, and paths with Liquid templates. Tag and collection mappings can preserve hierarchies in linked-note paths.
- **Hierarchical views for rediscovery.** Browse collection trees, expand References into their related records, and expand tags into assigned materials organized by type. Group tag names to bring related topics together.
- **Naming and tag management.** Control generated note titles, folders, and filenames; preview Zotero tag renames, find-and-replace operations, deletions, and color changes.
- **Selections across papers.** Combine filters, queries, previews, and flags to gather material, then generate notes and documents. Copy citations and bibliographies; export Markdown, HTML, PDF, slides, CSV, and JSON where supported.
- **Local access.** Use Zotero's local HTTP API, or select local database access to browse with Zotero closed. No other Obsidian plugin is required.

<details>
<summary>How this compares with ZotLit and ZotFlow</summary>

All three plugins connect Zotero material to writing in Obsidian, with different emphases:

- **Zotero Atomic Notecraft:** Read, annotate, and tag in Zotero; search, atomize, link, and synthesize in Obsidian in fine-grained note units (bibliographic, child note, annotation).
- **[ZotLit](https://zotlit.com/):** Read and annotate in Obsidian, work with literature notes and live query views, and bring excerpts and citations into drafts.
- **[ZotFlow](https://zotflow.peterduan.dev/concepts):** Read and annotate in Obsidian, synchronize Zotero edits, and write in preserved sections of per-item notes or separate notes linked to them.

[Compare the workflows](#comparison-with-other-plugins).

</details>

## Workbenches

Five workbenches offer filters, search, previews, configurable columns, and actions for the current selection. Open several in tabs or separate windows to keep different reading questions in view.

### References

Start with the paper, book, or other top-level Zotero item. A Reference can also be a standalone attachment or note.

- Expand any Reference to switch between Child notes, Attachments, and Annotations tabs, including empty types.
- Generate Bibliographic notes, copy citations, and export bibliographies.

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
only the selected tab displays its table. A new expansion selects the first tab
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

To carry your classifications into the vault, configure tag and collection mappings for properties, linked topic notes, and backlinks. **Bibliographic notes**, **Comment notes**, and **Annotation notes** settings control the generated notes. Explicit regeneration updates existing generated content.

## Documentation

- [Quick start](#quick-start).
- [Workbench overview](#workbenches).
- [Contributing](CONTRIBUTING.md).

## Comparison with other plugins

All three support writing in Obsidian, templates, metadata, and links. **Links in both directions** connect notes within the vault; **two-way synchronization** carries edits between Obsidian and Zotero.

| | Zotero Atomic Notecraft | [ZotLit](https://zotlit.com/) | [ZotFlow](https://zotflow.peterduan.dev/) |
| --- | --- | --- | --- |
| Thinking and writing | Read, annotate, and tag in Zotero; search, atomize, link, and synthesize in Obsidian in fine-grained note units (bibliographic, child note, annotation). | Read and annotate PDFs in Obsidian; develop literature notes, compare papers in live views, and insert excerpts and citations into drafts. | Read and annotate in Obsidian; develop per-Reference notes with synchronized Zotero content and preserved personal writing, then link them into broader synthesis notes. |
| Browsing and workspace | Five workbenches: **References, Child notes, Attachments, Annotations, Tags**. Shared filters, grouping, previews, flags, and actions on selections. | Library view, PDF reader, annotation sidebar, and [live query views](https://zotlit.com/docs/how-to/use-query-files) for items, attachments, and annotations, with filtering, grouping, and embedding. | [Library and collection tree](https://zotflow.peterduan.dev/reading-and-annotating) with items, attachments, and child notes; PDF/EPUB/HTML reader and child-note editor. |
| Zotero → Obsidian note mapping | **Bibliographic notes** (Zotero top-level items), **Annotation notes** (individual Zotero annotations), and **Comment notes** (Zotero child notes), each as separate vault files. | [Literature notes](https://zotlit.com/docs/how-to/create-and-open-notes) (Zotero top-level items) with metadata and live annotations; [separate Markdown imports](https://zotlit.com/docs/how-to/import-zotero-notes) for Zotero child and standalone notes. | [Per-item notes](https://zotflow.peterduan.dev/source-notes) (Zotero top-level items) contain metadata, annotations, and child notes. Child notes and annotation comments occupy editable, synchronized regions; personal writing uses preserved local regions. |
| Single or bulk generation and updates | Generate or regenerate notes for one record or a selection in bulk, including filtered or flagged records. Templates and mappings run during generation. | Create or update literature notes singly or in bulk; import child notes singly or in bulk. [Live annotation views update automatically](https://zotlit.com/docs/how-to/keep-notes-updated); imported child-note files update on re-import. | Generate one item's note or batch-create notes for a collection or library. Existing notes refresh after sync, annotation, or child-note changes; manual single and bulk refresh are also available. |
| Metadata and naming | Map tags, collections, and record fields to properties, titles, and paths. Group or combine tag names in views; preview Zotero tag renames, find-and-replace operations, deletions, and color changes. | [Map Zotero fields and tags to note properties](https://zotlit.com/docs/how-to/configure-frontmatter-properties); profiles set filenames, folders, and update rules. [Edit annotation tags and colors](https://zotlit.com/docs/how-to/edit-pdf-annotations) in Obsidian and save to Zotero. | [Liquid templates](https://zotflow.peterduan.dev/template-guide) map metadata and tags into note properties, paths, and content. Edit item tags in Obsidian and synchronize them to Zotero; custom vault properties remain local. |
| Links and reuse | Link or embed individual anchor notes. Tag and collection mappings can create topic notes and **links in both directions** between them and Bibliographic, Annotation, or Comment notes. Generated notes also link to Zotero. | Literature notes link to imported child notes; [insert annotation excerpts into drafts](https://zotlit.com/docs/how-to/use-annotation-view), embed live query views, and use citations to open literature notes. [Related-item properties](https://zotlit.com/docs/reference/templates/frontmatter) connect literature notes. | Link or embed annotation blocks and link to per-item notes from drafts. Templates can link related Zotero items; attachment and annotation links open the built-in reader or Zotero. |
| Zotero access and edits | Use the local HTTP API for reads and edits, with local database access as a backup for browsing. | Read the local Zotero database. Annotation and tag edits use Zotero's local API; the Companion add-on supports live updates and commands initiated in Zotero. | Use the Zotero Web API with a local offline cache. Optional two-way synchronization covers annotations, child notes, and tags. |

## License

Copyright © 2026 Jeet Sukumaran. Licensed under [AGPL-3.0-or-later](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.md) for bundled components.
