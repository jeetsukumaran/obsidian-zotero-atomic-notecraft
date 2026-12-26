import type { SettingDefinitionPage } from 'obsidian';
import { run, type SettingsContext } from './context';
import { blockIDSetting, citationNoteBacklinkSetting, templateSetting } from './templates';
import { assetsPage } from './assets';
import { metadataPage } from './links';
import { propertiesPage } from './properties';

export function annotationNotesPage(ctx: SettingsContext): SettingDefinitionPage {
  return {
    type: 'page', name: 'Annotation notes', desc: 'Configure Obsidian notes generated from Zotero annotations', items: [
      { name: 'Annotation base folder', desc: 'Vault-relative folder or LiquidJS template.', control: { type: 'text', key: 'annotationsBase' } },
      templateSetting(ctx, 'filename', 'Annotation note filename template', 'Defaults group notes by citation key or parent Zotero key, with attachment key, annotation order, and heading in the filename. A leading / uses the vault root; .md is added automatically.'),
      {
        name: 'Maximum filename length', desc: 'Optional limit in UTF-8 bytes, including the extension, for notes and assets.',
        render: setting => void setting.addText(input => {
          input.inputEl.type = 'number'; input.inputEl.min = '1'; input.inputEl.step = '1';
          input.inputEl.setAttribute('aria-label', 'Maximum filename length');
          input.setValue(ctx.owner.settings.maxFilenameLength?.toString() ?? '').setPlaceholder('Not set').onChange(value => {
            const limit = value.trim() === '' ? null : Number(value);
            const valid = !input.inputEl.validity.badInput && (limit === null || (Number.isSafeInteger(limit) && limit > 0));
            input.inputEl.setCustomValidity(valid ? '' : 'Enter a positive whole number, or leave blank.');
            if (!valid) { input.inputEl.reportValidity(); return; }
            run(ctx, () => ctx.patch({ maxFilenameLength: limit }));
          });
        }),
      },
      { type: 'group', heading: 'Annotation note content', items: [
        templateSetting(ctx, 'heading', 'Heading template', 'Sets annotation.heading for filenames, annotation note content, and properties.'),
        blockIDSetting(ctx),
        templateSetting(ctx, 'body', 'Body template', 'LiquidJS supports loops, conditions, filters, includes, and layouts inside this vault.'),
      ] },
      propertiesPage(ctx), metadataPage(ctx, 'annotation', false), metadataPage(ctx, 'annotation', true), assetsPage(ctx),
      { type: 'page', name: 'Backlinks from citation notes',
        desc: 'Choose the property on citation notes that links back to annotation notes.', items: [citationNoteBacklinkSetting(ctx)] },
    ],
  };
}

export function citationNotesPage(ctx: SettingsContext): SettingDefinitionPage {
  return {
    type: 'page', name: 'Citation notes', desc: 'Configure Obsidian notes generated from Zotero references', items: [
      { name: 'Base directory', desc: 'Vault-relative folder or LiquidJS template. Default: Sources/Notes.', control: { type: 'text', key: 'citationNotesBase' } },
      templateSetting(ctx, 'citationNoteFilename', 'Note filename template', 'Defaults to <source-key>/@<source-key>.md, using the citation key or parent Zotero key. A leading / uses the vault root; .md is added automatically.'),
      { type: 'group', heading: 'Note content', items: [
        templateSetting(ctx, 'citationNoteTitle', 'Note title', 'Defaults to reference.citation.apaLong, falling back to reference.title or reference.key; use reference.citation.apaShort for a parenthetical citation. Sets citationNote.title for filenames, properties, links, and the note body.'),
        templateSetting(ctx, 'citationNoteBody', 'Note body', 'Blank by default. LiquidJS supports loops, conditions, filters, includes, and layouts inside this vault.'),
      ] },
      propertiesPage(ctx, 'citation'), metadataPage(ctx, 'citation', false), metadataPage(ctx, 'citation', true),
    ],
  };
}

export function commentNotesPage(ctx: SettingsContext): SettingDefinitionPage {
  return { type: 'page', name: 'Comment notes', desc: 'Configure Obsidian notes generated from Zotero child notes', items: [
    { name: 'Comment base folder', control: { type: 'text', key: 'commentsBase' } },
    templateSetting(ctx, 'commentFilename', 'Filename template', 'Relative to the Comment base folder. Defaults group notes by citation key or parent Zotero key, with the creation timestamp (YYYYMMDDHHmmss) and optional title in the filename.'),
    templateSetting(ctx, 'commentTitle', 'Title template', 'Sets comment.title. Reference metadata remains in reference.*.'),
    templateSetting(ctx, 'commentBody', 'Body template', 'comment.note contains converted Markdown when generating notes. Embedded images are copied from locally available files.'),
    { name: 'Citation note backlink property', desc: 'Links successfully generated Comment notes from existing citation notes. Accepts LiquidJS; blank results omit backlinks.', control: { type: 'text', key: 'commentBacklinkProperty' } },
    { name: 'Import embedded images', desc: 'Shared with annotation image importing. Copies locally available note images.', control: { type: 'toggle', key: 'importImages' } },
    { name: 'Missing embedded images', desc: 'Shared with annotation image handling.', control: { type: 'dropdown', key: 'missingImagePolicy', options: { abort: 'Stop this note', export: 'Export available content and report missing images' } } },
    propertiesPage(ctx, 'comment'), metadataPage(ctx, 'comment', false), metadataPage(ctx, 'comment', true),
  ] };
}
