import { Notice, type SettingDefinition, type SettingDefinitionList } from 'obsidian';
import type AtomicNotecraftPlugin from '../../main';
import { errorMessage, type Settings } from '../../types';

export interface SettingsContext {
  owner: AtomicNotecraftPlugin;
  patch: (values: Partial<Settings>) => Promise<void>;
  update: () => void;
}

/** Report failures from actions; dialog saves propagate errors to their editor. */
export function run(ctx: SettingsContext, action: () => Promise<void>): void {
  void action().catch(error => {
    ctx.update();
    new Notice(`Could not save settings: ${errorMessage(error)}`);
  });
}

export function preview(value: string): string {
  const text = value.replace(/\s+/g, ' ').trim();
  return text.length > 100 ? `${text.slice(0, 100)}…` : text || '(empty)';
}

export function toggle(name: string, key: keyof Settings, desc: string): SettingDefinition {
  return { name, desc, control: { type: 'toggle', key } };
}

/** List actions resolve the current entry by identity, never by a captured position. */
export function editableList<T>(ctx: SettingsContext, options: {
  heading: string;
  cls: string;
  noun: string;
  reorder?: boolean;
  read: () => T[];
  write: (entries: T[]) => Promise<void>;
  create: () => T;
  name: (entry: T) => string;
  describe: (entry: T) => string;
  edit: (entry: T, save: (draft: T) => Promise<void>) => void;
  copy?: (entry: T) => T;
}): SettingDefinitionList {
  const save = async (entries: T[]): Promise<void> => { await options.write(entries); ctx.update(); };
  const edit = (entry?: T, copy = false): void => {
    const draft = entry === undefined ? options.create() : copy && options.copy ? options.copy(entry) : structuredClone(entry);
    options.edit(draft, async value => {
      const entries = [...options.read()];
      const index = entry === undefined ? -1 : entries.indexOf(entry);
      if (entry !== undefined && index < 0) throw new Error('This entry changed while the editor was open. Reopen it to edit the current value.');
      if (entry === undefined) entries.push(value);
      else if (copy) entries.splice(index + 1, 0, value);
      else entries[index] = value;
      await save(entries);
    });
  };
  return {
    type: 'list', heading: options.heading, cls: options.cls,
    emptyState: `No ${options.heading.toLowerCase()} configured.`,
    addItem: { name: `Add ${options.noun}`, action: () => edit() },
    items: options.read().map(entry => ({
      name: options.name(entry), desc: options.describe(entry),
      render: setting => {
        setting.settingEl.addClass('zan-settings-entry');
        setting.addExtraButton(button => button.setIcon('pencil').setTooltip(`Edit ${options.noun}`).onClick(() => edit(entry)));
        setting.addExtraButton(button => button.setIcon('copy').setTooltip(`Copy ${options.noun}`).onClick(() => edit(entry, true)));
        if (options.reorder !== false) for (const [offset, icon, direction] of [[-1, 'arrow-up', 'up'], [1, 'arrow-down', 'down']] as const) {
          const index = options.read().indexOf(entry);
          setting.addExtraButton(button => button.setIcon(icon).setTooltip(`Move ${options.noun} ${direction}`)
            .setDisabled(index + offset < 0 || index + offset >= options.read().length)
            .onClick(() => run(ctx, async () => {
              const entries = [...options.read()];
              const current = entries.indexOf(entry), next = current + offset;
              if (current < 0 || next < 0 || next >= entries.length) return;
              [entries[current], entries[next]] = [entries[next]!, entries[current]!];
              await save(entries);
            })));
        }
        setting.addExtraButton(button => button.setIcon('trash').setTooltip(`Delete ${options.noun}`)
          .onClick(() => run(ctx, () => save(options.read().filter(item => item !== entry)))));
      },
    })),
  };
}
