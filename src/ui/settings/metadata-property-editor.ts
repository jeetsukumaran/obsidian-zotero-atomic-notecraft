import type { App } from 'obsidian';
import { validateMetadataSelection } from '../../metadata';
import { validateProperty } from '../../properties';
import type { MetadataPropertyProfile } from '../../types';
import { SettingsEditor, textField } from './editor';
import { metadataSelectionFields } from './metadata-selection';
import { propertyTable } from './property-table';

export function editMetadataPropertyProfile(app: App, profile: MetadataPropertyProfile, kind: 'annotation' | 'bibliographic' | 'comment',
  save: (profile: MetadataPropertyProfile) => Promise<void>): void {
  const namespace = profile.source === 'reference-collections' ? 'collection' : 'tag';
  new SettingsEditor(app, `${namespace === 'tag' ? 'Tag' : 'Collections'} property profile`, profile, {
    save,
    validate: draft => { validateMetadataSelection(draft); draft.properties.forEach(validateProperty); },
    render: (container, draft, validate) => {
      textField(container, 'Profile name', draft.name, value => { draft.name = value; validate(); });
      container.createEl('p', { text: `Add properties to each ${kind} note for each selected ${namespace}. Names and values accept LiquidJS using ${namespace}.name${namespace === 'collection' ? ' and collection.fullPathName' : ''}, plus the standard note variables.` });
      metadataSelectionFields(container, draft, kind, validate);
      container.createEl('h3', { text: 'Properties' });
      container.createEl('p', { text: 'Repeated list and tag properties merge unique values in order. Scalar collisions follow the property error policy. Null values and blank names skip the property silently.' });
      propertyTable(app, container.createDiv({ cls: 'zan-settings-properties' }), {
        read: () => draft.properties, write: async properties => { draft.properties = properties; validate(); },
        label: `${namespace} property mappings`, namespace,
      });
    },
  }).open();
}
