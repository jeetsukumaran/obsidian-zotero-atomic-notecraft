import { scalarText } from '../scalar-text';
import { ReviewTableView } from './review-table';
import { ButtonComponent, DropdownComponent, Modal, TextComponent } from 'obsidian';
import type AtomicNotecraftPlugin from '../main';
import { errorMessage, libraryKey } from '../types';
import { tagReplacementInput, type TagReplacementInput, type TagReplacementPreview } from '../workbench/tag-replacement';
import type { LibraryTagReview } from '../workbench/library-tags';
import type { TagIdentity } from '../workbench/tags';
import { runWorkerTask } from '../workbench/worker-task';
import workerSource from '../workbench/tag-replacement-worker.ts?worker';
import { renderTagColors, tagColorsReady, type TagOperations } from './library-tag-operations';
import { showReviewResult } from './review-dialog';

interface TagSelection { tags?: TagIdentity[]; names?: readonly string[]; libraries?: readonly string[]; literal?: boolean; }

export class TagReplacementDialog extends Modal {
  private input: TagReplacementInput;
  private tags: TagIdentity[] = [];
  private review?: LibraryTagReview;
  private readonly writer;
  private controller = new AbortController();
  private applying = false;
  private loading = false;
  private colors!: HTMLElement;
  private details!: HTMLElement;
  private fields!: HTMLElement;
  private cancel!: ButtonComponent;
  private readonly endpoint: string;
  private names: string[] = [];
  private rows: TagReplacementPreview[] = [];
  private view = 'matched';
  private tableView!: ReviewTableView;
  private generation = 0;
  private closed = false;
  private debounce?: number;
  private summary!: HTMLElement;
  private status!: HTMLElement;
  private preview!: HTMLElement;
  private pagination!: HTMLElement;
  private scopeLabel!: HTMLElement;
  private submit!: ButtonComponent;
  private reload!: ButtonComponent;

  constructor(private readonly owner: AtomicNotecraftPlugin, private readonly operations: TagOperations,
    private readonly tagSelection: TagSelection) {
    super(owner.app);
    const names = tagSelection.tags ? [...new Set(tagSelection.tags.map(tag => tag.name))] : tagSelection.names;
    this.input = names === undefined ? { pattern: '', replacement: '', flags: 'g' }
      : names.length === 1 ? tagReplacementInput(names[0]!) : { pattern: '^(.*)$', replacement: '$1', flags: '' };
    this.writer = operations.writer(); this.endpoint = owner.settings.endpoint;
  }

  override onOpen(): void {
    this.modalEl.addClass('zan-modal', 'zan-review-modal', 'zan-tag-replacement-modal');
    this.titleEl.setText(this.tagSelection.tags || this.tagSelection.names ? 'Rename selected Zotero tags' : 'Find and replace Zotero tags');
    this.scopeLabel = this.contentEl.createEl('p', { cls: 'zan-tag-replacement-scope' });
    const fields = this.fields = this.contentEl.createDiv({ cls: 'zan-tag-replacement-fields' });
    const controls: TextComponent[] = [];
    if (this.tagSelection.literal) {
      const field = fields.createEl('label'); field.createSpan({ text: 'New name' });
      const input = new TextComponent(field).setValue(this.tagSelection.tags![0]!.name).onChange(value => {
        this.input.replacement = value.replace(/\$/g, '$$$$'); this.schedulePreview();
      });
      input.inputEl.setAttribute('aria-label', 'New name'); controls.push(input);
    } else for (const [key, label, placeholder] of [['pattern', 'Find', '^Topic/(.*)$'], ['replacement', 'Replace', 'Subject/$1'], ['flags', 'Regex flags', '']] as const) {
      const field = fields.createEl('label'); field.createSpan({ text: label });
      const input = new TextComponent(field).setPlaceholder(placeholder).setValue(this.input[key]).onChange(value => {
        this.input[key] = value; this.schedulePreview();
      });
      input.inputEl.setAttribute('aria-label', label); input.inputEl.spellcheck = false; controls.push(input);
    }
    const help = this.contentEl.createEl('details', { cls: 'zan-tag-replacement-help' });
    help.hidden = this.tagSelection.literal === true;
    help.createEl('summary', { text: 'Regex and replacement help' });
    help.createEl('p', { text: 'JavaScript regex without / delimiters. Replacements support $1, $2, $<name>, $& and $$ for a literal $. Flags: g (all matches), i (ignore case), m, s, u, v, y, d. Empty Find matches no tags and makes no changes. Matched tags can remain unchanged when the replacement produces the same name.' });
    help.createEl('p', { text: 'New names are trimmed and Unicode-normalized. Empty names are invalid. Tags that become identical are merged on each item; manual status takes precedence. Colors are preserved when the local API supports them. Conflicting colors require a choice in this preview. Saved searches and generated Obsidian notes keep their current text.' });
    this.summary = this.contentEl.createEl('p', { cls: 'zan-review-summary', attr: { role: 'status', 'aria-live': 'polite' } });
    const filter = this.contentEl.createEl('label', { cls: 'zan-tag-replacement-filter' });
    filter.createSpan({ text: 'Show' });
    new DropdownComponent(filter).addOptions({ matched: 'Matched tags', changed: 'Changed tags', unmatched: 'Unmatched tags',
      unchanged: 'Unchanged tags', all: 'All tags' }).setValue(this.view).onChange(value => {
      this.view = value; this.renderRows();
    }).selectEl.setAttribute('aria-label', 'Show tags');
    this.status = this.contentEl.createDiv({ cls: 'zan-operation-status', attr: { role: 'status', 'aria-live': 'polite' } });
    this.colors = this.contentEl.createDiv({ cls: 'zan-review-options' });
    this.preview = this.contentEl.createDiv({ cls: 'zan-review-preview', attr: { tabindex: '0', 'aria-label': 'Tag replacement preview', role: 'region' } });
    this.pagination = this.contentEl.createDiv({ cls: 'zan-review-pagination' });
    this.tableView = new ReviewTableView(this.preview, this.pagination, { pageSize: 100, noun: 'tags', rowClass: cells => cells[0] !== cells[1] ? 'is-changed' : '' });
    this.details = this.contentEl.createEl('details', { cls: 'zan-tag-replacement-records' });
    const actions = this.contentEl.createDiv({ cls: 'zan-dialog-actions' });
    this.cancel = new ButtonComponent(actions).setButtonText('Cancel').onClick(() => {
      if (this.applying) { this.controller.abort(); this.cancel.setDisabled(true); this.status.setText('Stopping after the current request…'); } else this.close();
    });
    this.reload = new ButtonComponent(actions).setButtonText('Refresh tags').onClick(() => { void this.load(); });
    this.submit = new ButtonComponent(actions).setButtonText('Apply').setCta().setDisabled(true).onClick(() => { void this.apply(); });
    void this.load();
    const focus = controls[this.tagSelection.literal ? 0 : this.input.pattern ? 1 : 0]!; focus.inputEl.focus(); focus.inputEl.select();
  }

  private async load(): Promise<void> {
    this.loading = true; this.cancelPreview(); this.tags = []; this.rows = []; this.renderRows();
    this.submit.setDisabled(true); this.reload.setDisabled(true); this.summary.setText('');
    this.status.removeClass('zan-error'); this.status.setText('Loading Zotero tags…');
    const generation = this.generation;
    try {
      if (this.owner.session.needsRefresh || !this.owner.session.snapshot && !this.owner.libraries.length && this.owner.settings.connectionMethod === 'database') await this.owner.session.refresh();
      if (this.closed || generation !== this.generation) return;
      if (this.tagSelection.tags) this.tags = this.tagSelection.tags;
      else {
        const snapshot = this.owner.session.snapshot;
        const libraries = new Map([...(snapshot?.catalog.items ?? []).flatMap(record => record.library ? [record.library] : []),
          ...snapshot?.catalog.tagLibraries?.map(entry => entry.library) ?? []].map(library => [libraryKey(library, ''), library]));
        if (!libraries.size && this.owner.settings.connectionMethod === 'database') {
          for (const choice of this.owner.libraries) {
            if (this.owner.settings.databaseLibrary !== 'all' && this.owner.settings.databaseLibrary !== choice.value) continue;
            const library = { type: choice.value === 'user' ? 'user' as const : 'group' as const, id: choice.value === 'user' ? 0 : Number(choice.value.slice(6)), name: choice.name };
            libraries.set(libraryKey(library, ''), library);
          }
        }
        if (!libraries.size) {
          const library = { type: this.owner.settings.libraryType, id: Number(this.owner.settings.libraryID),
            name: this.owner.settings.libraryType === 'user' ? 'My library' : `Group ${this.owner.settings.libraryID}` };
          libraries.set(libraryKey(library, ''), library);
        }
        this.tags = await this.writer.tags([...libraries.values()].filter(library => !this.tagSelection.libraries || this.tagSelection.libraries.includes(libraryKey(library, ''))), this.controller.signal);
        if (this.tagSelection.names) this.tags = this.tags.filter(tag => this.tagSelection.names!.includes(tag.name));
      }
      if (this.closed || generation !== this.generation) return;
      this.names = [...new Set(this.tags.map(tag => tag.name))];
      const libraries = [...new Set(this.tags.map(tag => tag.library.name || libraryKey(tag.library, '').slice(0, -1)))];
      this.scopeLabel.setText(`Libraries: ${libraries.join(', ') || 'None'}. Renames apply library-wide, including matching records in trash and outside workbench filters.${this.tagSelection.tags || this.tagSelection.names ? ' Only the selected tag names are included.' : ''}`);
      this.loading = false; this.schedulePreview();
    } catch (error) {
      if (!this.closed && generation === this.generation) { this.status.addClass('zan-error'); this.status.setText(errorMessage(error)); }
    } finally { this.loading = false; if (!this.closed) this.reload.setDisabled(false); }
  }

  private async apply(): Promise<void> {
    if (!this.review || this.submit.disabled || this.applying) return;
    if (this.endpoint !== this.owner.settings.endpoint) { this.status.addClass('zan-error'); this.status.setText('The Zotero connection changed. Reopen this preview.'); return; }
    this.applying = true; this.submit.setDisabled(true); this.reload.setDisabled(true); this.cancel.setButtonText('Stop');
    this.fields.querySelectorAll('input').forEach(input => { input.disabled = true; });
    this.colors.querySelectorAll('select').forEach(select => { select.disabled = true; });
    try {
      const result = await this.operations.apply(this.writer, this.review, this.controller.signal, message => { if (!this.closed) this.status.setText(message); });
      if (!this.closed) { this.close(); showReviewResult(this.owner.app, result); }
    } catch (error) {
      if (!this.closed) { this.status.addClass('zan-error'); this.status.setText(errorMessage(error)); this.applying = false; this.cancel.setButtonText('Close').setDisabled(false); }
    }
  }

  private async prepare(generation: number): Promise<void> {
    const changed = new Map(this.rows.filter(row => row.before !== row.after).map(row => [row.before, row.after]));
    const changes = this.tags.flatMap(tag => changed.has(tag.name) ? [{ tag, kind: 'rename' as const, name: changed.get(tag.name)! }] : []);
    const matched = this.rows.filter(row => row.matched).length;
    const summary = `${matched} of ${this.rows.length} tags matched; ${this.rows.length - matched} unmatched. ${changed.size} of ${this.rows.length} tags will be changed. ${this.rows.length - changed.size} tags unchanged.`;
    this.summary.setText(summary); this.renderRows();
    if (!changes.length) { this.status.setText(this.names.length ? '' : 'No tags in these libraries.'); return; }
    try {
      const review = await this.writer.review(changes, this.controller.signal, message => { if (!this.closed && generation === this.generation) this.status.setText(message); });
      if (this.closed || generation !== this.generation) return;
      this.review = review;
      const count = review.libraries.reduce((count, plan) => count + plan.items.length, 0);
      this.summary.setText(`${summary} ${count} records will change.`);
      renderTagColors(this.colors, review, () => { this.submit.setDisabled(!tagColorsReady(review)); });
      this.details.empty(); this.details.createEl('summary', { text: `Affected records (${count})` });
      const list = this.details.createDiv();
      for (const plan of review.libraries) for (const { record } of plan.items) {
        list.createDiv({ text: `${plan.library.name || libraryKey(plan.library, '').slice(0, -1)} · ${record.key}${record.data.deleted ? ' (trash)' : ''} · ${scalarText(record.data.title || record.data.annotationText || record.data.itemType)}` });
      }
      this.status.setText(''); this.submit.setDisabled(!tagColorsReady(review));
    } catch (error) {
      if (!this.closed && generation === this.generation) { this.status.addClass('zan-error'); this.status.setText(errorMessage(error)); }
    }
  }

  private cancelPreview(): void {
    this.controller.abort(); this.controller = new AbortController(); this.review = undefined;
    this.generation++; window.clearTimeout(this.debounce);
  }

  private schedulePreview(): void {
    if (this.loading || this.applying) return;
    this.cancelPreview(); this.submit.setDisabled(true); this.rows = []; this.renderRows();
    this.colors.empty(); this.details.empty();
    if (this.closed) return;
    if (!this.tags.length) { this.status.setText('No tags in these libraries.'); return; }
    this.status.removeClass('zan-error'); this.status.setText('Updating preview…'); this.summary.setText('');
    const generation = this.generation;
    this.debounce = window.setTimeout(() => {
      void runWorkerTask<{ names: string[]; input: TagReplacementInput }, TagReplacementPreview[]>(workerSource,
        { names: this.names, input: this.input }, 'Tag preview', this.controller.signal).then(rows => {
        if (generation !== this.generation || this.closed) return;
        this.rows = rows; return this.prepare(generation);
      }).catch(error => {
        if (generation !== this.generation || this.closed) return;
        this.cancelPreview(); this.status.addClass('zan-error'); this.status.setText(errorMessage(error));
      });
    }, 300);
  }

  private renderRows(): void {
    const rows = this.rows.filter(row => this.view === 'all'
      || (this.view === 'matched' && row.matched)
      || (this.view === 'unmatched' && !row.matched)
      || (this.view === 'changed' && row.before !== row.after)
      || (this.view === 'unchanged' && row.before === row.after));
    this.tableView.show({ summary: '', columns: [{ label: 'Tag name before', width: 50 }, { label: 'Tag name after', width: 50 }],
      rows: rows.map(tag => [tag.before, tag.after]) }, 'Tag names before and after');
  }

  override onClose(): void { this.closed = true; this.cancelPreview(); this.tableView?.dispose(); }
}
