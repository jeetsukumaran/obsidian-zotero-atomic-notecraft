import { describe, expect, it } from 'vitest';
import { buildCatalog } from '../src/catalog';
import { CitationNoteExporter } from '../src/citation-notes';
import { CommentExporter } from '../src/comment-exporter';
import { AnnotationExporter } from '../src/exporter';
import { parseNote } from '../src/note';
import { projectItemContexts } from '../src/workbench/items';
import { MemoryVault } from './fixtures';
import { itemFixture } from './item-fixtures';

describe('default note layout', () => {
  it.each([true, false])('groups all primary notes by the parent key (citation key available: %s)', async hasCitationKey => {
    const input = itemFixture();
    if (!hasCitationKey) input.records[0]!.data.extra = '';
    input.records[2]!.data.annotationText = 'Shared heading';
    const secondAttachmentAnnotation = structuredClone(input.records[2]!);
    secondAttachmentAnnotation.key = secondAttachmentAnnotation.data.key = 'ANNOT003';
    secondAttachmentAnnotation.data.parentItem = 'ATTACH02';
    input.records.push(secondAttachmentAnnotation);
    const catalog = buildCatalog(input.records, input.collections, input.settings);
    const { comments } = projectItemContexts(catalog, input.settings);
    comments[0]!.comment.dateAdded = '2024-01-02T03:04:05';
    comments[1]!.comment.dateAdded = '2024-01-02T03:04:06';
    comments[1]!.comment.note = '<p> </p>';
    const vault = new MemoryVault();
    const citation = await new CitationNoteExporter(vault, input.settings).export(catalog.references.filter(context => context.zt.referenceKey === 'PARENT01'));
    const annotations = await new AnnotationExporter(vault, input.settings, async () => []).export(
      catalog.annotations.filter(context => context.annotation.key !== 'ANNOT002'));
    const commentNotes = await new CommentExporter(vault, input.settings, catalog, input.source).export(comments);
    expect([...citation.errors, ...annotations.errors, ...commentNotes.errors]).toEqual([]);
    const key = hasCitationKey ? 'lovelace2024' : 'PARENT01';
    const base = `Sources/Notes/${key}`;
    const citationPath = `${base}/@${key}.md`;
    expect(citation.notes.map(note => note.path)).toEqual([citationPath]);
    expect(annotations.notes.map(note => note.path).sort()).toEqual([
      `${base}/${key}__ATTACH01__00012-000001__Shared heading.md`,
      `${base}/${key}__ATTACH02__00012-000001__Shared heading.md`,
    ]);
    expect(commentNotes.notes.map(note => note.path)).toEqual([
      `${base}/${key}--20240102030405__First research question.md`,
      `${base}/${key}--20240102030406.md`,
    ]);
    expect(vault.files.size).toBe(5);
    for (const note of [...annotations.notes, ...commentNotes.notes]) {
      expect(parseNote(await vault.read(note.path)).document.toJS()['reference-citation-note']).toBe(`[[${citationPath}]]`);
    }
  });

  it('reports identical Comment timestamps and titles before writing colliding destinations', async () => {
    const input = itemFixture(), vault = new MemoryVault();
    for (const context of input.comments) {
      context.comment.dateAdded = '2024-01-02T03:04:05';
      context.comment.note = '';
    }
    const result = await new CommentExporter(vault, input.settings, input.catalog, input.source).export(input.comments);
    expect(result.errors).toHaveLength(2);
    expect(result.created).toBe(0);
    expect(vault.writes).toBe(0);
  });
});
