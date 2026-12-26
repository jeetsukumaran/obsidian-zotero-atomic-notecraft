import { updateNoteProperties, updateProperties, type Backlink } from './note';
import { validateNoteLinkMapping, type LinkedNoteInput, type LinkedNoteTarget } from './note-links';
import { PropertyOutput, PropertyProcessing, PropertyProcessingStopped } from './property-processing';
import type { Templates } from './templates';
import { TypedNoteResolver } from './typed-note-resolver';
import { LinkedNoteCreationCancelled, validateTypedNoteSettings, type TypedNoteIntegration } from './typed-note-workflows';
import { errorMessage, propertyName, type Json, type LinkedNoteProperty, type LinkedNoteSettings, type NoteLinkMapping, type VaultStore } from './types';

interface PropertyUpdate {
  properties: Record<string, Json>;
  backlink?: Backlink;
  updateExisting: boolean;
  rules: LinkedNoteProperty[];
}
export interface LinkedNoteWrite {
  path: string;
  create: boolean;
  text: string;
  updates: PropertyUpdate[];
  newlyCreated?: boolean;
  typeAssignment?: { property: string; value: string };
}

/** Preflight linked files before annotation writes; merge properties against current text at commit. */
export class LinkedNotes {
  private readonly typedResolver: TypedNoteResolver;

  constructor(private readonly vault: VaultStore, private readonly templates: Templates, private readonly typedNotes?: TypedNoteIntegration) {
    this.typedResolver = new TypedNoteResolver(vault, templates, typedNotes);
  }

  /** Check profile and rule syntax before writes; matched targets use the current type list. */
  async validateProfiles(profiles: NoteLinkMapping[], processing: PropertyProcessing): Promise<NoteLinkMapping[]> {
    const valid: NoteLinkMapping[] = [];
    for (const profile of profiles) {
      try {
        validateNoteLinkMapping(profile, false);
        await this.typedResolver.validate(profile.linkedNote);
        valid.push(profile);
      } catch (error) { await processing.failure(error, `Metadata link profile “${profile.propertyName}”`); }
    }
    return valid;
  }

  /** Typed destinations are prepared by TNW even when no linked files will be written. */
  resolveTypedTarget(input: LinkedNoteInput): Promise<LinkedNoteTarget | undefined> {
    return this.typedResolver.resolve(input);
  }

  async prepare(targets: LinkedNoteTarget[], sourcePath: string, reservedPaths: ReadonlySet<string>, signal?: AbortSignal, processing = new PropertyProcessing()): Promise<LinkedNoteWrite[]> {
    const writes = new Map<string, LinkedNoteWrite>();
    const creationModes = new Map<string, LinkedNoteSettings['creationMode']>();
    for (const target of targets) {
      if (!target.settings.create || this.vault.exists(target.path)) continue;
      const previous = creationModes.get(target.path);
      if (previous && previous !== target.settings.creationMode) throw new Error(`Linked note ${target.path}: Profiles creating the same note must use the same creation method.`);
      creationModes.set(target.path, target.settings.creationMode);
    }
    for (const target of targets) {
      try {
        if (signal?.aborted) throw new LinkedNoteCreationCancelled();
        const settings = target.settings;
        const previous = writes.get(target.path);
        let exists = !!previous || this.vault.exists(target.path);
        let newlyCreated = !!previous?.newlyCreated;
        if (exists ? !settings.update && !settings.backlinkEnabled && !newlyCreated && !previous?.create : !settings.create) continue;
        if (reservedPaths.has(target.path)) throw new Error('The destination collides with an generated note or asset.');
        let typeAssignment = previous?.typeAssignment;
        if (!exists && settings.creationMode === 'template') {
          const client = this.typedNotes?.client();
          validateTypedNoteSettings(settings, client);
          if (settings.noteType) typeAssignment = { property: propertyName(client!.getNoteTypePropertyName()), value: settings.noteType };
        }
        if (previous?.create && settings.noteType && typeAssignment && settings.noteType !== typeAssignment.value) {
          throw new Error('Profiles creating the same linked note must assign the same type.');
        }
        const client = this.typedNotes?.client();
        const typeProperty = typeAssignment?.property ?? (client && settings.create && (settings.creationMode === 'typed-note-workflows' || settings.noteType)
          ? propertyName(client.getNoteTypePropertyName()) : undefined);
        const configuredRules = !exists || newlyCreated || previous?.create || settings.update ? structuredClone(settings.properties) : [];
        const output = await this.templates.renderPropertyRows(configuredRules, target.scope, undefined, processing,
          new PropertyOutput(new Set([typeProperty].filter((name): name is string => name !== undefined))), `Linked note ${target.path}, property`);
        const properties = output.values, rules = [...output.rules.values()];
        const backlinkProperty = settings.backlinkEnabled ? await this.templates.renderBacklinkProperty(settings.backlinkProperty, target.scope,
          [...Object.keys(properties), ...(typeProperty ? [typeProperty] : [])], processing) : undefined;
        if (!exists && settings.creationMode === 'typed-note-workflows') {
          if (!target.preparedNote) throw new Error('Resolve the typed note destination before creating it.');
          // Additions and collisions have been validated before native creation.
          if (signal?.aborted) throw new LinkedNoteCreationCancelled();
          await target.preparedNote.create();
          exists = true;
          newlyCreated = true;
        }
        const text = previous?.text ?? (exists ? await this.vault.read(target.path)
          : await this.templates.renderTextSource(settings.source, settings.template, settings.templatePath, target.scope));
        const backlink = backlinkProperty === undefined ? undefined : { property: backlinkProperty, link: `[[${sourcePath}]]` };
        let updated = updateNoteProperties(text, properties, backlink, rules);
        if (typeAssignment) updated = updateNoteProperties(updated, { [typeAssignment.property]: typeAssignment.value });
        const update = { properties, backlink, rules, updateExisting: settings.update };
        writes.set(target.path, { path: target.path, create: previous?.create ?? !exists, text: updated,
          updates: [...(previous?.updates ?? []), update], typeAssignment, newlyCreated });
      } catch (error) {
        if (error instanceof LinkedNoteCreationCancelled || error instanceof PropertyProcessingStopped) throw error;
        throw new Error(`Linked note ${target.path}: ${errorMessage(error)}`);
      }
    }
    return [...writes.values()];
  }

  async write(plan: LinkedNoteWrite): Promise<void> {
    try {
      if (plan.create && !this.vault.exists(plan.path)) {
        try {
          await this.vault.create(plan.path, plan.text);
          return;
        }
        catch (error) { if (!this.vault.exists(plan.path)) throw error; }
      }
      // Another writer may have created the destination since preparation. Its body takes precedence.
      const updates = plan.create ? plan.updates.map(update => update.updateExisting ? update : { ...update, properties: {}, rules: [] }) : plan.updates;
      if (!updates.length) return;
      const apply = (text: string): string => updates.reduce((current, update) => updateNoteProperties(current, update.properties, update.backlink, update.rules), text);
      const current = await this.vault.read(plan.path);
      if (apply(current) !== current) await this.vault.processFrontMatter(plan.path, properties => {
        for (const update of updates) updateProperties(properties, update.properties, update.backlink, update.rules);
      });
    } catch (error) { throw new Error(`Linked note ${plan.path}: ${errorMessage(error)}`); }
  }
}
