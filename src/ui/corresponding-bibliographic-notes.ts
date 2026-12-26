import { scalarText } from '../scalar-text';
import { ButtonComponent, Modal, Notice, Setting, type App } from 'obsidian';
import { ObsidianStore } from '../obsidian-store';
import { defaultCorrespondingBibliographicNotes, BibliographicNoteExporter, type CorrespondingBibliographicNoteOptions, type BibliographicNotePlan } from '../bibliographic-notes';
import { errorMessage, isObject, type AnnotationContext, type Settings } from '../types';

const PREFERENCES_KEY = 'zotero-atomic-notecraft-corresponding-bibliographic-notes';

/** Dialogs and automatic creation share the last choices for this vault on this device. */
export function loadCorrespondingBibliographicNoteOptions(app: App, settings: Settings): CorrespondingBibliographicNoteOptions {
  const options = defaultCorrespondingBibliographicNotes(settings);
  const saved: unknown = app.loadLocalStorage(PREFERENCES_KEY);
  if (isObject(saved)) {
    for (const key of ['enabled', 'setAnnotationProperty', 'addBacklinks'] as const) {
      if (typeof saved[key] === 'boolean') options[key] = saved[key];
    }
    if (typeof saved.annotationProperty === 'string') options.annotationProperty = saved.annotationProperty;
    // A changed Settings default takes precedence over a choice remembered under the old default.
    const previousDefault = saved.backlinkPropertyDefault;
    if (previousDefault === settings.correspondingBibliographicNoteBacklinkProperty && typeof saved.backlinkProperty === 'string') {
      options.backlinkProperty = saved.backlinkProperty;
    }
  }
  return options;
}

function planSummary(plan: BibliographicNotePlan): string {
  const added = plan.notes.filter(note => !note.exists).length;
  return `${plan.notes.length} bibliographic ${plan.notes.length === 1 ? 'note' : 'notes'} will be created or updated (${added} new, ${plan.notes.length - added} existing).`
    + (plan.skipped ? ` ${plan.skipped} annotations have no parent reference.` : '')
    + (plan.errors.length ? ` ${plan.errors.length} destination errors must be resolved before generation.` : '');
}

/** Shared by batch generation and the missing-annotation-note creation prompt. */
export function correspondingBibliographicNoteControls(app: App, container: HTMLElement, contexts: AnnotationContext[], settings: Settings,
  options: CorrespondingBibliographicNoteOptions): void {
  const remember = (): void => {
    try { app.saveLocalStorage(PREFERENCES_KEY, { ...options, backlinkPropertyDefault: settings.correspondingBibliographicNoteBacklinkProperty }); }
    catch (error) { new Notice(`Could not remember bibliographic-note options: ${errorMessage(error)}`); }
  };
  const group = container.createDiv({ cls: 'zan-corresponding-bibliographic-notes' });
  const master = new Setting(group).setName('Create or update corresponding bibliographic notes')
    .setDesc('Use Bibliographic notes settings. Existing bibliographic-note bodies and generated properties are replaced.');
  const children = group.createEl('fieldset', { cls: 'zan-corresponding-bibliographic-note-options' });
  const summary = children.createEl('p', { cls: 'zan-bibliographic-note-summary', attr: { role: 'status', 'aria-live': 'polite' } });
  let plan: BibliographicNotePlan | undefined;
  let revision = 0;
  const details = new ButtonComponent(children).setButtonText('View bibliographic note details').setDisabled(true).onClick(() => {
    if (plan) new BibliographicNotePlanDialog(app, plan).open();
  });
  const option = (label: string, inputLabel: string, enabled: boolean, name: string,
    setEnabled: (value: boolean) => void, setName: (value: string) => void, templateHelp?: string): void => {
    const row = children.createDiv({ cls: 'zan-bibliographic-note-property-option' });
    const toggle = row.createEl('label', { cls: 'zan-tag-toggle' });
    const checkbox = toggle.createEl('input', { type: 'checkbox' }); checkbox.checked = enabled;
    toggle.createSpan({ text: label });
    const input = templateHelp ? row.createEl('textarea', { attr: { 'aria-label': inputLabel, rows: '2' } })
      : row.createEl('input', { type: 'text', attr: { 'aria-label': inputLabel } });
    input.value = name;
    if (templateHelp) {
      const id = `zan-${crypto.randomUUID()}`;
      row.createDiv({ cls: 'setting-item-description', text: templateHelp, attr: { id } });
      input.setAttribute('aria-describedby', id);
    }
    input.disabled = !enabled;
    checkbox.addEventListener('change', () => { setEnabled(checkbox.checked); input.disabled = !checkbox.checked; remember(); });
    input.addEventListener('input', () => { setName(input.value); remember(); });
  };
  option('Set annotation note property value with link to corresponding bibliographic note', 'Annotation bibliographic-note property',
    options.setAnnotationProperty, options.annotationProperty, value => { options.setAnnotationProperty = value; }, value => { options.annotationProperty = value; },
    'Literal name or LiquidJS template, evaluated per annotation. A null or blank name silently skips this property.');
  option('Add backlink to annotation note under property', 'Bibliographic-note backlink property',
    options.addBacklinks, options.backlinkProperty, value => { options.addBacklinks = value; }, value => { options.backlinkProperty = value; },
    'Literal name or LiquidJS template, evaluated for each annotation. Use annotation and reference variables, for example reference-annotations-{{ annotation.annotationType }}. No single tag or collection is selected. A null or blank name silently skips this backlink.');
  const refresh = async (): Promise<void> => {
    children.hidden = !options.enabled;
    const current = ++revision;
    if (!options.enabled) return;
    plan = undefined; details.setDisabled(true); summary.setText('Checking bibliographic note destinations…');
    try {
      const next = await new BibliographicNoteExporter(new ObsidianStore(app), settings).plan(contexts);
      if (current !== revision || !group.isConnected) return;
      plan = next; summary.setText(planSummary(plan)); details.setDisabled(false);
    } catch (error) { if (current === revision && group.isConnected) summary.setText(errorMessage(error)); }
  };
  master.addToggle(toggle => {
    toggle.toggleEl.setAttribute('aria-label', 'Create or update corresponding bibliographic notes');
    toggle.setValue(options.enabled).onChange(value => { options.enabled = value; remember(); void refresh(); });
  });
  void refresh();
}

class BibliographicNotePlanDialog extends Modal {
  constructor(app: App, private readonly plan: BibliographicNotePlan) { super(app); }
  override onOpen(): void {
    this.modalEl.addClass('zan-modal', 'zan-review-modal'); this.titleEl.setText('Corresponding bibliographic notes');
    this.contentEl.createEl('p', { cls: 'zan-review-summary', text: planSummary(this.plan) });
    this.contentEl.createEl('p', { cls: 'zan-bibliographic-note-plan-legend', text: '+ Create new file · ↻ Update existing file' });
    if (this.plan.errors.length) this.contentEl.createEl('p', { cls: 'zan-operation-status zan-error', text: this.plan.errors.join('\n') });
    const preview = this.contentEl.createDiv({ cls: 'zan-review-preview', attr: { tabindex: '0', role: 'region', 'aria-label': 'Bibliographic note destinations' } });
    const pagination = this.contentEl.createDiv({ cls: 'zan-review-pagination' });
    let page = 0;
    const pageSize = 50;
    const render = (): void => {
      preview.empty(); pagination.empty(); preview.scrollTop = 0;
      const table = preview.createEl('table', { cls: 'zan-review-table zan-bibliographic-note-plan-table', attr: { 'aria-label': 'Bibliographic notes to create or update' } });
      const header = table.createEl('thead').createEl('tr');
      header.createEl('th', { cls: 'zan-bibliographic-note-plan-indicator', attr: { scope: 'col', 'aria-label': 'File status' } });
      for (const [label, width] of [['Key', 13], ['Citation', 43], ['Parent directory', 22], ['Filename', 22]] as const) {
        header.createEl('th', { text: label, attr: { scope: 'col' } }).style.width = `${width}%`;
      }
      const body = table.createEl('tbody');
      const start = page * pageSize;
      for (const note of this.plan.notes.slice(start, start + pageSize)) {
        const row = body.createEl('tr');
        const status = note.exists ? 'Update existing file' : 'Create new file';
        row.createEl('td', { cls: 'zan-bibliographic-note-plan-indicator' }).createSpan({ text: note.exists ? '↻' : '+',
          attr: { role: 'img', 'aria-label': status, title: status } });
        const key = note.context.reference.citationKey || note.context.reference.key || note.context.zt.referenceKey;
        for (const value of [scalarText(key), note.context.reference.citation?.apaLong ?? '', note.path.split('/').slice(0, -1).join('/') || '/', note.path.split('/').at(-1)!]) {
          row.createEl('td', { text: value });
        }
      }
      pagination.createSpan({ text: this.plan.notes.length ? `${start + 1}–${Math.min(start + pageSize, this.plan.notes.length)} of ${this.plan.notes.length}` : 'No bibliographic notes' });
      if (this.plan.notes.length > pageSize) {
        new ButtonComponent(pagination).setButtonText('Previous').setDisabled(page === 0).onClick(() => { page--; render(); });
        new ButtonComponent(pagination).setButtonText('Next').setDisabled(start + pageSize >= this.plan.notes.length).onClick(() => { page++; render(); });
      }
    };
    render();
    new ButtonComponent(this.contentEl.createDiv({ cls: 'zan-dialog-actions' })).setButtonText('Close').onClick(() => this.close());
  }
}
