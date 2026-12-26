import { app as desktopApp, clipboard } from '@electron/remote';
import { shell } from 'electron';
import { TagsWorkbenchView } from './ui/tags-workbench-view';
import { TagOperations } from './ui/library-tag-operations';
import { RecordOperations } from './ui/record-operations';
import { searchRunningZotero } from './workbench/zotero-search';
import { confirmBulkOpen } from './ui/bulk-open';
import { filterCommands } from './filter-commands';
import { validateGlobalFilters } from './filters';
import type { GlobalFilters } from './types';
import { LinkedNoteCreationCancelled } from './typed-note-workflows';
import { ButtonComponent, Modal, Notice, Plugin, TFile, requestUrl } from 'obsidian';
import { createAssetLoader } from './assets';
import { defaultSettings, loadSettings } from './defaults';
import { typedNoteIntegration } from './ui/typed-note-integration';
import { propertyErrorDecision } from './ui/property-error-dialog';
import { AnnotationExporter } from './exporter';
import { ObsidianStore } from './obsidian-store';
import { Templates } from './templates';
import { libraryKey, errorMessage, isObject, type Catalog, type DatabaseReadMode, type DeviceSettings, type LibraryChoice, type Settings, type ZoteroSource } from './types';
import { AtomicNotecraftSettingsTab } from './ui/settings-tab';
import { TemplateFieldsView, TEMPLATE_FIELDS_VIEW } from './ui/template-fields-view';
import { ZoteroClient, localEndpoint, type HttpRequest } from './zotero';
import { WorkbenchView } from './ui/workbench-view';
import { ItemOperations } from './ui/item-operations';
import { ReferenceOperations } from './ui/reference-operations';
import { AnnotationImageActions } from './ui/annotation-image-actions';
import { workbenchIndexes } from './workbench/indexes';
import { referenceOwners } from './reference-records';
import { projectItemCatalog, projectItemContexts } from './workbench/items';
import { WORKBENCH_DEFINITIONS, type WorkbenchViewKind } from './workbench/configuration';
import { WorkbenchSession, type WorkbenchSnapshot } from './workbench/session';
import { projectAnnotationCatalog, projectReferenceCatalog } from './workbench/model';
import { projectReferences, type ReferenceMode } from './workbench/reference-search';
import { AnnotationActionDialog, confirmCreateAnnotationNote, type AnnotationAction, type ActionPresentation } from './ui/annotation-action-dialog';
import { loadCorrespondingCitationNoteOptions } from './ui/corresponding-citation-notes';
import { reviewOperation } from './ui/review-dialog';
import { annotationReview, annotationResults } from './ui/annotation-review';
import { planZoteroOpen, type ZoteroOpenKind } from './workbench/zotero-open';
import { ZoteroWriteClient } from './workbench/write-client';
import { AnnotationWriter, type TagOrDeleteWrite } from './workbench/writes';
import { exportDocument } from './workbench/documents';
import { printPDF } from './workbench/pdf';
import type { AnnotationContext, NoteLinkContext } from './types';
import { ZoteroDatabase } from './zotero-database';
import { resolveZoteroLocation, type ZoteroLocation } from './zotero-profile';

const DEVICE_KEY = 'zotero-atomic-notecraft-device';
const EXPORT_DIRECTORY_KEY = 'zotero-atomic-notecraft-export-directory';

export default class AtomicNotecraftPlugin extends Plugin {
  override settings: Settings = defaultSettings();
  device: DeviceSettings = { profileDirectory: '', dataDirectory: '', readMode: 'auto' };
  location: ZoteroLocation | undefined;
  locationError = '';
  libraries: LibraryChoice[] = [];
  activeReadMode = '';
  connectionStatus = '';
  readonly session = new WorkbenchSession(async () => {
    const settings = structuredClone(this.settings);
    const source = await this.client(settings);
    const catalog = await this.catalog(source);
    for (const warning of catalog.warnings) console.warn('[Zotero Atomic Notecraft]', warning);
    const references = projectReferences(catalog);
    return { catalog, references, source, settings };
  }, (snapshot, kind) => {
    if (kind === 'comments' || kind === 'attachments') return projectItemCatalog(snapshot.catalog, kind, snapshot.settings, new Templates(new ObsidianStore(this.app)), snapshot.references, undefined, workbenchIndexes(snapshot));
    const project = kind === 'annotations' ? projectAnnotationCatalog : projectReferenceCatalog;
    return project(snapshot.catalog, snapshot.settings, new Templates(new ObsidianStore(this.app)), snapshot.references);
  });
  readonly recordOperations = new RecordOperations(this);
  readonly itemOperations = new ItemOperations(this);
  readonly referenceOperations = new ReferenceOperations(this);
  readonly imageActions = new AnnotationImageActions();
  readonly tagOperations = new TagOperations(this);
  readonly http: HttpRequest = async (url, options) => {
    // Zotero closes browser-style Electron requests unless the application opts in with this header.
    const response = await requestUrl({ url, method: options?.method ?? 'GET', body: options?.body,
      headers: { 'Zotero-API-Version': '3', 'Zotero-Allowed-Request': '1', Accept: 'application/json', ...(options?.body ? { 'Content-Type': 'application/json' } : {}), ...options?.headers }, throw: false });
    return { status: response.status, headers: response.headers, text: response.text };
  };
  private readonly writeClients = new Map<string, ZoteroWriteClient>();
  writeClient(endpoint: string): ZoteroWriteClient {
    const origin = localEndpoint(endpoint);
    let client = this.writeClients.get(origin);
    if (!client) {
      client = new ZoteroWriteClient(origin, this.http, () => this.settings.zoteroWriteIntervalSeconds);
      this.writeClients.set(origin, client);
    }
    return client;
  }
  private busy = false;
  private readonly writers = new Map<string, AnnotationWriter>();
  private settingsTab!: AtomicNotecraftSettingsTab;
  private saveQueue: Promise<void> = Promise.resolve();
  private locationGeneration = 0;
  private active = false;
  private exportDirectory = '';
  private openingTemplateFields?: Promise<void>;

  override async onload(): Promise<void> {
    this.active = true;
    this.register(() => { this.active = false; this.locationGeneration++; });
    this.register(() => this.imageActions.dispose());
    this.settings = loadSettings(await this.loadData() as Partial<Settings> | null);
    const exportDirectory: unknown = this.app.loadLocalStorage(EXPORT_DIRECTORY_KEY);
    if (typeof exportDirectory === 'string') this.exportDirectory = exportDirectory;
    const device: unknown = this.app.loadLocalStorage(DEVICE_KEY);
    if (isObject(device)) {
      this.device = {
        profileDirectory: typeof device.profileDirectory === 'string' ? device.profileDirectory : '',
        dataDirectory: typeof device.dataDirectory === 'string' ? device.dataDirectory : '',
        readMode: ['auto', 'reflink', 'copy', 'immutable'].includes(String(device.readMode)) ? device.readMode as DatabaseReadMode : 'auto',
      };
    }
    this.settingsTab = new AtomicNotecraftSettingsTab(this.app, this);
    this.addSettingTab(this.settingsTab);
    for (const kind of Object.keys(WORKBENCH_DEFINITIONS) as WorkbenchViewKind[]) {
      this.registerView(WORKBENCH_DEFINITIONS[kind].view, leaf => kind === 'tags' ? new TagsWorkbenchView(leaf, this) : new WorkbenchView(leaf, this, kind));
      for (const location of ['tab', 'window'] as const) this.addCommand({ id: `open-${kind}-workbench${location === 'window' ? '-window' : ''}`, name: `Open Zotero ${WORKBENCH_DEFINITIONS[kind].title.toLowerCase()} workbench${location === 'window' ? ' in new window' : ''}`, callback: () => { void this.openWorkbench({}, location, kind).catch(error => this.report('Open workbench', [errorMessage(error)])); } });
    }
    this.addCommand({ id: 'refresh-workbenches', name: 'Refresh all Zotero workbenches', callback: () => { void this.session.refresh().catch(error => this.report('Refresh workbenches', [errorMessage(error)])); } });
    for (const command of filterCommands(() => this.settings.globalFilters, settings => this.setGlobalFilters(settings))) {
      this.addCommand({ ...command, callback: () => { void command.callback().catch(error => this.report('Global filters', [errorMessage(error)])); } });
    }
    this.addCommand({ id: 'find-and-replace-zotero-tags', name: 'Find and replace Zotero tags', callback: () => this.tagOperations.open() });
    this.registerView(TEMPLATE_FIELDS_VIEW, leaf => new TemplateFieldsView(leaf, () => this.templateContexts()));
    this.addCommand({ id: 'browse-template-fields', name: 'Template variables', callback: () => { void this.openTemplateFields(); } });
    this.app.workspace.onLayoutReady(() => { if (this.active) void this.refreshLocation(); });
  }

  openTemplateFields(): Promise<void> {
    if (this.openingTemplateFields) return this.openingTemplateFields;
    this.openingTemplateFields = (async () => {
      const existing = this.app.workspace.getLeavesOfType(TEMPLATE_FIELDS_VIEW)[0];
      if (existing) { await this.app.workspace.revealLeaf(existing); return; }
      const leaf = this.app.workspace.openPopoutLeaf({ size: { width: 1000, height: 760 } });
      try {
        await leaf.setViewState({ type: TEMPLATE_FIELDS_VIEW, active: true });
        await this.app.workspace.revealLeaf(leaf);
      } catch (error) { leaf.detach(); throw error; }
    })().catch(error => { new Notice(`Could not open template variables: ${errorMessage(error)}`, 8000); })
      .finally(() => { this.openingTemplateFields = undefined; });
    return this.openingTemplateFields;
  }

  async saveSettings(): Promise<void> {
    const snapshot = structuredClone(this.settings);
    this.saveQueue = this.saveQueue.catch(() => {}).then(() => this.saveData(snapshot));
    await this.saveQueue;
  }

  async setGlobalFilters(filters: GlobalFilters): Promise<void> {
    validateGlobalFilters(filters);
    let saved = false;
    try {
      await this.session.reconfigure(async () => {
        const previous = this.settings.globalFilters;
        this.settings.globalFilters = structuredClone(filters);
        try { await this.saveSettings(); }
        catch (error) { this.settings.globalFilters = previous; throw error; }
        saved = true;
        this.settingsTab?.update();
      });
    } catch (error) {
      if (!saved) throw error;
      new Notice(`Global filters saved. Library refresh failed: ${errorMessage(error)} Refresh the workbench before continuing.`, 10000);
    }
  }

  searchReferences(snapshot: WorkbenchSnapshot, text: string, mode: ReferenceMode, library?: string): Promise<string[]> {
    return searchRunningZotero(snapshot.catalog, snapshot.settings, this.http, text, mode, library);
  }

  async saveDevice(): Promise<void> {
    this.app.saveLocalStorage(DEVICE_KEY, this.device);
    this.libraries = []; this.activeReadMode = ''; this.connectionStatus = '';
    await this.refreshLocation();
  }

  async refreshLocation(): Promise<void> {
    const generation = ++this.locationGeneration;
    try {
      const location = await resolveZoteroLocation({ ...this.device });
      if (generation === this.locationGeneration) { this.location = location; this.locationError = ''; }
    } catch (error) {
      if (generation === this.locationGeneration) { this.location = undefined; this.locationError = errorMessage(error); }
    }
  }

  private async client(settings: Settings): Promise<ZoteroSource> {
    await this.refreshLocation();
    if (settings.connectionMethod === 'database') {
      if (!this.location) throw new Error(this.locationError);
      return new ZoteroDatabase(settings, this.location, this.device.readMode);
    }
    return new ZoteroClient(settings, this.http, this.location?.dataDirectory);
  }

  private async catalog(client: ZoteroSource): Promise<Catalog> {
    const catalog = await client.loadCatalog();
    if (client instanceof ZoteroDatabase) { this.libraries = client.libraries; this.activeReadMode = client.activeReadMode ?? ''; }
    const owners = referenceOwners(catalog.items);
    let comments = 0, attachments = 0;
    for (const item of catalog.items) {
      const id = libraryKey(item.library, item.key), owner = owners.get(id);
      if (!owner || item.data.linkMode === 'embedded_image') continue;
      if (item.data.itemType === 'attachment') attachments++;
      if (item.data.itemType === 'note' && owner !== id) comments++;
    }
    this.connectionStatus = `${catalog.references.length} references, ${comments} comments, ${attachments} attachments, ${catalog.annotations.length} annotations, and ${catalog.collections.length} collections`;
    return catalog;
  }

  async testConnection(): Promise<void> {
    await this.guarded(async () => {
      const catalog = await this.catalog(await this.client(structuredClone(this.settings)));
      this.settingsTab.update();
      new Notice(`Connected: ${this.connectionStatus}.`, 6000);
      if (catalog.warnings.length) this.report('Connection details', catalog.warnings);
    });
  }

  async templateContexts() {
    const settings = structuredClone(this.settings);
    const catalog = await this.catalog(await this.client(settings));
    const items = projectItemContexts(catalog, settings);
    return [...await new Templates(new ObsidianStore(this.app)).prepareAll(catalog.annotations, settings), ...catalog.references, ...items.comments, ...items.attachments];
  }

  private async guarded(action: () => Promise<void>): Promise<void> {
    if (this.busy) { new Notice('An annotation operation is already running.'); return; }
    this.busy = true;
    try { await action(); }
    catch (error) { console.error('[Zotero Atomic Notecraft]', error); this.report('Zotero Atomic Notecraft', [errorMessage(error)]); }
    finally { this.busy = false; }
  }

  async openWorkbench(state: Record<string, unknown> = {}, location: 'tab' | 'window' = 'tab', kind: WorkbenchViewKind = 'annotations'): Promise<void> {
    const leaf = this.app.workspace.getLeaf(location);
    try {
      await leaf.setViewState({ type: WORKBENCH_DEFINITIONS[kind].view, active: true, state });
      await this.app.workspace.revealLeaf(leaf);
    } catch (error) { leaf.detach(); throw error; }
  }

  async renderDataDirectory(context: AnnotationContext, settings: Settings): Promise<string> {
    return new Templates(new ObsidianStore(this.app), settings).renderText(settings.zoteroDataDirectory, context);
  }

  async openAnnotationNotes(contexts: AnnotationContext[], snapshot: WorkbenchSnapshot): Promise<void> {
    try {
      await this.session.run(async () => {
        this.session.assertGlobalFilters(snapshot.settings);
        const settings = structuredClone(this.settings);
        const exporter = new AnnotationExporter(new ObsidianStore(this.app), settings, createAssetLoader(settings, snapshot.source), typedNoteIntegration(this.app), propertyErrorDecision(this.app));
        const destinations = await Promise.all(contexts.map(context => exporter.destination(structuredClone(context))));
        const paths = [...new Set(destinations.map(destination => destination.path))];
        if (!await confirmBulkOpen(this.app, 'Open annotation notes', paths.length, this.settings.bulkOpenWarningThreshold,
          `Open ${paths.length} annotation notes in Obsidian tabs. Missing notes may need to be created. Opening many tabs can slow Obsidian.`)) return;
        const missing = destinations.filter(destination => !this.app.vault.getAbstractFileByPath(destination.path));
        if (missing.length) {
          let correspondingCitationNotes = loadCorrespondingCitationNoteOptions(this.app, settings);
          if (!this.settings.autoCreateAnnotationNote) {
            const choice = await confirmCreateAnnotationNote(this.app, [...new Set(missing.map(destination => destination.path))], missing.map(destination => destination.context!), settings);
            if (!choice) return;
            correspondingCitationNotes = choice.correspondingCitationNotes;
            if (choice.always) { this.settings.autoCreateAnnotationNote = true; await this.saveSettings(); }
          }
          // Notes created while the prompt was open must also be opened without replacement.
          const result = await exporter.export(missing.map(destination => destination.context!), { createOnly: true, correspondingCitationNotes });
          if (result.errors.length) throw new Error(result.errors.join('\n'));
          if (result.warnings.length) this.report('Annotation note details', result.warnings);
          if (result.cancelled) return;
        }
        for (const path of paths) {
          const file = this.app.vault.getAbstractFileByPath(path);
          if (!(file instanceof TFile)) throw new Error(`No annotation note file at ${path}.`);
          await this.app.workspace.getLeaf('tab').openFile(file);
        }
      });
    } catch (error) { this.report('Open annotation notes', [errorMessage(error)]); }
  }

  async copyAnnotationNotes(contexts: AnnotationContext[], snapshot: WorkbenchSnapshot): Promise<void> {
    try {
      await this.session.run(async () => {
        this.session.assertGlobalFilters(snapshot.settings);
        const settings = structuredClone(this.settings);
        const exporter = new AnnotationExporter(new ObsidianStore(this.app), settings, createAssetLoader(settings, snapshot.source), typedNoteIntegration(this.app), propertyErrorDecision(this.app));
        const annotationNotes: string[] = [], warnings: string[] = [];
        const processing = exporter.propertyProcessing(warnings);
        for (const context of contexts) {
          const result = await exporter.renderMarkdown(structuredClone(context), processing);
          annotationNotes.push(result.text); warnings.push(...result.warnings);
        }
        clipboard.writeText(annotationNotes.join('\n\n---\n\n'));
        new Notice(`${annotationNotes.length} annotation ${annotationNotes.length === 1 ? 'note' : 'notes'} copied to clipboard.`);
        if (warnings.length) this.report('Clipboard generation details', warnings);
      });
    } catch (error) { if (!(error instanceof LinkedNoteCreationCancelled)) this.report('Generate annotation notes to clipboard', [errorMessage(error)]); }
  }

  async openZoteroTargets(contexts: NoteLinkContext[], kind: ZoteroOpenKind): Promise<void> {
    try {
      await this.session.run(async () => {
        const plan = planZoteroOpen(contexts, kind);
        if (plan.unavailableReason) throw new Error(plan.unavailableReason);
        if (!plan.count) return;
        const description = kind === 'annotations'
          ? `Open ${plan.count} annotations in ${plan.count} Zotero attachment readers. Opening many documents can slow Zotero.`
          : `Select ${plan.count} distinct references together in the Zotero library. This replaces Zotero's current item selection.`;
        if (!await confirmBulkOpen(this.app, `Open ${kind} in Zotero`, plan.count, this.settings.bulkOpenWarningThreshold, description)) return;
        for (const uri of plan.uris) await shell.openExternal(uri);
      });
    } catch (error) { this.report('Open in Zotero', [errorMessage(error)]); }
  }

  annotationAction(action: AnnotationAction, contexts: AnnotationContext[], snapshot: WorkbenchSnapshot, presentation: ActionPresentation): void {
    const targets = structuredClone(contexts);
    const captured = structuredClone(presentation);
    if (action === 'delete') {
      void this.reviewAnnotations({ kind: 'delete' }, targets, snapshot, captured);
      return;
    }
    // The catalog stays tied to its source; output settings belong to this new action.
    // Capture once so edits in another window cannot change an open dialog's export.
    const actionSettings = structuredClone(this.settings);
    const directory = this.exportDirectory || (action === 'export' ? desktopApp.getPath('documents') : '');
    new AnnotationActionDialog(this.app, action, targets, actionSettings, { directory, ...captured }, async (options, signal, progress) => {
      await this.session.run(async () => {
        this.session.assertGlobalFilters(snapshot.settings);
        const settings = action === 'export' && options.document.formatting?.includeImages === false ? { ...actionSettings, importImages: false } : actionSettings;
        const vault = new ObsidianStore(this.app);
        const exporter = new AnnotationExporter(vault, settings, createAssetLoader(settings, snapshot.source), typedNoteIntegration(this.app), propertyErrorDecision(this.app));
        if (action === 'annotation-notes') {
          const result = await exporter.export(targets, options, (done, total) => progress(`${done} / ${total}`), signal);
          for (const error of result.errors) console.error('[Zotero Atomic Notecraft]', error);
          for (const warning of result.warnings) console.warn('[Zotero Atomic Notecraft]', warning);
          const summary = `${result.created} created, ${result.updated} updated, ${result.unchanged} unchanged, ${result.skipped} skipped, ${result.errors.length} failed${result.cancelled ? ' (stopped)' : ''}.`
            + (result.citationNotes ? ` Citation notes: ${result.citationNotes.created} created, ${result.citationNotes.updated} updated, ${result.citationNotes.unchanged} unchanged.` : '');
          new Notice(summary, 8000);
          if (result.errors.length || result.warnings.length) this.report('Annotation note export', [summary, ...result.errors, ...result.warnings]);
        } else {
          progress('Rendering annotations…');
          const result = await exportDocument(vault, exporter, settings, targets, options.document, printPDF, signal, captured.table.rows);
          if (action === 'export') { this.exportDirectory = options.document.base.trim(); this.app.saveLocalStorage(EXPORT_DIRECTORY_KEY, this.exportDirectory); }
          new Notice(`Created ${result.path}`, 8000);
          if (result.warnings.length) this.report('Export details', result.warnings);
        }
      });
    }).open();
  }

  private async reviewAnnotations(operation: TagOrDeleteWrite, targets: AnnotationContext[], snapshot: WorkbenchSnapshot, presentation: ActionPresentation): Promise<void> {
    let refresh = false;
    try {
      await this.session.run(async () => {
        this.session.assertGlobalFilters(snapshot.settings);
        const endpoint = snapshot.settings.endpoint;
        let writer = this.writers.get(endpoint);
        if (!writer) { writer = new AnnotationWriter(this.writeClient(endpoint)); this.writers.set(endpoint, writer); }
        const activeWriter = writer;
        const deleting = operation.kind === 'delete';
        await reviewOperation(this.app, {
          renderMarkdown: snapshot.settings.renderMarkdown,
          title: deleting ? 'Delete annotations in Zotero' : 'Review Zotero tag changes',
          summary: `${targets.length} ${targets.length === 1 ? 'annotation' : 'annotations'} · ${presentation.targetLabel}`,
          description: deleting ? 'Deletion is permanent; annotations are not moved to the trash. References, PDFs, and generated notes are kept.' : 'Review the tags before and after this change. Other tags are kept.',
          confirmLabel: deleting ? 'Permanently delete' : 'Apply tag changes', destructive: deleting,
          prepare: async (signal, progress) => annotationReview(await activeWriter.review(targets, operation, signal,
            (done, total) => progress(`Reading annotations: ${done} of ${total}…`)), presentation.targetLabel),
          apply: async (review, signal, progress) => {
            refresh = true; this.session.invalidate();
            const outcomes = await activeWriter.apply(review, undefined, signal, progress);
            return annotationResults(review, outcomes, signal.aborted);
          },
        });
      });
    } catch (error) { this.report('Zotero operation could not start', [errorMessage(error)]); }
    finally {
      if (refresh) {
        try { await this.session.refresh(); }
        catch (error) { this.report('Refresh required', [`The Zotero operation finished, but refreshing failed: ${errorMessage(error)}. Refresh before starting another operation.`]); }
      }
    }
  }

  report(title: string, messages: string[]): void {
    const modal = new Modal(this.app);
    modal.titleEl.setText(title);
    for (const message of messages) modal.contentEl.createEl('p', { text: message });
    new ButtonComponent(modal.contentEl).setButtonText('Close').onClick(() => modal.close());
    modal.open();
  }
}
