import { clipboard, dialog } from '@electron/remote';
import { shell } from 'electron';
import { ButtonComponent, Modal, Notice, TFile, type App } from 'obsidian';
import { writeFile } from 'node:fs/promises';
import { basename } from 'node:path';
import type AtomicNotecraftPlugin from '../main';
import { CommentExporter } from '../comment-exporter';
import { ObsidianStore } from '../obsidian-store';
import { RichContentRenderer } from '../rich-content';
import { errorMessage, stringValue, type AttachmentContext, type CommentContext, type ItemContext } from '../types';
import { attachmentPath, attachmentRenameFilename, copyAttachments } from '../workbench/attachments';
import { defaultFormatting, documentExtension, renderDocument, type DocumentFormat } from '../workbench/documents';
import { contextID } from '../workbench/items';
import { printPDF } from '../workbench/pdf';
import { type WorkbenchSnapshot } from '../workbench/session';
import type { ExportTable } from '../workbench/tabular';
import { AttachmentWriter, CommentWriter, changedTags, type TagOrDeleteWrite, type AttachmentTitleWrite, type WriteReview, type WriteOutcome } from '../workbench/writes';
import { tagNames } from './annotation-review';
import { exportTable } from './export-fields';
import { propertyErrorDecision } from './property-error-dialog';
import { reviewOperation, type ReviewCell } from './review-dialog';
import { SettingsEditor, textField, toggleField } from './settings/editor';
import { typedNoteIntegration } from './typed-note-integration';
import { chooseVaultNoteLocation } from './vault-note-location';
import { confirmBulkOpen } from './bulk-open';

function confirmCreation(app: App, paths: string[]): Promise<{ always: boolean } | undefined> {
  return new Promise(resolve => {
    let choice: { always: boolean } | undefined;
    new class extends Modal {
      override onOpen(): void {
        this.setTitle('Create missing Comment notes');
        this.contentEl.createEl('p', { text: `Create ${paths.length} missing Comment notes. Existing notes will open without regeneration.` });
        let always = false;
        toggleField(this.contentEl, 'Always create missing Comment notes', false, value => { always = value; });
        const details = this.contentEl.createEl('details'); details.createEl('summary', { text: 'Destinations' });
        paths.forEach(path => details.createEl('p', { text: path }));
        new ButtonComponent(this.contentEl).setButtonText('Cancel').onClick(() => this.close());
        new ButtonComponent(this.contentEl).setButtonText('Create and open').setCta().onClick(() => { choice = { always }; this.close(); });
      }
      override onClose(): void { resolve(choice); }
    }(app).open();
  });
}

/** Host effects for Child notes and Attachments workbenches, sharing the plugin operation lock. */
export class ItemOperations {
  private readonly commentWriters = new Map<string, CommentWriter>();
  private readonly attachmentWriters = new WeakMap<WorkbenchSnapshot, AttachmentWriter>();
  constructor(private readonly owner: AtomicNotecraftPlugin) {}
  private exporter(snapshot: WorkbenchSnapshot): CommentExporter {
    return new CommentExporter(new ObsidianStore(this.owner.app), structuredClone(this.owner.settings), snapshot.catalog, snapshot.source,
      typedNoteIntegration(this.owner.app), propertyErrorDecision(this.owner.app));
  }
  private async run(title: string, action: () => Promise<void>): Promise<void> {
    try { await this.owner.session.run(action); } catch (error) { this.owner.report(title, [errorMessage(error)]); }
  }
  async openComments(input: CommentContext[], snapshot: WorkbenchSnapshot): Promise<void> {
    const contexts = structuredClone(input);
    await this.run('Open Comment notes', async () => {
      this.owner.session.assertGlobalFilters(snapshot.settings);
      const exporter = this.exporter(snapshot), vault = new ObsidianStore(this.owner.app);
      const destinations = await Promise.all(contexts.map(context => exporter.destination(context)));
      const paths = [...new Set(destinations.map(note => note.path))];
      if (paths.length !== destinations.length) throw new Error('Multiple child notes render to the same path. Choose distinct filenames.');
      if (!await confirmBulkOpen(this.owner.app, 'Open Comment notes', paths.length, this.owner.settings.bulkOpenWarningThreshold, `Open ${paths.length} Comment notes in Obsidian tabs.`)) return;
      const missing = destinations.filter(note => !vault.exists(note.path));
      if (missing.length && !this.owner.settings.autoCreateCommentNote) {
        const choice = await confirmCreation(this.owner.app, missing.map(note => note.path)); if (!choice) return;
        if (choice.always) { this.owner.settings.autoCreateCommentNote = true; await this.owner.saveSettings(); }
      }
      if (missing.length) {
        const result = await exporter.export(missing.map(note => note.context), { createOnly: true });
        if (result.errors.length || result.warnings.length) this.owner.report('Comment generation details', [...result.errors, ...result.warnings]);
        if (result.cancelled) return;
      }
      for (const path of paths) {
        const file = this.owner.app.vault.getAbstractFileByPath(path);
        if (file instanceof TFile) await this.owner.app.workspace.getLeaf('tab').openFile(file);
      }
    });
  }
  async copyComments(input: CommentContext[], snapshot: WorkbenchSnapshot): Promise<void> {
    const contexts = structuredClone(input);
    await this.run('Copy Comment notes', async () => {
      this.owner.session.assertGlobalFilters(snapshot.settings);
      const exporter = this.exporter(snapshot), notes: string[] = [], warnings: string[] = [];
      for (const context of contexts) { const result = await exporter.renderMarkdown(context); notes.push(result.text); warnings.push(...result.warnings); }
      clipboard.writeText(notes.join('\n\n---\n\n')); new Notice(`${notes.length} Comment notes copied.`);
      if (warnings.length) this.owner.report('Comment clipboard details', warnings);
    });
  }
  generateComments(input: CommentContext[], snapshot: WorkbenchSnapshot): void {
    const contexts = structuredClone(input);
    const settings = structuredClone(this.owner.settings), exporter = this.exporter(snapshot);
    new SettingsEditor(this.owner.app, 'Generate Comment notes',
      { base: settings.commentsBase, bibliographicNotes: false, updateOnly: false }, {
        saveLabel: 'Generate', cancellable: true,
        render: (container, draft) => {
          container.createEl('p', { text: `${contexts.length} child notes selected. Regeneration replaces generated note bodies.` });
          textField(container, 'Comment base folder', draft.base, value => { draft.base = value; });
          toggleField(container, 'Update existing notes only', draft.updateOnly, value => { draft.updateOnly = value; });
          toggleField(container, 'Generate corresponding bibliographic notes', draft.bibliographicNotes, value => { draft.bibliographicNotes = value; });
        },
        save: async (options, signal) => {
          await this.owner.session.run(async () => {
            this.owner.session.assertGlobalFilters(snapshot.settings);
            const result = await exporter.export(contexts, { baseOverride: options.base, updateOnly: options.updateOnly, bibliographicNotes: options.bibliographicNotes }, signal);
            new Notice(`${result.created} created, ${result.updated} updated, ${result.unchanged} unchanged, ${result.skipped} skipped, ${result.errors.length} failed.`, 8000);
            if (result.errors.length || result.warnings.length) this.owner.report('Comment generation details', [...result.errors, ...result.warnings]);
          });
        },
      }).open();
  }
  async openItems(contexts: ItemContext[], snapshot: WorkbenchSnapshot, mode: 'zotero' | 'default' | 'system' | 'url' = 'default'): Promise<void> {
    await this.run('Open Zotero items', async () => {
      this.owner.session.assertGlobalFilters(snapshot.settings);
      if (!await confirmBulkOpen(this.owner.app, 'Open Zotero items', contexts.length, this.owner.settings.bulkOpenWarningThreshold, `Open ${contexts.length} items.`)) return;
      const errors: string[] = [];
      for (const context of contexts) {
        try {
          if ('comment' in context || mode === 'zotero') await shell.openExternal(context.zt.itemURI);
          else if (mode === 'url') {
            const url = new URL(stringValue(context.attachment.url));
            if (!['http:', 'https:'].includes(url.protocol)) throw new Error('The attachment has no HTTP(S) URL.');
            await shell.openExternal(url.href);
          } else if (context.attachment.linkMode === 'linked_url') await shell.openExternal(context.zt.itemURI);
          else if (mode === 'system') { const error = await shell.openPath(await attachmentPath(snapshot.source, context.raw.attachment)); if (error) throw new Error(error); }
          else await shell.openExternal(context.zt.attachmentURI);
        } catch (error) { errors.push(`${context.zt.itemKey}: ${errorMessage(error)}`); }
      }
      if (errors.length) this.owner.report('Open item details', errors);
    });
  }
  async copyFiles(contexts: AttachmentContext[], snapshot: WorkbenchSnapshot): Promise<void> {
    const result = await dialog.showOpenDialog({ title: 'Copy original attachments to folder', properties: ['openDirectory', 'createDirectory'] });
    if (result.canceled || !result.filePaths[0]) return;
    await this.run('Copy attachments', async () => {
      this.owner.session.assertGlobalFilters(snapshot.settings);
      const copied = await copyAttachments(snapshot.source, contexts, result.filePaths[0]!);
      new Notice(`${copied.copied.length} files copied; ${copied.errors.length} skipped or failed.`, 8000);
      if (copied.errors.length) this.owner.report('Attachment copy details', copied.errors);
    });
  }
  exportItems(input: ItemContext[], snapshot: WorkbenchSnapshot, format: DocumentFormat, table: ExportTable): void {
    if (format === 'csv' || format === 'json') {
      exportTable(this.owner.app, 'comment' in input[0]! ? 'Child notes' : 'Attachments', format, table, operation => this.owner.session.run(async () => {
        this.owner.session.assertGlobalFilters(snapshot.settings); await operation();
      }), 'Zotero export');
      return;
    }
    const contexts = structuredClone(input), exporter = this.exporter(snapshot), settings = structuredClone(this.owner.settings);
    new SettingsEditor(this.owner.app, `Export ${'comment' in contexts[0]! ? 'Child notes' : 'Attachments'}`, { title: 'Zotero export' }, {
      saveLabel: 'Export', cancellable: true,
      render: (container, draft) => {
        textField(container, 'Document title', draft.title, value => { draft.title = value; });
      },
      save: async (options, signal) => {
        const extension = documentExtension(format);
        const path = format === 'markdown'
          ? await chooseVaultNoteLocation(this.owner.app, settings.commentsBase, `${options.title}.md`, settings.maxFilenameLength)
          : (await dialog.showSaveDialog({ title: 'Export to file', defaultPath: `${options.title}.${extension}`, filters: [{ name: format, extensions: [extension] }] })).filePath;
        if (!path) return;
        await this.owner.session.run(async () => {
          this.owner.session.assertGlobalFilters(snapshot.settings);
          const sections: string[] = [], warnings: string[] = [];
          for (const context of contexts) {
            if (signal.aborted) return;
            if (!('comment' in context)) throw new Error('Document exports require Comment notes.');
            const entry = await exporter.renderEntry((await exporter.destination(context)).context, true, warnings);
            sections.push(format === 'markdown' ? entry.body : `<section>${new RichContentRenderer(entry.embeddedImages).render(entry.body)}</section>`);
          }
          const html = format === 'markdown' ? '' : renderDocument(options.title, sections, format, defaultFormatting());
          const content = format === 'markdown' ? `# ${options.title}\n\n${sections.join('\n\n---\n\n')}\n` : format === 'pdf' || format === 'pdf-slides' ? await printPDF(html) : html;
          if (warnings.length) this.owner.report('Comment export details', warnings);

          if (signal.aborted) return;
          if (format === 'markdown') await new ObsidianStore(this.owner.app).create(path, content as string);
          else await writeFile(path, content, { flag: 'wx' });
          new Notice(`Created ${path}`, 8000);
        });
      },
    }).open();
  }
  editTitle(context: AttachmentContext, snapshot: WorkbenchSnapshot): void {
    new SettingsEditor(this.owner.app, 'Edit attachment title', { title: stringValue(context.attachment.title), renameFile: this.owner.settings.attachmentRenameFile }, {
      saveLabel: 'Review', validate: draft => { if (!draft.title.trim()) throw new Error('Enter a title.'); },
      render: (container, draft, validate) => {
        textField(container, 'Title', draft.title, value => { draft.title = value; validate(); });
        const field = toggleField(container, 'Also rename file', draft.renameFile, value => { draft.renameFile = value; });
        field.setDisabled(context.attachment.linkMode === 'linked_url').setDesc('Preserves the file extension. Existing destination files are never overwritten.');
      },
      save: async draft => {
        this.owner.settings.attachmentRenameFile = draft.renameFile; await this.owner.saveSettings();
        await this.review([context], snapshot, { kind: 'set-attachment-title', ...draft });
      },
    }).open();
  }
  async review(contexts: ItemContext[], snapshot: WorkbenchSnapshot, operation: TagOrDeleteWrite | AttachmentTitleWrite): Promise<void> {
    let refresh = false;
    try {
      await this.owner.session.run(async () => {
        this.owner.session.assertGlobalFilters(snapshot.settings);
        const comments = contexts.every(context => 'comment' in context);
        let commentWriter = this.commentWriters.get(snapshot.settings.endpoint);
        if (!commentWriter) { commentWriter = new CommentWriter(this.owner.writeClient(snapshot.settings.endpoint)); this.commentWriters.set(snapshot.settings.endpoint, commentWriter); }
        let attachmentWriter = this.attachmentWriters.get(snapshot);
        if (!attachmentWriter) { attachmentWriter = new AttachmentWriter(this.owner.writeClient(snapshot.settings.endpoint), snapshot.source); this.attachmentWriters.set(snapshot, attachmentWriter); }
        const noun = comments ? 'Child notes' : 'Attachments';
        const title = (context: ItemContext) => 'comment' in context ? context.comment.title : stringValue(context.attachment.title);
        await reviewOperation<WriteReview<ItemContext, TagOrDeleteWrite | AttachmentTitleWrite>>(this.owner.app, {
          title: `Review ${noun.toLowerCase()} in Zotero`, summary: `${contexts.length} ${noun.toLowerCase()}`,
          description: operation.kind === 'delete' ? comments ? 'Deletion permanently erases the selected Zotero child-note items and their embedded images. Generated Obsidian notes are kept.' : 'Deletion is permanent. Deleting an attachment also deletes its annotations and Zotero-managed file. External linked files and generated Obsidian notes are kept.' : operation.kind === 'set-attachment-title' ? `Update the attachment title${operation.renameFile && contexts.some(context => 'attachment' in context && context.attachment.linkMode !== 'linked_url') ? ' and rename its local file' : ''}.` : 'Only the selected items’ own tags change.',
          confirmLabel: operation.kind === 'delete' ? 'Permanently delete' : 'Apply changes', destructive: operation.kind === 'delete',
          prepare: async (signal, progress) => {
            const review = comments ? await commentWriter.review(contexts, operation as TagOrDeleteWrite, signal)
              : await attachmentWriter.review(contexts as AttachmentContext[], operation, signal);
            const rows = await Promise.all(review.items.map(async ({ context, record }): Promise<ReviewCell[]> => {
              if (operation.kind === 'delete') return [title(context), 'Permanently delete'];
              if (operation.kind !== 'set-attachment-title') {
                const visible = 'comment' in context ? context.raw.comment : context.raw.attachment;
                return [title(context), { before: tagNames(Array.isArray(visible.data.tags) ? visible.data.tags : []), after: tagNames(changedTags(visible, operation)) }];
              }
              let before = stringValue(record.data.title), after = operation.title;
              if (operation.renameFile && record.data.linkMode !== 'linked_url') {
                const path = await attachmentPath(snapshot.source, { ...record, local: (context as AttachmentContext).raw.attachment.local });
                before += `\nFile: ${basename(path)}`; after += `\nFile: ${attachmentRenameFilename(path, operation.title)}`;
              }
              return [title(context), { before, after }];
            }));
            progress('Ready to apply');
            return { value: review, summary: `${review.items.length} ${noun.toLowerCase()}`, columns: [{ label: 'Item', width: 40 }, { label: 'Change', width: 60 }],
              rows };
          },
          apply: async (review, signal, progress) => {
            refresh = true; this.owner.session.invalidate();
            const outcomes = comments ? await commentWriter.apply(review as WriteReview<CommentContext>, () => {}, signal, progress)
              : await attachmentWriter.apply(review as WriteReview<AttachmentContext, TagOrDeleteWrite | AttachmentTitleWrite>, () => {}, signal, progress);
            const byID = new Map(outcomes.map(outcome => [outcome.id, outcome]));
            const count = (status: WriteOutcome['status']) => outcomes.filter(item => item.status === status).length;
            return { title: 'Zotero operation results', summary: `${count('changed')} changed · ${count('unchanged')} unchanged · ${count('failed')} failed · ${count('unknown')} unconfirmed · ${review.items.length - outcomes.length} not attempted`,
              notice: 'Completed changes remain in Zotero. Check unconfirmed results in Zotero before trying again.',
              columns: [{ label: 'Item', width: 40 }, { label: 'Result', width: 60 }], rows: review.items.map(({ context }) => [title(context), byID.get(contextID(context))?.detail ?? 'Not attempted']) };
          },
        });
      });
    } catch (error) { this.owner.report('Zotero operation', [errorMessage(error)]); }
    finally { if (refresh) try { await this.owner.session.refresh(); } catch (error) { this.owner.report('Refresh required', [errorMessage(error)]); } }
  }
}
