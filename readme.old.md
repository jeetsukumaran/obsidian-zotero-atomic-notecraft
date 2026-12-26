# Zotero Atomic Notecraft

Obsidian desktop workbenches for browsing Zotero References, Child notes, Attachments, Annotations, and Tags, generating notes and documents, copying citations and bibliographies, and reviewing Zotero tag changes or deletions. Filenames, folders, metadata properties, secondary assets, and note bodies use LiquidJS templates.

## Terminology

A **Reference** is any live top-level item in Zotero, including a bibliographic record, a standalone attachment, or a standalone Zotero note. It may have no children. Annotation and child-note ownership resolves to this top-level item, directly or through attachments.

A **Bibliographic note** is the Obsidian metadata page for a Reference. It serves as an anchor for other notes to link to. An **Annotation note** represents an individual Zotero annotation. A **Comment note** represents a separate Zotero child-note item. Positioned Zotero note annotations and annotation-comment text remain part of Annotations; text stored in an attachment’s `note` field remains part of that attachment. Standalone Zotero notes remain References. The default annotation-to-bibliographic-note link property is `reference-bibliographic-note`; the reverse link list is `reference-annotations`. Comment notes use the same forward link and `reference-comments` for their reverse links.

Templates use `reference.*` for Zotero record data and `bibliographicNote.*` for the generated metadata page. “Source” is reserved for other meanings, such as template text, metadata inputs, and connection providers.

## Install

Requires Obsidian **1.15.1 or newer** on desktop.

This project is preparing its first release and is not yet listed in the Community directory. It has been verified on Linux with the official Obsidian 1.15.1 installer. Windows and macOS have not been tested; see [release checks](RELEASING.md).

1. Build from source with Node 26 LTS: run `npm ci`, `npm ci --prefix packages/query-filters`, then `npm run build`. The installation folder is `dist/zotero-atomic-notecraft`.
2. Copy that folder into `<vault>/.obsidian/plugins/`. For a future published release, create a `zotero-atomic-notecraft` folder there and download its `main.js`, `manifest.json`, and `styles.css` assets into it.
3. Reload Obsidian, enable community plugins, and enable **Zotero Atomic Notecraft**.
4. Open the plugin settings and configure the connection.

Obsidian loads `main.js`, `manifest.json`, and `styles.css`. The distribution folder also contains `LICENSE` and `THIRD_PARTY_NOTICES.md`; their full text is embedded in `main.js` so the notices accompany community-plugin installations. No other Obsidian plugin is required.

To start, choose the database connection and confirm the detected Zotero location, or use Zotero's local HTTP API. Open **Zotero Atomic Notecraft: Open Zotero references workbench** from the command palette. Browse a fixture or a small selection, configure note destinations, then review note generation before applying it. Zotero mutations have a separate review and authorization flow.

For a symlinked installation, create `<vault>/.obsidian/plugins/zotero-atomic-notecraft` as a symlink to the project directory containing `package.json` and `manifest.json`. Run both install commands above and `npm run build` before enabling the plugin. The build writes `main.js` beside `manifest.json`, so Obsidian can load it through the symlink.

## Network and file access

The plugin has no telemetry, advertising, or self-updater. HTTP connections are restricted to loopback addresses: the Zotero local API and, when enabled, Better BibTeX's local JSON-RPC service. Reviewed writes use Zotero's local authorization and version checks. Opening a link explicitly hands its destination to Obsidian or the operating system.

Imported Markdown and HTML image resources are displayed as inert placeholders, so viewing notes does not automatically contact their image hosts. This also applies to embedded data images in imported text. Annotation PNGs use the plugin's separate local image-loading path. Comment previews and document exports can display images loaded from verified local Zotero attachments belonging to that Comment; only those generated data URLs are admitted by that renderer. Standalone document exports embed their own assets.

Outside the vault, the plugin reads configured Zotero profiles, preferences, databases, storage/cache directories, and linked attachments. Database mode reads temporary snapshots rather than writing the live SQLite database. It creates temporary files for snapshots and PDF rendering and removes them after use. Export actions write to the chosen vault or external directory. Reviewed attachment operations can rename files or permanently delete Zotero items and their files through Zotero. These operations can affect data outside the vault; inspect the review before confirming.

Device-local paths are saved in Obsidian's local storage; shared plugin preferences and templates are saved with the plugin's vault settings. See [Contributing](CONTRIBUTING.md) for support-report details and [release preparation](RELEASING.md) for the publication checklist.

## Organize plugin settings

The main page starts with **Connection**, **Test connection**, and **Template variables**. The **Policies** section contains **Global filters**, then **Error handling**. Native **Workbenches** and **Notes** sections follow:

| Section | Page | Contents |
| --- | --- | --- |
| General (unheaded) | Connection | Connection method, library scope, read mode, and device-local Zotero location |
| Policies | Global filters | Inclusion and exclusion filters for Reference, Child notes, Annotations, and Tags |
| Policies | Error handling | Property and metadata error policy during note generation |
| Workbenches | References workbench | Reference opening behavior, display columns, and search defaults |
| Workbenches | Child notes workbench | Comment-note opening behavior, display columns, sorting, and search defaults |
| Workbenches | Attachments workbench | Attachment columns, sorting, search, and remembered file-renaming choice |
| Workbenches | Annotations workbench | Annotation opening behavior, grouping, display columns, hidden search fields, and the shared bulk-opening threshold |
| Workbenches | Tags workbench | Tag columns and default virtual grouping and conflation templates |
| Notes | Bibliographic notes | Configure Obsidian notes generated from Zotero references |
| Notes | Comment notes | Configure Obsidian notes generated from Zotero child notes |
| Notes | Annotation notes | Configure Obsidian notes generated from Zotero annotations |

**Child notes** names the Zotero items being viewed; **Comment notes** names the generated Obsidian notes. Each note subpage provides its destinations, templates, properties, and metadata controls. Annotation notes also contains Images and attachments and Backlinks from bibliographic notes.

Use Obsidian's settings search to locate a setting across pages, or the native back navigation to return. Ordinary controls save on change. Templates, columns, properties, and tag rules open in editors with **Save** and **Cancel**. Cancel, Escape, and closing an editor discard its draft. **Restore defaults** inside a template editor changes the draft; press **Save** to apply it. Lists and property tables provide Add, Edit, Copy, Move up, Move down, and Delete actions. Property types control value conversion; other template inputs compose text.

The top unheaded group's **Template variables** button opens the reference in a separate window. Long template editors stay in dialogs so the settings pages remain scannable.

## Connect to Zotero

The default **Local database (auto-detect)** connection follows ZotLit’s profile discovery and snapshot approach. It finds Zotero’s `profiles.ini`, selects the default profile, and reads `prefs.js` to locate `zotero.sqlite`. It works with Zotero closed and requires no URL, API key, or companion add-on. Database mode requires a recent Obsidian desktop installer with built-in SQLite support; it is tested with Obsidian 1.15.1. Older installers can use the HTTP connection below.

Under **Connection**, **Zotero database** shows the resolved file. Use **Zotero location** to choose another discovered profile, enter a custom profile directory containing `prefs.js`, or override the data directory containing `zotero.sqlite`. Blank overrides restore auto-detection. These overrides and the read mode are saved per vault on this device, outside synced plugin settings.

Select **Connect / refresh** to verify the connection, discover personal and group libraries, and show the effective read mode. In database mode, **Library scope** always offers **All libraries** (the default) and **My library only**, even before connecting. Discovered group libraries are also available individually. The choice limits all five workbenches and collection sections; refresh a workbench after changing it. Identical Zotero item and collection keys in different libraries remain distinct. Connecting never adds export properties.

Database mode excludes deleted collections and all their descendants from collection browsing and Reference collection memberships, including descendants without their own deletion marker. Live References remain available even when they belong to an excluded collection.

The plugin opens only its own verified snapshots in the system temporary directory. It never opens or modifies the live database with SQLite. Reviewed attachment renaming can change attachment filenames on disk; Zotero item metadata is updated through the authorized local API. The first workbench load and each refresh read a fresh snapshot, checks that the source stayed unchanged while copying, validates the copy with SQLite, and removes temporary files when done. No live-update listener or ZotLit protocol handler is installed.

| Read mode | Behavior |
| --- | --- |
| Auto | Attempts a fast reflink clone, then falls back to a full copy when cloning is unavailable. Includes committed edits in the write-ahead log. |
| Reflink clone | Attempts native cloning on Linux/macOS, with the same full-copy fallback. |
| Full copy | Copies the database and its write-ahead log. Uses temporary disk space proportional to their size. |
| Immutable snapshot | Copies only the main database. Reports a warning when a nonempty write-ahead log could contain newer edits. |

Citation keys come from the native `citationKey` field when present, then a `Citation Key: ...` line in **Extra**. Database mode does not call Better BibTeX’s HTTP service or read its separate caches. For older Zotero libraries whose generated keys exist only in Better BibTeX, use the optional HTTP mode with Better BibTeX enabled, or pin the keys in Extra.

Image and ink annotations use the detected data directory’s `cache` folder automatically. The optional **Image cache data directory template** can select a different directory using Liquid. Image importing is enabled by default. Zotero must have generated the cached PNG: open the attachment in Zotero if the plugin reports a missing image.

**Missing annotation images** defaults to **Abort annotation export**: a missing cached PNG fails that annotation, leaves its existing note unchanged, and allows the other annotations to continue. **Export without missing image** exports the available content and any original attachment, omits the missing image, and reports a warning. The atomic note generation dialog can override this policy without changing the saved default. The policy applies to missing cached PNGs; corrupt images, unreadable files, and original-attachment failures remain errors. Export errors and warnings appear in Obsidian's developer console and in export details, with the annotation key and attempted image path.

**Also import the original attachment** optionally copies the PDF, EPUB, or other local attachment. Stored files resolve under the data directory’s `storage` folder; linked files resolve from their absolute path or the selected profile’s linked-attachment base directory. This option starts disabled. The plugin does not extract annotations embedded in a PDF but absent from Zotero’s annotation records, or extract arbitrary images from attachment content.

### Optional local HTTP API

Select **Local HTTP API** under **Connection method** to read through Zotero’s local API. Its URL defaults to `http://127.0.0.1:23119`; requests use `/api/` beneath it. **Use the profile’s HTTP port** fills in a custom port from the detected profile. Select the running Zotero instance’s personal library with ID `0`, or a group with its Zotero group ID. This mode reads one library at a time.

Zotero must be running with **Settings → Advanced → Allow other applications on this computer to communicate with Zotero** enabled. Reads require no API key and never use Zotero’s hosted web service. The optional **Use Better BibTeX citation keys** setting retrieves generated keys through its local JSON-RPC service. For groups, also enter the group’s local Better BibTeX library ID; this differs from its Zotero group ID. A failed optional lookup reports a warning and retains native/Extra keys and filename fallbacks. Choose a matching profile or image-cache override when using multiple Zotero installations.

## Workbench scope sidebar

All five workbenches use the same resizable sidebar. Each tab remembers its
library checkboxes, collection selection, tag sources, filter scope, tag
conditions, collection and tag-name searches, section expansion, and manual
sidebar width in the Obsidian workspace layout. The icon-only
**Toggle left sidebar** and **Toggle right sidebar** buttons at the start of the second toolbar row, before **Flags…**,
independently collapse or expand the sidebars. Their labels appear on hover;
accented icons indicate expanded sidebars and muted icons indicate collapsed sidebars.
Both start expanded. Each tab saves these choices, including in native windows.
Collapsing a sidebar preserves its filters, preview, and width. On narrow tabs,
The right sidebar appears below the table; collapsing it gives that space back to the table.

Every right sidebar starts with the same styled identity card: the focal item,
its library and identifier, its associated Reference title, author/year, Reference
ID and citation key, followed by **Zotero**, **Obsidian**, and **Workbenches**
navigation. Child notes and Attachments show their Reference in this card above
their content. Annotation and Comment notes have direct opening controls alongside
the bibliographic note. Tags use their name and library as identity and link to
their associated References and bibliographic notes. Tag counts and associated
Reference IDs appear below the card. Record-specific content follows in labelled
sections, with additional **Fields** in a disclosure at the bottom.

- **Libraries** lists the loaded libraries with one checkbox each. All start
  selected; clearing every checkbox produces no rows. Connection settings still
  determine which libraries are loaded.
- **Collections** selects one collection within those libraries, with optional
  subcollections. Library headings expand their collection trees. Collection
  names select a scope with a highlighted row; chevrons expand branches.
  **Find collections** searches names with plain text or `/pattern/i`, retaining
  ancestor paths and the selected collection. Searching names does not change
  the selected scope. **All collections** removes only the collection restriction. Deselecting a library clears a collection
  selection belonging to that library.
- **Tags → Tag sources** selects which record types supply tag names to the
  browser: Reference tags, Annotations, Attachments, or Notes. The Reference tags
  option supplies parent Reference tags and starts selected. Notes includes standalone Zotero
  notes and child notes. The tag list respects library, collection, and bounded
  pool scope; text searches and existing tag conditions do not remove choices.
- **Tags → Filter scope** independently selects where tag conditions look:
  Reference tags, Annotations, Attachments, or Child notes. The Reference tags option starts
  selected independently of Tag sources. Conditions inspect the selected parts
  of each Reference family. A tag on any annotation under a Reference can qualify
  that Reference. Standalone note tags count as Reference tags; **Child notes**
  checks only descendant Zotero note items. In the Annotations, Child notes, and
  Attachments workbenches and in expanded Reference tables, enabled item classes
  must also match individually. Each item uses its own tags plus its Reference's
  tags when **Reference tags** is enabled. Disabled item classes show all their
  rows within matching families. An item cannot borrow tags from siblings or
  children. Standalone attachments also match individually in Attachments; in
  References, they use family matching. Both search modes, result counts, and
  row actions use the same filtered results.
- **Tags → Tag filters** offers fuzzy tag-name search or `/pattern/` with optional
  regex flags, such as `/^Concept >/i`. Searching names changes the browser list;
  each row's small condition icon filters workbench results. Click to cycle
  Unconstrained (blank box), Include (dark `+` on yellow), Require (white `=` on green),
  and Exclude (white `−` on red). Shift-click cycles in reverse; Delete or
  Backspace clears the focused condition. Active
  indicator boxes have solid backgrounds distinct from the softly shaded tag
  text. A family must contain every required (`=`) tag, at least one included
  (`+`) tag when any are selected, and no excluded (`−`) tags. Exclusion takes
  precedence. Required tags can occur on different records within the selected
  Filter scope of the same Reference family to qualify its Reference row;
  individually checked items must satisfy all conditions using their own tags
  and the enabled Reference tags. An excluded tag anywhere in the enabled scope
  removes the whole family. Conditions compare complete,
  case-sensitive Zotero tag names. Active conditions stay visible even
  outside the current tag-name search or scope. **Clear** removes all tag
  conditions. With no Filter scope selected, include or require conditions match
  nothing and exclude-only conditions exclude nothing.
- Click a tag name to select it; Ctrl/Cmd-click toggles individual tags and
  Shift-click selects a range. Right-click a selected tag to set **Unconstrained**,
  **Include**, **Require**, or **Exclude** for the whole selection, or choose
  **Rename** below the separator. Right-clicking an unselected tag selects only
  that tag. Selection highlights and counts are separate from active conditions;
  condition icons still cycle one tag at a time. Hidden tags leave the selection
  when the tag search or scope changes. With a tag row focused, arrow keys move
  selection, Shift extends it, Space toggles it, Ctrl/Cmd+A selects the displayed
  tags, Escape clears selection, and Delete/Backspace sets selected tags to Unconstrained.
  Shift+F10 opens the context menu from the keyboard.

Library, collection, tag, and query conditions intersect in both search modes.
Tag conditions remain separate from typed query expressions: an explicit
`annotation:(...)` query still binds to the displayed annotation. Collection and
tag-name regexes run in separate disposable workers with timeouts. Large tag
lists show 100 rows at a time with **Show more**.

The sidebar uses one compact text size, shaded section headers, and indented
branches. Tag names appear as lines of text without row dividers; wrapped lines
have a small hanging indent. The sidebar automatically fits tag names up to
**Maximum default sidebar width** (320 px by default), a shared setting on each
workbench settings page. Drag the divider to keep a manual width per tab.
Double-click the divider, or focus it and press Enter, to resume automatic
sizing. The available workbench space can limit the displayed width.

## References workbench

**Open Zotero references workbench** opens a tab titled **Zotero Atomic: References**. **Open Zotero references workbench in new window** opens an independent native Obsidian window. Each live top-level Zotero item occupies one reference row, including standalone attachments, standalone notes, and references without annotations. Expand the chevron in the fixed leading column to reveal a full-width detail row. It contains independently collapsible sections for Child notes, Attachments, and Annotations. Each section shows how many items are shown out of its total, including zero matches. Each table has its own headers, column alignment, sorting, and horizontal scrolling. Deleted records and descendants of deleted records are excluded. There is no grouping control.

References start collapsed and retain their expansion state per tab across filtering, refresh, and workspace reopening. The disclosure column stays in the same position regardless of configured column names, templates, order, or widths.

Embedded annotations reuse the **Annotations workbench** display columns and default sort, including Markdown, math, lists, and image thumbnails. They have their own mouse selection, flags, action target, and annotation actions; clicking an annotation uses the shared preview. Reference counts and Reference actions continue to operate on Reference rows. Each embedded table has independent selection, flags, collapse state, and header sorting that survive collapse and filtering within the tab.

Configure attachment and child-note tables on the **Attachments workbench** and **Child notes workbench** settings subpages. Embedded and standalone tables use the same projections, column editors, default sorting, flags, previews, and applicable actions. Attachment templates use `attachment.*`; Comment templates use `comment.*`. Both have the owning `reference.*` fields. Only separate Zotero child-note items appear in Child notes. Sections with no child items are omitted; sections whose items are all filtered out remain visible with a zero count.

After the disclosure control, the default columns are **Flag**, **Key** (short width), **Authors**, **Year**, **Title** (extra long width), **Tags**, **Date added**, and **Date modified**. Key shows the citation key, falling back to the Zotero item key. Configure reference columns and hidden search fields on the **References workbench** settings page. These settings are independent of the annotation workbench; columns use the same LiquidJS editor, width preferences, wrapping, sorting, and resizing.

Annotations default to **Column: Order**, **Ascending**, following document position from first to last (`annotation.annotationSortIndex`). References, Child notes, and Attachments default to **Date added**, **Descending (newest first, Z–A)**. Set **Default sort field** and **Default sort direction** independently on each workbench's settings page. Choose Date added, Date modified, or a configured display column. Each item uses its own timestamps. Native dates sort chronologically, with missing dates last, even when date columns are absent. Other display columns use text sorting. Removing or renaming the selected display column restores Date added, newest first.

Every workbench has a **Refresh** button. The sorting rules in this paragraph apply to the four record workbenches; Tags preserves its tab’s header sort and column widths across filtering and refresh. The **Refresh all Zotero workbenches** command also reloads the shared catalog and updates all open workbenches. Opening a standalone workbench or using **Refresh** applies its default sort. Click a column header to change the current table order; filtering retains that choice until refresh. Automatic refresh after title updates preserves the current sort, column widths, and scroll position. Header sort choices are not saved across reopening. Each embedded child table starts with the default sort for its workbench type. Clicking its headers overrides that sort for the current Reference and child type within this view, including after refresh; other child tables and newly opened views retain their own choices or defaults.

The four record workbenches share the scope sidebar, search controls, field filters, flags, mouse selection, action targets, catalog refresh, and operation lock. Each tab keeps its own filters, flags, and bounded pool. Reference search returns matching reference rows; annotation-text search returns parents with a matching child annotation. A phrase or set of words must match one annotation. Native Zotero search also supports references without annotations. Click a row to preview its citation, abstract, tags, and fields; double-click to open its bibliographic note.

Opening references prepares only the reference table. APA citation fields are formatted and cached when a preview, template, export, or search requests them. The default columns and reference searches do not format the entire library. Citation-based field filters and custom searches calculate their citation values in a background worker; a first search across the whole library can take longer than subsequent searches. Configured columns or hidden search templates that include APA citations calculate those values while preparing the table.

Actions and row context menus provide:

| Action | Result |
| --- | --- |
| Flag / Unflag | Change flags for the captured target references. |
| Bibliographic notes › Open bibliographic notes | Open configured bibliographic-note destinations. Missing notes prompt for creation unless automatic creation is enabled; existing notes keep their contents. |
| Bibliographic notes › Generate bibliographic notes | Regenerate bibliographic-note bodies and configured properties using Bibliographic notes settings. |
| Associated comment notes / Associated annotation notes | Open or generate notes for the associated records, with the same operations as their focal workbenches. |
| Citations and bibliography › Copy Pandoc / LaTeX citations | Copy one combined citation, such as `[@lovelace2024; @NOANNOT1]` or `\cite{lovelace2024,NOANNOT1}`. |
| Citations and bibliography › Copy BibTeX / APA bibliography | Copy BibTeX entries or a plain-text APA 7 bibliography. |
| Citations and bibliography › Export BibTeX… / Export APA Markdown… | Choose a filesystem destination for BibTeX or an APA Markdown bibliography. Existing files are never replaced. The last successful export directory is remembered on this device. |
| Open Zotero workbench for › Associated Annotations | Open a bounded annotation tab containing the target references' annotations. Disabled when there are none. |
| Zotero › Edit title… | Edit each targeted reference title in turn. **Update** saves it in Zotero and advances to the next reference; **Cancel** stops the remaining prompts. |
| Zotero › Set title casing: sentence case | Convert every targeted reference title to sentence case and update Zotero. |
| Zotero › Other actions | Edit fields or tags, open annotations or references in Zotero, or review permanent reference deletion. |
| Open Zotero workbench for › Selected References | Open a new tab bounded to the captured references. |
| Open Zotero workbench for › Reopen this workbench with selection | Replace the current tab's pool with the captured references and clear its filters. Refreshing or clearing filters cannot expand that pool. |


Citation labels use the citation key or, when missing, the Zotero item key. Duplicate labels within a selection receive a library prefix such as `group-42-ABCD1234`; remaining collisions receive an item-key or numeric suffix. Pandoc, LaTeX, and BibTeX use the same rule for the same selection. Use the same reference selection when copying citations and exporting their bibliography. Unsupported key characters produce an error; APA formatting does not depend on citation keys. APA bibliography entries are formatted together with CSL ordering and disambiguation; Markdown exports preserve emphasis.

Reference Zotero operations use the same authorization and version checks as annotation operations. The title actions appear between tag changes and Zotero opening actions. They refresh the data and preview in the existing workbench while retaining filters, flags, selection, the bounded pool, sorting, column widths, and scroll position. Active filters still determine which updated references match. Sentence case follows [Zotero's conversion](https://github.com/zotero/utilities/blob/master/utilities.js), including acronym and protected-markup handling; use **Edit title…** for proper-name corrections.

Zotero note items have no editable title field, so title-editing actions are disabled when a standalone note is selected.

Tag changes and deletion use review/results dialogs. Tag assignment affects the selected References; rename/delete dialogs also offer all items in their libraries. **Delete references in Zotero** permanently erases the selected records and their child notes, attachments, annotations, and managed attachment files. Its review states these consequences before confirmation. Generated Obsidian notes remain in the vault. The bulk-opening threshold under **Annotations workbench** also applies to bibliographic notes and Zotero opening actions.

## Child notes workbench

**Compact view**, beside the grouping controls in Child notes and Annotations,
shows each table row on a single line with clipped text and small image
thumbnails. New views start with Compact view off. Select a row to read the full
preview. Turn it off to restore the
configured wrapping, lists, and rich content. The toggle preserves filters,
sorting, flags, and selection, and each tab or native window saves its choice
with its workspace layout. Embedded Child notes and Annotations tables also
have independent Compact view toggles, retained while their parent view is open.

**Open Zotero child notes workbench** opens a full Child notes tab; its **in new window** variant opens a native Obsidian window. Each row is a real Zotero child-note item. Standalone notes appear in References. Annotations and attachment-stored note text are not child-note rows.

Click a row to preview its formatted content and locally available embedded images. Double-click opens its generated Comment note, prompting to create missing notes unless automatic creation is enabled. Existing notes open without regeneration. The toolbar and row menus offer individual note generation, clipboard Markdown, aggregate Markdown, HTML, slides, PDF, PDF slides, CSV, and JSON. Exports capture the selected rows in table order. CSV/JSON let you choose displayed or other fields. Existing export files are never overwritten.

Configure output under **Comment notes**. The default path is `References/Comments/<library identity>/<item key>.md`; title changes therefore do not move files. `comment.title` and `comment.vaultNotePath` are derived from independent Liquid templates. `comment.note` contains native HTML in table contexts and converted Markdown during generation. Formatting, math, links, citation text, and locally available embedded images are retained where supported. This is one-way conversion; it does not round-trip editable Zotero citations. Images are resolved by their library and owning note, and are not downloaded implicitly. Clipboard and standalone document exports embed images directly. The image-import switch and missing-image policy are shared with annotation generation.

Explicit regeneration replaces the Comment note body. **Preserve unmanaged fields** optionally retains extra YAML fields. Comment tag and collection profiles use the shared property and linked-note services. Native Comment tags stay separate from Reference tags; combined tags are available as `comment.tagsCombined`. Workbench tag views respect global filters. The Zotero tag editor reads native tags from the selected records’ libraries. The default forward property is `reference-bibliographic-note`. Successful generation appends `reference-comments` backlinks to existing bibliographic notes while preserving their bodies; the generation dialog can also generate corresponding bibliographic notes. Generated notes are located by their configured paths, without moved-file tracking.

Text search defaults to the current Comment’s content. Query filters support `note:research`, `comment:research`, and `reference:(author:Darwin)`. A nested `reference:(note:research)` still tests the current Comment, so a sibling’s matching text cannot qualify this row. Native Zotero search is available as an explicit Reference search. Note operations are grouped under **Comment notes**, with **Associated bibliographic notes** and **Associated annotation notes** alongside. **Zotero › Edit fields…** edits the native note HTML. Tags and deletion use the shared reviewed-write flow.

## Attachments workbench

**Open Zotero attachments workbench** and its **in new window** variant show child and standalone attachments, including local files and URL attachments. Embedded note images are assets rather than rows. Missing files remain visible. Click for metadata, local availability, attachment-note text, associated Reference and bibliographic-note links, and associated Annotations. Menus also navigate to the associated Child notes and References workbenches, and provide associated bibliographic, annotation, and comment note submenus.

The **Files and links** submenu groups system opening, URLs, and copying original files. Double-click opens files through Zotero’s handler. URL-only attachments select their item in Zotero; **Open attachment URLs** opens HTTP(S) URLs explicitly. **Open files with system application** is separate. **Copy original files** copies available local files to the chosen directory without overwriting existing files and reports per-item failures while continuing the batch. It does not download, relink, repair, or package multi-file HTML snapshots. Already standalone HTML snapshots copy normally. CSV and JSON exports contain chosen metadata fields. Associated annotation notes can be opened or generated from the attachment menu; other annotation document exports are available in the Annotations workbench. No separate Obsidian Attachment-note type is generated.

Text search defaults to the attachment’s own title, filename, URL, content type, and note. Query filters can request `content:` from Zotero’s existing full-text index. Missing or partial index data remains unknown, including under negation; searching never downloads or indexes files. Related predicates stay bound to the current attachment.

Tags, title changes, and deletion use reviewed writes. **Also rename file** is initially checked in the title editor and remembers the last-used choice. Renaming preserves the extension, refuses existing destinations, and coordinates the filename with Zotero metadata. The old filename remains until Zotero confirms the change. An uncertain write retains both filenames and reports that manual inspection is needed; it is never retried automatically. URL items have no file to rename. Permanent attachment deletion also removes its Zotero annotations and managed file; externally linked files and generated Obsidian notes are kept.

## Annotation workbench

The **Open Zotero annotations workbench** command opens all annotations in the configured library scope. **Open Zotero annotations workbench in new window** opens a fresh workbench in a native Obsidian window, with its own filters and selection. The **Template variables** command opens the template variables reference in a separate window. **Default grouping** in settings offers **None** (the default) and **By reference**. Each tab can change its grouping independently; restored tabs retain their saved grouping. The annotation command IDs are `open-annotations-workbench` and `open-annotations-workbench-window`.

Each workbench is an ordinary Obsidian tab titled **Zotero Atomic: Annotations** (with a subset suffix for bounded tabs) that can be split or moved to a window. All tabs share one loaded catalog. **Refresh** reloads it for every tab and reapplies each tab’s filters. There is no background polling for external Zotero changes.

The footer summarizes the current results: **24 annotations from 8 references** (out of 120 annotations from 35 references available). The available totals count that tab's candidate set before any search, field, collection/library, or flag visibility filters; subset tabs count only their remaining annotations. References are counted once per library, with standalone attachments counted as references in their own right. Collapsing groups and changing mouse selection do not change these counts. Flag, selection, and action counts appear beneath the summary.

The shared [scope sidebar](#workbench-scope-sidebar) combines library checkboxes,
a single collection selection, and tag conditions. Collection chevrons and the
**Collapse all** / **Expand all** buttons change presentation without changing
filters. Drag the sidebar divider to adjust its width, or focus it and use
Left/Right or Home/End. **Group** offers **None** and **By reference** in child
workbenches. References in separate libraries remain distinct.

The second toolbar row places a single **Expand all** / **Collapse all** icon after the flag controls. It expands or collapses child records in References and Tags, and reference groups in Child notes, Attachments, and Annotations when grouped. It offers Collapse all when every filtered group or child-record section is open, and Expand all otherwise. It is disabled when nothing can expand. In **By reference** view, **Groups…** also offers **Collapse all**, **Expand all**, and **Invert collapsed groups**. These change presentation for every filtered reference group, including groups outside the viewport, while preserving flags, mouse selection, and action targets.

Text is clipped by default. Rows grow to fit image thumbnails or columns with **Wrap text** enabled. Click a row, or focus it and press Enter, to see the full highlight, comment, reference, tags, fields, and available annotation image on the right. The shared identity card shows the annotation ID and its Reference title, author/year, ID, and citation key. **Open annotation in Zotero** opens the highlighted location; **Open Reference in Zotero** selects its Reference. **Open Annotation note** and **Open bibliographic note** open the local notes, using the existing creation prompts when a note is missing. For a standalone attachment, the reference is the attachment itself. Horizontal scrolling exposes additional columns.

**Flags** and **mouse selection** are independent. Every annotation starts unflagged; click its flag icon to toggle it. The **Flags…** menu offers **Flag all**, **Unflag all**, and **Invert flags** for the currently filtered rows, including rows beyond the scroll viewport. Rows excluded by filters retain their flags. Newly loaded annotations start unflagged.

Click selects one row, Ctrl/Cmd-click toggles individual rows, and Shift-click selects a contiguous displayed range. Ctrl/Cmd+Shift-click toggles the range from the anchor. Mouse-selected rows have a background highlight and accent edge. Filtering removes hidden rows from mouse selection; refreshing preserves mouse selection for rows still present. Mouse selection is temporary; flags persist with the tab.

The **Flag visibility** icon cycles through **All rows**, **Flagged only**, and **Unflagged only**. Its icon and tooltip identify the current filter. The choice persists with the tab; **Clear filters** restores **All rows**. The **Apply to** control beside **Actions…** offers **All filtered** (the default), **Mouse-selected**, **Flagged**, and **Unflagged**. Every mode respects the text, field, collection, and flag visibility filters. Collapsing a reference group does not exclude its rows from actions. The menu captures its targets when it opens, so later filter or flag changes cannot alter the operation. Exports follow the current sort and reference-group order.

**Open Zotero workbench for › Selected Annotations** starts another tab bounded by the menu's target annotations. **Open Zotero workbench for › Reopen this workbench with selection** replaces the current tab's pool with that target set and clears its filters. Clearing filters or refreshing cannot expand a bounded pool; deleted annotations disappear from it. **Close workbench** closes the current tab, regardless of the target set.

### Row actions

The toolbar and right-click context menu contain the same commands in the same order. The toolbar uses **Apply to**; right-click uses **Mouse-selected** without changing that toolbar setting. A label at the top shows the captured count and scope, such as **8 annotations · Mouse-selected**. Labels remain plural for a single annotation.

Right-clicking a mouse-selected row retains the whole mouse selection. Right-clicking another row replaces mouse selection with that row. Double-clicking invokes **Open annotation notes** for the mouse selection. This includes the same bulk-opening checkpoint as the menu action.

**Flag** and **Unflag** set or clear flags for the menu's target annotations. Right-click uses the mouse selection; the toolbar uses **Apply to**. Flag icons, counts, and visibility filters update after either command.

Heading remains available through a custom annotation column or native field filter.

### Search and columns

**Query filters** is the default search mode in the four record workbenches. It uses the same
TypeScript engine as Zotero Live Query Bar. Neither installed plugin requires the
other plugin. Choose **Text search** for the separate word/phrase scopes described
below.

The compact search row has the mode selector and **Search help** (question mark)
before the input, followed by **Clear search**, **Clear filters**, and **Search settings** (sliders).
Help explains each mode with examples you can try and a searchable field list.
Search settings holds **Include similar spellings**, the Text search scope and
engine, and **Additional filter rules**. A dot on the settings button indicates
that spelling expansion or additional rules are active. Settings apply to the
current tab and are saved with it. Use **Remove all rules** to keep the query and
collection selection, or **Clear filters** to reset all three.

```text
title:ecology year:>=2020
annotation:(text:selection tag:Definition)
reference:(creator:Darwin)
computed.topic:ecology
```

Spaces mean AND; uppercase `OR`, `-` negation, parentheses, quoted phrases,
`[field]` existence checks, regexes such as `title:/ecolog/i`, and date/numeric
comparisons are supported. In the References workbench, bare terms search native
metadata, creators, tags, and associated notes, including attachment notes.
`annotation:(...)` requires one matching child annotation. Standalone attachments
and Zotero notes are References. In the Annotations workbench, bare terms search
the displayed annotation's highlight, comment, and Zotero tags. Child notes and
Attachments also include their own Zotero tags in bare text. `Concept >` matches
tags containing both terms; `"Concept >"` requires that phrase within one value.
Bare comparison punctuation is literal; numeric comparisons require a field,
such as `year:>=2020`. `reference:(...)` explicitly
searches its Reference; `annotation:(...)` stays bound to that displayed annotation,
including when nested under `reference:`. A sibling annotation cannot qualify it.

Literals ignore case and accents. Use `match-case:` or `match-accent:` within an
expression to change that behavior. Regexes inspect original text and honor their
flags. `key`, `citationKey`, `itemType`, `annotationType`, `contentType`, `role`,
`indexed`, and `indexState` require complete literal values. Optional spelling
expansion never broadens negations, phrases, identifiers, comparisons, or regexes.
The Match column and preview show evidence from successful clauses.

Hidden Liquid search fields are available as `computed.<name>`; displayed columns
as `computed.column.<name>`. Names are case-insensitive. Existing flattened fields,
such as `annotation.hasImage` and `reference.title`, remain selectable in graphical
rules. These rules become expressions evaluated by the shared engine and are ANDed
with the query bar. An unknown or unavailable field produces an error. Zotero's
computed fields support portable Zotero variables; Obsidian vault variables are
specific to this plugin.

`content:` explicitly loads cached attachment text on demand, through the configured
local database/cache or Zotero's native local HTTP full-text endpoint. Missing or
partial content can produce an unknown result; negation does not turn missing text
into a match. The status reports unevaluable rows. No query downloads attachments
or builds a Zotero index. Refresh invalidates cached search data.

Typing applies after 300 ms. Enter applies immediately, Escape and **Clear search**
clear the text, and Tab completes an unambiguous field. Tabs save their mode, text,
rules, scope, and spelling choice. Invalid drafts disable actions and label any
retained results with the preceding applied query. Changing scope clears retained
results.

In **Text search**, the default target is **References**, using **Title, creator,
year** from the **Library snapshot**. Every word must match, possibly in different
fields; double quotes keep a phrase together within one field. Text search ignores
case and accents.

The **Search target** control separates four scopes:

| Target | What qualifies an annotation |
| --- | --- |
| References | Its parent reference matches the complete query. All annotations of that reference qualify. |
| Annotation text/comments | Its own highlight and comment match the complete query. |
| References or annotations | Either of the preceding conditions holds. Words are not split between these two scopes. |
| Custom fields | Configured Liquid search fields, plus enabled display columns and Liquid reference variables, match the query. |

Reference search fields are independent of table columns and templates. **Title, creator, year** includes title, publication title, short title, court, creators, year, citation key, and complete Zotero item keys. Snapshot searches also recognize book/proceedings titles and Better BibTeX/Extra citation keys. **All fields & tags** includes native metadata, original Zotero tags, and loaded child notes and annotations. Tag post-processing does not affect these native searches; choose **Custom fields** to search processed or compiled values.

Choose **Running Zotero** to delegate reference matching to Zotero's local API, for either database or HTTP connections. The query and selected reference mode go to Zotero; returned item keys are mapped to parent references and then annotations. **Everything** selects this engine because it includes Zotero's indexed attachment text. Zotero must be open with its local API enabled at the configured endpoint. A failed search disables actions and reports the error; it does not substitute snapshot results. Unknown returned items, changed parents, and detectable stale metadata require a refresh. HTTP catalogs compare local API versions; database catalogs compare modification timestamps because database sync versions use a different counter. A superseded response cannot replace a newer query.

The snapshot supports offline searching but does not reproduce Zotero's full-text index, preferences, note indexing, or every normalization/field alias. Its all-fields mode searches loaded child text together and may differ from Zotero's hierarchy rules. To compare with Zotero, use **Running Zotero**, the same reference mode, library, collections and subcollection scope, with spelling expansion disabled. Compare reference keys before annotation filters. Standalone attachments and standalone notes are references; deleted items are omitted. Refresh after changing Zotero data. Zotlit retains its own token/prefix/fuzzy ranking, so this plugin cannot guarantee identical Zotlit membership or ordering.

**Include similar spellings** is off by default. It adds clearly labelled whole-word spelling matches. The table's current sort orders baseline and spelling matches together. It never matches scattered letters or expands quoted phrases. The edit limit is zero for words of up to four characters, one for five to seven, and two for longer words. This is bounded Levenshtein matching, without Zotlit's BM25 ranking. The **Match** column and preview explain local matching fields or identify Zotero as the matching authority. Counts distinguish baseline annotations, spelling additions, reference matches before annotation filters, and references without annotations. The latter can be opened from the footer (up to 100 links shown; counts include all matches).

The Workbench settings page controls defaults for new tabs. Tabs retain their search mode, target, engine, reference mode and spelling-expansion choice. Custom templates also remain available through the Text search **Custom fields** target.

All five workbench settings subpages start with **Display columns**. The remaining sections follow the same order where applicable:

| Section | Settings |
| --- | --- |
| Table organization | Default grouping and sorting; Tags provides grouping and conflation. |
| Search | Default mode, target, reference fields, engine, and custom-search switches. |
| Additional hidden search fields | LiquidJS fields for the Custom fields search target. |
| Opening and editing | Missing-note creation or the attachment file-renaming preference. |
| Shared workbench settings | Markdown and math rendering, maximum default sidebar width, and the bulk opening warning threshold. Changing one of these on any page changes it for every workbench. |
| Restore defaults | Separate actions for display columns and hidden search fields. Each action restores only its own list. |

Tags uses Display columns, Table organization, Shared workbench settings, and Restore defaults. Its search mode and assignment filter are configured in the workbench toolbar. Refresh open workbenches after changing columns, default sorting, or hidden search fields.

Search contracts were checked against Zotero's [quick-search conditions](https://github.com/zotero/zotero/blob/main/chrome/content/zotero/xpcom/data/search.js), [phrase parser](https://github.com/zotero/zotero/blob/main/chrome/content/zotero/xpcom/data/searchConditions.js), and [local API item endpoint](https://github.com/zotero/zotero/blob/main/chrome/content/zotero/xpcom/server/server_localAPI.js). Regression fixtures cover `lewis`, author/year combinations, phrases, accents, citation/item keys, raw tags, spelling errors, library isolation and annotation hierarchy. The local API integration tests use a controlled fixture server; they do not claim a comparison against a user's installed Zotero or Zotlit version.

**Search settings → Additional filter rules** provides native or custom field selection and one **all** or **any** join for the rules. Operators include **Contains**, **Fuzzy**, **Regular expression**, **Is empty**, **Is not empty**, **Before**, and **After**. In Query filters, empty includes missing values and empty strings; whitespace is populated. Text search also treats whitespace-only text as empty. Select **Annotation image** for **Has image** or **Has no image**; this identifies Zotero image and ink annotations, independently of whether their cached PNG is available. Its query/export field is `annotation.hasImage`.

**Before** and **After** take a calendar date and compare whole local days, excluding the chosen day itself. They accept fields containing ISO dates or timestamps. Explicit timezone offsets are converted to local time; values without a timezone use their displayed calendar day. In Text search, missing, invalid, partial, and free-text dates do not match these operators. Query filters also accepts partial date intervals and tests their complete bounds. Empty value inputs leave a value-taking rule inactive.

**Exclude** inverts just that rule. For example, **Tags Contains draft** with Exclude checked matches annotations whose tags do not contain `draft`. With **Match any rule**, another matching rule can still include an annotation. Live text search and the collection filter further narrow the rule results. Query filters also supports nested Boolean expressions in the query bar.

**Fuzzy** field filters use the same bounded spelling matcher as the optional expansion, including literal matches. **Contains** filters match the entire entered value as a case- and accent-insensitive substring. Regular expressions use JavaScript Unicode and case-insensitive flags. Searches run in a worker. Invalid expressions disable actions until corrected; a search exceeding three seconds is terminated and can be replaced with a simpler query. Clipping a table cell never clips its searchable field value.

On the **Annotations workbench** settings page, edit, reorder, duplicate, or delete **Display columns** and LiquidJS **Additional hidden search fields**. Defaults are Flag, Reference, Annotation, Annotation tags, Reference tags, Created, Modified, and Order. Flag is the fixed selection control. Annotation uses **Text or image** with `{{ annotation.combinedHighlightImageComment }}`. It displays the highlight, image, and comment in that order, omitting empty sections. Only Comment has a subtitle; highlighted text has a quotation border. An image and its comment remain visible together. The narrow Order column uses Zotero’s native `annotation.annotationSortIndex`. Existing saved column layouts remain configured; use **Restore display columns** to apply the combined Annotation default. The two custom-search switches control whether displayed text and list columns and Liquid reference variables participate in the **Custom fields** target. Hidden Liquid fields contribute to that target without taking table space. Refresh to apply changed settings.

Each display column's **Content** selector offers **Text** (a LiquidJS template), **Number**, **Color**, **List**, **Annotation image**, **Highlight or image**, **Text or image**, or **Has image** (Y/N). Annotation images load from Zotero's cache when their cells become visible, independently of note generation or the **Import annotation images** setting. The default thumbnail size is 96 px; choose 24–512 px to set its maximum width and height while preserving proportions. In an Annotation image column, an em dash means no image annotation. In a Highlight or image column, annotations without images display their highlight text, or an empty cell if they have none; **Text format** controls their formatting; **Wrap text** applies when displaying literal text. **Image unavailable** means an image annotation's cache could not be loaded (hover for details). Refresh retries unavailable images. Annotation image columns are excluded from custom text search and export as Y/N in CSV/JSON; **Has image** columns participate in custom text search. Highlight or image columns contribute their displayed highlight text to custom search and CSV/JSON; image cells export as empty strings.

Click an image in an Annotation or Highlight cell or the annotation preview to open it in a separate window. Focus an image and press Enter or Space for the same action. Right-click a preview image for **Open image in new window**, **Copy image to clipboard**, **Save image…**, or **Open image in system app**. Copy and save use the original PNG at full resolution. Saving asks for a destination and requires a new filename. The system-app action opens a temporary copy, leaving Zotero’s cached image unchanged; save edits from that application to a permanent location before disabling the plugin or closing Obsidian. Image windows remain open when the workbench is refreshed or closed, and close when the plugin unloads.

**Text or image** columns evaluate their LiquidJS template. The combined field preserves separate text sections and images through assignments, conditions, includes, and surrounding text. Text sections render Markdown and math by default. Select **Literal text** to show their source; **Wrap text** then wraps each section independently, otherwise each section clips to one line. Images retain their configured thumbnail size, and unavailable images do not hide the highlight or comment. Sorting, custom search, field filters, and CSV/JSON use the full highlight and comment text without display labels or image bytes. Ordinary text templates and string filters convert the combined value to that readable text; `.string` exposes it explicitly. Liquid `capture` retains a single combined value, but converts it to text when the capture block composes it with other text. **Highlight or image** remains available with its existing image-first behavior and does not evaluate a template.

**List** columns are available in the References and Annotations workbenches. Use a list expression such as `{{ annotation.tags.list }}` or `{{ reference.tags.list }}` to display one item per line. Lists retain their order, duplicates, and punctuation; commas never split an item. Literal or composed text uses one item per nonblank line. Empty lists display an empty cell. Nested lists and objects are rejected; select `.list` or use `map` to extract names. **Wrap text** wraps long items; rows grow to show every item even when wrapping is off. Sorting compares the items as text, and search and field filters include every item. CSV/JSON exports represent list columns as text with a newline between items.

The annotation workbench defaults to separate **Annotation tags** (`{{ annotation.tags.list }}`) and **Reference tags** (`{{ reference.tags.list }}`) List columns, in that order. The reference workbench uses **Tags**. Use **Restore display columns** to replace a saved annotation layout with the new defaults. The former reference **Keywords** column becomes **Tags**, retaining its position, width, wrapping, default sort preference, and saved filters when the destination name is available. Custom templates and names remain unchanged.

Timestamps display in the device's local timezone as `YYYY-MM-DDTHH:mm:ss`, without fractional seconds or a `Z` suffix. This applies to annotation, reference, and attachment creation/modification fields, access timestamps, workbench previews and exports, and template values. Date-only and partial publication dates retain their precision. Original Zotero records under `raw.*` retain their source timestamps; chronological table sorting uses the original instants, including during daylight-saving transitions.

Each display column has a **Width preference** and **Wrap text** checkbox. Width preferences set starting widths independently of the column's name, template, or position:

| Preference | Starting width | Typical use |
| --- | ---: | --- |
| Default | 240 px | General fields |
| Compact | 64 px | Flags, short codes, ordering values |
| Short | Timestamp text plus cell padding and border | Dates and citation keys |
| Long | 360 px | Comments and longer text fields |
| Extra long | 540 px | Reference titles and annotation extracts |

Short measures a numeric `YYYY-MM-DDTHH:mm:ss` timestamp in the current table font whenever the workbench is opened or refreshed.

The built-in annotation definitions choose Short for Reference/Created/Modified, Extra long for Annotation, Default for both tag columns, and Compact for Order. The reference Title column also defaults to Extra long. Existing saved width preferences are retained; use **Restore display columns** to apply the current defaults. These are editable preferences; Order has no special sizing rule. New or previously customized columns without preferences use Default and leave wrapping off. Copying and reordering a column preserves its preferences. Omitted columns are not created.

Every configurable display column in all five workbenches, including embedded tables, supports an optional **Header icon**: enter an emoji or choose a Lucide icon from the searchable picker. **Header display** selects **Text only**, **Icon only**, or **Icon and text**, with a live preview. The full column name remains the search field, export header, hover label, and accessible label. A missing icon falls back to text. All default display columns have an emoji assigned; only the four Tags count headings default to Icon only. Other headings default to Text only. Copying and reordering preserve these choices.

Drag any column header border to resize it, down to a 40 px minimum for configurable columns. Manual adjustments reset to the saved preference when the table is rebuilt or refreshed. **Wrap text** preserves line breaks and wraps long words in literal text, growing the row as needed. Markdown content always uses its formatted layout and grows the row to fit. Other columns in that row can still keep wrapping off. Wrapped rows retain virtual scrolling, sorting, grouping, and selection. Hidden search fields have no presentation controls. Refresh the workbench after changing these settings.

Native fields remain queryable even when not displayed. The query field `reference.authors` uses the readable author string; similarly for creators and tags. Query choices omit those values’ `.string`, `.raw`, and `.list` wrappers. Liquid templates still use the full structured model, such as `{{ reference.authors.string }}`. Computed query fields are named `column.Reference`, `search.My field`, and so on.

### Markdown and math

Highlight, Comment, annotation headings, abstracts, and Zotero note fields render Markdown by default in the References and Annotations workbenches, their previews and field details, annotation review dialogs, and HTML/PDF/slide exports. Formatting includes headings, emphasis, lists, tables, links, code, and `==highlight==`. Math supports `$...$`, `$$...$$`, `\(...\)`, and `\[...\]`; formulas inside code remain literal. Plain prose works without any special markup. Zotero HTML notes are converted for display, including common formatting and embedded Markdown/math.

**Render Markdown and math**, under **Shared workbench settings** on every workbench settings page, controls all these displays. Turn it off to show source text. Each display column also has **Text format**: **Automatic** recognizes content fields and combined annotation columns, **Markdown and math** formats arbitrary template output, and **Literal text** shows its source. Tags and identifiers remain literal under Automatic. Refresh open workbenches after changing settings.

Rendering does not modify Zotero data, Liquid values, search/filter input, CSV/JSON values, or generated Markdown note source. Obsidian renders generated notes using its own Markdown support. Standalone HTML and slide exports include their math fonts and work offline. Extension-specific Mermaid/SVG diagrams and color commands are not supported; executable HTML is never inserted into the display.

### Actions

Context menus and **Actions…** use the same note groups in each workbench:

| Workbench | Note submenus |
| --- | --- |
| References | Bibliographic notes; Associated comment notes; Associated annotation notes |
| Child notes | Comment notes; Associated bibliographic notes; Associated annotation notes |
| Attachments | Associated bibliographic notes; Associated annotation notes; Associated comment notes |
| Annotations | Annotation notes; Associated bibliographic notes |

Each note submenu contains its opening and generation operations; annotation and comment submenus also include aggregate and clipboard generation. Bibliographic notes resolve distinct associated References, including standalone attachments and notes. An attachment selection limits associated annotations to those attachments. Child notes resolve annotations through their References. Associated comment notes include child notes under the same References, including notes under their attachments. Empty associations disable the submenu. Navigation lives under **Open Zotero workbench for ›**, with **Selected References / Child notes / Attachments / Annotations**, the applicable **Associated** record types, and **Reopen this workbench with selection**. Embedded workbenches offer opening in a new tab.

Every **Zotero ›** submenu begins with **Edit fields…** and **Edit tags…**, followed by record-specific actions such as title editing, title casing, opening/selecting items, and deletion. Attachment opening through Zotero is in this submenu. References group copying and exports under **Citations and bibliography**. Attachments group system opening, URLs, and file copying under **Files and links**.

| Action | Result |
| --- | --- |
| Annotation notes › Open annotation notes | Open each distinct note path in an Obsidian tab, offering to create missing notes. |
| Annotation notes › Generate atomic annotation notes | One note per annotation using configured templates; existing notes at those paths are regenerated. |
| Annotation notes › Generate aggregate annotations note | One Markdown note containing rendered annotation bodies and assets. |
| Annotation notes › Generate annotation notes to clipboard | Copy rendered Markdown and YAML properties in view order without writing files. |
| Associated bibliographic notes › Generate bibliographic notes | One note per distinct parent reference of the target annotations, using Bibliographic notes settings. |
| Export annotations to file… | PDF, HTML, RevealJS slides, PDF slides, CSV, or JSON, with editable filename and directory. |
| Zotero › Edit fields… | Edit shared fields on the selected Zotero records, with a before/after review. |
| Zotero › Edit tags… | Assign, unassign, create, rename, and delete tags in one editor. |
| Zotero › Open annotations in Zotero | Open annotation locations, with at most one annotation per attachment. |
| Zotero › Open references in Zotero | Select distinct references together in one Zotero library. |
| Zotero › Delete annotations in Zotero… | Permanently delete the reviewed annotation records. |
| Open Zotero workbench for › Selected Annotations | Open the target annotations in another workbench tab. |
| Open Zotero workbench for › Reopen this workbench with selection | Replace this workbench's pool with the target annotations. |
| Close workbench | Close the current tab, including when the target set is empty. |

**Open annotation notes** leaves existing notes unchanged. A dialog lists missing notes and offers **Create and open**, with an optional checkbox to always create missing notes. **Automatically create missing annotation notes** in settings controls this preference and defaults to off. Canceling leaves notes and the preference unchanged. Clipboard generation joins multiple notes with Markdown rules; referenced image and attachment assets must already exist in the vault.

**Bulk opening warning threshold**, under **Shared workbench settings** on every workbench settings page, defaults to **50**. Opening more than that many distinct annotation notes, Zotero annotations, or references first shows the count and **Cancel / Proceed**. Exactly 50 does not prompt; 51 does. Set **0** to always ask. Cancel, Escape, and closing the dialog stop the operation before any note creation, tab opening, or Zotero link dispatch. This checkpoint also applies when automatic missing-note creation is enabled. Exports, generation, tags, and deletion retain their existing review dialogs; opening a workbench opens only one tab.

Zotero supports [selecting multiple references with one library-scoped link](https://github.com/zotero/zotero/blob/main/test/tests/protocolHandlerTest.js). Shared references are counted once. The command is disabled for references from different libraries because one link cannot select across libraries. [Zotero's reader reuses an attachment's tab and navigates to the requested location](https://github.com/zotero/zotero/blob/main/chrome/content/zotero/xpcom/reader.js), so opening several annotations in that attachment would replace the earlier locations. The annotation command is therefore disabled for such combinations; annotations in different attachments can be opened together. Disabled combinations have an explanatory label in the menu. These limits follow Zotero's [protocol handler](https://github.com/zotero/zotero/blob/main/chrome/content/zotero/ZoteroProtocolHandler.mjs) and [file handler](https://github.com/zotero/zotero/blob/main/chrome/content/zotero/xpcom/fileHandlers.js).

Atomic note generation can override the base folder, preservation of unmanaged frontmatter, and missing-image policy. It replaces existing note bodies; preserving unmanaged fields applies only to YAML properties. Aggregate notes use the body template and require a new destination.


File exports accept an absolute directory anywhere on this computer. The last successful export directory is remembered locally, across plugin restarts. The proposed filename is composed from the target annotations and chosen format; it can be edited, and changing formats updates the extension. Export files never replace existing files. Formatting options include font, size, reference details, comments, tags, and images, plus paper size/orientation for PDF and aspect ratio for slides. HTML and RevealJS slides work offline. PDF slides start each annotation on a new slide-sized page; long content can continue onto additional pages. RevealJS slides may need a smaller font for long annotations.

CSV and JSON default to the displayed data columns in column order. The flag control is not a data column. **Fields to include** offers a searchable list of every available native or computed workbench field, plus **Displayed fields**, **All fields**, and **No fields** controls. Field inclusion survives searches and format changes. Field paths (such as `column.Reference` and `annotation.comment`) become CSV headers or JSON keys. Values are the workbench's readable strings; absent values become empty strings. JSON contains an array of row objects. CSV quotes values and preserves embedded commas, quotes, newlines, and Unicode. These formats do not render notes or load image assets.

**Edit fields…** loads current selected records from running Zotero and shows editable text fields shared by their item types. Bibliographic fields come from Zotero's schema; child notes expose note HTML, attachments expose title, URL, access date, and note HTML, and annotations expose their applicable text, comment, color, and page label. Editing a value checks its field; unchecking it keeps the original value. A checked empty value clears the field. Different values remain unchanged until explicitly edited. Creators, collection membership, attachment paths, and annotation positions use their specialized Zotero interfaces; item keys and versions cannot be edited.

**Edit tags…** loads only the selected records and the libraries’ tag names, without downloading every library item. Loading shows progress and can be cancelled, including while a request is pending. Rename/delete loads records for that tag on demand to calculate both scope counts. The editor has **Existing** and **Assigned** columns, each with a filter, alphabetical or match-quality sorting, and ascending/descending order. Counts show how many selected records have each tag. Double-click or Enter assigns/unassigns; context menus offer the same actions. Partially assigned tags can be assigned to all selected records. Fully assigned tags appear accented and dimmed in Existing. **Hide fully assigned tags** remembers its state in plugin settings and defaults to off. **Create and assign** stages a new tag on the selected records.

**Rename tag…** and **Delete tag…** open dialogs with **Apply across all (N)** and **Apply to N selected**. The counts identify affected items. “All” covers live items in the selected records' libraries, independently of workbench and global ingestion filters; “selected” affects only the captured workbench selection. Both choices stage changes in the editor. Renaming to an existing tag merges the tags and preserves manual status. Zotero tag colors and saved searches are unchanged.

**Review changes** shows every affected item and its before/after values. **Apply changes** writes to Zotero using the existing authorization, version checks, and batching. Canceling the editor or review leaves Zotero unchanged. **Reset changes** discards the tag draft. Completed writes refresh the workbenches; stale or uncertain writes are reported instead of being silently retried.

**Generate bibliographic notes** uses the current action target or mouse selection and counts shared parent references once, including annotations from different attachments. For annotations on standalone attachments, the attachment itself is the reference and can receive a bibliographic note. The dialog shows the reference count and allows a base-directory override and preservation of unmanaged properties. Settings are captured when the dialog opens. Existing bodies and configured properties are regenerated; notes at old paths remain unchanged. Conflicting bibliographic-note destinations are reported before either note is written.

### Find and replace Zotero tags

Run **Find and replace Zotero tags** from the command palette. Enter a JavaScript
regular expression in **Find** without slash delimiters, a **Replace** string,
and **Regex flags** (`g` by default). Numbered captures (`$1`, `$2`), named
captures (`$<name>`), the whole match (`$&`), and literal dollars (`$$`) are
supported. For example, `^Topic/(.*)$` with `Subject/$1` renames
`Topic/Ecology` to `Subject/Ecology`. Use `i` for case-insensitive matches;
without `g`, only the first match in each tag is replaced.

The live table shows **Tag name before** and **Tag name after**. It starts with
**Matched tags**; **Show** also offers **Changed tags**, **Unmatched tags**,
**Unchanged tags**, and **All tags**. A matched tag can remain unchanged when
the replacement produces the same name. **Unchanged tags** includes those
matches and all unmatched tags. The summary counts distinct matched, unmatched,
changed, and unchanged tag names, total tag names, and affected items.
Preview filters and pagination only affect display. This is the review: the same
dialog reads matching records and enables **Apply** when the preview is ready.
**Affected records** expands the record list without opening another review.
Canceling the preview writes nothing. Results report each item's outcome,
and all open workbenches refresh after writes.

The command covers References, Child notes, Attachments, and Annotations in the
configured libraries, including matching records in trash and outside global filters. Select one or more tags in any workbench sidebar,
right-click the selection, and choose **Rename**. One tag prefills an exact match
and its current name; multiple tags prefill `^(.*)$` and `$1` to show all selected
names unchanged. **Regex flags** starts empty. Edit Find and Replace to preview
the batch rename, then select **Apply** in that preview. The dialog is restricted to the selected
tag names and sidebar libraries, even after editing Find or refreshing tags.
Unselected names cannot be renamed through this dialog. Both entry points show
their scope; collection and workbench row filters do not restrict which items
in those libraries receive the reviewed tag changes. Existing sidebar filter conditions keep their
literal names; update an active condition after renaming its tag.

Empty **Find** matches no tags and makes no changes. An empty replacement can
remove matched text, but a resulting empty tag name is rejected. New names are trimmed and normalized
to Unicode NFC, matching Zotero's stored names. Replacements apply simultaneously
to original names. Tags that become identical merge on each item; manual status
takes precedence over automatic status when merging. Other tags retain their
types. Colors follow renamed tags when the local API supports tag-color settings.
If differently colored tags converge on one name, choose the resulting color or
clear it in the preview. With an unsupported color endpoint, the preview states
that only assignments will change; existing color settings remain unchanged.
Saved-search conditions are not renamed. Generated Obsidian notes change only
when regenerated.

### Zotero writes

Tag changes, title updates, attachment renames, and deletion require a running **Zotero 10 or later** with local communication enabled, even when the workbench reads from a database snapshot. The HTTP endpoint must refer to that same library. No live database is written directly and no hosted Zotero API is used. The plugin obtains authorization through Zotero’s own prompt. Authorization keys remain in memory and are never saved to synced settings or logs. **Allow** approves one batch request; **Always Allow** permits reuse across batches and workbenches during the plugin session.

All item writes and library-wide tag operations use one batch executor with a
shared Zotero client per endpoint. Reviewed items are grouped by library and
sent in batches of at most **50 items per request**. Tag-color requests follow
the same queue, authorization, pacing, retries, and cancellation rules. A group of 22 items in one library
therefore needs one ordinary **Allow**, rather than 22 prompts. Batches are not
all-or-nothing transactions: Zotero can accept some items and reject others, and
the results retain each item's outcome.

**Connection → Seconds between Zotero write batches** defaults to **25 seconds**.
Set it to **0** to disable the optional delay. The shared client still permits
at most five authorization requests per minute and honors Zotero's retry delays.
Reads do not incur the optional write delay. The progress dialog shows the batch
number, library, item count, completed-item count, permission state, and countdowns.
**Stop** cancels a pending wait immediately; an in-flight write finishes before
stopping, and completed changes remain.

HTTP **429** is reported as a request limit. The client waits for **Retry-After**
(or one minute if absent) and retries a rejected request at most three times.
It rechecks reviewed items after waiting and requesting permission. An expired
key (HTTP 401) can be authorized again once; denial stops the operation. Version
conflicts are reported without overwriting newer data. Updates send each item's
reviewed local version; deletions capture the library version before rechecking
targets and use it as the batch precondition.

Lost connections, server errors, and missing or invalid batch results can leave
writes unconfirmed. Those writes are never automatically repeated, and later
batches stop. Confirmed successes and failures remain visible. Attachment renames
remove the old filename only after confirmation, undo preparation on a known
rejection, and retain both filenames when the result is uncertain.

**Delete annotations in Zotero…** opens the review directly and reads the current annotations. The review is the only confirmation: **Permanently delete** applies it, and **Cancel**, Escape, or closing the dialog makes no changes. If Zotero cannot be reached, the same dialog shows connection guidance and a **Retry** button; confirmation stays disabled. **Zotero URL** is available in settings for both connection modes.

Deletion and tag changes share a review and results layout. Tables identify annotations by library name, reference title and citation key, annotation text, and page. Raw library and annotation identifiers are kept out of the normal display. Long text wraps, headers stay visible while scrolling, and preview tables use pages of 50 rows. Paging changes only the preview; confirmation always applies to the entire reviewed set. While changes run, **Stop** stops before the next write. Completed writes remain.

After applying, the same dialog becomes a results table, with a summary such as **1 annotation deleted** and an outcome for every reviewed annotation, including those not attempted. An unconfirmed network result is labeled **Check in Zotero**, never reported as a successful deletion. Results use the same paging and readable item details as the review.

Before showing the final review, the plugin reads the target annotation records from the local API and checks that they match the workbench. Before each mutation it rechecks the reviewed record and uses that API’s version precondition and server identity. Database sync versions are never used as local API write versions. Changed or unavailable records are skipped. An uncertain network result stops the batch and is not retried automatically. The console and results dialog report each attempted annotation’s outcome. Cancel stops before the next mutation; completed changes remain.

Deletion uses Zotero’s permanent erase operation, **not the trash**. Its review explains this beside the confirmation button; no extra acknowledgement checkbox is required. It leaves parent references, attachments, and generated vault notes intact. All workbench operations share a lock, and Zotero mutations trigger a shared refresh. If that refresh fails, further actions remain disabled until a refresh succeeds.

## Tags workbench

Tag names use subtle, theme-aware syntax colors for letters, numbers,
punctuation, and special characters. This applies to sidebar tag lists, tag
columns, previews, and the tag editor. Automatic column coloring recognizes
templates that output a tag name or tag list; an explicit Markdown format
keeps Markdown rendering. Unicode letters, combining accents,
and emoji remain intact. Coloring changes only the display; tag names, filters,
and exported values retain their original text. Zotero's assigned tag colors
remain separate swatches.

**Open Zotero tags workbench** opens the fifth peer workbench; **Open Zotero tags workbench in new window** opens a native Obsidian window. Default columns show Name, Color, References, Child notes, Attachments, and Annotations. Columns use the shared LiquidJS editor, content rendering, widths, wrapping, sorting, and resizing. **Number** content right-aligns counts and sorts them numerically; **Color** content displays a swatch. Both content types are available in every workbench and keep their text values for search and export. Existing column definitions in the plugin’s `data.json` keep their configured Content value; select Number/Color in those columns or restore the Tags display-column defaults, then refresh. Name defaults to Extra long; Color and counts default to Compact, using the same width bins as the other workbenches. Count headings default to 📚 References, 📝 Child notes, 📎 Attachments, and 🖍️ Annotations shown as emoji only; hover to see their names. Change Header display to show text, icons, or both without renaming columns or export fields. Color appears as a swatch, with an empty square when unset, a divided square for mixed colors, and a question mark when unavailable. Tag colors come from the selected Zotero libraries’ settings in database and local-API modes. Tags have no added/modified date columns.

Rows identify tags by **library and exact name**. Counts describe distinct, directly tagged live records after global and workbench scope filters; child tags are not inherited by their Reference. Standalone attachments count in both References and Attachments. Colored names without live assignments remain visible with zero counts when browsing the whole library.

All five workbenches share two toolbar rows above the sidebar, table, and preview. The first contains the search mode, a workbench-specific selector, **Search help**, the query box, **Clear search**, **Clear filters**, **Search settings**, and grouping controls. Help sits immediately before the query input. Child notes, Attachments, and Annotations put **Group** after Search settings; Tags puts **Group…** and **Conflate…** there. Tags keeps **All/Manual/Automatic** immediately after the search mode. **Clear search** clears only the query text. **Clear filters** also resets scope and flag visibility filters, additional rules in record workbenches, and the Tags assignment filter; it preserves flags, grouping, conflation, and subset limits.

The second row starts with the left and right sidebar toggles, **Flags…**, the single **Flag visibility** icon, and the single **Expand all** / **Collapse all** icon on the left, with **Compact view** where supported. The sidebar buttons display only icons, accented when expanded and muted when collapsed, with the hover labels "Toggle left sidebar" and "Toggle right sidebar". The visibility icon cycles through All rows, Flagged only, and Unflagged only; the filtered states use an accent color. **Apply to**, **Actions…**, and **Refresh** sit on the right. Refresh uses accented text; Actions retains its stronger filled style. Tags search settings controls the search mode and assignment type for the current tab.

Search uses the same controls, field completion, **Query filters**, and **Text search** modes as the other workbenches. Search, sidebar name filters, grouping/conflation regexes, and rename previews share worker cancellation and timeout handling. Query fields are `name` (displayed name), `names` (original names), `color`, `library`, `references`, `childNotes`, `attachments`, `annotations`, and `group`. For example, `references:>=3 childNotes:>0`, `name:/theory/i`, or `library:"My library" -annotations:=0`. Boolean combinations, phrases, field existence, and regexes follow the shared query grammar. Text search matches words and quoted phrases across the tag row. Enter applies immediately, Escape clears, Tab completes a field, and Search help provides examples. Invalid queries disable actions until corrected; regex evaluation is bounded to three seconds.

Expand a tag with its chevron, double-click, or Enter to show four embedded tables in order: References, Child notes, Attachments, Annotations. These use their existing columns, record previews, flags, selection, and context actions. A tag’s preview lists its counts and original names. Actions can target all filtered rows, mouse-selected rows, flagged rows, or unflagged rows.

**Group…** and **Conflate…** are separate operations. Each offers a **Template** or **Regular expression** mode, with **Apply**, **Clear**, and **Cancel**. Apply validates the draft before changing the view; Clear removes only that operation. Conflation runs first, within each library, and unions record identities; grouping arranges the resulting rows. Neither operation edits Zotero. Empty conflation labels leave individual tags separate; empty group labels become **Ungrouped**. A blank template or regex pattern disables that operation. Settings provide defaults for new tabs; each tab retains its own modes and expressions.

Regex mode replaces matches in the tag name with a virtual label. Numbered (`$1`) and named (`$<name>`) captures and JavaScript regex flags are supported. For example, pattern `^([^/]+).*$` and replacement `$1` group by the first slash-delimited part. Unmatched tags remain separate when conflating and appear under **Ungrouped** when grouping. Regex errors or timeouts leave the active expressions unchanged.

| Example | LiquidJS template |
| --- | --- |
| Group by the first slash-delimited part | `{{ tag.name \| split: '/' \| first }}` |
| Conflate names regardless of capitalization | `{{ tag.name \| downcase }}` |
| Group by Reference count | `{{ tag.counts.references }}` |

Template fields include `tag.name`, `tag.names`, `tag.color`, `tag.library`, `tag.libraries`, `tag.members`, and `tag.counts.references/comments/attachments/annotations`. `tag.members` exposes each original tag’s name, color, and library object. A conflated row displays **Mixed** when its members have different colors. CSV/JSON exports offer displayed columns and tag fields.

**Rename tags…**, **Find and replace tags…**, **Delete tags…**, **Set color…**, and **Clear color…** operate on the original Zotero tags represented by the target rows. Rename and delete are **library-wide**, including trash and records outside global filters, collection scope, assignment filters, or bounded views. Deletion removes tag assignments and colors; it does not delete records. The single preview shows before/after names and an expandable affected-record list. **Apply** writes directly from that preview. Matching records are read through targeted native tag queries, including trash; unrelated library records are not paged through. Tag names containing API search operators use a candidate search followed by exact tag matching. Saved searches and generated Obsidian notes keep their existing text.

Rename preserves a tag’s color when the local API supports tag-color settings. A color choice appears only when differently colored tags merge into the same name in one library; choose one of those colors or clear the resulting color in the preview. Set and Clear affect library tag colors, with Zotero’s limit of nine colored names per library, and read no item records. When the running Zotero instance lacks the tag-color endpoint, Set/Clear report that limitation immediately. Rename/delete remain available for assignments and explicitly leave color settings unchanged; unavailable colors are not displayed as known uncolored tags. Assignments and colors are separate requests: version changes, cancellation, or failures stop remaining writes and report completed and unconfirmed changes without replaying uncertain requests.

**Open Zotero workbench for** opens bounded subsets of selected tags, directly assigned records, or associated owning References. Clearing filters and refreshing cannot enlarge a bounded tag pool. Associated note submenus open or generate bibliographic notes for owning References and comment/annotation notes for directly tagged records. Tag-level rename/delete remain library-wide even from a bounded tab; record actions inside an expanded table retain that record workbench’s own scope.

## Paths

The annotation base folder defaults to `References/Annotations` and resolves from the vault root. It can itself be a Liquid template. A per-export override replaces that template for the operation. Use `/` as the base to export at the vault root.

Saved folder settings are used as configured. Changing the base folder or filename template changes the destination for the next export; previous files remain at their old paths.

For existing saved settings, replace `annotation.sequence` with `annotation.annotationSortIndex` in custom templates, or use **Restore defaults** in the filename and heading editors, then **Save**. The computed sequence is no longer available. Add a property row named `title`, with template `{{ annotation.heading }}` and type **Text**, to adopt the title default. Saved template text and property rows are kept as configured.

The filename template defaults to:

```liquid
{% assign filenameKey = reference.citationKey | default: reference.creators.raw.first.lastName | default: reference.creators.raw.first.name | default: reference.key | default: attachment.key %}
{% assign directoryKey = reference.citationKey | default: reference.key | default: attachment.key %}
{{ directoryKey | slice: 0, 1 | upcase | sanitizeFilepath }}/{{ directoryKey | sanitizeFilepath }}/{{ filenameKey | sanitizeFilepath }}--{{ annotation.annotationSortIndex }}--{{ annotation.heading | sanitizeFilepath }}
```

The directories use the citation key, falling back to the Zotero reference key. For a standalone attachment, that is the attachment key. The first directory is that key's uppercase initial; the second is the full key. For example, a citation key of `lovelace2024` places notes under `References/Annotations/L/lovelace2024/`.

The filename prefix uses the resolved citation key, then the first creator's surname or single name, then the reference key, then the attachment key. These fallbacks are written in the path template; they do not populate `reference.citationKey`.

The native `annotation.annotationSortIndex` between citation key and heading orders notes by their position in the attachment. The template value is preserved exactly as supplied by Zotero. Filename sanitization replaces its `|` separators with `-`: for example, `00012|000001|00420` becomes `00012-000001-00420`. The plugin does not renumber annotations when the action targets or other annotations change.

**Heading template** controls `annotation.heading`. The default uses highlighted text, then the comment, removes HTML and repeated whitespace, and clips to 120 characters. If both are empty, it uses `Page <label> · Annotation <annotationSortIndex>` (or `Annotation <annotationSortIndex>` without a page), using Zotero’s native text sort key. The page label takes precedence over the position’s one-based page. Full Liquid, including vault includes, is supported. The heading is resolved when needed by another template; the default filename applies `sanitizeFilepath` to the citation key and heading, limiting each to 80 UTF-8 bytes by default.

Relative note and asset paths resolve under the rendered annotation base. Prefix a path with `/` to resolve it from the vault root. For example, `/reading/{{ reference.key }}` creates a note under `reading`, regardless of the base folder. `.md` is appended to note filenames when absent.

The secondary-asset path defaults to the `_assets` folder beneath the resolved annotation base, with generated filenames:

```liquid
{% assign filenameKey = reference.citationKey | default: reference.creators.raw.first.lastName | default: reference.creators.raw.first.name | default: reference.key | default: attachment.key %}
/{{ annotationsBase }}/_assets/{{ filenameKey | sanitizeFilepath }}-{{ annotation.key }}-{{ asset.key }}
```

The asset extension is appended automatically. For example:

```text
References/Annotations/_assets/lovelace2024-ANNOT002-image.png
```

`asset.key` is `image` for the annotation's cached PNG, or the Zotero attachment key for a copied original attachment. `asset.kind` is `image` or `attachment`; `asset.extension` contains the extension without a dot. `annotationsBase` is the resolved base for the current export, including an override.

**Maximum filename length** is optional and blank by default. When set, it trims the final filename of annotation notes, assets, and aggregate notes to that many UTF-8 bytes, including the extension. The extension is preserved; folder names are not shortened. A limit too small to fit the extension and a filename character reports an error. With the setting blank there is no automatic length cap after template rendering. Explicit `sanitizeFilepath` filters still use their own length limits (80 by default).

The plugin sanitizes filename components and rejects paths that traverse parent folders or address hidden folders. It never interprets `/` as the operating-system root. The Zotero data-directory setting is the separate, explicit filesystem path used to read Zotero's files.

## Bibliographic notes

Annotation-note generation dialogs include **Create or update corresponding bibliographic notes**, initially off. The toggle, both link options, and their property names remember your last choices for this vault on this device, including after canceling a dialog or reloading the plugin. Changes are saved immediately and shared across the creation dialogs; automatic creation of missing annotation notes uses the same choices. It is available when generating atomic notes and creating missing annotation notes before opening them. Enabling it shows the number of distinct bibliographic notes, including new and existing files. **View bibliographic note details** opens a table with a compact, heading-free status column, **Key**, **Citation**, **Parent directory**, and **Filename**. The indicator shows `+` for a new file to create or `↻` for an existing file to update, with a legend and tooltips. The compact **Key** column shows `reference.citationKey`, falling back to the Zotero item key (`reference.key`). **Citation** shows `reference.citation.apaLong`. Annotation-note and bibliographic-note metadata link profiles can share the same linked note; both exports apply their configured properties and append unique backlinks while preserving its body. Bibliographic-note destinations use the captured bibliographic-note settings; the annotation base-folder override applies only to annotation notes.

The two accompanying options start checked. **Set annotation note property value with link to corresponding bibliographic note** writes a Text property named `reference-bibliographic-note` by default. **Add backlink to annotation note under property** appends to the bibliographic note's `reference-annotations` list by default. Both property names are editable. While bibliographic-note creation is enabled, the first option overrides the selected annotation property mapping; clearing it omits that mapping for the operation. Other configured mappings still apply, and preservation of existing unmanaged fields follows the selected preservation setting.

Set the default under **Annotation notes → Backlinks from bibliographic notes → Default backlink property**. This names the property on each bibliographic note containing links back to its annotation notes. The dedicated subpage separates this setting from annotation-note properties, metadata links, and assets. It starts as `reference-annotations` and accepts literal text or LiquidJS. The editor provides **Save**, **Cancel**, and **Restore defaults**. Changing the setting replaces a backlink choice remembered under the previous default in subsequent dialogs and automatic creation. The dialog remains editable and remembers new overrides while the configured default stays unchanged.

Both the forward-link and bibliographic-note-backlink property names accept literal text or LiquidJS, evaluated separately for each annotation with its annotation and reference variables, resolved note paths, and assets. For example, `reference-annotations-{{ annotation.annotationType | downcase }}` groups highlight and image backlinks under `reference-annotations-highlight` and `reference-annotations-image`. Links accumulate separately under each rendered name. Previously generated properties absent from the current operation follow the bibliographic-note **Preserve unmanaged fields** setting; enable it to retain those properties when exporting a subset of annotations. There is no single current `tag` or `collection` in this dialog or its Settings default; use annotation/reference tag lists when needed. Templates using `tag.name`, such as `reference-annotations{% if tag.name contains "|" %}-{{ tag.name | split: "|" | last | strip }}{% endif %}`, produce tag-specific names in metadata profiles, where a tag is selected. That example renders `reference-annotations` for a corresponding bibliographic note because no current tag is selected. This applies to all generation dialogs and automatic creation of missing annotation notes. Null or blank names silently skip the link property. Other backlink names must be single-line names other than `tags` and must not collide with bibliographic-note properties. Invalid results follow the main **Error handling** setting.

Each reference receives one bibliographic note per operation, including standalone attachments. Backlinks include only successfully exported annotation notes, use their actual destination paths, retain earlier links, and avoid duplicates. The catalog skips annotations whose top-level reference cannot be resolved. Bibliographic-note bodies and generated properties follow the settings below. A bibliographic-note write failure is reported with the annotation export results; annotation notes already written remain in the vault. Closing a running generation dialog stops further writes after the current write completes.

Open **Bibliographic notes** in plugin settings to configure these independent defaults:

| Setting | Default |
| --- | --- |
| Base directory | `References/Bibliographic notes` |
| Note filename template | Uppercase first letter of the citation key, falling back to the first author's surname or organization name; filename is the citation key, falling back to the Zotero reference item key, prefixed with `@` unless already present |
| Note title | `{{ reference.citation.apaLong \| default: reference.title \| default: reference.key }}` |
| Note body | Blank |

For example, `lovelace2024` produces `References/Bibliographic notes/L/@lovelace2024.md`. Without a citation key, a reference by Lovelace with item key `PARENT01` produces `References/Bibliographic notes/L/@PARENT01.md`. If creator information is also missing, the initial comes from the item key. Zotero item keys can repeat across libraries; add `{{ zt.libraryIdentity }}/` to the filename template when generating across such libraries. Destination collisions are reported rather than silently merged.

Filename, title, and body editors support inline LiquidJS or a template note in the vault, with independent **Restore defaults** controls. A leading `/` in a filename uses the vault root. The shared maximum filename length from **Annotation notes** also applies to bibliographic-note filenames.

Three citation fields are available in annotation-note and bibliographic-note templates and in **Template variables**:

| Field | Value |
| --- | --- |
| `reference.citation.apaLong` | Full reference, for example `Lovelace, A. (2024). The evolution of island diversity.` Includes journal, publisher, DOI, and other publication details when supplied by Zotero. |
| `reference.citation.apaShort` | Parenthetical citation, for example `(Lovelace, 2024)`. |
| `reference.citation.bibtex` | BibTeX entry using the reference citation key, falling back to its Zotero item key. |

Citations are plain text, formatted locally with [Citation.js](https://github.com/citation-js/citation-js), its [Zotero adapter](https://github.com/citation-js/plugin-zotero-translation-server), and the [citeproc-js](https://github.com/Juris-M/citeproc-js) CSL processor. The bundled APA style uses English (US). Each reference is formatted independently, so citations do not acquire document-specific disambiguation suffixes such as `2024a`. Missing dates use APA's `n.d.` form. Saved settings using `reference.citation.apa_long`, `.apa_short`, or `.apa` migrate to `.apaLong` or `.apaShort`. Update those names in external template notes as well.

`bibliographicNote.title` is the rendered **Note title** template. Its default uses a formatted citation when available, then the item title, then the Zotero item key. Titleless standalone attachments and notes have empty citation fields and use the key fallback. Missing metadata remains empty; note text is not invented as bibliographic metadata. It is available to filenames, properties, the body, and link profiles. The default `title` property uses the original Zotero item title, `reference.title`; the separate `citation` property holds the full APA reference.

The **Properties** table starts with these mappings:

| Property | Type | Value |
| --- | --- | --- |
| citation-key | Text | `{{ reference.citationKey }}` |
| authors | List | `{{ reference.authors.list | default: reference.creators.list }}` |
| title | Text | `{{ reference.title }}` |
| year | Number | `{{ reference.date.year }}` |
| abstract | Text | `{{ reference.abstractNote }}` |
| citation | Text | `{{ reference.citation.apaLong }}` |
| keywords | List | `{{ reference.tags.list }}` |

The default `keywords` row keeps empty values and stores `[]` when the reference has no tags.

The body remains blank by default; no heading is inserted automatically. **Preserve unmanaged fields** controls existing frontmatter independently of annotation settings.

**Bibliographic notes → Tag metadata** and **Collections metadata** provide the same link and property profiles as annotation notes, using reference tags and collections. New link profiles use `reference-bibliographic-notes` for backlinks. Link profiles can create linked notes, update their configured properties, and append backlinks to generated bibliographic notes. Property profiles set typed properties directly on bibliographic notes, with a current `tag` or `collection` available to each row. Bibliographic-note profiles do not use annotation tags.

Bibliographic-note templates expose `reference`, `collections`, `zt` library/reference identifiers, `raw.reference`, and `reference.tags`. `bibliographicNotesBase` contains the resolved base directory. Annotation, attachment, image, and block-ID values are not part of bibliographic-note rendering.

Use `bibliographicNote.vaultNotePath` for the configured bibliographic-note destination and `annotation.vaultNotePath` for the annotation-note destination. Both are vault-relative paths including `.md`, whether or not the note exists. The bibliographic-note path is available in annotation-note and bibliographic-note templates, workbench column/search templates, and Liquid-enabled configuration inputs. The annotation path is available wherever the annotation context is present. For example, an annotation property or body can link to its bibliographic note with `[[{{ bibliographicNote.vaultNotePath }}]]`. Standalone attachments and standalone Zotero notes also have bibliographic-note destinations.

Paths use the same filename templates, base directories, sanitization, and length limits as note generation. Generation overrides apply to the note being generated; other contexts use the configured defaults. They are resolved when requested, including inside file templates and includes. A template may depend on a path when the dependency is not circular. For example, a bibliographic-note title can use its path if the filename does not depend on that title. Circular dependencies report the involved fields. Existing notes are not scanned for moved or renamed destinations.

## Template variables

| Variable | Contents |
| --- | --- |
| `annotation` | Annotation fields, including native `annotationSortIndex`, plus `highlight`, `comment`, `compiledText`, `heading`, `page`, and tag views described below. |
| `attachment` | The attachment that contains the annotation. |
| `reference` | Top-level Zotero item fields with creator, tag, date, collection-name, and citation-key views described below. For a standalone attachment, these are the attachment’s own fields. |
| `bibliographicNote` | Generated metadata-page values: `.title` and `.vaultNotePath`, resolved from Bibliographic notes settings. |
| `collections` | Direct collection memberships of the reference, with their Zotero fields. |
| `zt.library` | Zotero library `type`, `id`, and `name` when available. |
| `zt` | Stable identifiers and Zotero links, listed below. |
| `raw` | Records at `raw.annotation`, `raw.attachment`, and `raw.reference`. HTTP mode supplies original API envelopes; database mode supplies Zotero item data and separate `local` reader details. Local details are not exported as Zotero metadata. |
| `assets` | Imported assets with `key`, `kind`, `path`, and `extension`, available in body and property templates. |
| `annotation.hasImage` | Boolean identifying image and ink annotations, even when their cached PNG is missing or importing is disabled. Available in every annotation template. |
| `annotation.image` | Image object with a vault-relative `.path`, available in body/property templates after asset paths are resolved. `nil` before asset loading, when image importing is disabled, or when a missing image is skipped. |
| `annotationsBase` | Resolved annotation base folder, available after the base template has rendered. |

The creator and native tag views use `.raw` for native records, `.string` for names joined with comma and space, and `.list` for an array of names. All views, including `.raw`, contain only tags retained by global filters, with their original names and metadata such as `type`. Use a direct `.list` expression in a property to preserve its list items without a filter.

| View | Population |
| --- | --- |
| `reference.authors` | [ZotLit’s creator convention](https://zotlit.aidenlx.site/docs/reference/templates/data#creators): first populated role among the item type’s primary creator role, editor, director, and contributor. A film can therefore use its directors. |
| `reference.creators` | All creators, in Zotero order. |
| `reference.authorCreators` | Only creators whose native `creatorType` is `author`. |
| `reference.tags` | Reference tags. |
| `annotation.tags` | Annotation tags. |
| `annotation.tagsCombined` | Combined native reference and annotation tags: reference tags followed by annotation tags, deduplicated by name; `.raw` keeps the first source record for each name. |

The default body embeds an available image before the annotation comment. Use `{{ annotation.image | image_embed }}` for an image embed, or `{{ annotation.image | image_embed: 160 }}` to display it at 160 px wide with proportional height. The width must be a positive integer. Both forms return empty text for a `nil` image. Thumbnail display uses the same imported image file. `annotation.image.path` exposes its resolved vault destination; existing loops over `assets` continue to work. The default annotation base is `References/Annotations`, with images in `References/Annotations/_assets`. Saved custom paths and body templates are preserved.

`reference.collectionNames` is an array of names. `reference.collections` retains the native collection keys. `annotation.highlight` and `annotation.comment` expose `annotationText` and `annotationComment`; those native field names remain available.

Compiled fields are text values available in Liquid templates, the **Template variables** list, and workbench field filters. Use them in **Display columns**, **Additional hidden search fields**, or other template settings.

| Variable | Components, in order |
| --- | --- |
| `annotation.combinedHighlightImageComment` | Highlight, image, and comment sections for a Text or image workbench column. Empty sections are omitted; `.string` provides the text without images or display labels. |
| `annotation.compiledText` | `annotation.highlight`, `annotation.comment`. |
| `reference.compiledTitleAbstract` | `reference.title`, `reference.abstractNote`. |
| `reference.compiledTitleAbstractCreators` | Title, abstract, and `reference.creators.string` (all creators). |
| `reference.compiledTitleAbstractTags` | Title, abstract, and `reference.tags.string` (native reference tags). |
| `reference.compiledTitleAbstractCollectionNames` | Title, abstract, and direct collection names joined with comma and space. |

Each component is trimmed, empty components are omitted, and the remaining components are joined with a newline. Internal line breaks and markup are preserved. The variants use the existing creator, tag, and collection order. An entirely empty composition renders as an empty string; standalone attachments expose their own available reference metadata. Native fields and records retain their original values.

For example, use `{{ annotation.compiledText }}` as a hidden search field or `{{ reference.compiledTitleAbstractCreators | strip_html | single_line }}` as a display column. Enable **Wrap text** to show line breaks when using the unfiltered value. **Include Liquid reference variables in custom search** includes the compiled reference fields in the **Custom fields** target. Search still requires literal words or bounded spelling matches; it does not assemble a word from scattered characters across components.

`reference.date` follows [ZotLit’s precision model](https://zotlit.aidenlx.site/docs/reference/templates/data#date-format): `.raw` is the original date string; `.kind` is `date`, `yearMonth`, `year`, or `text`; `.year`, `.month`, and `.day` are numbers or null when absent. `.value` is a `Temporal.PlainDate` or `Temporal.PlainYearMonth`, or null for year/text. Text dates also have `.text` and may expose an extracted year. An empty date is null. Direct rendering produces ISO date text at the known precision, or the user’s text for text dates. `{{ reference.date | date: "%Y-%m-%d" }}` applies Liquid’s date formatting; text dates retain their text. HTTP metadata’s parsed date supplies precision without replacing `.raw`.

There is no `derived` namespace or initial-letter helper. Use Liquid directly, for example `{{ reference.citationKey | default: "_" | slice: 0, 1 | downcase }}`.

The fields in `zt` are `libraryType`, `libraryID`, `libraryIdentity`, `itemKey`, `attachmentKey`, `referenceKey`, `stableID`, `blockID`, `referenceURI`, `attachmentURI`, and `annotationURI`. Database mode additionally supplies the numeric `itemID`, `attachmentID`, `referenceID`, and `localLibraryID`. `zt.libraryID` identifies the user account or group; `zt.localLibraryID` is Zotero’s local database row ID.

`zt.blockID` is rendered from **Block ID template** in settings. Its default is:

```liquid
zotero-{{ zt.library.id }}-{{ annotation.key }}
```

For library ID 12345 and annotation key ANNOT001, this produces `zotero-12345-ANNOT001`. The formula can use source and derived fields, including `annotation.heading`, provided the dependency is not circular. Its result must contain only letters A–Z/a–z, digits, and hyphens, without the caret, as required by [Obsidian block identifiers](https://help.obsidian.md/links#Link%20to%20a%20block%20in%20a%20note). The default body places `^{{ zt.blockID }}` beneath the callout; it can be linked or embedded from other notes.

`zt.stableID` is a separate annotation identity key combining library identity and annotation key, such as `zotero-user-12345-ANNOT001`. Database mode uses the persisted local user key for an unsynced personal library. Changing the block-ID formula does not change annotation identity keys. Neither helper is automatically exported as a property or used to find files. Note updates depend only on the rendered destination path. `reference.citationKey` resolves native keys, optional Better BibTeX results in HTTP mode, and Citation Key in Extra; it is empty if unavailable. The original source record remains unchanged.

**Heading template**, **Annotation note filename template**, **Asset path template**, and **Body template** each have a source selector: enter Liquid text directly or supply the path to a Markdown template in this vault. File paths can themselves use Liquid. The entire Markdown file is rendered as the template, with relative includes resolved from that file. Each **Restore** button restores only that template's built-in inline text, selects inline mode, and clears its file selection; it does not edit the source Markdown file. The block-ID formula also has its own Restore button.

Template inputs share LiquidJS syntax. Their destinations determine the result:

| Template input | Result |
| --- | --- |
| Annotation and linked-note property Value | The selected property type, with automatic YAML serialization |
| Annotation and linked-note bodies, including vault template files | Markdown text |
| Heading, block ID, Text workbench columns, and hidden search fields | Text |
| List workbench columns | List items, displayed as text |
| Annotation folders, filenames, asset paths, template-note paths, link paths/titles, image-cache directory, and aggregate-note destinations | Text, followed by the destination's path or identifier validation |

Text templates compose literal text with `{{ expressions }}` and `{% logic %}`. They never infer numbers, booleans, or YAML structures. Use `.string`, `join`, or a loop to format lists in text, and `json` to display nested data. Full Markdown templates can contain document syntax, including explicitly authored YAML frontmatter; property-value serialization applies to property mappings. External file-picker paths and filenames are literal filesystem destinations, rather than template inputs.

The plugin uses the actual LiquidJS engine: conditions, loops, assignments, built-in filters, `include`, `render`, and layouts are available. Unknown filters and syntax errors stop the affected export. Missing variables render as empty strings, matching Liquid's default behavior.

Additional filters:

| Filter | Example |
| --- | --- |
| `sanitizeFilepath` | `{{ reference.title \| sanitizeFilepath }}` produces a filename component limited to 80 UTF-8 bytes. `{{ reference.title \| sanitizeFilepath: 120 }}` specifies another maximum. |
| `clip` | `{{ annotation.annotationText \| clip: 80 }}` limits Unicode characters. |
| `single_line` | `{{ reference.title \| single_line }}` removes line breaks. |
| `blockquote` | `{{ annotation.annotationText \| blockquote: 2 }}` prefixes every line with `> > `. |
| `json` | `{{ reference.creators.raw \| json }}` produces JSON text. Use this to display nested data; List properties use the list itself without this filter. |

Open **Annotation notes → Body template → Edit** to enter an inline body template or select a note inside the vault. The template-note path also accepts Liquid. Includes and layouts resolve from the vault root; a relative include such as `./partial` in a template file resolves beside that file. Templates cannot read files outside the vault.

## Properties and note bodies

On **Annotation notes → Properties**, the **Note properties** table summarizes each mapping. **Bibliographic notes → Properties** has an independent table. Add or edit a property to enter its **Property name**, **Property type** (Text by default), and **Value** (literal input or a LiquidJS template), then select **Save**. Table controls reorder, copy, and delete mappings. **Restore defaults** replaces that note type's property mappings with the built-in defaults, including their order. **Annotation note links** can also create list properties. There is no automatic metadata export or field-to-property expansion. Reading Zotero or browsing available fields never adds rows or changes these settings.

Select **Template variables** on the main plugin settings page, or run **Zotero Atomic Notecraft: Template variables** from the command palette. The existing **Template variables** button under annotation note properties opens the same window. This separate, resizable window stays open while settings and notes remain editable. Repeating the command focuses the existing browser.

The browser shows variable names, types, and short descriptions. Filter by name or description, and use **Refresh template variables** to inspect the library again. Built-in variables and common Zotero fields appear immediately, including `reference.title`, compiled text, and `annotation.tagsCombined`. The list also includes original records under `raw.*`, collection and asset variables, and variables restricted to export templates. Aggregate annotation document destinations expose `document.title` and `document.count`. Fields discovered in the configured library extend this list. Built-in descriptions remain available if the connection fails. Native fields vary by item type and data; an absent field renders empty. Fields within lists are read by looping over their entries.

Use `{{ annotation.tagsCombined.string }}` for readable combined tags, `{{ annotation.tagsCombined.list }}` for a list property, or loop over `.raw` to access native tag records. The combined list preserves reference tags first, followed by annotation-only names, and includes each exact name once. It contains only tags retained by global filters.

The **Property type** determines how the value is stored. Both **Property name** and **Value** accept literal input and full LiquidJS templates, including conditions, loops, and includes. For example, `reference-{{ annotation.annotationType }}` produces a different property name for each annotation type. The plugin serializes the final value to YAML and quotes text and links automatically. This also applies to bibliographic-note properties and additional properties on linked notes.

| Property type | Value behavior | Example input |
| --- | --- | --- |
| Text | Keep text, including numeric-looking identifiers, quotes, punctuation, and links. A template returning a list or object stores it as JSON text. | `00123`, `[[My note]]`, `{{ reference.title }}` |
| List | Keep template-provided items or use one text item per nonblank line. A single value becomes one item. | `{{ annotation.tagsCombined.list }}` |
| Number | Accept a finite number or numeric text; reject other nonblank values. | `42`, `{{ reference.date.year }}` |
| Checkbox | Accept `true` or `false`, including boolean template values; reject other nonblank values. | `false`, `{{ annotation.hasImage }}` |
| Date | Require a complete, valid `YYYY-MM-DD` date. | `2024-02-29` |
| Date & time | Require `YYYY-MM-DDTHH:mm`, optionally with seconds, fractional seconds, and `Z` or an offset. A space between date and time becomes `T`. | `{{ annotation.dateAdded }}` |
| Tags | Apply List behavior, then normalize names to Obsidian tags. Only the property named `tags` uses this type. | `{{ annotation.tags.list }}` |

These names follow [Obsidian's property types](https://obsidian.md/help/properties). Select a type consistent with the property's type in the vault. The plugin controls exported values; Obsidian's vault-wide property type controls its editor. The reserved properties `aliases` and `cssclasses` require List.

If either field resolves to null/nil or a missing variable, the property is skipped silently. Empty or whitespace-only names also skip silently, without evaluating the value. For empty or whitespace-only values, each row's **Empty value** choice controls whether to **Keep empty value** (default) or **Skip property**. Keeping a blank value stores the text for Text, `[]` for List/Tags, and an empty YAML value (`null`) for Number, Checkbox, Date, and Date & time. Explicit `false`, `0`, and empty lists are valid values. The literal text `null` remains text; `{{ nil }}` skips. Partial publication dates such as `2024` and `2024-05` belong in Text; Date requires a complete date.

The **Policies → Error handling** control applies to template failures, invalid typed values, invalid metadata profiles, and property collisions:

| Choice | Behavior |
| --- | --- |
| Stop on any error | Stop the operation on its first property error. |
| On error, ask to stop all or skip all | Pause on the first error. **Stop all** ends the operation; **Skip all errors** skips failures and logs them for the rest of this operation. The next operation asks again. |
| Skip on error and log to console | Default. Skip the failed addition, log a console warning, and continue. |
| Skip on error and warn | Skip the failed addition, log it, and include it in the operation's visible warning report. |
| Skip on error silently | Skip the failed addition without logging or reporting it. |

Blank/null skips are not errors and do not prompt or warn. Stop decisions leave completed notes in place. A shared decision applies across annotation notes, corresponding bibliographic notes, and linked-note properties within the same operation. Clipboard batches use the same policy and only replace the clipboard after the whole batch finishes.

List values preserve item order, duplicates, punctuation, and the types of template-provided items. Strings such as `"00123"` or `"true"` in a source list stay strings. Commas never split items. Nested lists and objects are rejected; select `.list`, use Liquid's `map` filter, or serialize an individual nested item with `json` if text is intended. Empty source lists stay empty, while an explicitly supplied empty string item stays an item.

For a manually written List, enter one item per line, without YAML dashes or enclosing brackets:

```text
Smith, Jane
[[A note]]
A title: with punctuation
```

A template that returns one list retains its items, including when it runs through an assignment, condition, include, or render tag. Surrounding whitespace does not change that result. A template composing multiple outputs produces text. To build a list with a loop, emit one item per line:

```liquid
{% for author in reference.authors.list %}[[{{ author }}]]
{% endfor %}
```

Property values are never parsed as YAML. For example, `[apple, pear]` is literal text in Text and one text item in List; `{{ reference.authors.list | json }}` likewise produces JSON text, not separate List items. Use `{{ reference.authors.list }}` for the list itself. Number and Checkbox accept unquoted literals; adding quote characters to the input does not override the selected type. Choose Text to store `42` or `false` as text.

The default property rows are:

| Obsidian property name | Value | Property type |
| --- | --- | --- |
| `content-type` | `Reference--Annotation` | Text |
| `date-added` | `{{ annotation.dateAdded }}` | Date & time |
| `date-modified` | `{{ annotation.dateModified }}` | Date & time |
| `reference-citation-key` | `{{ reference.citationKey }}` | Text |
| `reference-citation` | `{{ reference.citation.apaLong }}` | Text |
| `reference-authors` | `{{ reference.authors.list \| default: reference.creators.list }}` | List |
| `reference-year` | `{{ reference.date.year }}` | Number |
| `reference-title` | `{{ reference.title }}` | Text |
| `reference-bibliographic-note` | `[[{{bibliographicNote.vaultNotePath}}]]` | Text |
| `title` | `{{ annotation.heading }}` | Text |
| `annotation-key` | `{{ annotation.key }}` | Text |
| `annotation-color` | `{{ annotation.annotationColor }}` | Text |
| `annotation-page-label` | `{{ annotation.annotationPageLabel }}` | Text |
| `keywords` | `{{ annotation.tagsCombined.list }}` | List |

The default `keywords` row keeps empty values. It combines native reference and annotation tag names, with reference tags first and duplicates removed, and stores `[]` when neither has tags.

`reference-authors` is a YAML list from `reference.authors.list` using the role-selection rule above. If that list is empty, it falls back to all creator names. With no creators or no reference it exports `[]`. Native records, including roles and name components, are available through `reference.creators.raw`.

The **Global filters** page filters records and tags at ingestion. Property output is configured in each note type's **Properties** subpage. The default `keywords` rows use the retained Zotero tag names. Use `{{ annotation.tags.list }}` for annotation tags, `{{ reference.tags.list }}` for Reference tags, or `{{ annotation.tagsCombined.list }}` for both. Keep the **List** property type to preserve spaces and punctuation within each tag. No `json` filter is needed. Templates and metadata profiles cannot bypass exclusions.

`keywords` is an ordinary property: its selected type controls its value. Use `.list` for tag names or `.raw | map: "tag"` for names from native tag records. List behavior applies equally to every property name.

The `tags` property additionally follows [Obsidian's tag rules](https://help.obsidian.md/tags). Conversion removes a leading `#`, replaces spaces and unsupported punctuation with hyphens, normalizes repeated/boundary slashes, and prefixes numeric-only tags with `tag-`. Unicode letters, numbers, combining marks, emoji, underscores, hyphens, and nested paths are retained. Empty results are omitted and case-insensitive duplicates keep the first spelling. This conversion applies to every `tags` row. Ordinary List properties keep exact spelling and duplicates; add `| uniq` to the template to remove duplicates.

When rows, metadata items, or profiles resolve to the same property name, List/Tags values merge unique items in order. Tags deduplicate without regard to case. Scalar collisions follow **Error handling**; skipping a conflicting addition retains the earlier value. Regular property rows run first, then metadata property profiles in order, then link properties. Linked-note rows that merge must also use the same update policy. Reordering rows changes generated property order. **Preserve unmanaged fields** controls fields absent from the current output, including skipped properties:

- **Off (default):** Replace frontmatter with the currently configured properties. Old mapping names and manually added fields are removed.
- **On:** Retain existing fields that the current configuration does not write. Currently configured properties receive their new values.

For example, changing a mapping from `reference-title` to `custom-reference-title` removes `reference-title` when preservation is off. With preservation on, `reference-title` remains and `custom-reference-title` is added. This uses only the current configuration and the note's existing fields; the plugin keeps no history of property names.

The default body contains an annotation callout headed by `@{{ reference.citationKey }}: {{ annotation.annotationPageLabel }}`, separate Zotero links to the reference, attachment, and annotation, reference title and page, a nested quotation, image or attachment links, the annotation comment, and a stable block identifier. A shortened example is:

```markdown
> [!annotation] @lovelace2024: 12
> [Reference](zotero://select/library/items/PARENT01) · [Attachment](zotero://open/library/items/ATTACH01) · [Annotation](zotero://open/library/items/ATTACH01?annotation=ANNOT001&page=12)
>
> > Diversity depends on isolation.
>
> Connect this to dispersal models.

^zotero-12345-ANNOT001
```

Custom bodies can include `^{{ zt.blockID }}` at the intended block. For a callout, place the identifier on its own line with a blank line before and after it, as required by [Obsidian's block-link syntax](https://help.obsidian.md/links). Custom templates are not given extra markers or block IDs.

## Tag and collection metadata

Both **Annotation notes** and **Bibliographic notes** have separate **Tag metadata** and **Collections metadata** pages. Each page contains two profile lists:

- **Map tags/collections to links to other notes** constructs link lists and optionally creates or updates the linked notes.
- **Map tags/collections to property values** evaluates property rows once per selected tag or collection on the annotation or bibliographic note itself.

Both lists offer add, edit, copy, move up/down, and delete. Profiles start empty. **Restore defaults** removes both lists for the selected metadata page; existing notes and other metadata pages are kept. Link profiles are stored under `annotationNoteLinks` or `bibliographicNoteLinks`; property profiles use `annotationMetadataProperties` or `bibliographicNoteMetadataProperties` in `data.json`.

Both profile kinds use the same item-selection controls:

| Setting | Behavior |
| --- | --- |
| Inclusion constraint patterns | One case-sensitive regex per line, without `/` delimiters. If any are supplied, an item must match at least one. Collections match their full paths. |
| Exclusion patterns | Exclude an item matching any pattern, even if it matches an inclusion pattern. |
| Tag source | Annotation profiles offer annotation tags, annotation and reference tags, or reference tags. Bibliographic-note profiles use reference tags. |
| Include manual/automatic tags | Manual tags are enabled by default; automatic tags are disabled. Missing tag types count as manual. These controls do not appear for collections. |

A property profile has a name and a property table with **Property**, **Value**, **Type**, **Empty value**, and row actions. Names and values can use `tag.name` and `tag.type`, or `collection.name` and `collection.fullPathName`, plus the standard variables for that note. No outer Liquid loop is needed. For example:

| Workflow | Property name | Value | Type |
| --- | --- | --- | --- |
| Tags | `topics` | `{{ tag.name }}` | List |
| Tags | `{{ tag.name \| split: "/" \| first }}` | `{{ tag.name \| split: "/" \| last }}` | List |
| Collections | `collections` | `{{ collection.fullPathName }}` | List |

With tags `topic/ecology` and `topic/evolution`, the second example produces `topic: [ecology, evolution]`. List values merge; a Text row with the same name would instead report a scalar collision according to **Error handling**. Null and blank handling uses the same rules as ordinary properties.

### Links to other notes

The editor contains the profile's source, tag-selection options, base directory, and path and title templates. **Save profile** applies the draft. **Cancel**, Escape, and closing the dialog discard it, including unsaved new or copied profiles. The form scrolls independently while Save and Cancel remain visible. Copy opens an editable draft and inserts it after the original when saved.

Each profile has:

| Setting | Behavior and default |
| --- | --- |
| Target property name | Literal or LiquidJS name, such as `classifiers` or `links-{{ tag.type }}`. A blank result skips that item. |
| Base directory | Vault-relative directory or LiquidJS template; blank means the vault root. |
| Path template | `{{ tag.name }}` for tags; `{{ collection.fullPathName }}` for collections. |
| Title template | Blank by default, producing `[[path]]`. A nonempty result produces `[[path\|title]]`. |

The templates run once per selected value, using the same note variables as property templates. Tag sources expose the current tag fields through `tag`, with `tag.name` containing the selected Zotero tag name and `tag.type` containing `0` (manual) or `1` (automatic). Collection sources expose `collection.name`, `collection.fullPathName`, and native fields such as `collection.key` and `collection.parentCollection`. `name` is also available as shorthand for the current tag or collection name.

`collection.fullPathName` includes all parent names followed by the collection name, separated by `/`. For example, a reference directly in **Reading → Ecology → Island biogeography** produces `Reading/Ecology/Island biogeography`. There is one value per direct collection membership; ancestors supply path components, not additional memberships. This field is also available when looping over `collections` in other templates. Collection parents are resolved within their own Zotero library; unavailable or cyclic parents report an error instead of supplying an incomplete path.

Both link and property profiles receive only tags retained by global filters. Their own selection patterns can narrow that set further. The combined source visits reference tags first, then annotation tags. Manual/automatic filtering happens before duplicate names are removed. Tags on child Zotero notes are not included; a standalone note uses its own reference tags.

Paths retain `/` as a directory separator, including slashes already present in Zotero tags. For example, `{{ tag.name | replace: "::", "/" }}` maps `Topic::foo bar baz` to `Topic/foo bar baz`. Avoid applying `sanitizeFilepath` to an entire hierarchy: that filter intentionally converts one filename component. Link paths use the normal vault-path validation and per-component cleanup, retaining spaces and hierarchy; a leading `/` overrides the base directory. An optional `.md` suffix is removed from the resulting wikilink. Title text cannot contain brackets, `|`, line breaks, or control characters.

For the classifier workflow, set the target property to `classifiers`, leave the base directory and title blank, and use the default tag path template. The generated frontmatter includes:

```yaml
classifiers:
  - "[[Classifiers/Topic/foo bar baz]]"
```

To select only tags beginning with `Classifiers/`, use this path template:

```liquid
{%- assign prefix = tag.name | slice: 0, 12 -%}
{%- if prefix == "Classifiers/" -%}{{ tag.name }}{%- endif -%}
```

An empty rendered path skips that value. Mappings targeting the same property combine links in mapping/source order and remove exact duplicate links. A literal property name with no matching values is written as `[]`. Link lists also merge with List properties from ordinary rows or metadata property profiles; scalar collisions follow **Error handling**. The special `tags` property cannot contain these note links.

Links are generated during note creation, updates, and Markdown/clipboard exports. Linked-file writes run only during atomic annotation note generation, including automatic creation of missing annotation notes. Clipboard and document exports never create or update linked files. Existing notes adopt changed mappings on their next create/update operation, with **Preserve unmanaged fields** applying as usual. The generated lists follow [Obsidian's quoted internal-link property format](https://help.obsidian.md/properties).

### Linked note creation and properties

The **Note link profile** editor groups creation settings into **Typed note** and **Template** tabs. Backlinks and additional properties are shared. **Save profile** commits the draft; **Cancel** discards it.

Choose a creation tab. **Base directory**, **Path template**, and the display **Title template** belong to the **Template** tab:

- **Typed note** is available with an enabled, updated Typed Note Workflows installation and is the default for new profiles when types exist. Use the **Note type source** dropdown to choose **One type for all notes**, **Tag mapping table**, or **Markdown note in vault**. The table provides editable tag patterns, note types, optional titles and regex flags, and an **Add mapping** button. The resolved note type and title are passed to Typed Note Workflows' public integration API. It prepares a destination without writing; missing notes are created through the same creation draft used by its command palette and folder menus. The workflow supplies its configured type field, schema defaults, body, filename, and folder. Existing destinations are checked by path; no type-and-title search runs. Collection sources support a fixed type.
- **Template** uses the profile’s path and optional display title, each accepting literal text or LiquidJS. Optionally assign a type to newly created notes using the canonical field configured by Typed Note Workflows, such as `fileClass` or `content-type`. **Do not assign type** adds no type field. Explicit template frontmatter and additional properties remain under your control.

**Note title template** is available in every typed-note type source. It accepts literal text or Liquid, such as `{{ tag.name | split: "/" | last }}` for the last tag component, or `{{ collection.name }}` for a collection. A matching rule's optional **Title** overrides this template. An omitted or blank rule title uses the profile template; a blank profile template keeps the selected tag or collection name. Tags assigned a type through the unmatched-tag prompt also use the profile template, evaluated separately for each tag. The resolved title supplies TNW's title field, outgoing link labels when needed, and `targetTitle` in additional properties. Template-mode display titles remain configured separately.

Tag-to-type rules are ordered regular expressions against the selected tag names after global filters and the profile’s own selection filters. Title templates never change the input used for matching. The first match wins. The inline table stores an ordered list automatically; its editable type cells suggest available types and also accept capture expressions. For **Markdown note in vault**, the **Mapping note** input fuzzy-searches Markdown filenames and full paths in the vault. Select a suggestion with the keyboard or mouse, or enter the path directly. Define an ordered `zoterotag-notetype-mappings` list in that note's YAML frontmatter:

```yaml
---
zoterotag-notetype-mappings:
  - pattern: '^theory(?:/|$)'
    type: concept
    flags: i
  - pattern: '^kind/(concept|project)/(.+)$'
    type: '$1'
    title: '$2'
  - pattern: '^category/(?<kind>concept|project)/(?<title>.+)$'
    type: '$<kind>'
    title: '$<title>'
  - pattern: '^/?Classifiers/([^/]+)/(.+)$'
    type: 'Classifier--$1'
    title: '$2'
---
```

The note may contain other frontmatter properties and ordinary Markdown text. Only `zoterotag-notetype-mappings` supplies rules. Use Source mode to edit the nested YAML. Previously saved shorthand mappings remain readable; use the list form for explicit ordering and flags. Standalone YAML files and YAML code blocks must be moved into the Markdown note's `zoterotag-notetype-mappings` frontmatter property.

Replace the example types with names available in your vault. Optional flags are `i`, `m`, `s`, and `u`; omit `/` delimiters around patterns. Single-quoted YAML strings preserve regex backslashes, for example `'\d+'`; double a single quote inside a single-quoted string.

The `type` and optional `title` values expand JavaScript replacement expressions: `$1` through `$99` for numbered captures, `$<name>` for named captures, `$&` for the matched text, and `$$` for a literal dollar sign. The prefix and suffix expressions also follow [JavaScript replacement semantics](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/String/replace#specifying_a_string_as_the_replacement). Only each expanded value is used; unmatched parts of the tag are not added automatically. Thus `kind/concept/example` matches the second rule above and selects type `concept` with title `example`. Both values use the same first matching rule. Captured text retains its original case, including with flag `i`, and is not evaluated as Liquid.

The last rule maps `/Classifiers/Subject/Information theory` to type `Classifier--Subject` and title `Information theory`. With TNW's folder rule `^Classifier--(.+)$` → `Classifiers/$1` and filename template `{{ title }}`, the destination is `Classifiers/Subject/Information theory.md`.

Saving a profile checks its configuration, YAML structure, regex syntax, and flags. It does not require target types or Typed Note Workflows to be available. File rules are read again when an operation starts. During execution, the first matching rule expands its type against the actual tag, then checks the result against the currently available types before creating its linked note. This applies to literal and capture-dependent types alike; an unmatched rule's target type does not block execution. An unavailable target reports the rule, tag, and expanded type; it does not fall through to later rules or the unmatched-tag prompt. The resolved title must be nonempty and valid for a link label before creation. An empty capture expansion reports an error instead of falling back to a different title.

An unmatched tag prompts **Skip** or **Assign type**, with **Apply to all unmatched** for the rest of the current export. Matching rules continue to take precedence. Repeated unmatched tags reuse their choice during that export; choices do not alter saved rules. Closing the prompt cancels the remaining export before writing the current annotation. Clipboard generation uses the same unmatched-tag choices without writing linked files.

**Create linked note if it does not exist**, **Add backlink to annotation in linked note**, and **Update linked note properties below** are independent switches, enabled for new profiles. Existing profiles retain their choices; legacy link-only profiles remain free of linked-note writes. With creation disabled, and for clipboard generation, typed-note links still use the destination prepared by Typed Note Workflows. These operations do not invoke note creation. Template-mode links use the profile’s base directory and path template.

Typed Note Workflows determines the destination in typed-note mode. The profile's template-mode path settings are ignored. There is no competing raw-tag destination or destination chooser. The prepared destination supplies outgoing links, `targetPath`, existing-note lookup, creation, and linked-note updates. Existing notes at that path are reused without changing their type or body. Backlinks point to the actual annotation-note or bibliographic-note path.

Annotation-note generation, bibliographic-note generation, automatic creation, and Markdown/clipboard rendering use the same typed-note resolver. Annotation generation with corresponding bibliographic notes shares one preparation per type and title, so both surfaces use the same destination even when naming rules include dates. Native creation rejects concurrent file collisions. Conflicting types that resolve to one destination are rejected.

Install and reload updated builds of both plugins. The integration requires Typed Note Workflows API version 1; an unavailable or incompatible API reports an error instead of generating raw-tag links. Previously created raw-tag notes are not moved or deleted. Subsequent generation links to the TNW destination.

The integration responsibilities are:

| Component | Responsibility |
| --- | --- |
| TNW `createTypedNoteDraft` and `TypedNoteCreationService` | Resolve schema defaults, naming, and native creation; prepare paths without writing and retain the prepared destination during creation. |
| `typed-note-workflows.ts` | Discover the versioned public API, validate returned paths, and check creation results. It does not read TNW settings or internal services. |
| `TypedNoteResolver` | Map selected tags to types and titles, handle unmatched tags, and share TNW preparations within an export. It never constructs a filename or creates a note. |
| `resolveNoteLinks` | Select metadata values and format outgoing links. It calculates destinations only for template profiles and requires the resolver for typed profiles. |
| `LinkedNotes` | Check output collisions and configured additions, request missing-note creation, and merge properties and backlinks while preserving existing bodies. |

The template protocol uses inline LiquidJS text or a template note in the vault; inline text can also use `{% include "Templates/topic" %}`. The template produces Markdown. Manually written frontmatter follows YAML syntax, including quoting; use the property mappings below for generated values with automatic quoting. The template is used only for a missing destination.

**Additional properties** presents a summary table with edit, copy, delete, move up, move down, and add controls. These properties are applied to new notes; **Update linked note properties below** also applies them to existing notes. The property editor explains the available template variables and provides these controls:

- **Property name**, **Property type**, **Value**, and **Empty value:** use the same Liquid templates, types, conversion, and skip rules as annotation-note properties.
- **If property exists:** **Add value if not already listed** appends unique items to a list, **Overwrite value** replaces the property, and **Skip update** leaves any existing value unchanged. A missing property is created with every policy.

New linked-note property rows default to List with **Add value if not already listed**. List and Tags allow append, overwrite, and skip; other types allow overwrite and skip. Changing to a non-list type changes an append policy to overwrite. The renderer converts values once according to the selected property type. Appending wraps an existing single value in a list, validates the combined items, and retains the first occurrence of each exact value. Other properties and the note body remain unchanged. Update policies are applied again to current frontmatter when the file is saved.

**Add backlink to annotation in linked note** is enabled by default, with **Backlink property name** set to `reference-annotations`. It operates independently of additional-property updates and adds `[[{{ annotation.vaultNotePath }}]]` only when that exact link is absent, retaining existing list items. A string becomes a one-item list before appending; incompatible values report an error. Turn the switch off to disable backlinks while retaining the configured name. Existing profiles keep their previous backlink names and disabled state. An enabled backlink property cannot also appear in the property mappings.

**Backlink property name** accepts literal text or LiquidJS in both annotation-note and bibliographic-note link profiles, in both **Typed note** and **Template** modes. It renders separately for each selected tag or collection using the same variables as linked-note property values, including `tag.name`, `collection.name`, `name`, `targetPath`, and `targetTitle`. Bibliographic-note profiles use `bibliographicNote.vaultNotePath` for the backlink and default to `reference-bibliographic-notes`.

For `Concept > Foo bar baz [Expositions]`, preserve the suffix's case with:

```liquid
reference-annotations-{{ tag.name | split: "[" | last | split: "]" | first | strip }}
```

To produce `reference-annotations-expositions`, use:

```liquid
reference-annotations-{{ tag.name | split: "[" | last | split: "]" | first | strip | downcase }}
```

For `Concept > Foo bar baz--Expositions`, the corresponding templates are:

```liquid
reference-annotations-{{ tag.name | split: "--" | last | strip }}
```

```liquid
reference-annotations-{{ tag.name | split: "--" | last | strip | downcase }}
```

These examples expect the indicated suffix format. Use Liquid conditionals for mixed formats or a fallback name. Multiline templates are allowed; null or blank results silently skip the backlink. Other results must be single-line property names without NUL characters. Use Liquid whitespace control (`{%-` and `-%}`) to remove template line breaks. The rendered name cannot be `tags`, another generated property, or the assigned note-type property. Template errors and name conflicts follow **Error handling**; a skipped backlink leaves other properties intact. Disabled backlinks do not evaluate their templates. Tags resolving to the same destination and property append unique links; different property names accumulate separate lists. Changing a template does not migrate or remove earlier backlink properties on linked notes.

Creation templates and linked-note property templates receive all standard variables, the current `tag` or `collection`, resolved assets, and these destination variables:

| Variable | Value |
| --- | --- |
| `annotation.vaultNotePath` | Annotation note's vault-relative destination, including `.md` |
| `bibliographicNote.vaultNotePath` | Corresponding bibliographic note's vault-relative destination, including `.md` |
| `targetPath` | Linked note's vault-relative path, including `.md` |
| `targetTitle` | Rendered link title; if blank, the destination filename without `.md` |

For example, an inline creation template can be:

```liquid
---
kind: topic
---

# {{ targetTitle }}

First encountered in {{ reference.title }}.
```

With the backlink property set to `annotations`, generating two annotations for this topic produces a list such as:

```yaml
annotations:
  - "[[References/Annotations/ANNOT001.md]]"
  - "[[References/Annotations/ANNOT002.md]]"
```

Repeated generation does not duplicate these backlinks. Multiple profiles and annotations targeting the same note are applied in their processing order: the first applicable creation supplies the body, later enabled updates can replace configured property values, and backlinks accumulate. Renaming annotation paths does not remove old backlinks automatically.

Property-template failures follow **Error handling**. Invalid existing frontmatter, incompatible existing backlink values, and collisions with annotation notes or assets still fail the affected note. Updates merge against the current file through Obsidian's `FileManager.processFrontMatter()` API, preserving intervening edits to other property values and the body. Obsidian rewrites YAML during these edits, so comments, quoting, and formatting may change. Files are written individually. Delegated typed-note creation completes before the annotation link can be written; additional properties and backlinks are applied afterward. A later failure or cancellation can leave files already created during the export. Completed files are retained, and errors are reported; fix the error and regenerate to finish the remaining updates.

Note generation, clipboard generation, opening annotation notes, and document exports use the current output settings when the action starts. Saving a profile correction or changing templates and output paths applies to the next action without refreshing the workbench. A dialog already open keeps its captured settings; reopen it to use subsequent changes. Refresh still updates Zotero records, displayed columns, and search values.

## Global filters

Open **Policies → Global filters**. The page groups filters by **Reference**, **Child notes**, **Annotations**, and **Tags**. Each section contains **Inclusion filters**, then **Exclusion filters**, with a compact **Enabled** checkbox and an add button beside each heading.

When an inclusion set is enabled and has rules, an item must match **any** of those rules to remain eligible. An empty or disabled inclusion set admits everything. A match against **any** enabled exclusion rule then removes the item, even if an inclusion matched. Rule order has no effect. Both sets start enabled with empty lists.

| Target | Effect |
| --- | --- |
| Reference | Filter top-level items and all descendants, including child notes, attachments, and annotations. Standalone notes and attachments are References. |
| Child notes | Filter child-note items and their descendants. |
| Annotations | Filter annotations. |
| Tags | Filter tags on every retained record without removing the record itself. |

Each filter has a **Field**, **Predicate**, and **Value**. Choose a common field or **Other Zotero field** for a dotted path such as `creators.name`. Tag filters use `tag` (name) or `type` (`0` manual, `1` automatic); missing tag types count as manual. Record filters inspect original fields before tag filters run, so a tag can include or exclude a Reference even when that tag is subsequently removed.

Text values accept case-sensitive literal text or JavaScript `/regex/flags`, for example `/^private\//i`. Contains searches anywhere; Equals matches the whole value; Starts with and Ends with anchor the match. Is empty and Is not empty need no value. Arrays match their individual values. Negative predicates require an existing field and no matching value. Invalid expressions cannot be saved. Disabled sets do not evaluate their rules.

**Annotation color** uses **Is any of** or **Is none of** and a multiple-selection palette: Yellow `#ffd400`, Red `#ff6666`, Green `#5fb236`, Blue `#2ea8e5`, Purple `#a28ae5`, Magenta `#e56eee`, Orange `#f19837`, Gray `#aaaaaa`. Both inclusion and exclusion filters support colors.

Global filters run at catalog ingestion for both the Local API and database reader. They govern workbenches, search, previews, template variables, raw records, properties, linked notes, and exports. There are no profile or template opt-outs. Retained tags keep their Zotero names. Templates can format those names locally, and the Obsidian `tags` property still converts them to valid Obsidian tag syntax. Global transformations are not supported.

Saving filters refreshes open workbenches. Actions captured under a different filter policy must be reopened. If refresh fails, the policy stays saved, old records are cleared, and actions stay blocked until refresh succeeds. Existing Obsidian notes are not rewritten automatically. Filters never delete or modify Zotero records. Record tag editors preserve tags omitted by either filter set. Tags workbench rename/delete actions explicitly operate library-wide, including records outside global filters; their native preview shows the full affected scope.

The command palette offers **Enable**, **Disable**, and **Toggle** for **all global filters** and for each target. The master switch retains each set’s choices and all rules. Per-target commands control its inclusion and exclusion sets together; Toggle disables both when either is enabled, otherwise enables both. Commands and Settings update the same `globalFilters` policy in `data.json`.

**Running Zotero** text search is unavailable while any global filter rule is active because Zotero can match content omitted from the catalog. Use **Library snapshot** or **Query filters**, including their attachment full-text fields, to search the retained catalog.

## Updates and conflicts

Every create/update computes a destination using the current settings, Zotero data, and dialog overrides. If that path exists, its note is updated; otherwise a new note is created. The plugin does not scan the vault, track previous paths, or look for moved notes.

Updates replace the entire body with the rendered template. Frontmatter follows **Preserve unmanaged fields**. Existing body content, including old comments or bookkeeping, is replaced as part of normal rendering. There is no managed-section parser or note identity check.

Images and attachments use their exact rendered destinations. Changed bytes replace the existing asset; no hash-based filenames are generated. If two target annotations render to the same note path, both are reported as conflicts before either is written. Different assets targeting the same path are also reported. Previous paths and obsolete assets are left alone.

An export reports created, updated, unchanged, skipped, and failed counts. Cancellation stops before the next annotation; already completed notes remain. A filesystem error can leave a copied asset without its note, which a retry can reuse.

## Development and verification

The plugin is licensed under AGPL-3.0-or-later. See [License](#license) for distribution requirements.

```sh
npm ci
npm ci --prefix packages/query-filters
npm run check
```

`npm run check` includes the official Obsidian recommended lint rules with zero warnings. `npm run build` minifies plugin and worker code without development source maps. `npm run dev` includes inline maps and rebuilds `main.js` in the project root on JavaScript or TypeScript changes, updating symlinked installations. Reload Obsidian or disable and re-enable the plugin to load the rebuilt code. Restart the watcher after changing the manifest or stylesheet. Every successful build also copies the installation files into `dist/zotero-atomic-notecraft`. Edit `src/styles.css` for plugin styles; the build combines it with scoped Tabulator and KaTeX styles into the root and distribution `styles.css` files. Worker code and reveal.js assets are bundled into `main.js`. See [CONTRIBUTING.md](CONTRIBUTING.md) for tooling choices and [RELEASING.md](RELEASING.md) for draft packaging and required application evidence.

The integration test runs the actual plugin in a temporary Obsidian profile and vault. Controlled HTTP write fixtures and an offline SQLite WAL fixture verify selection boundaries, collection navigation, atomic/aggregate notes, all six file formats, remembered directories, tag edits, permanent deletion, shared refresh, and library isolation. It also checks explicit search scopes, match explanations, reference-only matches, delegated Zotero search modes and stale-response rejection with controlled HTTP fixtures, virtual rendering and search with a large generated catalog, and recovery from a pathological regular expression. Set the path to an unpacked Obsidian executable:

```sh
OBSIDIAN_EXECUTABLE=/path/to/obsidian npm run test:obsidian
```

For the shared workbench toolbars, add `OBSIDIAN_TOOLBARS_ONLY=1`. These checks exercise all five workbenches, control order, flag operations and visibility, restored filters, clearing, expansion without changing targets or selection, and refresh. Screenshots cover wide and narrow layouts, the light theme, and a native window.

For the shared workbench menus and editors, add `OBSIDIAN_MENUS_ONLY=1`. These checks cover all four row menus, toolbar and embedded menus, associated note targets, field edits, tag assignment and creation, counted rename/delete scopes, remembered preferences, and before/after reviews. Screenshots cover the menus and editors. The checks also verify bounded tag reads and cancellation of a delayed tag request. All writes use the isolated API fixture.

For tag replacement, add `OBSIDIAN_TAG_REPLACEMENT_ONLY=1`. These checks exercise
the command, captures and flags, preview filters and pagination, invalid and
slow regex recovery, all four sidebar rename menus, library selection, reviewed
tag writes, cancellation, shared refresh, and popout windows. Screenshots cover
the preview, a narrow window, the context menu, and results. All writes use
fixture records in an isolated vault. They also verify one-use authorization
for a complete batch, recovery from HTTP 429 with a visible countdown, the
25-second pacing display, and cancellation before the next batch. Unit tests
cover 50-item boundaries, library isolation, shared grants, prompt throttling,
version conflicts, partial results, timeout/connection uncertainty, and
cancellation during a wait or an in-flight request.

For image actions, add `OBSIDIAN_IMAGES_ONLY=1`. These checks exercise clicks and keyboard activation in both workbench locations, native image windows, the preview menu in tabs and popouts, actual clipboard pixels, PNG file contents, missing/corrupt images, and cleanup when the plugin unloads. The save-dialog response and system-app launch are stubbed; file writes and clipboard operations are real. Screenshots capture the image window and context menu.

For combined annotation cells, add `OBSIDIAN_CONTENT_ONLY=1`. These checks verify the default Annotation column, the Comment subtitle, mixed text and images, literal markup, the settings editor, wrapping and resizing, unavailable images, virtual scrolling, and the retained Highlight or image option. Screenshots cover light and dark themes.

For Markdown and math rendering, add `OBSIDIAN_MARKDOWN_ONLY=1`. These checks cover the References and Annotations workbenches, HTML note fields, previews, review dialogs, literal-text overrides, virtual scrolling, embedded fonts, and HTML/RevealJS/PDF/PDF-slide exports. Screenshots and exported files are saved in the reported artifacts directory.

For focused child-table filtering, counts, collapsible sections, retained sorting, and parent tag scopes, add `OBSIDIAN_CHILDREN_ONLY=1`. For the reference workbench checks, add `OBSIDIAN_REFERENCES_ONLY=1`. These exercise full-width embedded attachment, annotation, and Comment tables; expansion persistence; independent annotation selection and actions; reference-only action targets with children visible; customized column layouts; reference searches and subsets; native windows; clipboard and bibliography file outputs; note opening and generation; sequential title editing; batch sentence case; view preservation after title updates; and reference tag/deletion review against a controlled local API. Screenshots include expanded detail rows in tabs and popout windows.

For default sorting checks, add `OBSIDIAN_SORTING_ONLY=1`. These verify document position order for standalone and embedded annotations, both settings pages, persistence across plugin reloads, native timestamp order, missing dates, header sorting during filtering, grouping, and customized column layouts in an isolated vault.

For a first-open performance check against a library, run `scripts/workbench-startup-smoke.mjs` with `OBSIDIAN_EXECUTABLE` and `ZOTERO_DATABASE` (the absolute path to `zotero.sqlite`). Optional `ZAN_SETTINGS` supplies a settings JSON file. The script uses an isolated vault and the plugin's verified database snapshot reader, measures from the command to usable rows, and saves a CPU profile, screenshot, and stage timings. With default columns it requires zero citation-field reads through table rendering and status counts; it also requires that annotation rows remain unprepared. Configurations that explicitly display citation fields are outside this zero-read check.

For standalone attachment/note membership, Comment-note search, bibliographic-note title fallbacks, and corresponding-note links, add `OBSIDIAN_REFERENCE_MODEL_ONLY=1`.

For Tags workbench checks, run with `OBSIDIAN_TAGS_ONLY=1`. These cover direct counts, embedded tables, numeric filters, virtual grouping/conflation, Set/Clear color, library-wide rename/delete including trash, and bounded tag pools.

For the library and tag sidebar checks, run with `OBSIDIAN_SCOPE_ONLY=1`. These checks cover all four workbenches, bare tag phrases, Reference family matching, individual item filtering, independent tag sources and filter scope, multiple libraries, collection descendants, persistence, refresh, narrow layouts, and native windows.

For tag multiselection, add `OBSIDIAN_TAG_SIDEBAR_ONLY=1`. These checks cover
Ctrl/Cmd-click, ranges, keyboard selection, the ordered condition menu, hidden
selections, and batch rename in tabs and popouts. Reviewed writes use fixture
records and verify that unselected tag names and libraries remain untouched,
including after editing the pattern and refreshing the rename preview.

For the focused settings checks, add `OBSIDIAN_SETTINGS_ONLY=1`. They cover columns-first section order across all five workbench pages, shared preferences, independent column/search-field restoration, nested note pages and search, independent annotation-note/bibliographic-note settings, properties tables, editor validation and cancellation, failed-save recovery, and layouts in narrow windows. They also generate bibliographic notes through both workbench menus and inspect their paths, frontmatter, and blank bodies.

Use `OBSIDIAN_METADATA_ONLY=1` for metadata property profile editors on all four pages, tag/collection selection controls, rendered names and values, persistence and profile actions, narrow layouts, and operation-wide Stop all/Skip all errors behavior.

The integration script requires an Electron build supporting the headless Ozone platform and `node:sqlite`. It writes screenshots, sample notes, and a verification report in a temporary directory outside the repository and prints that location. It does not modify existing vaults or Zotero libraries. Unit tests also check profile parsing, snapshot cleanup, source immutability, stale-data warnings, deleted references, and attachment paths. The database reader has additionally been checked against a live local library; this does not establish compatibility with every Zotero schema revision.

The implementation uses these upstream references:

- [ZotLit connection overview](https://zotlit.aidenlx.site/docs/reference/zotero-connection) and its current source: [`profile-root.ts`](https://github.com/aidenlx/zotlit/blob/main/apps/obsidian/src/services/zotero-pref/profile-root.ts), [`prefs-file.ts`](https://github.com/aidenlx/zotlit/blob/main/apps/obsidian/src/services/zotero-pref/prefs-file.ts), [`device-paths.ts`](https://github.com/aidenlx/zotlit/blob/main/apps/obsidian/src/services/zotero-pref/device-paths.ts), and [`read-source.ts`](https://github.com/aidenlx/zotlit/blob/main/apps/obsidian/src/services/database/read-source.ts). The current source’s Auto mode falls back to a verified full copy; older documentation describes an immutable fallback. Our independent implementation follows the current source’s freshness behavior and always keeps snapshots in the system temporary directory.
- ZotLit’s [Zotero schema definitions](https://github.com/aidenlx/zotlit/blob/main/packages/db/drizzle/schema.ts), [account identity](https://github.com/aidenlx/zotlit/blob/main/packages/db/src/queries/account.ts), [citation keys](https://github.com/aidenlx/zotlit/blob/main/packages/db/src/queries/citekey.ts), and [attachment/cache paths](https://github.com/aidenlx/zotlit/blob/main/packages/db/src/lib/zt-path.ts).
- [Node SQLite](https://nodejs.org/api/sqlite.html) and [SQLite write-ahead logging](https://www.sqlite.org/wal.html), particularly read-only access and WAL sidecars.
- [Zotero local API](https://www.zotero.org/support/dev/web_api/v3/local_api) and [API reads and pagination](https://www.zotero.org/support/dev/web_api/v3/basics).
- [Zotero local API implementation](https://github.com/zotero/zotero/blob/main/chrome/content/zotero/xpcom/server/server_localAPI.js), including item, collection, and local attachment-file endpoints.
- [Zotero HTTP server](https://github.com/zotero/zotero/blob/main/chrome/content/zotero/xpcom/server/server.js), including its browser-request check. Obsidian requests include `Zotero-Allowed-Request` so Electron's browser user agent is accepted; write authorization is still required separately.
- [Zotero annotation cache implementation](https://github.com/zotero/zotero/blob/main/chrome/content/zotero/xpcom/annotations.js), including PNG paths for personal and group libraries.
- [Zotero protocol handler](https://github.com/zotero/zotero/blob/main/chrome/content/zotero/ZoteroProtocolHandler.mjs), where `open` and `open-pdf` share the annotation-aware attachment handler.
- [Better BibTeX JSON-RPC](https://retorque.re/zotero-better-bibtex/exporting/json-rpc/) for optional citation-key lookup.
- [Obsidian API declarations](https://github.com/obsidianmd/obsidian-api/blob/master/obsidian.d.ts), particularly `Vault.process`, `Vault.createBinary`, `Vault.modifyBinary`, `Modal`, `Setting`, and `requestUrl`.
- [LiquidJS file rendering](https://liquidjs.com/tutorials/render-file.html) and the installed `liquidjs/dist/fs/fs.d.ts` and `liquidjs/dist/liquid-options.d.ts` for vault template lookup and rendering limits.

The shared workbench UI additionally follows [Tabulator’s virtual DOM](https://tabulator.info/docs/6.x/virtual-dom/), [grouping](https://tabulator.info/docs/6.x/group/), and installed `tabulator-tables/src/js` contracts. Obsidian `ItemView` owns the table lifecycle; flags belong to the workbench model and mouse selection uses Tabulator click mode; resetting table data cannot expand an action’s target set. Standalone slides follow [reveal.js initialization](https://revealjs.com/initialization/); PDF uses [Electron printToPDF](https://www.electronjs.org/docs/latest/api/web-contents#contentsprinttopdfoptions) in a separate sandboxed renderer with JavaScript disabled. Zotero writes follow the [authorized local API](https://www.zotero.org/support/dev/web_api/v3/local_api) and the installed Zotero 10.0.8 `server_localAPI.js`, including server identity, per-item versions in multi-object POSTs, library-version preconditions for multi-object DELETEs, indexed partial results, one-use grants, authorization throttling, and permanent erase semantics. The batch implementation also follows the current upstream [`server_localAPI.js`](https://github.com/zotero/zotero/blob/main/chrome/content/zotero/xpcom/server/server_localAPI.js) (`writeMultipleObjects`, `deleteMultipleObjects`, `MultiWriteResults`, and `checkAuthorizeRateLimit`).

## License

Copyright (c) 2026 Jeet Sukumaran.

Zotero Atomic Notecraft is free software: you can redistribute it and/or modify it under the terms of the GNU Affero General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version (`AGPL-3.0-or-later`).

The plugin is distributed without any warranty, including the implied warranties of merchantability or fitness for a particular purpose. The complete terms are in [LICENSE](LICENSE).

The bundled citeproc-js processor is used under its **AGPL-3.0-or-later option**. Third-party components retain their copyright notices and license terms, recorded in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). The build embeds the complete license and notices in `main.js`, copies both documents into the distribution folder, and checks that the notices cover every production dependency version in `package-lock.json`. Update the notices when changing dependencies.

When distributing compiled releases, provide recipients with equivalent access to the matching Corresponding Source under the AGPL. Include the plugin source, dependency source, build scripts, package metadata and lockfile, and license notices needed to rebuild that release. Identify the matching source next to the binary download; a private repository alone does not provide recipients that access. See section 6 of [LICENSE](LICENSE).


### Shared query-engine development

See [Query filters export and integration](README.query-filters-export-and-integration.md)
for the complete export, copy, import, and verification procedure for both repositories.

The maintained source is `packages/query-filters/src` in this repository. Obsidian
imports that TypeScript into its worker build. `npm run query-engine:export` builds
and tests the package and writes `dist/query-filters-0.1.0.tgz`, including TypeScript,
compiled JavaScript, tests, fixtures, a lockfile, license, and SHA-256 provenance.
Zotero vendors that export and runs the same fixtures in its own build. Its normal
build does not access this repository. See [the package documentation](packages/query-filters/README.md).

The real-app query checks cover the References and Annotations workbenches, the separate help and search settings dialogs, saved rules and spelling options, narrow layouts, and detached windows. They run in a temporary vault:

```sh
OBSIDIAN_EXECUTABLE=/path/to/obsidian OBSIDIAN_QUERY_FILTERS_ONLY=1 node scripts/obsidian-smoke.mjs
```

### Five-workbench architecture

`WorkbenchSession` owns one catalog snapshot, lazy row preparation for each requested workbench kind, refresh publication, and a shared operation lock. `workbench/configuration.ts` defines each view’s identity and settings prefix. `WorkbenchView`, the column renderer, collection navigation, search workers, flags, sorting, and embedded tables are shared.

`workbench/items.ts` projects Comment and Attachment contexts from native records using `referenceOwners`; `projectAnnotationCatalog` and `projectReferenceCatalog` retain their existing responsibilities. Comment and Attachment operations live in `ui/item-operations.ts`, with menus in `ui/item-workbench.ts`. `ui/workbench-preview.ts` renders the shared identity cards, navigation, and record-specific preview sections for all five workbenches and their embedded tables. `ui/workbench-layout.ts` creates both sidebars and their visibility controls; each view saves the collapsed state in its workspace layout. `ui/collection-resizer.ts` manages filter width and redraws the table after panel changes. Comment outputs use `CommentExporter`, sharing `Templates`, destination resolution, property processing, linked notes, and bibliography generation. Attachment file access accepts a native attachment record, including its library, independently of any annotation. `workbench/write-client.ts` owns the endpoint-wide authorization, serialization, pacing, and HTTP 429 waits. `workbench/writes.ts` owns library grouping, batches of 50, review validation, per-item results, and attachment-file cleanup. Every workbench writer uses these modules; user interfaces only report progress and results.

Annotation-specific settings now use `annotationWorkbench*`; Comment settings use `commentWorkbench*`. These names replace the old annotation-only `workbench*` and display-only `childNoteWorkbench*` settings. This work-in-progress project does not retain compatibility aliases for those settings. General workbench infrastructure keeps general names.

Run the focused real-app checks with `OBSIDIAN_ITEMS_ONLY=1 OBSIDIAN_EXECUTABLE=/path/to/obsidian node scripts/obsidian-smoke.mjs`. They use a temporary vault and controlled Zotero HTTP fixture, and exercise all four views, Comment creation and clipboard, embedded table independence, native windows, and a real file rename through reviewed fixture writes.
