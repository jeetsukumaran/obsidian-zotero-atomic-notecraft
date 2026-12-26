import type AtomicNotecraftPlugin from '../main';
import { errorMessage, type Fields, type NoteLinkContext } from '../types';
import { editableItems, editValue, TagEditorDraft, type RecordEditWrite } from '../workbench/record-editing';
import type { WorkbenchSnapshot } from '../workbench/session';
import type { TaggedItem } from '../workbench/tag-replacement';
import { RecordWriter, type WriteReview } from '../workbench/writes';
import { RecordEditorData } from '../workbench/record-editor-data';
import { loadWithProgress } from './loading-dialog';
import { RecordFieldsDialog } from './record-fields-dialog';
import { TagEditorDialog } from './tag-editor-dialog';
import { reviewOperation, type ReviewCell } from './review-dialog';

export class RecordOperations {
  constructor(private readonly owner: AtomicNotecraftPlugin) {}

  private assertSnapshot(snapshot: WorkbenchSnapshot): void {
    if (snapshot !== this.owner.session.snapshot) throw new Error('The library changed. Reopen the editor from the refreshed workbench.');
    this.owner.session.assertGlobalFilters(snapshot.settings);
  }

  async editFields(targets: NoteLinkContext[], snapshot: WorkbenchSnapshot, label: string): Promise<void> {
    const data = new RecordEditorData(this.owner.writeClient(snapshot.settings.endpoint));
    const loaded = await loadWithProgress(this.owner.app, 'Loading Zotero fields', (signal, progress) => this.owner.session.run(async () => {
      this.assertSnapshot(snapshot);
      return data.open(editableItems(targets), false, signal, progress);
    }));
    if (!loaded) return;
    new RecordFieldsDialog(this.owner.app, loaded.selected, snapshot.catalog.queryFieldsByType ?? {}, label,
      patches => this.review(snapshot, loaded.selected, patches, 'Review Zotero field changes', label)).open();
  }

  async editTags(targets: NoteLinkContext[], snapshot: WorkbenchSnapshot, label: string): Promise<void> {
    const data = new RecordEditorData(this.owner.writeClient(snapshot.settings.endpoint));
    const loaded = await loadWithProgress(this.owner.app, 'Loading Zotero tags', (signal, progress) => this.owner.session.run(async () => {
      this.assertSnapshot(snapshot);
      return data.open(editableItems(targets), true, signal, progress);
    }));
    if (!loaded) return;
    const draft = new TagEditorDraft([...loaded.selected], loaded.selected.map(item => item.zt.stableID), loaded.names);
    new TagEditorDialog(this.owner, draft, label,
      patches => this.review(snapshot, draft.items, patches, 'Review Zotero tag changes', label),
      (name, signal, progress) => this.owner.session.run(async () => {
        this.assertSnapshot(snapshot);
        return data.tagItems(loaded.selected, name, signal, progress);
      })).open();
  }

  private async review(snapshot: WorkbenchSnapshot, allItems: TaggedItem[], patches: Record<string, Fields>, title: string, label: string): Promise<void> {
    const items = allItems.filter(item => Object.hasOwn(patches, item.zt.stableID));
    if (!items.length) return;
    let refresh = false;
    try {
      await this.owner.session.run(async () => {
        this.assertSnapshot(snapshot);
        const writer = new RecordWriter(this.owner.writeClient(snapshot.settings.endpoint));
        const operation: RecordEditWrite = { kind: 'edit-records', patches, fieldsByType: snapshot.catalog.queryFieldsByType ?? {} };
        await reviewOperation<WriteReview<TaggedItem, RecordEditWrite>>(this.owner.app, {
          title, summary: `${items.length} items will change · ${label}`,
          description: 'Review every affected item and field. Only the changes shown here will be applied.',
          confirmLabel: 'Apply changes',
          prepare: async (signal, progress) => {
            const review = await writer.review(items, operation, signal, (done, total) => progress(`Checking items: ${done} of ${total}…`));
            return { value: review, summary: `${items.length} items will change`,
              columns: [{ label: 'Library / item', width: 30 }, { label: 'Field', width: 15 }, { label: 'Before', width: 25 }, { label: 'After', width: 30 }],
              rows: review.items.flatMap(({ context, record }) => Object.entries(patches[context.zt.stableID]!).map(([field, value]): ReviewCell[] => [
                `${record.library?.name || `${context.zt.libraryType} ${context.zt.libraryID}`} / ${record.key}`,
                field, editValue(record.data[field]), editValue(value),
              ])) };
          },
          apply: async (review, signal, progress) => {
            refresh = true; this.owner.session.invalidate();
            const outcomes = await writer.apply(review, undefined, signal, progress);
            const byID = new Map(outcomes.map(outcome => [outcome.id, outcome]));
            const count = (status: string) => outcomes.filter(outcome => outcome.status === status).length;
            return { title: 'Zotero editing results',
              summary: `${count('changed')} changed; ${count('unchanged')} unchanged; ${count('failed')} failed; ${count('unknown')} unconfirmed; ${items.length - outcomes.length} not attempted.`,
              notice: 'Completed changes remain in Zotero. Check unconfirmed results in Zotero before retrying.',
              columns: [{ label: 'Item', width: 40 }, { label: 'Result', width: 60 }],
              rows: review.items.map(({ context, record }): ReviewCell[] => {
                const outcome = byID.get(context.zt.stableID);
                return [record.key, { text: outcome?.detail ?? 'Not attempted', tone: outcome?.status === 'changed' ? 'success' : 'warning' }];
              }) };
          },
        });
      });
    } catch (error) { this.owner.report(title, [errorMessage(error)]); }
    finally {
      if (refresh) try { await this.owner.session.refresh({ preserveView: true }); }
      catch (error) { this.owner.report('Refresh required', [errorMessage(error)]); }
    }
  }
}
