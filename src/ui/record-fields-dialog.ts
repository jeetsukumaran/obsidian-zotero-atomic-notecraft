import { scalarText } from '../scalar-text';
import { ButtonComponent, Modal, TextComponent, type App } from 'obsidian';
import type { Fields } from '../types';
import { commonEditableFields, fieldEditPatches, recordEditPatch } from '../workbench/record-editing';
import type { TaggedItem } from '../workbench/tag-replacement';

export class RecordFieldsDialog extends Modal {
  constructor(app: App, private readonly items: TaggedItem[], private readonly fieldsByType: Record<string, string[]>,
    private readonly label: string, private readonly submit: (patches: Record<string, Fields>) => Promise<void>) { super(app); }

  override onOpen(): void {
    this.modalEl.addClass('zan-modal', 'zan-record-fields-modal'); this.setTitle('Edit Zotero fields');
    this.contentEl.createEl('p', { text: `${this.items.length} ${this.items.length === 1 ? 'item' : 'items'} · ${this.label}. Only checked fields change. An empty checked field clears its value.` });
    const fields = commonEditableFields(this.items, this.fieldsByType);
    this.contentEl.createEl('p', { text: 'Fields shared by all selected item types are shown. Different values stay unchanged until you choose a replacement.' });
    const values: Record<string, string> = {}, enabled = new Set<string>();
    const search = new TextComponent(this.contentEl).setPlaceholder('Filter fields'); search.inputEl.setAttribute('aria-label', 'Filter fields');
    const list = this.contentEl.createDiv({ cls: 'zan-record-fields' });
    if (!fields.length) list.createEl('p', { text: 'These items have no shared editable fields. Select items of the same type.' });
    const rows: { name: string; element: HTMLElement }[] = [];
    const status = this.contentEl.createDiv({ cls: 'zan-operation-status', attr: { role: 'status' } });
    const actions = this.contentEl.createDiv({ cls: 'zan-dialog-actions' });
    new ButtonComponent(actions).setButtonText('Cancel').onClick(() => this.close());
    const review = new ButtonComponent(actions).setButtonText('Review changes').setCta().setDisabled(true).onClick(() => {
      const patches = fieldEditPatches(this.items, Object.fromEntries([...enabled].map(name => [name, values[name]!])));
      this.close(); void this.submit(patches);
    });
    const changed = (): void => {
      const patches = fieldEditPatches(this.items, Object.fromEntries([...enabled].map(name => [name, values[name]!])));
      try {
        for (const item of this.items.filter(item => patches[item.zt.stableID])) {
          recordEditPatch(item.record, { kind: 'edit-records', patches, fieldsByType: this.fieldsByType }, item.zt.stableID);
        }
        status.setText(''); review.setDisabled(!Object.keys(patches).length);
      } catch (error) { status.setText(error instanceof Error ? error.message : String(error)); review.setDisabled(true); }
    };
    for (const field of fields) {
      const row = list.createDiv({ cls: 'zan-record-field' }); rows.push({ name: field.label, element: row });
      const label = row.createEl('label');
      const checkbox = label.createEl('input', { type: 'checkbox', attr: { 'aria-label': `Change ${field.label}` } });
      label.createSpan({ text: field.label });
      const original = this.items.map(item => scalarText(item.record.data[field.name] ?? ''));
      const mixed = original.some(value => value !== original[0]); values[field.name] = mixed ? '' : original[0]!;
      const input = field.multiline ? row.createEl('textarea') : row.createEl('input', { type: 'text' });
      input.setAttribute('aria-label', field.label); input.value = values[field.name]!;
      input.placeholder = mixed ? 'Different values — unchanged' : '';
      input.addEventListener('input', () => { values[field.name] = input.value; enabled.add(field.name); checkbox.checked = true; changed(); });
      checkbox.addEventListener('change', () => { if (checkbox.checked) enabled.add(field.name); else enabled.delete(field.name); changed(); });
    }
    search.onChange(query => { for (const row of rows) row.element.hidden = !row.name.toLowerCase().includes(query.toLowerCase()); });
  }
}
