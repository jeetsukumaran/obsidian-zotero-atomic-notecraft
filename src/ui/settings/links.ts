import type { SettingDefinitionPage } from 'obsidian';
import { defaultNoteLinkMapping, NOTE_LINK_SOURCES } from '../../note-links';
import { defaultMetadataPropertyProfile } from '../../metadata';
import type { MetadataSelection } from '../../types';
import { NoteLinkProfileDialog } from '../note-link-profile-dialog';
import { typedNoteWorkflowsClient } from '../../typed-note-workflows';
import { editableList, run, type SettingsContext } from './context';
import { editMetadataPropertyProfile } from './metadata-property-editor';

/** Replace one visible group without changing profiles in the other metadata workflow. */
function replaceGroup<T extends MetadataSelection>(all: T[], group: T[], collections: boolean): T[] {
  let index = 0;
  const result = all.flatMap(profile => (profile.source === 'reference-collections') === collections
    ? index < group.length ? [group[index++]!] : [] : [profile]);
  return [...result, ...group.slice(index)];
}

export function metadataPage(ctx: SettingsContext, kind: 'annotation' | 'bibliographic' | 'comment', collections: boolean): SettingDefinitionPage {
  const linkKey = kind === 'comment' ? 'commentNoteLinks' : kind === 'bibliographic' ? 'bibliographicNoteLinks' : 'annotationNoteLinks';
  const propertyKey = kind === 'comment' ? 'commentMetadataProperties' : kind === 'bibliographic' ? 'bibliographicNoteMetadataProperties' : 'annotationMetadataProperties';
  const label = collections ? 'collections' : 'tags';
  const selected = (profile: MetadataSelection): boolean => (profile.source === 'reference-collections') === collections;
  const source = collections ? 'reference-collections' : kind === 'comment' ? 'comment-tags' : kind === 'bibliographic' ? 'reference-tags' : 'annotation-tags';
  return {
    type: 'page', name: collections ? 'Collections metadata' : 'Tag metadata',
    desc: `Map ${label} to note links and property values.`, items: [
      editableList(ctx, {
        heading: `Map ${label} to links to other notes`, cls: 'zan-settings-note-links', noun: 'profile',
        read: () => ctx.owner.settings[linkKey].filter(selected),
        write: profiles => ctx.patch({ [linkKey]: replaceGroup(ctx.owner.settings[linkKey], profiles, collections) }),
        create: () => {
          const profile = defaultNoteLinkMapping(source, typedNoteWorkflowsClient(ctx.owner.app)?.getNoteTypes());
          if (kind === 'comment') profile.linkedNote.backlinkProperty = 'reference-comments';
          if (kind === 'bibliographic') profile.linkedNote.backlinkProperty = 'reference-bibliographic-notes';
          profile.linkedNote.create = true; profile.linkedNote.update = true; return profile;
        }, name: profile => profile.propertyName || '(unnamed)',
        describe: profile => `${NOTE_LINK_SOURCES[profile.source]} · ${profile.linkedNote.creationMode === 'typed-note-workflows' ? 'Typed Note Workflows destination' : profile.baseDirectory || '/'}${profile.linkedNote.create ? ' · Create missing notes' : ''}${profile.linkedNote.update ? ' · Update properties' : ''}`,
        edit: (profile, save) => new NoteLinkProfileDialog(ctx.owner.app, profile, `${collections ? 'Collections' : 'Tag'} link profile`, save, kind).open(),
      }),
      editableList(ctx, {
        heading: `Map ${label} to property values`, cls: 'zan-settings-metadata-properties', noun: 'property profile',
        read: () => ctx.owner.settings[propertyKey].filter(selected),
        write: profiles => ctx.patch({ [propertyKey]: replaceGroup(ctx.owner.settings[propertyKey], profiles, collections) }),
        create: () => defaultMetadataPropertyProfile(source), name: profile => profile.name || '(unnamed)',
        describe: profile => `${NOTE_LINK_SOURCES[profile.source]} · ${profile.properties.length} properties`,
        edit: (profile, save) => editMetadataPropertyProfile(ctx.owner.app, profile, kind, save),
      }),
      { name: 'Restore defaults', desc: `Remove ${label} link and property profiles for ${kind} notes. Existing notes are kept.`, render: setting => {
        setting.addButton(button => button.setButtonText('Restore defaults').onClick(() => run(ctx, async () => {
          await ctx.patch({ [linkKey]: ctx.owner.settings[linkKey].filter(profile => !selected(profile)),
            [propertyKey]: ctx.owner.settings[propertyKey].filter(profile => !selected(profile)) }); ctx.update();
        })));
      } },
    ],
  };
}
