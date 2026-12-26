import { renderTagText } from './tag-text';
import { ButtonComponent, DropdownComponent, Menu, Modal, TextComponent, prepareFuzzySearch } from 'obsidian';
import type AtomicNotecraftPlugin from '../main';
import type { Fields } from '../types';
import type { TaggedItem } from '../workbench/tag-replacement';
import { loadWithProgress } from './loading-dialog';
import type { TagEditorDraft, TagEditScope } from '../workbench/record-editing';

const PAGE_SIZE = 100;
interface TagColumn {
  kind: 'existing' | 'assigned'; query: string; sort: 'alphabetical' | 'match'; descending: boolean; page: number;
  list: HTMLElement; pagination: HTMLElement;
}

export class TagEditorDialog extends Modal {
  private readonly columns: TagColumn[] = [];
  private status!: HTMLElement;
  private review!: ButtonComponent;
  private hideAssigned: boolean;
  constructor(private readonly owner: AtomicNotecraftPlugin, private readonly draft: TagEditorDraft, private readonly label: string,
    private readonly submit: (patches: Record<string, Fields>) => Promise<void>,
    private readonly loadTag: (name: string, signal: AbortSignal, progress: (message: string) => void) => Promise<TaggedItem[]>) {
    super(owner.app); this.hideAssigned = owner.settings.tagEditorHideAssigned;
  }

  override onOpen(): void {
    this.modalEl.addClass('zan-modal', 'zan-tag-editor-modal'); this.setTitle('Edit Zotero tags');
    this.contentEl.createEl('p', { text: `${this.draft.selectionCount} selected ${this.draft.selectionCount === 1 ? 'item' : 'items'} · ${this.label}` });
    const libraries = [...new Set(this.draft.items.map(item => item.record.library?.name || `${item.zt.libraryType} ${item.zt.libraryID}`))];
    this.contentEl.createEl('p', { text: `Libraries: ${libraries.join(', ')}. Assign/unassign changes selected items. Rename/delete offers selected items or all live items in these libraries. Changes are staged until reviewed and applied.` });
    const create = this.contentEl.createDiv({ cls: 'zan-tag-editor-create' });
    const input = new TextComponent(create).setPlaceholder('New tag name'); input.inputEl.setAttribute('aria-label', 'New tag name');
    const assign = () => { if (!input.getValue().trim()) return; this.draft.assign(input.getValue()); input.setValue(''); this.render(); };
    new ButtonComponent(create).setButtonText('Create and assign').onClick(assign);
    input.inputEl.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); assign(); } });
    const toggle = this.contentEl.createEl('label', { cls: 'zan-tag-toggle' });
    const checkbox = toggle.createEl('input', { type: 'checkbox', attr: { 'aria-label': 'Hide fully assigned tags' } });
    checkbox.checked = this.hideAssigned; toggle.createSpan({ text: 'Hide fully assigned tags in Existing' });
    checkbox.addEventListener('change', () => {
      this.hideAssigned = checkbox.checked; this.owner.settings.tagEditorHideAssigned = checkbox.checked;
      void this.owner.saveSettings().catch(error => this.owner.report('Save tag editor preference', [String(error)]));
      this.columns.forEach(column => { column.page = 0; }); this.render();
    });
    const columns = this.contentEl.createDiv({ cls: 'zan-tag-editor-columns' });
    for (const [kind, title] of [['existing', 'Existing'], ['assigned', 'Assigned']] as const) {
      const container = columns.createEl('section', { cls: 'zan-tag-editor-column', attr: { 'aria-label': `${title} tags` } });
      container.createEl('h3', { text: title });
      const filter = new TextComponent(container).setPlaceholder(`Filter ${kind} tags`); filter.inputEl.setAttribute('aria-label', `Filter ${kind} tags`);
      const sorting = container.createDiv({ cls: 'zan-tag-editor-sort' });
      const order = new DropdownComponent(sorting).addOptions({ alphabetical: 'Alphabetical', match: 'Match quality' });
      order.selectEl.setAttribute('aria-label', `Sort ${kind} tags`);
      const direction = new ButtonComponent(sorting).setButtonText('↑').setTooltip('Ascending');
      direction.buttonEl.setAttribute('aria-label', `${title} sort direction`);
      const list = container.createDiv({ cls: 'zan-tag-editor-list', attr: { role: 'list', 'aria-label': `${title} tag list` } });
      const pagination = container.createDiv({ cls: 'zan-tag-editor-pagination' });
      const column: TagColumn = { kind, query: '', sort: 'alphabetical', descending: false, page: 0, list, pagination }; this.columns.push(column);
      filter.onChange(query => { column.query = query; column.page = 0; this.renderColumn(column); });
      order.onChange(value => { column.sort = value as TagColumn['sort']; column.page = 0; this.renderColumn(column); });
      direction.onClick(() => {
        column.descending = !column.descending; column.page = 0;
        direction.setButtonText(column.descending ? '↓' : '↑').setTooltip(column.descending ? 'Descending' : 'Ascending'); this.renderColumn(column);
      });
    }
    this.contentEl.createEl('p', { text: 'Double-click a tag to assign or unassign it. Enter does the same. Right-click for assignment, rename, or delete. Counts show assignments among selected items; partially assigned tags can be assigned to all.' });
    this.status = this.contentEl.createDiv({ cls: 'zan-workbench-status', attr: { role: 'status', 'aria-live': 'polite' } });
    const actions = this.contentEl.createDiv({ cls: 'zan-dialog-actions' });
    new ButtonComponent(actions).setButtonText('Cancel').onClick(() => this.close());
    new ButtonComponent(actions).setButtonText('Reset changes').onClick(() => { this.draft.reset(); this.render(); });
    this.review = new ButtonComponent(actions).setButtonText('Review changes').setCta().onClick(() => {
      const patches = this.draft.patches(); if (!Object.keys(patches).length) return;
      this.close(); void this.submit(patches);
    });
    this.render();
  }

  private render(): void {
    this.columns.forEach(column => this.renderColumn(column));
    const count = Object.keys(this.draft.patches()).length;
    this.status.setText(`${count} ${count === 1 ? 'item' : 'items'} with staged changes`); this.review.setDisabled(count === 0);
  }

  private renderColumn(column: TagColumn): void {
    const query = column.query.trim(), match = prepareFuzzySearch(query);
    const assigned = this.draft.assignmentCounts();
    const names = this.draft.names().flatMap(name => {
      const count = assigned.get(name) ?? 0, result = query ? match(name) : null;
      if (query && !result || column.kind === 'assigned' && !count
        || column.kind === 'existing' && this.hideAssigned && count === this.draft.selectionCount) return [];
      return [{ name, count, score: result?.score ?? 0 }];
    }).sort((a, b) => (column.descending ? -1 : 1) * ((column.sort === 'match' ? b.score - a.score : 0) || a.name.localeCompare(b.name)));
    column.page = Math.min(column.page, Math.max(0, Math.ceil(names.length / PAGE_SIZE) - 1));
    column.list.empty(); column.pagination.empty();
    if (!names.length) column.list.createEl('p', { text: 'No matching tags.' });
    const start = column.page * PAGE_SIZE;
    for (const { name, count } of names.slice(start, start + PAGE_SIZE)) {
      const full = count === this.draft.selectionCount;
      const row = column.list.createDiv({ cls: 'zan-tag-editor-row', attr: { role: 'listitem' } });
      row.toggleClass('is-assigned', column.kind === 'existing' && full);
      row.toggleClass('is-partial', count > 0 && !full);
      const button = row.createEl('button', { text: name, attr: { 'aria-label': name, 'aria-disabled': String(column.kind === 'existing' && full) } });
      renderTagText(button, name);
      row.createSpan({ text: `${count}/${this.draft.selectionCount}`, cls: 'zan-tag-editor-count' });
      const activate = () => {
        if (column.kind === 'existing' && full) return;
        if (column.kind === 'existing') this.draft.assign(name); else this.draft.unassign(name);
        this.render();
      };
      button.addEventListener('dblclick', activate);
      button.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); activate(); } });
      row.addEventListener('contextmenu', event => {
        event.preventDefault();
        const menu = new Menu();
        menu.addItem(item => item.setTitle(column.kind === 'existing' ? 'Assign to selected items' : 'Unassign from selected items')
          .setDisabled(column.kind === 'existing' && full).onClick(activate));
        if (column.kind === 'assigned' && !full) menu.addItem(item => item.setTitle('Assign to all selected items').onClick(() => { this.draft.assign(name); this.render(); }));
        menu.addSeparator();
        menu.addItem(item => item.setTitle('Rename tag…').onClick(() => this.editTag(name, 'rename')));
        menu.addItem(item => item.setTitle('Delete tag…').onClick(() => this.editTag(name, 'delete')));
        menu.showAtMouseEvent(event);
      });
    }
    column.pagination.createSpan({ text: names.length ? `${start + 1}–${Math.min(start + PAGE_SIZE, names.length)} of ${names.length}` : '0 tags' });
    if (names.length > PAGE_SIZE) {
      new ButtonComponent(column.pagination).setButtonText('Previous').setDisabled(!column.page).onClick(() => { column.page--; this.renderColumn(column); });
      new ButtonComponent(column.pagination).setButtonText('Next').setDisabled(start + PAGE_SIZE >= names.length).onClick(() => { column.page++; this.renderColumn(column); });
    }
  }

  private async editTag(name: string, action: 'rename' | 'delete'): Promise<void> {
    const items = await loadWithProgress(this.app, 'Loading tag scope', (signal, progress) => this.loadTag(name, signal, progress));
    if (!items || !this.contentEl.isConnected) return;
    this.draft.include(items);
    const modal = new Modal(this.app); modal.modalEl.addClass('zan-tag-scope-modal');
    modal.setTitle(action === 'rename' ? 'Rename Zotero tag' : 'Delete Zotero tag');
    modal.contentEl.createEl('p', { text: `Tag: ${name}` });
    modal.contentEl.createEl('p', { text: 'Choose the affected items. This stages the change; Review changes shows the final result before writing to Zotero.' });
    if (action === 'rename') modal.contentEl.createEl('p', { text: 'An existing destination tag is merged. Tag colors and saved searches are unchanged.' });
    let replacement = name;
    const buttons: { button: ButtonComponent; count: number }[] = [];
    if (action === 'rename') {
      const input = new TextComponent(modal.contentEl).setValue(name).onChange(value => {
        replacement = value;
        for (const { button, count } of buttons) button.setDisabled(!count || !value.trim() || value.trim().normalize() === name);
      });
      input.inputEl.setAttribute('aria-label', 'Tag name');
    }
    const actions = modal.contentEl.createDiv({ cls: 'zan-dialog-actions' });
    new ButtonComponent(actions).setButtonText('Cancel').onClick(() => modal.close());
    for (const scope of ['all', 'selected'] as TagEditScope[]) {
      const count = this.draft.affectedCount(name, scope);
      const button = new ButtonComponent(actions).setButtonText(scope === 'all' ? `Apply across all (${count})` : `Apply to ${count} selected`)
        .setDisabled(!count || action === 'rename').onClick(() => {
          if (action === 'rename') this.draft.rename(name, replacement, scope); else this.draft.delete(name, scope);
          modal.close(); this.render();
        });
      buttons.push({ button, count });
    }
    modal.open();
  }
}
