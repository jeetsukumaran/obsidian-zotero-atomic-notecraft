import { validateLinkTitle, type LinkedNoteInput, type LinkedNoteTarget } from './note-links';
import type { Templates } from './templates';
import { loadTypeRules, resolveMappedNote, type TypeRule } from './type-mappings';
import { LinkedNoteCreationCancelled, validateTypedNoteSettings, type PreparedTypedNote, type TypedNoteIntegration, type UnmatchedTagChoice } from './typed-note-workflows';
import type { LinkedNoteSettings, VaultStore } from './types';

/** One export's type/title mapping and TNW preparation, shared by every note surface. */
export class TypedNoteResolver {
  private readonly rules = new Map<LinkedNoteSettings, TypeRule[]>();
  private readonly unmatched = new Map<string, UnmatchedTagChoice>();
  private allUnmatched?: UnmatchedTagChoice;
  private readonly prepared = new Map<string, PreparedTypedNote>();
  private readonly destinationTypes = new Map<string, string>();

  constructor(private readonly vault: VaultStore, private readonly templates: Templates, private readonly integration?: TypedNoteIntegration) {}

  async validate(settings: LinkedNoteSettings): Promise<void> {
    validateTypedNoteSettings(settings, this.integration?.client());
    this.rules.set(settings, await loadTypeRules(settings, path => this.vault.read(path)));
  }

  /** Resolve without creating files, including when creation is disabled or exporting Markdown. */
  async resolve(input: LinkedNoteInput): Promise<LinkedNoteTarget | undefined> {
    let settings = input.settings;
    const client = this.integration?.client();
    validateTypedNoteSettings(settings, client);
    let mappedTitle: string | undefined;
    if (settings.typeSource !== 'fixed') {
      let rules = this.rules.get(settings);
      if (!rules) {
        rules = await loadTypeRules(settings, path => this.vault.read(path));
        this.rules.set(settings, rules);
      }
      const mapped = resolveMappedNote(rules, input.sourceName, client!.getNoteTypes());
      let noteType = mapped?.noteType;
      mappedTitle = mapped?.title;
      if (!noteType) {
        let choice = this.allUnmatched ?? this.unmatched.get(input.sourceName);
        if (!choice) {
          choice = await this.integration!.chooseUnmatched(input.sourceName, client!.getNoteTypes());
          if (!choice) throw new LinkedNoteCreationCancelled();
          this.unmatched.set(input.sourceName, choice);
          if (choice.applyToAll) this.allUnmatched = choice;
        }
        if (!choice.noteType) return undefined;
        if (!client!.getNoteTypes().includes(choice.noteType)) throw new Error('Choose an available linked note type.');
        noteType = choice.noteType;
      }
      settings = { ...settings, noteType, typeSource: 'fixed' };
    }
    const title = (mappedTitle ?? (settings.titleTemplate.trim()
      ? await this.templates.renderText(settings.titleTemplate, input.scope) : input.sourceName)).trim();
    if (!title) throw new Error(`The typed note title for “${input.sourceName}” is empty. Set a note title template or mapping title that produces text.`);
    validateLinkTitle(title);
    const key = JSON.stringify([settings.noteType, title]);
    let prepared = this.prepared.get(key);
    if (!prepared) {
      prepared = await client!.prepareNote({ noteType: settings.noteType, title });
      const otherType = this.destinationTypes.get(prepared.path);
      if (otherType && otherType !== settings.noteType) throw new Error(`Linked note ${prepared.path}: Profiles resolving to the same destination must select the same type.`);
      this.destinationTypes.set(prepared.path, settings.noteType);
      this.prepared.set(key, prepared);
    }
    return { ...input, settings, path: prepared.path, preparedNote: prepared,
      scope: { ...input.scope, targetPath: prepared.path, targetTitle: title } };
  }
}
