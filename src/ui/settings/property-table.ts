import { ButtonComponent, ExtraButtonComponent, Notice, type App } from 'obsidian';
import { PROPERTY_TYPES } from '../../properties';
import { errorMessage, type LinkedNoteProperty } from '../../types';
import { preview } from './context';
import { editProperty } from './property-editor';

export function propertyTable(app: App, container: HTMLElement, options: {
  read: () => LinkedNoteProperty[];
  write: (properties: LinkedNoteProperty[]) => Promise<void>;
  label: string;
  linked?: boolean;
  namespace?: 'tag' | 'collection';
}): void {
  const run = (action: () => Promise<void>): void => { void action().catch(error => new Notice(errorMessage(error))); };
  const write = async (properties: LinkedNoteProperty[]): Promise<void> => { await options.write(properties); render(); };
  const edit = (property?: LinkedNoteProperty, copy = false): void => {
    editProperty(app, property ?? { name: '', template: '', type: options.linked ? 'list' : 'text', emptyValue: 'keep',
      ...(options.linked ? { ifExists: 'append' } : {}) }, async value => {
      const rows = [...options.read()], index = property ? rows.indexOf(property) : -1;
      if (property && index < 0) throw new Error('This property changed while the editor was open. Reopen it to edit the current value.');
      if (!property) rows.push(value);
      else if (copy) rows.splice(index + 1, 0, value);
      else rows[index] = value;
      await write(rows);
    }, options.linked, options.namespace);
  };
  const render = (): void => {
    container.empty();
    const scroll = container.createDiv({ cls: 'zan-property-table-scroll' });
    const table = scroll.createEl('table', { cls: 'zan-note-property-table', attr: { 'aria-label': options.label } });
    if (options.linked) table.addClass('zan-linked-note-property-table');
    const header = table.createEl('thead').createEl('tr');
    for (const text of ['Property', 'Value', 'Type', 'Empty value', ...(options.linked ? ['If present'] : []), 'Actions']) header.createEl('th', { text, attr: { scope: 'col' } });
    const body = table.createEl('tbody');
    options.read().forEach((property, index, rows) => {
      const row = body.createEl('tr', { cls: 'zan-settings-entry' });
      for (const text of [preview(property.name), preview(property.template), PROPERTY_TYPES[property.type], property.emptyValue ?? 'keep',
        ...(options.linked ? [property.ifExists ?? 'overwrite'] : [])]) row.createEl('td', { text });
      const actions = row.createEl('td', { cls: 'zan-property-actions' });
      const button = (icon: string, label: string, action: () => void, disabled = false): void => {
        new ExtraButtonComponent(actions).setIcon(icon).setTooltip(label).setDisabled(disabled).onClick(action);
      };
      const noun = options.linked ? 'linked note property' : 'property';
      button('pencil', `Edit ${noun}`, () => edit(property));
      button('copy', `Copy ${noun}`, () => edit(property, true));
      for (const [offset, icon, direction] of [[-1, 'arrow-up', 'up'], [1, 'arrow-down', 'down']] as const) {
        button(icon, `Move ${noun} ${direction}`, () => run(async () => {
          const current = [...options.read()], at = current.indexOf(property), next = at + offset;
          if (at < 0 || next < 0 || next >= current.length) return;
          [current[at], current[next]] = [current[next]!, current[at]!]; await write(current);
        }), index + offset < 0 || index + offset >= rows.length);
      }
      button('trash', `Delete ${noun}`, () => run(() => write(options.read().filter(row => row !== property))));
    });
    new ButtonComponent(container).setButtonText('Add property').onClick(() => edit()).buttonEl.setAttribute('aria-label', 'Add property');
  };
  render();
}
