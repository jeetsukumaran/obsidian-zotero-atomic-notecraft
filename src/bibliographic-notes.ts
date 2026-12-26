import { referenceIdentity } from './reference-records';
import type { ExportResult } from './exporter';
import { LinkedNotes } from './linked-notes';
import { appendBacklinks, parseNote, renderNote } from './note';
import { resolveNoteLinks } from './note-links';
import { referenceContext } from './note-destinations';
import { validateBacklinkProperty } from './properties';
import { PropertyProcessing, PropertyProcessingStopped, type PropertyErrorDecision } from './property-processing';
import { Templates } from './templates';
import { LinkedNoteCreationCancelled, type TypedNoteIntegration } from './typed-note-workflows';
import { errorMessage, type Json, type NoteLinkContext, type ReferenceContext, type Settings, type VaultStore } from './types';

export interface CorrespondingBibliographicNoteOptions {
  enabled: boolean;
  setAnnotationProperty: boolean;
  annotationProperty: string;
  addBacklinks: boolean;
  backlinkProperty: string;
}

export function defaultCorrespondingBibliographicNotes(settings: Settings): CorrespondingBibliographicNoteOptions {
  return { enabled: false, setAnnotationProperty: true, annotationProperty: 'reference-bibliographic-note', addBacklinks: true,
    backlinkProperty: settings.correspondingBibliographicNoteBacklinkProperty };
}

export function bibliographicNotePropertyNames(settings: Settings): string[] {
  return [...settings.bibliographicNoteProperties.map(row => row.name), ...settings.bibliographicNoteLinks.map(profile => profile.propertyName),
    ...settings.bibliographicNoteMetadataProperties.flatMap(profile => profile.properties.map(row => row.name))];
}

/** Preserve Liquid templates for per-annotation evaluation, including names that resolve to blank. */
export function correspondingBibliographicNoteOptions(options: CorrespondingBibliographicNoteOptions | undefined): CorrespondingBibliographicNoteOptions | undefined {
  return options?.enabled ? { ...options, annotationProperty: options.annotationProperty.trim() } : undefined;
}

/** Preserve workbench order while deduplicating parent references across attachments. */
export function bibliographicNoteTargets(contexts: NoteLinkContext[]): { references: ReferenceContext[]; skipped: number } {
  const references = new Map<string, ReferenceContext>();
  const skipped = new Set<string>();
  for (const context of contexts) {
    const reference = referenceContext(context);
    if (!reference) { skipped.add('annotation' in context ? context.zt.stableID : referenceIdentity(context)); continue; }
    const id = referenceIdentity(context);
    if (references.has(id)) continue;
    references.set(id, reference);
  }
  return { references: [...references.values()], skipped: skipped.size };
}

export interface BibliographicNoteDestination { path: string; title: string; context: ReferenceContext; exists: boolean; }
export interface BibliographicNotePlan { notes: BibliographicNoteDestination[]; reservedPaths: string[]; skipped: number; errors: string[]; cancelled: boolean; }
export interface BibliographicNoteExportOptions {
  propertyProcessing?: PropertyProcessing;
  baseOverride?: string;
  preserveUnmanagedFields?: boolean;
  reservedPaths?: Set<string>;
  createOnly?: boolean;
  /** Bibliographic-note path -> rendered property name -> links from successfully written Annotation or Comment notes. */
  noteBacklinks?: Map<string, Map<string, string[]>>;
}

export class BibliographicNoteExporter {
  private readonly templates: Templates;

  constructor(private readonly vault: VaultStore, private readonly settings: Settings, private readonly typedNotes?: TypedNoteIntegration,
    private readonly sharedLinkedNotes?: LinkedNotes, private readonly decidePropertyError?: PropertyErrorDecision) {
    this.templates = new Templates(vault, settings);
  }

  async destination(context: ReferenceContext, baseOverride?: string): Promise<BibliographicNoteDestination> {
    const note = await this.templates.bibliographicNoteDestination(context, this.settings, baseOverride);
    return { ...note, exists: this.vault.exists(note.path) };
  }

  async plan(contexts: NoteLinkContext[], options: BibliographicNoteExportOptions = {}, signal?: AbortSignal): Promise<BibliographicNotePlan> {
    const { references, skipped } = bibliographicNoteTargets(contexts);
    const plan: BibliographicNotePlan = { notes: [], reservedPaths: [], skipped, errors: [], cancelled: false };
    const planned: BibliographicNoteDestination[] = [];
    const destinations = new Map<string, number>();
    for (const context of references) {
      if (signal?.aborted) { plan.cancelled = true; return plan; }
      try {
        const note = await this.destination(context, options.baseOverride);
        planned.push(note);
        destinations.set(note.path, (destinations.get(note.path) ?? 0) + 1);
      } catch (error) { plan.errors.push(`${context.zt.referenceKey}: ${errorMessage(error)}`); }
    }
    plan.reservedPaths = [...destinations.keys()];
    for (const note of planned) {
      if (destinations.get(note.path)! > 1) plan.errors.push(`${note.context.zt.referenceKey}: Multiple references render to ${note.path}. Give them distinct filenames in the template.`);
      else if (options.reservedPaths?.has(note.path)) plan.errors.push(`${note.context.zt.referenceKey}: A bibliographic note collides with another output: ${note.path}`);
      else plan.notes.push(note);
    }
    return plan;
  }

  async export(contexts: NoteLinkContext[], options: BibliographicNoteExportOptions = {},
    onProgress?: (done: number, total: number) => void, signal?: AbortSignal): Promise<ExportResult<BibliographicNoteDestination>> {
    return this.exportPlan(await this.plan(contexts, options, signal), options, onProgress, signal);
  }

  async exportPlan(plan: BibliographicNotePlan, options: BibliographicNoteExportOptions = {},
    onProgress?: (done: number, total: number) => void, signal?: AbortSignal): Promise<ExportResult<BibliographicNoteDestination>> {
    const result: ExportResult<BibliographicNoteDestination> = { notes: [], created: 0, updated: 0, unchanged: 0, skipped: plan.skipped, errors: [...plan.errors], warnings: [], cancelled: plan.cancelled };
    const processing = options.propertyProcessing ?? new PropertyProcessing(this.settings.propertyErrorPolicy, result.warnings, this.decidePropertyError);
    if (plan.skipped) result.warnings.push(`${plan.skipped} annotations have no parent reference and were skipped.`);
    if (plan.cancelled) return result;
    const linkedNotes = this.sharedLinkedNotes ?? new LinkedNotes(this.vault, this.templates, this.typedNotes);
    let profiles;
    try { profiles = await linkedNotes.validateProfiles(this.settings.bibliographicNoteLinks, processing); }
    catch (error) { result.errors.push(errorMessage(error)); result.cancelled = error instanceof PropertyProcessingStopped; return result; }
    const reserved = new Set([...plan.reservedPaths, ...options.reservedPaths ?? []]);
    const preserve = options.preserveUnmanagedFields ?? this.settings.bibliographicNotePreserveUnmanagedFields;
    for (const [index, destination] of plan.notes.entries()) {
      if (signal?.aborted) { result.cancelled = true; break; }
      const { path, title, context } = destination;
      try {
        if (options.createOnly && this.vault.exists(path)) { result.unchanged++; result.notes.push({ path, title, context, exists: true }); continue; }
        if (options.reservedPaths?.has(path)) throw new Error(`A bibliographic note collides with another output: ${path}`);
        const backlinks = new Map(options.noteBacklinks?.get(path));
        const body = await this.templates.renderTextTemplate('bibliographicNoteBody', this.settings, context);
        const links = await resolveNoteLinks(profiles, context,
          (template, scope) => this.templates.renderText(template, scope), target => linkedNotes.resolveTypedTarget(target), processing);
        const note = { body, properties: await this.templates.noteProperties('bibliographic', this.settings, context, links, processing) };
        for (const name of backlinks.keys()) {
          try { validateBacklinkProperty(name, Object.keys(note.properties)); }
          catch (error) { await processing.failure(error, `Bibliographic-note backlink “${name}”`); backlinks.delete(name); }
        }
        const linkedWrites = await linkedNotes.prepare(links.targets, path, reserved, signal, processing);
        const exists = this.vault.exists(path);
        if (options.createOnly && exists) { result.unchanged++; result.notes.push({ path, title, context, exists: true }); continue; }
        const oldText = exists ? await this.vault.read(path) : undefined;
        const render = (current?: string): string => {
          if (!backlinks?.size) return renderNote(current, note, preserve);
          const previous = current ? (parseNote(current).document.toJS({ maxAliasCount: 50 }) ?? {}) as Record<string, Json> : {};
          const values = Object.fromEntries([...backlinks].map(([property, links]) =>
            [property, appendBacklinks(Object.hasOwn(previous, property) ? previous[property] : undefined, links, property)]));
          return renderNote(current, { ...note, properties: { ...note.properties, ...values } }, preserve);
        };
        const text = render(oldText);
        if (signal?.aborted) { result.cancelled = true; break; }
        if (!exists) { await this.vault.create(path, text); result.created++; }
        else if (oldText === text) result.unchanged++;
        else { await this.vault.process(path, render); result.updated++; }
        result.notes.push({ path, title, context, exists: true });
        for (const write of linkedWrites) {
          try { await linkedNotes.write(write); }
          catch (error) { result.errors.push(`${context.zt.referenceKey}: ${errorMessage(error)}`); }
        }
      } catch (error) {
        if (error instanceof LinkedNoteCreationCancelled) { result.cancelled = true; break; }
        result.errors.push(`${context.zt.referenceKey}: ${errorMessage(error)}`);
        if (error instanceof PropertyProcessingStopped) { result.cancelled = true; break; }
      } finally { onProgress?.(index + 1, plan.notes.length); }
    }
    return result;
  }
}
