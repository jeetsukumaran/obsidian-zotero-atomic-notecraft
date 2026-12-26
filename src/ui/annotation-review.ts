import { scalarText } from '../scalar-text';
import { isObject, type AnnotationContext } from '../types';
import { changedTags, type WriteOutcome, type WriteReview } from '../workbench/writes';
import type { PreparedReview, ReviewCell, ReviewColumn, ReviewResult } from './review-dialog';

const columns: ReviewColumn[] = [
  { label: 'Library', width: 15 }, { label: 'Reference', width: 27 },
  { label: 'Annotation', width: 50 }, { label: 'Page', width: 8 },
];
const withChange = (label: string): ReviewColumn[] => [
  { label: 'Library', width: 12 }, { label: 'Reference', width: 23 },
  { label: 'Annotation', width: 33 }, { label: 'Page', width: 7 }, { label, width: 25 },
];
const annotations = (count: number): string => `${count} ${count === 1 ? 'annotation' : 'annotations'}`;
export const tagNames = (tags: unknown[]): string => tags.flatMap(tag => isObject(tag) && typeof tag.tag === 'string' ? [tag.tag] : []).join(', ') || 'No tags';

function annotationCells(context: AnnotationContext): ReviewCell[] {
  const library = context.raw.annotation.library;
  const citationKey = String(context.reference.citationKey || '');
  const reference = scalarText(context.reference.title || context.attachment.title || citationKey || 'Untitled reference');
  const highlight = context.annotation.highlight;
  const comment = context.annotation.comment;
  const kind = context.raw.annotation.data.annotationType;
  return [
    library?.name || (context.zt.libraryType === 'user' ? 'My library' : 'Group library'),
    { text: reference, ...(citationKey && citationKey !== reference ? { detail: citationKey } : {}) },
    { markdown: true, text: highlight || comment || (kind === 'image' ? 'Image annotation' : kind === 'ink' ? 'Ink annotation' : context.annotation.heading || 'Annotation'),
      ...(highlight && comment ? { detailLabel: 'Comment', detail: comment } : {}) },
    scalarText(context.raw.annotation.data.annotationPageLabel ?? context.annotation.page ?? ''),
  ];
}

export function annotationReview(review: WriteReview, scope: string): PreparedReview<WriteReview> {
  const operation = review.operation;
  return {
    value: review, summary: `${annotations(review.items.length)} · ${scope}`,
    columns: operation.kind === 'delete' ? columns : withChange('Tags'),
    rows: review.items.map(({ context }) => {
      const record = context.raw.annotation;
      const cells = annotationCells(context);
      if (operation.kind !== 'delete') cells.push({ before: tagNames(Array.isArray(record.data.tags) ? record.data.tags : []), after: tagNames(changedTags(record, operation)) });
      return cells;
    }),
  };
}

export function annotationResults(review: WriteReview, outcomes: WriteOutcome[], stopped: boolean): ReviewResult {
  return itemResults(review, outcomes, stopped, { noun: 'annotation', id: context => context.zt.stableID, cells: annotationCells, columns: withChange('Result') });
}

export function itemResults<C>(review: WriteReview<C>, outcomes: WriteOutcome[], stopped: boolean, subject: { noun: string; id: (context: C) => string; cells: (context: C) => ReviewCell[]; columns: ReviewColumn[] }): ReviewResult {
  const countLabel = (count: number): string => `${count} ${subject.noun}${count === 1 ? '' : 's'}`;
  const deleting = review.operation.kind === 'delete';
  const byID = new Map(outcomes.map(outcome => [outcome.id, outcome]));
  const totals = { changed: 0, unchanged: 0, failed: 0, unknown: 0, unattempted: 0 };
  const rows = review.items.map(({ context }) => {
    const outcome = byID.get(subject.id(context));
    const state = outcome?.status ?? 'unattempted'; totals[state]++;
    let result: ReviewCell;
    switch (state) {
      case 'changed': result = { text: deleting ? 'Deleted' : 'Tags updated', tone: 'success' }; break;
      case 'unchanged': result = { text: 'Already up to date' }; break;
      case 'failed': result = { text: deleting ? 'Not deleted' : 'Not updated', detail: outcome!.detail, tone: 'error' }; break;
      case 'unknown': result = { text: 'Check in Zotero', detail: `${outcome!.detail} Check this ${subject.noun} before trying again.`, tone: 'warning' }; break;
      case 'unattempted': result = { text: 'Not attempted', detail: `The operation stopped before reaching this ${subject.noun}.` }; break;
    }
    return [...subject.cells(context), result];
  });
  const summary: string[] = [];
  if (totals.changed) summary.push(`${countLabel(totals.changed)} ${deleting ? 'deleted' : 'updated'}`);
  if (totals.unchanged) summary.push(`${totals.unchanged} already up to date`);
  if (totals.failed) summary.push(`${totals.failed} could not be ${deleting ? 'deleted' : 'updated'}`);
  if (totals.unknown) summary.push(`${totals.unknown} ${totals.unknown === 1 ? 'needs' : 'need'} checking in Zotero`);
  if (totals.unattempted) summary.push(`${totals.unattempted} not attempted`);
  return {
    title: deleting ? 'Deletion results' : 'Tag update results',
    summary: `${stopped ? 'Stopped. ' : ''}${summary.join('; ') || `No ${subject.noun}s were changed`}.`,
    columns: subject.columns, rows,
    ...(totals.unknown ? { notice: 'The operation stopped after an unconfirmed result. No requests were repeated automatically.' } : {}),
  };
}
