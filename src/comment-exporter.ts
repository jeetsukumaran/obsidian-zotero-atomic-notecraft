import { extname } from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { BibliographicNoteExporter, bibliographicNotePropertyNames } from './bibliographic-notes';
import { commentMarkdown } from './comment-content';
import type { ExportResult } from './exporter';
import { LinkedNotes } from './linked-notes';
import { resolveNoteLinks } from './note-links';
import { renderNote, updateProperties } from './note';
import { resolveVaultPath } from './paths';
import { PropertyProcessing, PropertyProcessingStopped, type PropertyErrorDecision } from './property-processing';
import { referenceIdentity } from './reference-records';
import { Templates } from './templates';
import { LinkedNoteCreationCancelled, type TypedNoteIntegration } from './typed-note-workflows';
import { errorMessage, libraryKey, type Catalog, type CommentContext, type NoteDestination, type Settings, type VaultStore, type ZoteroSource } from './types';

export interface CommentDestination extends NoteDestination { context: CommentContext; }
export interface CommentExportOptions { createOnly?: boolean; updateOnly?: boolean; baseOverride?: string; bibliographicNotes?: boolean; }

/** Comment outputs share destinations, properties, linked notes, and bibliography infrastructure. */
export class CommentExporter {
  readonly templates: Templates;
  private readonly linked: LinkedNotes;
  constructor(private readonly vault: VaultStore, private readonly settings: Settings, private readonly catalog: Catalog,
    private readonly source: ZoteroSource, private readonly typed?: TypedNoteIntegration, private readonly decide?: PropertyErrorDecision) {
    this.templates = new Templates(vault, settings);
    this.linked = new LinkedNotes(vault, this.templates, typed);
  }
  destination(context: CommentContext, baseOverride?: string): Promise<CommentDestination> {
    return this.templates.commentDestination(context, this.settings, baseOverride);
  }
  async renderContent(context: CommentContext, inlineImages = false, warnings: string[] = []) {
    const files = new Map<string, Uint8Array>(), replacements = new Map<string, string>();
    const embeddedImages = new Set<string>();
    const keys = new Set<string>();
    commentMarkdown(context.comment.note, ({ key }) => { keys.add(key); return ''; });
    for (const key of keys) {
      try {
        if (!this.settings.importImages) { replacements.set(key, ''); continue; }
        const item = this.catalog.items.find(record => libraryKey(record.library, record.key) === libraryKey(context.raw.comment.library, key)
          && record.data.itemType === 'attachment' && record.data.linkMode === 'embedded_image' && record.data.parentItem === context.zt.itemKey && !record.data.deleted);
        if (!item) throw new Error(`Embedded image ${key} is unavailable in this Comment note.`);
        const url = new URL(await this.source.attachmentFileURL(item));
        if (url.protocol !== 'file:' || url.hostname && url.hostname !== 'localhost') throw new Error(`Embedded image ${key} is not a local file.`);
        const file = fileURLToPath(url), extension = extname(file).slice(1).toLowerCase();
        if (!['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif'].includes(extension)) throw new Error(`Unsupported embedded image format: ${extension}`);
        const bytes = await readFile(file);
        const path = resolveVaultPath(`${context.zt.libraryIdentity}/${context.zt.itemKey}/${key}`, `${context.commentsBase || this.settings.commentsBase}/_assets`, extension, this.settings.maxFilenameLength);
        files.set(path, bytes);
        const uri = `data:image/${extension === 'jpg' ? 'jpeg' : extension};base64,${bytes.toString('base64')}`;
        if (inlineImages) embeddedImages.add(uri);
        replacements.set(key, inlineImages ? `![Note image](${uri})` : `![[${path}]]`);
      } catch (error) {
        if (this.settings.missingImagePolicy === 'abort') throw error;
        warnings.push(errorMessage(error)); replacements.set(key, `[Image ${key} unavailable]`);
      }
    }
    const scope = { ...context, comment: { ...context.comment, note: commentMarkdown(context.comment.note, ({ key }) => replacements.get(key) ?? '') } };
    return { scope, files, embeddedImages };
  }
  async renderEntry(context: CommentContext, inlineImages = false, warnings: string[] = []) {
    const entry = await this.renderContent(context, inlineImages, warnings);
    return { ...entry, body: await this.templates.renderTextTemplate('commentBody', this.settings, entry.scope) };
  }
  private async render(context: CommentContext, processing: PropertyProcessing, warnings: string[], inlineImages = false) {
    const entry = await this.renderEntry(context, inlineImages, warnings);
    const profiles = await this.linked.validateProfiles(this.settings.commentNoteLinks, processing);
    const links = await resolveNoteLinks(profiles, entry.scope,
      (text, scope) => this.templates.renderText(text, scope), target => this.linked.resolveTypedTarget(target), processing);
    const properties = await this.templates.noteProperties('comment', this.settings, entry.scope, links, processing);
    return { ...entry, properties, links };
  }
  async renderMarkdown(context: CommentContext): Promise<{ text: string; warnings: string[] }> {
    const warnings: string[] = [], processing = new PropertyProcessing(this.settings.propertyErrorPolicy, warnings, this.decide);
    const entry = await this.render((await this.destination(context)).context, processing, warnings, true);
    return { text: renderNote(undefined, entry), warnings };
  }
  async export(contexts: CommentContext[], options: CommentExportOptions = {}, signal?: AbortSignal): Promise<ExportResult<CommentDestination>> {
    const result: ExportResult<CommentDestination> = { notes: [], created: 0, updated: 0, unchanged: 0, skipped: 0, errors: [], warnings: [], cancelled: false };
    const processing = new PropertyProcessing(this.settings.propertyErrorPolicy, result.warnings, this.decide);
    const planned: CommentDestination[] = [];
    for (const context of new Map(contexts.map(context => [context.zt.stableID, context])).values()) {
      if (signal?.aborted) { result.cancelled = true; return result; }
      try { planned.push(await this.destination(context, options.baseOverride)); }
      catch (error) { result.errors.push(`${context.zt.itemKey}: ${errorMessage(error)}`); }
    }
    const bibliography = new BibliographicNoteExporter(this.vault, this.settings, this.typed, this.linked, this.decide);
    const reserved = new Set(planned.map(note => note.path));
    const bibPlan = await bibliography.plan(planned.map(note => note.context), { reservedPaths: reserved }, signal);
    if (bibPlan.errors.length || bibPlan.cancelled) { result.errors.push(...bibPlan.errors); result.cancelled = bibPlan.cancelled; return result; }
    bibPlan.notes.forEach(note => reserved.add(note.path));
    const backlinks = new Map<string, Map<string, string[]>>(), successful = new Set<string>();
    const writtenAssets = new Map<string, Uint8Array>();
    for (const destination of planned) {
      if (signal?.aborted) { result.cancelled = true; break; }
      const { path, context } = destination;
      try {
        if (planned.filter(note => note.path === path).length > 1) throw new Error(`Multiple child notes render to ${path}. Choose distinct filenames.`);
        const exists = this.vault.exists(path);
        if (options.createOnly && exists || options.updateOnly && !exists) { result.skipped++; continue; }
        const entry = await this.render(context, processing, result.warnings);
        const backlink = await this.templates.renderBacklinkProperty(this.settings.commentBacklinkProperty, entry.scope, bibliographicNotePropertyNames(this.settings), processing);
        for (const [asset, bytes] of entry.files) {
          if (reserved.has(asset)) throw new Error(`An image collides with a generated note: ${asset}`);
          const previous = writtenAssets.get(asset);
          if (previous && !Buffer.from(previous).equals(bytes)) throw new Error(`Different images render to ${asset}.`);
          if (this.vault.exists(asset) && !Buffer.from(await this.vault.readBinary(asset)).equals(bytes)) throw new Error(`Image destination contains different content: ${asset}`);
        }
        const linkedWrites = await this.linked.prepare(entry.links.targets, path, new Set([...reserved, ...entry.files.keys(), ...writtenAssets.keys()]), signal, processing);
        const old = exists ? await this.vault.read(path) : undefined, text = renderNote(old, entry, this.settings.commentPreserveUnmanagedFields);
        if (signal?.aborted) { result.cancelled = true; break; }
        for (const [asset, bytes] of entry.files) { if (!this.vault.exists(asset)) await this.vault.createBinary(asset, bytes); writtenAssets.set(asset, bytes); }
        if (!exists) { await this.vault.create(path, text); result.created++; }
        else if (old === text) result.unchanged++;
        else { await this.vault.process(path, current => renderNote(current, entry, this.settings.commentPreserveUnmanagedFields)); result.updated++; }
        result.notes.push(destination); successful.add(referenceIdentity(context));
        if (backlink) {
          const bibPath = context.bibliographicNote!.vaultNotePath!;
          const properties = backlinks.get(bibPath) ?? new Map<string, string[]>();
          properties.set(backlink, [...properties.get(backlink) ?? [], `[[${path}]]`]); backlinks.set(bibPath, properties);
        }
        for (const write of linkedWrites) { reserved.add(write.path); await this.linked.write(write); }
      } catch (error) {
        result.errors.push(`${context.zt.itemKey}: ${errorMessage(error)}`);
        if (error instanceof PropertyProcessingStopped || error instanceof LinkedNoteCreationCancelled) { result.cancelled = true; break; }
      }
    }
    if (!result.cancelled && !signal?.aborted) {
      if (options.bibliographicNotes) {
        result.bibliographicNotes = await bibliography.exportPlan({ ...bibPlan, notes: bibPlan.notes.filter(note => successful.has(referenceIdentity(note.context))) },
          { noteBacklinks: backlinks, propertyProcessing: processing, reservedPaths: new Set([...planned.map(note => note.path), ...writtenAssets.keys()]) }, undefined, signal);
        result.errors.push(...result.bibliographicNotes.errors); result.warnings.push(...result.bibliographicNotes.warnings); result.cancelled = result.bibliographicNotes.cancelled;
      } else for (const [path, properties] of backlinks) if (this.vault.exists(path)) {
        try { await this.vault.processFrontMatter(path, current => { for (const [property, links] of properties) for (const link of links) updateProperties(current, {}, { property, link }); }); }
        catch (error) { result.errors.push(`${path}: ${errorMessage(error)}`); }
      }
    }
    return result;
  }
}
