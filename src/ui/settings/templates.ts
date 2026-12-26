import type { SettingDefinition } from 'obsidian';
import { defaultSettings } from '../../defaults';
import { validateBacklinkPropertyTemplate } from '../../properties';
import { bibliographicNotePropertyNames } from '../../bibliographic-notes';
import type { Settings, TemplateKind, TemplateSource } from '../../types';
import { preview, type SettingsContext } from './context';
import { SettingsEditor, selectField, textField } from './editor';

export function templateSetting(ctx: SettingsContext, kind: TemplateKind, name: string, desc: string): SettingDefinition {
  const read = (settings: Settings) => ({ source: settings[`${kind}Source`], text: settings[`${kind}Template`], path: settings[`${kind}TemplatePath`] });
  const current = read(ctx.owner.settings);
  return {
    name, desc: `${current.source === 'file' ? 'Vault note' : 'Inline'}: ${preview(current.source === 'file' ? current.path : current.text)}`,
    aliases: [desc, 'LiquidJS', 'template source', 'restore default'],
    render: setting => void setting.addButton(button => button.setButtonText('Edit').setTooltip(`Edit ${name.toLowerCase()}`).onClick(() => {
      new SettingsEditor(ctx.owner.app, name, read(ctx.owner.settings), {
        defaults: () => read(defaultSettings()),
        render: (container, draft, validate) => {
          const source = container.createDiv(), file = container.createDiv(), inline = container.createDiv();
          const show = (): void => { file.hidden = draft.source !== 'file'; inline.hidden = draft.source !== 'inline'; };
          selectField(source, 'Template source', draft.source, { inline: 'Inline text', file: 'Note in this vault' }, value => {
            draft.source = value as TemplateSource; show(); validate();
          });
          textField(file, 'Template note path', draft.path, value => { draft.path = value; validate(); }, 'Vault-relative path or LiquidJS path template.');
          textField(inline, 'Template text', draft.text, value => { draft.text = value; validate(); }, `${desc} This template produces text; use .string or join to format lists.`, kind === 'body' || kind === 'bibliographicNoteBody' ? 16 : 6);
          show();
        },
        validate: draft => { if (draft.source === 'file' && !draft.path.trim()) throw new Error('Enter a template note path.'); },
        save: async draft => {
          await ctx.patch({ [`${kind}Source`]: draft.source, [`${kind}Template`]: draft.text, [`${kind}TemplatePath`]: draft.path });
          ctx.update();
        },
      }).open();
    })),
  };
}

export function blockIDSetting(ctx: SettingsContext): SettingDefinition {
  return {
    name: 'Block ID template', desc: preview(ctx.owner.settings.blockIDTemplate), aliases: ['annotation block link', 'LiquidJS'],
    render: setting => void setting.addButton(button => button.setButtonText('Edit').setTooltip('Edit block ID template').onClick(() => {
      new SettingsEditor(ctx.owner.app, 'Block ID template', { text: ctx.owner.settings.blockIDTemplate }, {
        defaults: () => ({ text: defaultSettings().blockIDTemplate }),
        render: (container, draft) => { textField(container, 'Template text', draft.text, value => { draft.text = value; },
          'Render letters, digits, and hyphens without ^. Derived fields are available unless they create a circular dependency.', 6); },
        save: async draft => { await ctx.patch({ blockIDTemplate: draft.text }); ctx.update(); },
      }).open();
    })),
  };
}

export function bibliographicNoteBacklinkSetting(ctx: SettingsContext): SettingDefinition {
  const name = 'Default backlink property';
  return {
    name, desc: `Property on each bibliographic note containing links to its annotation notes. Current default: ${preview(ctx.owner.settings.correspondingBibliographicNoteBacklinkProperty)}`,
    aliases: ['Add backlink to annotation note under property', 'reference-annotations', 'LiquidJS'],
    render: setting => void setting.addButton(button => button.setButtonText('Edit').setTooltip(`Edit ${name.toLowerCase()}`).onClick(() => {
      new SettingsEditor(ctx.owner.app, name, { text: ctx.owner.settings.correspondingBibliographicNoteBacklinkProperty }, {
        defaults: () => ({ text: defaultSettings().correspondingBibliographicNoteBacklinkProperty }),
        render: (container, draft, validate) => { textField(container, 'Template text', draft.text, value => { draft.text = value; validate(); },
          'Names the property on each bibliographic note that contains links back to annotation notes. Used by “Add backlink to annotation note under property” in annotation generation dialogs. Enter a literal name or LiquidJS template, evaluated per annotation with annotation and reference variables. No single tag or collection is selected. Changing this default replaces the older remembered backlink choice; the dialog remains editable.', 6); },
        validate: draft => validateBacklinkPropertyTemplate(draft.text, bibliographicNotePropertyNames(ctx.owner.settings)),
        save: async draft => { await ctx.patch({ correspondingBibliographicNoteBacklinkProperty: draft.text }); ctx.update(); },
      }).open();
    })),
  };
}
