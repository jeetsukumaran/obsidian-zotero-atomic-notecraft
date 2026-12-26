import { ButtonComponent, Modal, type App } from 'obsidian';
import { errorMessage } from '../types';
import { ReviewTableView } from './review-table';

export type ReviewCell = string | { text: string; detail?: string; detailLabel?: string; markdown?: boolean; tone?: 'success' | 'warning' | 'error' } | { before: string; after: string };
export interface ReviewColumn { label: string; width: number; }
export interface ReviewTable { summary: string; columns: ReviewColumn[]; rows: ReviewCell[][]; }
export interface PreparedReview<T> extends ReviewTable { value: T; }
export interface ReviewResult extends ReviewTable { title: string; notice?: string; }
export interface ReviewOperation<T> {
  renderMarkdown?: boolean;
  title: string; summary: string; description: string; confirmLabel: string; destructive?: boolean;
  canApply?(value: T): boolean;
  renderPrepared?(container: HTMLElement, value: T, changed: () => void): void;
  prepare(signal: AbortSignal, progress: (message: string) => void): Promise<PreparedReview<T>>;
  apply(value: T, signal: AbortSignal, progress: (message: string) => void): Promise<ReviewResult>;
}

/** Entity-neutral review, confirmation and results. Only prepare can be retried. */
class ReviewDialog<T> extends Modal {
  private tableView!: ReviewTableView;
  private controller = new AbortController();
  private phase: 'loading' | 'ready' | 'applying' | 'result' | 'error' = 'loading';
  private closed = false;
  private pending?: Promise<void>;
  private prepared?: PreparedReview<T>;
  private summary!: HTMLElement;
  private description!: HTMLElement;
  private status!: HTMLElement;
  private preview!: HTMLElement;
  private pagination!: HTMLElement;
  private actions!: HTMLElement;
  private options!: HTMLElement;

  constructor(app: App, private readonly operation: ReviewOperation<T>, private readonly finish: () => void, private readonly result?: ReviewResult) { super(app); }

  override onOpen(): void {
    this.modalEl.addClass('zan-modal', 'zan-review-modal');
    this.titleEl.setText(this.operation.title);
    this.summary = this.contentEl.createEl('p', { cls: 'zan-review-summary', text: this.operation.summary });
    this.description = this.contentEl.createEl('p', { cls: this.operation.destructive ? 'zan-review-description is-destructive' : 'zan-review-description', text: this.operation.description });
    this.status = this.contentEl.createDiv({ cls: 'zan-operation-status', attr: { role: 'status', 'aria-live': 'polite' } });
    this.options = this.contentEl.createDiv({ cls: 'zan-review-options' });
    this.preview = this.contentEl.createDiv({ cls: 'zan-review-preview', attr: { tabindex: '0', role: 'region', 'aria-label': 'Items to review' } });
    this.pagination = this.contentEl.createDiv({ cls: 'zan-review-pagination' });
    this.tableView = new ReviewTableView(this.preview, this.pagination, { renderMarkdown: this.operation.renderMarkdown });
    this.actions = this.contentEl.createDiv({ cls: 'zan-dialog-actions' });
    if (this.result) {
      this.phase = 'result'; this.titleEl.setText(this.result.title); this.description.setText(this.result.notice ?? '');
      this.showTable(this.result); this.renderActions();
    } else this.load();
  }

  private progress = (message: string): void => { if (!this.closed) this.status.setText(message); };

  private load(): void {
    this.phase = 'loading'; this.prepared = undefined;
    this.options.empty();
    this.status.removeClass('zan-error'); this.progress('Reading current items…');
    this.renderActions();
    this.pending = this.operation.prepare(this.controller.signal, this.progress).then(prepared => {
      if (this.closed) return;
      this.prepared = prepared; this.phase = 'ready'; this.progress('');
      this.operation.renderPrepared?.(this.options, prepared.value, () => this.renderActions());
      this.showTable(prepared); this.renderActions();
    }).catch(error => {
      if (this.closed) return;
      this.phase = 'error'; this.status.addClass('zan-error'); this.progress(errorMessage(error)); this.renderActions();
    });
  }

  private confirm(): void {
    if (this.phase !== 'ready' || !this.prepared?.rows.length || this.closed || this.operation.canApply?.(this.prepared.value) === false) return;
    const value = this.prepared.value;
    this.phase = 'applying'; this.progress('Applying changes…'); this.renderActions();
    this.options.empty();
    this.pending = this.operation.apply(value, this.controller.signal, this.progress).then(result => {
      if (this.closed) return;
      this.phase = 'result'; this.titleEl.setText(result.title);
      this.description.setText(result.notice ?? ''); this.description.removeClass('is-destructive');
      this.progress(''); this.showTable(result); this.renderActions();
    }).catch(error => {
      if (this.closed) return;
      // Never offer a second write after an uncertain application failure.
      this.phase = 'result'; this.titleEl.setText('Operation stopped');
      this.status.addClass('zan-error'); this.progress(errorMessage(error)); this.renderActions();
    }).finally(() => this.finish());
  }

  private renderActions(): void {
    this.actions.empty();
    const complete = this.phase === 'result';
    const cancel = new ButtonComponent(this.actions).setButtonText(complete ? 'Close' : this.phase === 'applying' ? 'Stop' : 'Cancel').onClick(() => {
      if (this.phase === 'applying') {
        this.controller.abort(); cancel.setDisabled(true); this.progress('Stopping after the current request…');
      } else this.close();
    });
    if (this.phase === 'error') new ButtonComponent(this.actions).setButtonText('Retry').onClick(() => this.load());
    if (!complete) {
      const confirm = new ButtonComponent(this.actions).setButtonText(this.operation.confirmLabel).setDisabled(this.phase !== 'ready' || !this.prepared?.rows.length || this.operation.canApply?.(this.prepared.value) === false).onClick(() => this.confirm());
      if (this.operation.destructive) confirm.setDestructive(); else confirm.setCta();
    }
    cancel.buttonEl.focus();
  }

  private showTable(table: ReviewTable): void {
    this.summary.setText(table.summary); this.tableView.show(table, this.phase === 'result' ? 'Operation results' : 'Change preview');
  }

  override onClose(): void {
    this.closed = true; this.controller.abort();
    this.tableView.dispose();
    // Keep the caller's operation lock until the pending request settles; late responses cannot reopen the dialog.
    void (this.pending ?? Promise.resolve()).finally(() => this.finish());
  }
}

export function reviewOperation<T>(app: App, operation: ReviewOperation<T>): Promise<void> {
  return new Promise(resolve => { new ReviewDialog(app, operation, resolve).open(); });
}

export function showReviewResult(app: App, result: ReviewResult): void {
  new ReviewDialog(app, { title: result.title, summary: result.summary, description: '', confirmLabel: '',
    prepare: async () => { throw new Error('Results cannot be prepared again.'); },
    apply: async () => { throw new Error('Results cannot be applied again.'); } }, () => {}, result).open();
}
