import { scalarText } from '../scalar-text';
import { referenceIdentity } from '../reference-records';
import type { ReferenceContext } from '../types';
import { changedTags, type WriteOutcome, type WriteReview } from '../workbench/writes';
import { itemResults, tagNames } from './annotation-review';
import type { PreparedReview, ReviewCell, ReviewColumn, ReviewResult } from './review-dialog';

const columns: ReviewColumn[] = [{ label: 'Library', width: 18 }, { label: 'Key', width: 18 }, { label: 'Reference', width: 44 }, { label: 'Year', width: 20 }];
function cells(context: ReferenceContext): ReviewCell[] {
  return [scalarText(context.zt.library.name || (context.zt.libraryType === 'user' ? 'My library' : 'Group library')),
    context.reference.citationKey || context.zt.referenceKey,
    { text: scalarText(context.reference.title || 'Untitled reference'), detail: context.reference.authors?.string || context.reference.creators?.string || '' },
    String(context.reference.date?.year || '')];
}

export function referenceReview(review: WriteReview<ReferenceContext>, scope: string): PreparedReview<WriteReview<ReferenceContext>> {
  return { value: review, summary: `${review.items.length} ${review.items.length === 1 ? 'reference' : 'references'} · ${scope}`,
    columns: review.operation.kind === 'delete' ? columns : [...columns.map(column => ({ ...column, width: column.width * 0.75 })), { label: 'Tags', width: 25 }],
    rows: review.items.map(({ context }) => {
      const record = context.raw.reference;
      const row = cells(context);
      if (review.operation.kind !== 'delete') row.push({ before: tagNames(Array.isArray(record.data.tags) ? record.data.tags : []), after: tagNames(changedTags(record, review.operation)) });
      return row;
    }) };
}

export function referenceResults(review: WriteReview<ReferenceContext>, outcomes: WriteOutcome[], stopped: boolean): ReviewResult {
  return itemResults(review, outcomes, stopped, { noun: 'reference', id: referenceIdentity, cells,
    columns: [...columns.map(column => ({ ...column, width: column.width * 0.75 })), { label: 'Result', width: 25 }] });
}
