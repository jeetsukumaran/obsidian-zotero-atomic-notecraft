import type { SettingDefinition, SettingDefinitionPage } from 'obsidian';
import type { DatabaseReadMode, DeviceSettings } from '../../types';
import { run, toggle, type SettingsContext } from './context';

const READ_MODES = { auto: 'Auto', reflink: 'Reflink clone', copy: 'Full copy', immutable: 'Immutable snapshot (main file only)' };

export function connectionStatus(ctx: SettingsContext): SettingDefinition {
  return {
    name: 'Test connection', desc: ctx.owner.connectionStatus || 'Read Zotero to check the connection and discover libraries.',
    render: setting => void setting.addButton(button => button.setButtonText('Connect / refresh').onClick(() => run(ctx, async () => {
      button.setDisabled(true);
      try { await ctx.owner.testConnection(); } finally { button.setDisabled(false); }
    }))),
  };
}

export function connectionPage(ctx: SettingsContext): SettingDefinitionPage {
  const plugin = ctx.owner;
  const database = () => plugin.settings.connectionMethod === 'database';
  const deviceChange = async <K extends keyof DeviceSettings>(key: K, value: DeviceSettings[K]): Promise<void> => {
    const previous = plugin.device[key]; plugin.device[key] = value;
    try { await plugin.saveDevice(); }
    catch (error) { if (plugin.device[key] === value) plugin.device[key] = previous; throw error; }
    ctx.update();
  };
  const libraries = Object.fromEntries(plugin.libraries.filter(library => library.value !== 'user').map(library => [library.value, library.name]));
  if (!['all', 'user'].includes(plugin.settings.databaseLibrary) && !libraries[plugin.settings.databaseLibrary]) {
    libraries[plugin.settings.databaseLibrary] = plugin.settings.databaseLibrary;
  }
  return {
    type: 'page', name: 'Connection', desc: 'Choose a Zotero library and configure access.', items: [
      { name: 'Connection method', desc: 'Use Zotero\'s local HTTP API by default; select the local database as a backup.',
        control: { type: 'dropdown', key: 'connectionMethod', options: { http: 'Local HTTP API', database: 'Local database (auto-detect)' } } },
      { name: 'Zotero URL', desc: 'Local HTTP address for tag changes and deletions, and for HTTP reads.', control: { type: 'text', key: 'endpoint' } },
      { name: 'Seconds between Zotero write batches', desc: 'Default: 25 seconds. Each batch contains up to 50 items in one library. Set 0 to disable this delay; permission prompt limits and server retry delays still apply.',
        control: { type: 'number', key: 'zoteroWriteIntervalSeconds', min: 0, step: 1, validate: value => Number.isFinite(value) && value >= 0 ? undefined : 'Enter zero or a positive number.' } },
      connectionStatus(ctx),
      {
        type: 'group', heading: 'Local database', visible: database, items: [
          { name: 'Zotero database', desc: plugin.location?.databasePath || plugin.locationError || 'Resolving Zotero profile…',
            render: setting => void setting.addExtraButton(button => button.setIcon('refresh-cw').setTooltip('Refresh Zotero location')
              .onClick(() => run(ctx, async () => { await plugin.refreshLocation(); ctx.update(); }))) },
          { name: 'Library scope', desc: 'Libraries shown after refreshing the workbench.',
            control: { type: 'dropdown', key: 'databaseLibrary', options: { all: 'All libraries', user: 'My library only', ...libraries } } },
          { name: 'Read mode', desc: 'Auto and Reflink include committed WAL changes and use a full copy when cloning is unavailable. Immutable skips the WAL and may show older data.',
            render: setting => void setting.addDropdown(input => {
              input.selectEl.setAttribute('aria-label', 'Read mode');
              input.addOptions(READ_MODES).setValue(plugin.device.readMode).onChange(value => run(ctx, () => deviceChange('readMode', value as DatabaseReadMode)));
            }) },
          { name: 'Active read mode', desc: plugin.activeReadMode ? READ_MODES[plugin.activeReadMode as DatabaseReadMode] : 'Connect to discover the active read mode.' },
        ],
      },
      {
        type: 'group', heading: 'Local HTTP API', visible: () => !database(), items: [
          { name: 'Library type', control: { type: 'dropdown', key: 'libraryType', options: { user: 'Personal library', group: 'Group library' } } },
          { name: 'Library ID', desc: 'Use 0 for the local personal library, or the Zotero group ID.', control: { type: 'text', key: 'libraryID' } },
          toggle('Use Better BibTeX citation keys', 'betterBibtex', 'Requires Better BibTeX in the running Zotero instance.'),
          { name: 'Better BibTeX local library ID', desc: 'Required for groups; use Zotero’s local numeric ID, not the group ID.', control: { type: 'text', key: 'betterBibtexLibraryID' } },
        ],
      },
      {
        type: 'group', heading: 'Zotero location', items: [
          { name: 'Data directory', desc: plugin.location?.dataDirectory || plugin.locationError || 'No Zotero location detected.' },
          { name: 'Zotero profile', desc: 'Profile selection and location overrides are stored on this device only.',
            render: setting => void setting.addDropdown(input => {
              input.selectEl.setAttribute('aria-label', 'Zotero profile'); input.addOption('', 'Auto-detect');
              for (const profile of plugin.location?.profiles ?? []) input.addOption(profile.directory, profile.name);
              if (plugin.device.profileDirectory && !plugin.location?.profiles.some(profile => profile.directory === plugin.device.profileDirectory)) input.addOption(plugin.device.profileDirectory, 'Custom profile');
              input.setValue(plugin.device.profileDirectory).onChange(value => run(ctx, () => deviceChange('profileDirectory', value)));
            }) },
          ...([
            ['Profile directory override', 'profileDirectory', 'Absolute folder containing prefs.js; blank restores auto-detection.'],
            ['Data directory override', 'dataDirectory', 'Absolute folder containing zotero.sqlite; blank uses the selected profile.'],
          ] as const).map(([name, key, desc]): SettingDefinition => ({
            name, desc, render: setting => void setting.addText(input => {
              input.inputEl.setAttribute('aria-label', name);
              input.setValue(plugin.device[key]).setPlaceholder('Auto-detect').onChange(value => run(ctx, () => deviceChange(key, value)));
            }),
          })),
          { name: 'Use the profile’s HTTP port', desc: plugin.location?.httpPort ? `http://127.0.0.1:${plugin.location.httpPort}` : '',
            visible: () => !!plugin.location?.httpPort,
            render: setting => void setting.addButton(button => button.setButtonText('Use address').onClick(() => run(ctx, async () => {
              if (!plugin.location?.httpPort) return;
              await ctx.patch({ endpoint: `http://127.0.0.1:${plugin.location.httpPort}` }); ctx.update();
            }))) },
        ],
      },
    ],
  };
}
