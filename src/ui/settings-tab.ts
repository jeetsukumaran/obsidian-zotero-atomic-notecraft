import { Notice, PluginSettingTab, type App, type SettingDefinitionItem } from 'obsidian';
import { PROPERTY_ERROR_POLICIES } from '../property-processing';
import type AtomicNotecraftPlugin from '../main';
import { errorMessage, type Settings } from '../types';
import { connectionPage, connectionStatus } from './settings/connection';
import type { SettingsContext } from './settings/context';
import { annotationNotesPage, citationNotesPage, commentNotesPage } from './settings/notes';
import { globalFiltersPage } from './settings/global-filters';
import { workbenchPage } from './settings/workbench';
import { referenceSearchEngine } from '../workbench/reference-search';
import { normalizeWorkbenchSort } from '../workbench/sorting';

export class AtomicNotecraftSettingsTab extends PluginSettingTab {
  private readonly context: SettingsContext;

  constructor(app: App, private readonly owner: AtomicNotecraftPlugin) {
    super(app, owner);
    this.containerEl.addClass('zan-settings');
    this.context = { owner, patch: values => this.patch(values), update: () => this.update() };
  }

  override getSettingDefinitions(): SettingDefinitionItem[] {
    const ctx = this.context;
    return [
      { type: 'group', items: [
        connectionPage(ctx),
        connectionStatus(ctx),
        { name: 'Template variables', desc: 'Open the template variables reference in a separate window.', render: setting => {
          setting.addButton(button => button.setButtonText('Template variables').onClick(() => { void this.owner.openTemplateFields(); }));
        } },
      ] },
      { type: 'group', heading: 'Policies', items: [
        globalFiltersPage(ctx),
        { name: 'Error handling', desc: 'Applies to property names, values, metadata mappings, and collisions during note generation. Stop ends the current operation; notes already written are kept.', render: setting => {
          setting.addDropdown(input => input.addOptions(PROPERTY_ERROR_POLICIES).setValue(this.owner.settings.propertyErrorPolicy)
            .onChange(value => { void this.setControlValue('propertyErrorPolicy', value); }));
        } },
      ] },
      { type: 'group', heading: 'Workbenches', items:
        (['references', 'comments', 'attachments', 'annotations', 'tags'] as const).map(kind => workbenchPage(ctx, kind)),
      },
      { type: 'group', heading: 'Notes', items: [
        citationNotesPage(ctx), commentNotesPage(ctx), annotationNotesPage(ctx),
        { name: 'Compilation base folder', desc: 'Default vault-relative folder for aggregate Annotation and Comment notes.', control: { type: 'text', key: 'compilationsBase' } },
      ] },
    ];
  }

  override getControlValue(key: string): unknown {
    return Object.hasOwn(this.owner.settings, key) ? this.owner.settings[key as keyof Settings] : undefined;
  }

  override async setControlValue(key: string, value: unknown): Promise<void> {
    if (!Object.hasOwn(this.owner.settings, key)) throw new Error(`Unknown setting: ${key}`);
    try {
      const values: Partial<Settings> = { [key]: value };
      for (const prefix of ['annotationWorkbench', 'referenceWorkbench', 'commentWorkbench', 'attachmentWorkbench'] as const) {
        if (key === `${prefix}ReferenceMode`) values[`${prefix}SearchEngine`] = referenceSearchEngine(value as Settings['referenceWorkbenchReferenceMode'], this.owner.settings[`${prefix}SearchEngine`]);
        if (key === `${prefix}SearchEngine` && value === 'snapshot' && this.owner.settings[`${prefix}ReferenceMode`] === 'everything') values[`${prefix}ReferenceMode`] = 'titleCreatorYear';
      }
      await this.patch(values);
      if (['connectionMethod', 'databaseLibrary', 'endpoint', 'annotationWorkbenchReferenceMode', 'annotationWorkbenchSearchEngine', 'referenceWorkbenchReferenceMode', 'referenceWorkbenchSearchEngine', 'commentWorkbenchReferenceMode', 'commentWorkbenchSearchEngine', 'attachmentWorkbenchReferenceMode', 'attachmentWorkbenchSearchEngine'].includes(key)) this.update();
    } catch (error) {
      new Notice(`Could not save settings: ${errorMessage(error)}`);
      this.update();
    }
  }

  /** Preserve queued writes and roll back only values that have not been edited again. */
  private async patch(values: Partial<Settings>): Promise<void> {
    for (const prefix of ['annotationWorkbench', 'referenceWorkbench', 'attachmentWorkbench', 'commentWorkbench'] as const) {
      const columns = values[`${prefix}Columns`];
      if (!columns) continue;
      const field = `${prefix}DefaultSortField` as const, direction = `${prefix}DefaultSortDirection` as const;
      const sort = normalizeWorkbenchSort(values[field] ?? this.owner.settings[field], values[direction] ?? this.owner.settings[direction], columns);
      values[field] = sort.field; values[direction] = sort.direction;
    }
    const previous = Object.fromEntries(Object.keys(values).map(key => [key, this.owner.settings[key as keyof Settings]]));
    Object.assign(this.owner.settings, values);
    try { await this.owner.saveSettings(); }
    catch (error) {
      for (const key of Object.keys(values) as (keyof Settings)[]) {
        if (this.owner.settings[key] === values[key]) Object.assign(this.owner.settings, { [key]: previous[key] });
      }
      throw error;
    }
    if ('connectionMethod' in values || 'databaseLibrary' in values || 'endpoint' in values) this.owner.connectionStatus = '';
  }
}
