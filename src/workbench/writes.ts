import { scalarText } from '../scalar-text';
import { recordTagDigest } from '../record-tags';
import { prepareAttachmentRename, type PreparedFileRename } from './attachments';
import { errorMessage, isObject, type AttachmentContext, type CommentContext, type ZoteroSource, type AnnotationContext, type ReferenceContext, type ZoteroRecord } from '../types';
import type { TaggedItem } from './tag-replacement';
import { isReference, referenceIdentity } from '../reference-records';
import { parseRecord } from '../zotero';
import { executeWriteBatches, itemBatches, type WriteBatch } from './write-batches';
import { ZoteroWriteClient, WriteStoppedError, WriteCancelled, responseHeader, type WriteProgress } from './write-client';
import { recordEditPatch, type RecordEditWrite } from './record-editing';
import { sentenceCase } from '../sentence-case';

export type TagOrDeleteWrite = { kind: 'add-tags' | 'remove-tags'; tags: string[] } | { kind: 'delete' };
export type ReferenceTitleWrite = { kind: 'set-title'; title: string } | { kind: 'sentence-case' };
type ReferenceWrite = TagOrDeleteWrite | ReferenceTitleWrite;
export type AttachmentTitleWrite = { kind: 'set-attachment-title'; title: string; renameFile: boolean };
export type ItemWrite = ReferenceWrite | AttachmentTitleWrite | RecordEditWrite;
export interface ReviewedItem<C = AnnotationContext> { context: C; record: ZoteroRecord; url: string; }
export interface WriteReview<C = AnnotationContext, O extends ItemWrite = TagOrDeleteWrite> { server: string; items: ReviewedItem<C>[]; operation: O; }
export interface WriteOutcome { id: string; action: string; status: 'changed' | 'unchanged' | 'failed' | 'unknown'; detail: string; }

function identity(record: ZoteroRecord): string {
  const tags = record.originalTagDigest ?? recordTagDigest(record);
  return JSON.stringify([...['itemType', 'parentItem', 'annotationType', 'annotationText', 'annotationComment', 'annotationPosition', 'annotationSortIndex', 'annotationColor', 'annotationPageLabel', 'dateModified'].map(key => record.data[key] ?? ''), tags]);
}

export function changedTags(record: ZoteroRecord, operation: Exclude<TagOrDeleteWrite, { kind: 'delete' }>): unknown[] {
  const tags = Array.isArray(record.data.tags) ? record.data.tags : [];
  const names = new Set(operation.tags.map(tag => tag.trim()).filter(Boolean));
  if (operation.kind === 'remove-tags') return tags.filter(tag => !isObject(tag) || !names.has(scalarText(tag.tag)));
  const existing = new Set(tags.flatMap(tag => isObject(tag) ? [scalarText(tag.tag)] : []));
  return [...tags, ...[...names].filter(tag => !existing.has(tag)).map(tag => ({ tag }))];
}

/** Uses local API versions exclusively: database versions belong to a different version domain. */
interface WriteSubject<C> {
  id(context: C): string;
  key(context: C): string;
  original(context: C): ZoteroRecord;
  matches(record: ZoteroRecord, context: C): boolean;
  fingerprint(record: ZoteroRecord): string;
  noun: string;
}

interface PreparedItem<C> { item: ReviewedItem<C>; patch?: Record<string, unknown>; rename?: PreparedFileRename; field: string; }

class ItemWriter<C extends { zt: { libraryType: 'user' | 'group'; libraryID: number } }, Allowed extends ItemWrite = TagOrDeleteWrite> {
  constructor(private readonly client: ZoteroWriteClient, private readonly subject: WriteSubject<C>, private readonly fileSource?: ZoteroSource) {}

  async review<O extends Allowed>(contexts: C[], operation: O, signal?: AbortSignal, progress?: (done: number, total: number) => void): Promise<WriteReview<C, O>> {
    return this.client.exclusive(async () => {
      this.client.checkCancelled(signal);
      if ((operation.kind === 'set-title' || operation.kind === 'set-attachment-title') && !operation.title.trim()) throw new Error('Enter a title before updating Zotero.');
      if ((operation.kind === 'set-title' || operation.kind === 'sentence-case') && contexts.some(context => this.subject.original(context).data.itemType === 'note')) {
        throw new Error('Zotero notes have no title field. Edit their note content in Zotero.');
      }
      const root = await this.client.read(`${this.client.origin}/api/`, signal, undefined, true);
      if (root.status !== 200) throw new Error(`Cannot connect to the Zotero local API (HTTP ${root.status}).`);
      const items: ReviewedItem<C>[] = [];
      const targets = [...new Map(contexts.map(context => [this.subject.id(context), context])).values()];
      for (const context of targets) {
        this.client.checkCancelled(signal);
        const { libraryType, libraryID } = context.zt;
        const itemKey = this.subject.key(context);
        if (!/^[A-Z0-9]{8}$/.test(itemKey) || !Number.isSafeInteger(libraryID) || libraryID < 0) throw new Error(`Invalid ${this.subject.noun.toLowerCase()} identity.`);
        const url = `${this.client.origin}/api/${libraryType === 'group' ? 'groups' : 'users'}/${libraryID}/items/${itemKey}`;
        const response = await this.client.read(url, signal);
        if (response.status !== 200) throw new Error(`Cannot review ${itemKey} (HTTP ${response.status}). Refresh the workbench.`);
        const record = parseRecord(JSON.parse(response.text));
        if (record.key !== itemKey || !this.subject.matches(record, context) || this.subject.fingerprint(record) !== this.subject.fingerprint(this.subject.original(context))) {
          throw new Error(`${itemKey} changed or does not match this workbench. Refresh before reviewing the operation again.`);
        }
        if (operation.kind === 'edit-records') recordEditPatch(record, operation, this.subject.id(context));
        items.push({ context, record, url }); progress?.(items.length, targets.length);
      }
      return { server: this.client.server, items, operation: structuredClone(operation) };
    });
  }

  private async prepare(item: ReviewedItem<C>, operation: Allowed, signal?: AbortSignal, progress?: WriteProgress): Promise<PreparedItem<C>> {
    const current = await this.client.read(item.url, signal, progress);
    if (current.status !== 200) throw new Error(`${this.subject.noun} unavailable (HTTP ${current.status}).`);
    const record = parseRecord(JSON.parse(current.text));
    if (record.key !== item.record.key || record.version !== item.record.version || !this.subject.matches(record, item.context) || this.subject.fingerprint(record) !== this.subject.fingerprint(item.record)) {
      throw new Error(`${this.subject.noun} changed since review; skipped.`);
    }
    const patch = operation.kind === 'delete' ? undefined
      : operation.kind === 'set-title' || operation.kind === 'set-attachment-title' ? { title: operation.title }
      : operation.kind === 'sentence-case' ? { title: sentenceCase(scalarText(record.data.title ?? '')) }
      : operation.kind === 'edit-records' ? recordEditPatch(record, operation, this.subject.id(item.context))
      : { tags: changedTags(record, operation) };
    let rename: PreparedFileRename | undefined;
    if (operation.kind === 'set-attachment-title' && operation.renameFile && record.data.linkMode !== 'linked_url') {
      if (!this.fileSource) throw new Error('Attachment file access is unavailable.');
      rename = await prepareAttachmentRename(this.fileSource, { ...record, local: this.subject.original(item.context).local }, operation.title);
      Object.assign(patch!, rename.patch);
    }
    const field = operation.kind === 'edit-records' ? Object.keys(patch!).join(', ') : operation.kind === 'set-attachment-title' ? operation.renameFile && record.data.linkMode !== 'linked_url' ? 'title and file' : 'title'
      : operation.kind === 'set-title' || operation.kind === 'sentence-case' ? 'title' : 'tags';
    return { item, patch, rename, field };
  }

  async apply<O extends Allowed>(review: WriteReview<C, O>, log: (outcome: WriteOutcome) => void = () => {}, signal?: AbortSignal, progress?: WriteProgress): Promise<WriteOutcome[]> {
    if (!review.items.length) throw new Error('No items were captured for this operation.');
    const groups = new Map<string, ReviewedItem<C>[]>();
    for (const item of review.items) {
      const url = item.url.slice(0, item.url.lastIndexOf('/'));
      const group = groups.get(url) ?? []; group.push(item); groups.set(url, group);
    }
    const outcomes = new Map<string, WriteOutcome>();
    const report = (item: ReviewedItem<C>, status: WriteOutcome['status'], detail: string): void => {
      const outcome = { id: this.subject.id(item.context), action: review.operation.kind, status, detail };
      outcomes.set(outcome.id, outcome); log(outcome);
    };
    const batches = [...groups].flatMap(([url, items]) => itemBatches(items).map((items): WriteBatch => {
      let prepared: PreparedItem<C>[] = [];
      return {
        label: `${items[0]!.record.library?.name || 'Zotero library'} · ${items.length} items`,
        prepare: async (signal, progress) => {
          prepared = [];
          progress?.(`Rechecking reviewed items… ${outcomes.size} of ${review.items.length} processed.`);
          // Capture the library version before rechecking deletion targets.
          let libraryVersion: string | undefined;
          if (review.operation.kind === 'delete') {
            const response = await this.client.read(`${url}?limit=1&format=versions`, signal, progress);
            libraryVersion = responseHeader(response, 'Last-Modified-Version');
            if (response.status !== 200 || !libraryVersion || !/^\d+$/.test(libraryVersion)) throw new WriteStoppedError('Cannot verify the Zotero library version before deletion. Refresh and review again.');
          }
          for (const item of items) {
            if (outcomes.has(this.subject.id(item.context))) continue;
            this.client.checkCancelled(signal);
            try {
              const entry = await this.prepare(item, review.operation, signal, progress);
              prepared.push(entry);
              if (entry.patch && Object.entries(entry.patch).every(([key, value]) => JSON.stringify(value) === JSON.stringify(item.record.data[key] ?? (key === 'tags' ? [] : '')))) {
                prepared.pop(); await entry.rename?.commit();
                report(item, 'unchanged', `${entry.field === 'title and file' ? 'Title and filename already match' : entry.field === 'title' ? 'Title already matches' : 'Values already match'}.`);
              }
            } catch (error) {
              if (error instanceof WriteStoppedError) throw error;
              report(item, 'failed', errorMessage(error));
            }
          }
          if (!prepared.length) return;
          const deleting = review.operation.kind === 'delete';
          return {
            url: deleting ? `${url}?itemKey=${prepared.map(entry => entry.item.record.key).join(',')}` : url,
            options: deleting ? { method: 'DELETE', headers: { 'If-Unmodified-Since-Version': libraryVersion! } }
              : { method: 'POST', body: JSON.stringify(prepared.map(({ item, patch }) => ({ key: item.record.key, version: item.record.version, ...patch }))) },
            keys: deleting ? undefined : prepared.map(entry => entry.item.record.key),
            rollback: async () => { for (const entry of prepared) await entry.rename?.rollback(); prepared = []; },
            complete: async (_response, results) => {
              for (const [i, entry] of prepared.entries()) {
                const result = deleting ? { status: 'changed' as const, detail: `${this.subject.noun} permanently deleted.` } : results[i]!;
                let detail = result.status === 'changed' && !deleting ? `${this.subject.noun} ${entry.field} updated.` : result.detail;
                if (result.status === 'unknown') { if (entry.rename) detail += ' Both filenames have been retained. Check the attachment path in Zotero.'; }
                else try { if (result.status === 'failed') await entry.rename?.rollback(); else await entry.rename?.commit(); }
                catch (error) { detail += ` File cleanup: ${errorMessage(error)}`; }
                report(entry.item, result.status, detail);
              }
            },
          };
        },
        failed: async (error, uncertain) => {
          for (const entry of prepared) {
            let detail = errorMessage(error);
            if (!uncertain) try { await entry.rename?.rollback(); } catch (cleanup) { detail += ` File cleanup: ${errorMessage(cleanup)}`; }
            else if (entry.rename) detail += ' Both filenames have been retained. Check the attachment path in Zotero.';
            if (!(error instanceof WriteCancelled)) report(entry.item, uncertain ? 'unknown' : 'failed', detail);
          }
          if (!(error instanceof WriteCancelled) && !prepared.length) {
            const item = items.find(item => !outcomes.has(this.subject.id(item.context)));
            if (item) report(item, 'failed', errorMessage(error));
          }
        },
      };
    }));
    await executeWriteBatches(this.client, review.server, batches, signal, progress);
    return review.items.flatMap(item => { const outcome = outcomes.get(this.subject.id(item.context)); return outcome ? [outcome] : []; });
  }
}


export class AnnotationWriter extends ItemWriter<AnnotationContext> {
  constructor(client: ZoteroWriteClient) {
    super(client, {
      noun: 'Annotation', id: context => context.zt.stableID, key: context => context.zt.itemKey,
      original: context => context.raw.annotation, fingerprint: identity,
      matches: (record, context) => record.data.itemType === 'annotation' && !record.data.deleted && record.data.parentItem === context.zt.attachmentKey,
    });
  }
}

function referenceFingerprint(record: ZoteroRecord): string {
  // Local dates carry an extra sortable prefix; dateModified and all other fields
  // still detect metadata edits while empty API-only fields do not create false changes.
  const canonical = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(canonical);
    if (isObject(value)) return Object.fromEntries(Object.entries(value).filter(([, value]) => value !== '' && value !== null && value !== undefined)
      .sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => [key, canonical(value)]));
    return value;
  };
  const { version, date, tags, collections, relations, deleted, inPublications, ...fields } = record.data;
  const normalizedTags = record.originalTagDigest ?? recordTagDigest(record);
  const normalizedDate = typeof date === 'string' ? date.replace(/^\d{4}-\d{2}-\d{2} /, '') : '';
  const normalizedRelations = isObject(relations) ? Object.fromEntries(Object.entries(relations).map(([predicate, values]) =>
    [predicate, Array.isArray(values) ? [...values].sort() : values])) : {};
  return JSON.stringify(canonical({ ...fields, date: normalizedDate, tags: normalizedTags, deleted: !!deleted, inPublications: !!inPublications,
    collections: Array.isArray(collections) ? [...collections].sort() : [], relations: normalizedRelations }));
}

export class ReferenceWriter extends ItemWriter<ReferenceContext, ReferenceWrite> {
  constructor(client: ZoteroWriteClient) {
    super(client, {
      noun: 'Reference', id: referenceIdentity, key: context => context.zt.referenceKey,
      original: context => context.raw.reference, fingerprint: referenceFingerprint,
      matches: (record, context) => isReference(record) && (!record.library ||
        (record.library.type === context.zt.libraryType && (record.library.id === context.zt.libraryID || (context.zt.libraryType === 'user' && context.zt.libraryID === 0)))),
    });
  }
}

function itemMatches(record: ZoteroRecord, original: ZoteroRecord): boolean {
  return record.data.itemType === original.data.itemType && !record.data.deleted
    && (record.data.parentItem || '') === (original.data.parentItem || '')
    && (!record.library || !original.library || record.library.type === original.library.type
      && (record.library.id === original.library.id || original.library.type === 'user' && original.library.id === 0));
}

export class CommentWriter extends ItemWriter<CommentContext> {
  constructor(client: ZoteroWriteClient) {
    super(client, { noun: 'Child note', id: context => context.zt.stableID, key: context => context.zt.itemKey,
      original: context => context.raw.comment, fingerprint: referenceFingerprint,
      matches: (record, context) => itemMatches(record, context.raw.comment) });
  }
}

export class AttachmentWriter extends ItemWriter<AttachmentContext, TagOrDeleteWrite | AttachmentTitleWrite> {
  constructor(client: ZoteroWriteClient, source: ZoteroSource) {
    super(client, { noun: 'Attachment', id: context => context.zt.stableID, key: context => context.zt.itemKey,
      original: context => context.raw.attachment, fingerprint: referenceFingerprint,
      matches: (record, context) => itemMatches(record, context.raw.attachment) }, source);
  }
}

/** Field and tag editors retain the same item identity, version, and batch checks as specialized edits. */
export class RecordWriter extends ItemWriter<TaggedItem, RecordEditWrite> {
  constructor(client: ZoteroWriteClient) {
    super(client, { noun: 'Item', id: item => item.zt.stableID, key: item => item.record.key,
      original: item => item.record, fingerprint: referenceFingerprint,
      matches: (record, item) => itemMatches(record, item.record) });
  }
}
