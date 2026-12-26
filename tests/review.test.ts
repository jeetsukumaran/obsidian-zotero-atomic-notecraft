import { describe, expect, it } from 'vitest';
import { annotationReview, annotationResults } from '../src/ui/annotation-review';
import type { WriteOutcome, WriteReview } from '../src/workbench/writes';
import { fixture } from './fixtures';

function review(): WriteReview {
  const { catalog } = fixture();
  return { server: 'fixture', operation: { kind: 'delete' }, items: catalog.annotations.map(context => ({ context, record: context.raw.annotation, url: 'http://127.0.0.1:23119/api/fixture' })) };
}

describe('readable operation reviews and results', () => {
  it('identifies items with library names, reference titles, annotation text and page instead of internal IDs', () => {
    const source = review();
    source.items[0]!.context.raw.annotation.library!.name = '';
    const table = annotationReview(source, 'mouse-selected rows');
    expect(table.columns.map(column => column.label)).toEqual(['Library', 'Reference', 'Annotation', 'Page']);
    expect(table.rows[0]).toEqual(['My library', { text: 'The evolution of island diversity', detail: 'lovelace2024' },
      { markdown: true, text: 'Diversity depends on isolation.\nColonization provides a second influence.', detailLabel: 'Comment', detail: 'Connect this to dispersal models.' }, '12']);
    expect(JSON.stringify(table.rows)).not.toMatch(/ANNOT001|user-12345|zotero-user/);
    expect(JSON.stringify(table.rows[1])).toContain('Species richness across islands');
  });

  it('shows exact before/after tags, retaining unrelated and automatic tags', () => {
    const source = review();
    source.items[0]!.record.data.tags = [{ tag: 'theory', type: 1 }, { tag: 'keep' }];
    source.operation = { kind: 'remove-tags', tags: ['theory'] };
    expect(annotationReview(source, 'flagged rows').rows[0]!.at(-1)).toEqual({ before: 'theory, keep', after: 'keep' });
    source.operation = { kind: 'add-tags', tags: ['new', 'keep'] };
    expect(annotationReview(source, 'flagged rows').rows[0]!.at(-1)).toEqual({ before: 'theory, keep', after: 'theory, keep, new' });
    expect(source.items[0]!.record.data.tags).toEqual([{ tag: 'theory', type: 1 }, { tag: 'keep' }]);
  });

  it('reports successful deletion in plain language and includes unattempted annotations', () => {
    const source = review();
    const outcomes: WriteOutcome[] = [{ id: source.items[0]!.context.zt.stableID, action: 'delete', status: 'changed', detail: 'Annotation permanently deleted.' }];
    const result = annotationResults(source, outcomes, true);
    expect(result.summary).toBe('Stopped. 1 annotation deleted; 1 not attempted.');
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]!.at(-1)).toMatchObject({ text: 'Deleted' });
    expect(result.rows[1]!.at(-1)).toMatchObject({ text: 'Not attempted' });
    expect(JSON.stringify(result)).not.toMatch(/ANNOT001|user-12345|zotero-user|: changed/);
  });

  it('distinguishes failed and uncertain outcomes without claiming deletion succeeded', () => {
    const source = review();
    const outcomes: WriteOutcome[] = source.items.map((item, i) => ({ id: item.context.zt.stableID, action: 'delete', status: i ? 'unknown' : 'failed', detail: i ? 'Connection lost' : 'Annotation changed since review; skipped.' }));
    const result = annotationResults(source, outcomes, false);
    expect(result.summary).toBe('1 could not be deleted; 1 needs checking in Zotero.');
    expect(result.rows[0]!.at(-1)).toMatchObject({ text: 'Not deleted', detail: 'Annotation changed since review; skipped.' });
    expect(result.rows[1]!.at(-1)).toMatchObject({ text: 'Check in Zotero' });
    expect(result.notice).toContain('unconfirmed result');
  });
});
