# README visuals

These images capture Zotero Atomic Notecraft running in the official Obsidian 1.15.1 desktop application on Linux, using Gruvbox Calm 1.0.1 in dark mode and configured workbench columns.

The isolated capture vault uses an approved selection from the project owner's Zotero library: six References, six PDF attachments, 16 annotations, and one child note. The annotation examples come from five journal papers:

- Kong et al., *Classes of explicit phylogenetic networks and their biological and mathematical significance* (2022): definitions, mathematical notation, comments, and a network figure.
- Lewis et al., *Estimating Bayesian phylogenetic information content* (2016): prior and posterior distributions, entropy, concept tags, and the owner's research question.
- Smith, *Information theoretic generalized Robinson–Foulds metrics for comparing phylogenetic trees* (2020): interpretation and comparison of tree distances.
- Meilă, *Comparing clusterings—an information based distance* (2007): variation of information, mutual information, and partitions.
- Kuchta and Wake, *Wherefore and whither the ring species?* (2016): species concepts, gene flow, and the owner's comments.

The Child notes example uses the existing detailed table of contents for Felsenstein's *Inferring Phylogenies* (2004), including its headings, tables, and PDF-page links. It is the sole book in the selection.

The selected Zotero content is unchanged, and capture operations do not modify the original library. The private snapshot and PDFs are not included in this repository.

| Asset | Content |
| --- | --- |
| `workbench-tour.gif` | References, expanded related records, Child notes, Attachments, Annotations with comments and an image, and Tags. |
| `annotation-to-notes.gif` | Filter and select annotations, generate linked notes, and open the results. |
| `references.png` | An expanded paper Reference with its attachment and annotations. |
| `child-notes.png` | Felsenstein's formatted contents note and its record preview. |
| `attachments.png` | Attachment metadata and local file availability. |
| `annotations.png` | Passages, annotation comments, tags, and a preview. |
| `tags.png` | Tag assignment counts and expanded assigned annotations. |
| `generate-notes.png` | Annotation-note generation options, including corresponding Bibliographic notes. |
| `generated-note.png` | An Annotation note with the passage, the owner's research question, Zotero links, and mapped concept links. |

The generation example selects three annotations from Lewis and Meilă. It maps Lewis's existing `~Concept > … :mention` annotation tags to prior probability, posterior probability, and phylogenetic entropy notes under `Concepts/`. It creates links from Annotation notes to those concept notes and `reference-annotations` links back to the Annotation notes. The other selected papers have no annotation tags; none are invented for the captures.

The configured title template uses the first concept tag when available, otherwise an excerpt of the annotation comment or passage with an ellipsis. The full passage and comment remain in the generated note.

## Regeneration

Regenerate from the repository root after building the plugin. The capture script requires the project's npm dependencies, an Obsidian executable supporting headless Ozone, and `ffmpeg` on PATH:

```sh
npm run build
OBSIDIAN_EXECUTABLE=/path/to/obsidian \
README_CAPTURE_DATA=/path/to/approved-capture.json \
README_CAPTURE_THEME='/path/to/.obsidian/themes/Gruvbox Calm' \
node scripts/capture-readme.mjs
```

`README_CAPTURE_DATA` points to a private JSON snapshot with these fields:

| Field | Content |
| --- | --- |
| `records`, `collections`, `schema` | Selected Zotero API item records, their collections and ancestors, and the Zotero schema. Include the parent attachment and Reference for every annotation. |
| `libraryID` | The personal library's numeric user ID. |
| `files` | An object mapping attachment keys to absolute paths of copied local PDFs. |
| `dataDirectory` | An isolated directory containing copied annotation images at `cache/library/<annotation-key>.png`. |
| `referenceKey`, `attachmentKey`, `childNoteKey`, `annotationKey`, `imageAnnotationKey` | Records to select in the workbench captures. |
| `tagName` | The tag whose assigned records are expanded. |
| `query`, `flowKeys` | Search text and the annotation keys selected for note generation. |
| `generatedKey`, `expectedExcerpt` | The generated Annotation note to open and text that must appear in it. |
| `tagColors` | Optional tag-color settings returned by the API. Omit when unavailable. |

Prepare and review the snapshot before capture, including any personal content that should be omitted. Keep its JSON, copied PDFs, and cached images outside the repository. `README_CAPTURE_THEME` must contain the installed theme's `manifest.json` and `theme.css`.

The script creates a temporary vault, an independent Obsidian profile, and a local fixture API that accepts only GET requests. It reads the supplied snapshot, copied attachment files, cached images, and theme; generated notes stay in the temporary vault. It checks the active dark theme, generation results, mapped concept backlinks, and application errors before copying all seven PNGs and both GIFs into `docs/assets`. Set `README_CAPTURE_OUTPUT` to another directory for review before replacing the assets. The script prints its temporary artifact directory.

GIFs sequence actual application captures with pauses for reading; they do not represent operation timings.
