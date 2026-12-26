import type { AssetLoader } from './assets';
import { LinkedNotes } from './linked-notes';
import { renderNote } from './note';
import { resolveVaultPath } from './paths';
import { PropertyProcessing, PropertyProcessingStopped, type PropertyErrorDecision } from './property-processing';
import { Templates } from './templates';
import { correspondingBibliographicNoteOptions, BibliographicNoteExporter, bibliographicNotePropertyNames, type CorrespondingBibliographicNoteOptions, type BibliographicNotePlan, type BibliographicNoteDestination } from './bibliographic-notes';
import { referenceIdentity } from './reference-records';
import { LinkedNoteCreationCancelled, type TypedNoteIntegration } from './typed-note-workflows';
import { errorMessage, type AnnotationContext, type MissingImagePolicy, type AnnotationNoteDestination, type NoteDestination, type Settings, type VaultStore } from './types';

export interface ExportResult<N extends NoteDestination = AnnotationNoteDestination> {
  notes: N[];
  created: number;
  updated: number;
  unchanged: number;
  skipped: number;
  errors: string[];
  warnings: string[];
  cancelled: boolean;
  bibliographicNotes?: ExportResult<BibliographicNoteDestination>;
}

export interface AnnotationExportOptions {
  baseOverride?: string;
  preserveUnmanagedFields?: boolean;
  missingImagePolicy?: MissingImagePolicy;
  updateOnly?: boolean;
  createOnly?: boolean;
  correspondingBibliographicNotes?: CorrespondingBibliographicNoteOptions;
}

export class AnnotationExporter {
  readonly templates: Templates;
  private readonly markdownLinks: LinkedNotes;

  constructor(private readonly vault: VaultStore, private readonly settings: Settings, private readonly loadAssets: AssetLoader,
    private readonly typedNotes?: TypedNoteIntegration, private readonly decidePropertyError?: PropertyErrorDecision) {
    this.templates = new Templates(vault, settings);
    this.markdownLinks = new LinkedNotes(vault, this.templates, typedNotes);
  }

  async destination(context: AnnotationContext, baseOverride?: string): Promise<AnnotationNoteDestination> {
    return this.templates.annotationDestination(context, this.settings, baseOverride);
  }

  async renderEntry(context: AnnotationContext, base: string, policy: MissingImagePolicy = this.settings.missingImagePolicy, warnings: string[] = []) {
    const scope = { ...context, annotation: { ...context.annotation, image: null as AnnotationContext['annotation']['image'] },
      annotationsBase: base, assets: [] as { key: string; kind: string; path: string; extension: string }[] };
    const assets = await this.loadAssets(context, await this.templates.renderText(this.settings.zoteroDataDirectory, scope), policy === 'export'
      ? error => { warnings.push(`${context.reference.citationKey || context.zt.attachmentKey} / ${context.zt.itemKey}: ${error.message} Continuing without this image.`); } : undefined);
    const files = new Map<string, Uint8Array>();
    for (const asset of assets) {
      const details = { key: asset.key, kind: asset.kind, extension: asset.extension };
      const path = resolveVaultPath(await this.templates.renderTextTemplate('assetPath', this.settings, { ...scope, asset: details }), base, asset.extension, this.settings.maxFilenameLength);
      if (files.has(path) && !Buffer.from(files.get(path)!).equals(asset.bytes)) throw new Error(`Different assets render to ${path}.`);
      files.set(path, asset.bytes); scope.assets.push({ ...details, path });
      if (asset.kind === 'image') scope.annotation.image = { path };
    }
    return { body: await this.templates.renderTextTemplate('body', this.settings, scope), scope, files };
  }

  propertyProcessing(warnings: string[] = []): PropertyProcessing {
    return new PropertyProcessing(this.settings.propertyErrorPolicy, warnings, this.decidePropertyError);
  }

  /** Render the same Markdown as a newly generated annotation note, without writing files. */
  async renderMarkdown(context: AnnotationContext, operation?: PropertyProcessing): Promise<{ text: string; warnings: string[] }> {
    const destination = await this.destination(context);
    const warnings: string[] = [];
    const processing = operation ?? this.propertyProcessing(warnings);
    const entry = await this.renderEntry(destination.context!, destination.annotationsBase!, this.settings.missingImagePolicy, warnings);
    const profiles = await this.markdownLinks.validateProfiles(this.settings.annotationNoteLinks, processing);
    const links = await this.templates.annotationNoteLinks({ ...this.settings, annotationNoteLinks: profiles }, entry.scope, target => this.markdownLinks.resolveTypedTarget(target), processing);
    const properties = await this.templates.properties(this.settings, entry.scope, links, processing);
    return { text: renderNote(undefined, { body: entry.body, properties }), warnings };
  }

  async export(contexts: AnnotationContext[], options: AnnotationExportOptions = {}, onProgress?: (done: number, total: number) => void, signal?: AbortSignal): Promise<ExportResult> {
    const preserve = options.preserveUnmanagedFields ?? this.settings.preserveUnmanagedFields;
    const missingImagePolicy = options.missingImagePolicy ?? this.settings.missingImagePolicy;
    const result: ExportResult = { notes: [], created: 0, updated: 0, unchanged: 0, skipped: 0, errors: [], warnings: [], cancelled: false };
    const processing = new PropertyProcessing(this.settings.propertyErrorPolicy, result.warnings, this.decidePropertyError);
    let corresponding: CorrespondingBibliographicNoteOptions | undefined;
    try { corresponding = correspondingBibliographicNoteOptions(options.correspondingBibliographicNotes); }
    catch (error) { result.errors.push(errorMessage(error)); return result; }
    const destinations = new Map<string, AnnotationNoteDestination[]>();
    const planned: AnnotationNoteDestination[] = [];
    for (const context of new Map(contexts.map(context => [context.zt.stableID, context])).values()) {
      if (signal?.aborted) { result.cancelled = true; return result; }
      try {
        const annotationNote = await this.destination(context, options.baseOverride);
        planned.push(annotationNote);
        destinations.set(annotationNote.path, [...(destinations.get(annotationNote.path) ?? []), annotationNote]);
      } catch (error) { result.errors.push(`${context.zt.itemKey}: ${errorMessage(error)}`); }
    }
    const linkedNotes = new LinkedNotes(this.vault, this.templates, this.typedNotes);
    let bibliographicNoteExporter: BibliographicNoteExporter | undefined;
    let bibliographicNotePlan: BibliographicNotePlan | undefined;
    if (corresponding) {
      const eligible = planned.filter(annotationNote => !(options.createOnly && this.vault.exists(annotationNote.path)) && !(options.updateOnly && !this.vault.exists(annotationNote.path)));
      try {
        bibliographicNoteExporter = new BibliographicNoteExporter(this.vault, this.settings, this.typedNotes, linkedNotes);
        bibliographicNotePlan = await bibliographicNoteExporter.plan(eligible.map(annotationNote => annotationNote.context!), { reservedPaths: new Set(destinations.keys()) }, signal);
      } catch (error) { result.errors.push(errorMessage(error)); return result; }
      if (bibliographicNotePlan.cancelled) { result.cancelled = true; return result; }
      if (bibliographicNotePlan.errors.length) { result.errors.push(...bibliographicNotePlan.errors); return result; }
      if (bibliographicNotePlan.skipped) result.warnings.push(`${bibliographicNotePlan.skipped} annotations have no parent reference; their bibliographic-note links and bibliographic-note creation will be skipped.`);
    }
    const bibliographicNotesByReference = new Map(bibliographicNotePlan?.notes.map(note => [referenceIdentity(note.context), note]));
    const bibliographicNotePaths = new Set(bibliographicNotePlan?.notes.map(note => note.path));
    const successfulReferences = new Set<string>();
    const noteBacklinks = new Map<string, Map<string, string[]>>();
    const bibliographicNoteProperty = corresponding ? { name: corresponding.annotationProperty, type: 'text' as const, template: '[[{{ bibliographicNote.vaultNotePath }}]]' } : undefined;
    const propertySettings = corresponding ? { ...this.settings, properties: this.settings.properties.flatMap(row =>
      row.name.trim() !== corresponding.annotationProperty ? [row] : corresponding.setAnnotationProperty ? [bibliographicNoteProperty!] : []) } : this.settings;
    if (corresponding?.setAnnotationProperty && !propertySettings.properties.some(row => row.name.trim() === corresponding.annotationProperty)) {
      propertySettings.properties = [...propertySettings.properties, bibliographicNoteProperty!];
    }
    const writtenAssets = new Map<string, Uint8Array>();
    let profiles;
    try { profiles = await linkedNotes.validateProfiles(this.settings.annotationNoteLinks, processing); }
    catch (error) { result.errors.push(errorMessage(error)); result.cancelled = error instanceof PropertyProcessingStopped; return result; }
    const linkedPaths = new Set<string>();
    for (const [index, destination] of planned.entries()) {
      if (signal?.aborted) { result.cancelled = true; break; }
      const context = destination.context!;
      const path = destination.path;
      try {
        if (destinations.get(path)!.length > 1) throw new Error(`Multiple annotations render to ${path}. Give them distinct filenames in the template.`);
        const exists = this.vault.exists(path);
        if (options.updateOnly && !exists) { result.skipped++; continue; }
        if (options.createOnly && exists) { result.skipped++; continue; }
        const bibliographicNote = bibliographicNotesByReference.get(referenceIdentity(context));
        const scope = bibliographicNote ? { ...context, reference: bibliographicNote.context.reference, bibliographicNote: bibliographicNote.context.bibliographicNote, bibliographicNotesBase: bibliographicNote.context.bibliographicNotesBase } : context;
        const entry = await this.renderEntry(scope, destination.annotationsBase!, missingImagePolicy, result.warnings);
        const backlinkProperty = bibliographicNote && corresponding?.addBacklinks
          ? await this.templates.renderBacklinkProperty(corresponding.backlinkProperty, entry.scope, bibliographicNotePropertyNames(this.settings), processing) : undefined;
        const reserved = new Set([...destinations.keys(), ...bibliographicNotePaths, ...entry.files.keys(), ...writtenAssets.keys()]);
        const links = await this.templates.annotationNoteLinks({ ...this.settings, annotationNoteLinks: profiles }, entry.scope, target => linkedNotes.resolveTypedTarget(target), processing);
        const mappings = corresponding && !bibliographicNote ? { ...propertySettings,
          properties: propertySettings.properties.filter(row => row.name.trim() !== corresponding.annotationProperty) } : propertySettings;
        const annotationNote = { ...entry, properties: await this.templates.properties(mappings, entry.scope, links, processing) };
        const linkedWrites = await linkedNotes.prepare(links.targets, path,
          reserved, signal, processing);
        const plannedAssets = annotationNote.files;
        for (const [assetPath, bytes] of plannedAssets) {
          if (linkedPaths.has(assetPath)) throw new Error(`An asset path collides with a linked note: ${assetPath}`);
          if (destinations.has(assetPath)) throw new Error(`An asset path collides with an annotation note: ${assetPath}`);
          if (bibliographicNotePaths.has(assetPath)) throw new Error(`An asset path collides with a bibliographic note: ${assetPath}`);
          const other = writtenAssets.get(assetPath);
          if (other && !Buffer.from(other).equals(bytes)) throw new Error(`Different assets render to ${assetPath}. Give them distinct filenames in the template.`);
        }
        const oldText = exists ? await this.vault.read(path) : undefined;
        const newText = renderNote(oldText, annotationNote, preserve);
        if (signal?.aborted) { result.cancelled = true; break; }
        for (const [assetPath, bytes] of plannedAssets) {
          if (!this.vault.exists(assetPath)) await this.vault.createBinary(assetPath, bytes);
          else if (!Buffer.from(await this.vault.readBinary(assetPath)).equals(bytes)) await this.vault.writeBinary(assetPath, bytes);
          writtenAssets.set(assetPath, bytes);
        }
        if (!exists) { await this.vault.create(path, newText); result.created++; }
        else if (oldText === newText) result.unchanged++;
        else { await this.vault.process(path, current => renderNote(current, annotationNote, preserve)); result.updated++; }
        result.notes.push(destination);
        if (bibliographicNote) {
          successfulReferences.add(referenceIdentity(bibliographicNote.context));
          if (backlinkProperty !== undefined) {
            const backlinks = noteBacklinks.get(bibliographicNote.path) ?? new Map<string, string[]>();
            backlinks.set(backlinkProperty, [...backlinks.get(backlinkProperty) ?? [], `[[${path}]]`]);
            noteBacklinks.set(bibliographicNote.path, backlinks);
          }
        }
        for (const write of linkedWrites) {
          linkedPaths.add(write.path);
          try { await linkedNotes.write(write); }
          catch (error) { result.errors.push(`${context.zt.itemKey}: ${errorMessage(error)}`); }
        }
      } catch (error) {
        if (error instanceof LinkedNoteCreationCancelled) { result.cancelled = true; break; }
        result.errors.push(`${context.reference.citationKey ?? context.zt.attachmentKey} / ${context.zt.itemKey}: ${errorMessage(error)}`);
        if (error instanceof PropertyProcessingStopped) { result.cancelled = true; break; }
      }
      finally { onProgress?.(index + 1, planned.length); }
    }
    if (corresponding && bibliographicNotePlan && bibliographicNoteExporter && !result.cancelled && !signal?.aborted) {
      result.bibliographicNotes = await bibliographicNoteExporter.exportPlan({ ...bibliographicNotePlan, skipped: 0,
        notes: bibliographicNotePlan.notes.filter(note => successfulReferences.has(referenceIdentity(note.context))) }, {
        propertyProcessing: processing,
        // Metadata notes may be shared by annotations and their reference; only primary outputs are exclusive.
        reservedPaths: new Set([...destinations.keys(), ...writtenAssets.keys()]),
        ...(corresponding.addBacklinks ? { noteBacklinks } : {}),
      }, undefined, signal);
      result.errors.push(...result.bibliographicNotes.errors.map(error => `Bibliographic notes: ${error}`));
      result.warnings.push(...result.bibliographicNotes.warnings);
      result.cancelled = result.bibliographicNotes.cancelled;
    }
    return result;
  }
}
