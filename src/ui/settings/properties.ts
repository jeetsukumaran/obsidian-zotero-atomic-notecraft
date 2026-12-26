import { ButtonComponent, ExtraButtonComponent, type SettingDefinitionPage } from 'obsidian';
import { PROPERTY_TYPES } from '../../properties';
import { defaultSettings } from '../../defaults';
import type { NoteProperty } from '../../types';
import { preview, run, toggle, type SettingsContext } from './context';
import { editProperty } from './property-editor';

export function propertiesPage(ctx: SettingsContext, kind: 'annotation' | 'bibliographic' | 'comment' = 'annotation'): SettingDefinitionPage {
  const key = kind === 'comment' ? 'commentProperties' : kind === 'bibliographic' ? 'bibliographicNoteProperties' : 'properties';
  const read = (): NoteProperty[] => ctx.owner.settings[key];
  const write = async (properties: NoteProperty[]): Promise<void> => { await ctx.patch({ [key]: properties }); ctx.update(); };
  const edit = (property?: NoteProperty, copy = false): void => {
    const draft = property ? { ...property } : { name: '', template: '', type: 'text' as const };
    if (copy) {
      draft.name = `${property!.name}-copy`;
      for (let count = 2; read().some(other => other.name === draft.name); count++) draft.name = `${property!.name}-copy-${count}`;
    }
    editProperty(ctx.owner.app, draft, async value => {
      const properties = [...read()], index = property ? properties.indexOf(property) : -1;
      if (property && index < 0) throw new Error('This property changed while the editor was open. Reopen it to edit the current value.');
      if (!property) properties.push(value);
      else if (copy) properties.splice(index + 1, 0, value);
      else properties[index] = value;
      await write(properties);
    });
  };
  return {
    type: 'page', name: 'Properties', desc: `Map Zotero values to ${kind}-note properties.`, items: [
      toggle('Preserve unmanaged fields', kind === 'comment' ? 'commentPreserveUnmanagedFields' : kind === 'bibliographic' ? 'bibliographicNotePreserveUnmanagedFields' : 'preserveUnmanagedFields', 'Keep existing frontmatter fields absent from these mappings.'),
      { name: 'Template variables', desc: 'Open the template variables reference in a separate window.', render: setting => {
        setting.addButton(button => button.setButtonText('Template variables').onClick(() => { void ctx.owner.openTemplateFields(); }));
      } },
      { name: 'Note properties', render: setting => {
        setting.settingEl.addClass('zan-property-table-setting');
        const container = setting.controlEl.createDiv({ cls: 'zan-settings-properties' });
        const scroll = container.createDiv({ cls: 'zan-property-table-scroll' });
        const table = scroll.createEl('table', { cls: 'zan-note-property-table', attr: { 'aria-label': `${kind === 'comment' ? 'Comment' : kind === 'bibliographic' ? 'Bibliographic' : 'Annotation'} note properties` } });
        const header = table.createEl('thead').createEl('tr');
        for (const text of ['Property', 'Value', 'Type', 'Empty value', 'Actions']) header.createEl('th', { text, attr: { scope: 'col' } });
        const body = table.createEl('tbody');
        read().forEach((property, index) => {
          const row = body.createEl('tr', { cls: 'zan-settings-entry' });
          for (const text of [property.name || '(unnamed)', preview(property.template), PROPERTY_TYPES[property.type], property.emptyValue ?? 'keep']) row.createEl('td', { text });
          const actions = row.createEl('td', { cls: 'zan-property-actions' });
          const button = (icon: string, label: string, action: () => void, disabled = false): void => {
            new ExtraButtonComponent(actions).setIcon(icon).setTooltip(label).setDisabled(disabled).onClick(action);
          };
          button('pencil', 'Edit property', () => edit(property));
          button('copy', 'Copy property', () => edit(property, true));
          for (const [offset, icon, direction] of [[-1, 'arrow-up', 'up'], [1, 'arrow-down', 'down']] as const) {
            button(icon, `Move property ${direction}`, () => run(ctx, async () => {
              const properties = [...read()], current = properties.indexOf(property), next = current + offset;
              if (current < 0 || next < 0 || next >= properties.length) return;
              [properties[current], properties[next]] = [properties[next]!, properties[current]!];
              await write(properties);
            }), index + offset < 0 || index + offset >= read().length);
          }
          button('trash', 'Delete property', () => run(ctx, () => write(read().filter(other => other !== property))));
        });
        new ButtonComponent(container).setButtonText('Add property').onClick(() => edit()).buttonEl.setAttribute('aria-label', 'Add property');
        new ButtonComponent(container).setButtonText('Restore defaults').onClick(() => run(ctx, () => write(defaultSettings()[key])));
        return () => container.remove();
      } },
    ],
  };
}
