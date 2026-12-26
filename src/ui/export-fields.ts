import { dialog } from '@electron/remote';
import { ButtonComponent, Notice, TextComponent, prepareFuzzySearch, type App } from 'obsidian';
import { writeFile } from 'node:fs/promises';
import { SettingsEditor, textField } from './settings/editor';
import { renderTabular, type ExportTable } from '../workbench/tabular';

/** Field inclusion starts with displayed columns and survives field-list filtering. */
export function exportFields(container: HTMLElement, table: ExportTable, changed: (fields: string[]) => void): void {
  const fields = [...new Set([...table.displayedFields, ...table.availableFields])];
  const included = new Set(table.displayedFields);
  let query = '';
  const toolbar = container.createDiv({ cls: 'zan-workbench-toolbar' });
  new TextComponent(toolbar).setPlaceholder('Find fields…').onChange(value => { query = value; render(); }).inputEl.setAttribute('aria-label', 'Find export fields');
  for (const [label, values] of [['Displayed fields', table.displayedFields], ['All fields', fields], ['No fields', []]] as const) {
    new ButtonComponent(toolbar).setButtonText(label).onClick(() => { included.clear(); values.forEach(field => included.add(field)); render(); });
  }
  const status = container.createDiv({ cls: 'zan-workbench-status' });
  const list = container.createDiv({ cls: 'zan-export-fields' });
  const render = (): void => {
    const match = prepareFuzzySearch(query.trim());
    list.empty();
    for (const field of fields.filter(field => !query.trim() || match(field))) {
      const label = list.createEl('label', { cls: 'zan-tag-row' });
      const input = label.createEl('input', { type: 'checkbox', attr: { 'aria-label': field } });
      input.checked = included.has(field); label.createSpan({ text: field });
      input.addEventListener('change', () => { if (input.checked) included.add(field); else included.delete(field); update(); });
    }
    update();
  };
  const update = (): void => {
    status.setText(`${included.size} fields included`);
    changed(fields.filter(field => included.has(field)));
  };
  render();
}

/** CSV and JSON exports share field selection, cancellation, and exclusive file creation. */
export function exportTable(app: App, title: string, format: 'csv' | 'json', table: ExportTable,
  run: (operation: () => Promise<void>) => Promise<void>, defaultTitle = title): void {
  new SettingsEditor(app, `Export ${title}`, { title: defaultTitle, fields: table.displayedFields }, {
    saveLabel: 'Export', cancellable: true,
    render: (container, draft) => {
      textField(container, 'Document title', draft.title, value => { draft.title = value; });
      exportFields(container, table, fields => { draft.fields = fields; });
    },
    save: async (options, signal) => {
      const choice = await dialog.showSaveDialog({ title: 'Export to file', defaultPath: `${options.title}.${format}`, filters: [{ name: format.toUpperCase(), extensions: [format] }] });
      if (choice.canceled || !choice.filePath || signal.aborted) return;
      const path = choice.filePath;
      await run(async () => {
        if (signal.aborted) return;
        await writeFile(path, renderTabular(table.rows, options.fields, format), { flag: 'wx' });
        new Notice(`Created ${path}`, 8000);
      });
    },
  }).open();
}
