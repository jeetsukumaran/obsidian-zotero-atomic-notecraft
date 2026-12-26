import { ButtonComponent } from 'obsidian';
import { RichContentRenderer } from '../rich-content';
import { renderRichContent } from './rich-content';
import type { ReviewCell, ReviewTable } from './review-dialog';

/** Preview and result tables share cell rendering, pagination, and renderer disposal. */
export class ReviewTableView {
  private readonly contentRenderer = new RichContentRenderer();
  private table?: ReviewTable;
  private page = 0;
  private label = 'Change preview';
  private readonly pageSize: number;
  constructor(private readonly preview: HTMLElement, private readonly pagination: HTMLElement,
    private readonly options: { renderMarkdown?: boolean; pageSize?: number; noun?: string; rowClass?(cells: ReviewCell[]): string } = {}) {
    this.pageSize = options.pageSize ?? 50;
  }
  show(table: ReviewTable, label = 'Change preview'): void {
    this.table = table; this.label = label; this.page = 0; this.renderPage();
  }
  dispose(): void { this.contentRenderer.clear(); }

  private renderPage(): void {
    if (!this.table) return;
    const { columns, rows } = this.table;
    this.contentRenderer.clear();
    this.preview.empty(); this.preview.scrollTop = 0; this.pagination.empty();
    const table = this.preview.createEl('table', { cls: 'zan-review-table', attr: { 'aria-label': this.label } });
    const head = table.createEl('thead').createEl('tr');
    for (const column of columns) {
      const cell = head.createEl('th', { text: column.label, attr: { scope: 'col' } }); cell.style.width = `${column.width}%`;
    }
    const body = table.createEl('tbody');
    const start = this.page * this.pageSize;
    for (const cells of rows.slice(start, start + this.pageSize)) {
      const row = body.createEl('tr');
      if (this.options.rowClass) row.className = this.options.rowClass(cells);
      for (const value of cells) {
        const cell = row.createEl('td');
        if (typeof value === 'string') cell.setText(value || '—');
        else if ('before' in value) {
          for (const [label, text] of [['Before', value.before], ['After', value.after]]) {
            const block = cell.createDiv({ cls: 'zan-review-change' });
            block.createSpan({ cls: 'zan-review-cell-label', text: label }); block.createSpan({ text: text || '—' });
          }
        } else {
          const markdown = value.markdown === true && this.options.renderMarkdown !== false;
          renderRichContent(cell.createDiv({ cls: `zan-review-cell-title${value.tone ? ` is-${value.tone}` : ''}` }), value.text, this.contentRenderer, markdown);
          if (value.detail) {
            const detail = cell.createDiv({ cls: 'zan-review-cell-detail' });
            if (value.detailLabel) detail.createDiv({ cls: 'zan-review-cell-label', text: `${value.detailLabel}:` });
            renderRichContent(detail.createDiv(), value.detail, this.contentRenderer, markdown);
          }
        }
      }
    }
    this.pagination.createSpan({ text: rows.length ? `${start + 1}–${Math.min(start + this.pageSize, rows.length)} of ${rows.length}${this.options.noun ? ` ${this.options.noun}` : ''}` : 'No items', attr: { role: 'status' } });
    if (rows.length > this.pageSize) {
      this.pagination.createSpan({ cls: 'zan-review-page-hint', text: 'All items are included.' });
      new ButtonComponent(this.pagination).setButtonText('Previous').setDisabled(this.page === 0).onClick(() => { this.page--; this.renderPage(); });
      new ButtonComponent(this.pagination).setButtonText('Next').setDisabled(start + this.pageSize >= rows.length).onClick(() => { this.page++; this.renderPage(); });
    }
  }
}
