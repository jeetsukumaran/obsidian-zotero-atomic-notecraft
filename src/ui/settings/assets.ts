import type { SettingDefinitionPage } from 'obsidian';
import { toggle, type SettingsContext } from './context';
import { templateSetting } from './templates';

export function assetsPage(ctx: SettingsContext): SettingDefinitionPage {
  return {
    type: 'page', name: 'Images and attachments', desc: 'Configure asset imports and missing-image behavior.', items: [
      toggle('Import annotation images', 'importImages', 'Copy Zotero’s cached image and ink annotation PNGs into the vault.'),
      { name: 'Missing annotation images', desc: 'Each export dialog can override this behavior.', control: { type: 'dropdown', key: 'missingImagePolicy', options: { abort: 'Abort annotation export', export: 'Export without missing image' } } },
      { name: 'Image cache data directory template', desc: 'Optional absolute path or LiquidJS template; blank uses the detected Zotero data directory.', control: { type: 'text', key: 'zoteroDataDirectory' } },
      toggle('Also import the original attachment', 'importAttachment', 'Copy the annotation’s PDF, EPUB, or other local attachment as a secondary asset.'),
      templateSetting(ctx, 'assetPath', 'Asset path template', 'Use asset.key, asset.kind, and asset.extension; the extension is added automatically.'),
    ],
  };
}
