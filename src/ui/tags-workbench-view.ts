import { clipboard } from '@electron/remote';
import { isTagField, renderTagText } from './tag-text';
import { workbenchActionControls, workbenchSearchControls, workbenchToolbars } from './workbench-controls';
import { ButtonComponent, DropdownComponent, ItemView, Menu, Modal, Setting, setIcon, type WorkspaceLeaf, type ViewStateResult } from 'obsidian';
import type { ColumnDefinition, RowComponent } from 'tabulator-tables';
import { Tabulator } from './tabulator';
import type AtomicNotecraftPlugin from '../main';
import { errorMessage, isObject, libraryKey, type NoteLinkContext, type TagViewExpression } from '../types';
import { Templates } from '../templates';
import { ObsidianStore } from '../obsidian-store';
import { RichContentRenderer } from '../rich-content';
import { renderRichContent } from './rich-content';
import { workbenchIndexes } from '../workbench/indexes';
import { buildTagRecords, projectTags, tagMembers, tagRecordIDs, type TagRow } from '../workbench/tags';
import { tagExpressionActive, tagViewExpression } from '../workbench/tag-expression';
import { editTagExpression } from './tag-expression-editor';
import { runTagWorker } from './tag-worker';
import { TAG_SEARCH_FIELDS, tagSearchRecords } from '../workbench/tag-search';
import { SEARCH_SYNTAX, type SearchSyntax } from '../workbench/reference-search';
import { renderSearchHelp } from './workbench-search-help';
import { scopePredicate, sidebarState, type WorkbenchSidebarState } from '../workbench/scope';
import { TARGET_LABELS, WorkbenchFlags, flagVisibility, type FlagVisibility, type ActionTarget, type WorkbenchRow } from '../workbench/model';
import { RECORD_WORKBENCH_DEFINITIONS, WORKBENCH_DEFINITIONS, type WorkbenchKind } from '../workbench/configuration';
import type { WorkbenchSnapshot } from '../workbench/session';
import type { ExportTable } from '../workbench/tabular';
import { contextID, projectItemContexts } from '../workbench/items';
import { WorkbenchSidebar } from './workbench-sidebar';
import type { SidebarResizer } from './collection-resizer';
import { workbenchLayout, workbenchPanels } from './workbench-layout';
import { recordPreview, tagPreview } from './workbench-preview';
import { columnText } from '../workbench/columns';
import { flagColumn, workbenchColumns } from './workbench-columns';
import { RecordTabsState } from './record-tabs';
import { TagDetails } from './tag-details';
import type { AnnotationImages } from './annotation-images';
import { workbenchMenuActions, workbenchSubmenu } from './workbench-actions';
import { GENERATE_CITATION_NOTES_LABEL } from './reference-operations';
import { ANNOTATION_ACTION_LABELS } from './annotation-action-dialog';
import { exportTable } from './export-fields';

const TAG_ASSIGNMENT_LABELS = { all: 'All', manual: 'Manual', automatic: 'Automatic' };

const strings = (value: unknown): string[] => Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : [];


export class TagsWorkbenchView extends ItemView {
  private snapshot?: WorkbenchSnapshot;
  private unsubscribe?: () => void;
  private release?: () => void;
  private initializing = true;
  private projection?: { snapshot: WorkbenchSnapshot; key: string; rows: TagRow[] };
  private table?: Tabulator;
  private ready = false;
  private closed = false;
  private generation = 0;
  private timer?: number;
  private rows: TagRow[] = [];
  private pool?: Set<string>;
  private flags = new WorkbenchFlags();
  private selected = new Set<string>();
  private expanded = new Set<string>();
  private details = new Map<string, TagDetails>();
  private readonly embedded = new RecordTabsState();
  private sidebar?: WorkbenchSidebar;
  private scopeState: WorkbenchSidebarState = sidebarState();
  private resizer?: SidebarResizer;
  private resize?: ResizeObserver;
  private searchSyntax: SearchSyntax = 'filters';
  private searchDialog?: Modal;
  private toolbarControls?: ReturnType<typeof workbenchActionControls>;
  private renderer = new RichContentRenderer();
  private text = '';
  private grouping: TagViewExpression;
  private conflation: TagViewExpression;
  private expressionController?: AbortController;
  private target: ActionTarget = 'all-filtered';
  private assignment: 'all' | 'manual' | 'automatic' = 'all';
  private flagVisibility: FlagVisibility = 'all';
  private width?: number;
  private collapsedPanels = workbenchPanels();
  private sort: { column: string; dir: 'asc' | 'desc' }[] = [];
  private columnWidths = new Map<string, number>();
  private collapsedGroups = new Set<string>();
  private valid = false;
  private grid!: HTMLElement;
  private pane!: HTMLElement;
  private preview!: HTMLElement;
  private previewTagID?: string;
  private status!: HTMLElement;
  constructor(leaf: WorkspaceLeaf, private readonly owner: AtomicNotecraftPlugin) {
    super(leaf); this.grouping = tagViewExpression(owner.settings.tagWorkbenchGrouping); this.conflation = tagViewExpression(owner.settings.tagWorkbenchConflation);
  }
  override getViewType(): string { return WORKBENCH_DEFINITIONS.tags.view; }
  override getDisplayText(): string { return `Zotero Atomic: Tags${this.pool ? ' (subset)' : ''}`; }
  override getIcon(): string { return 'tags'; }
  override getState(): Record<string, unknown> {
    return { text: this.text, searchSyntax: this.searchSyntax, grouping: this.grouping, conflation: this.conflation, target: this.target, assignment: this.assignment,
      pool: this.pool && [...this.pool], flags: [...this.flags.flaggedIDs], selected: [...this.selected], expanded: [...this.expanded], childTabs: this.embedded.save(), sidebar: this.scopeState,
      width: this.width, collapsedPanels: { ...this.collapsedPanels }, flagVisibility: this.flagVisibility, sort: this.sort, columnWidths: Object.fromEntries(this.columnWidths), collapsedGroups: [...this.collapsedGroups] };
  }
  override async setState(state: Record<string, unknown>, result: ViewStateResult): Promise<void> {
    this.text = typeof state.text === 'string' ? state.text : '';
    this.searchSyntax = state.searchSyntax === 'text' ? 'text' : 'filters';
    if (state.grouping !== undefined) this.grouping = tagViewExpression(state.grouping);
    if (state.conflation !== undefined) this.conflation = tagViewExpression(state.conflation);
    this.pool = Array.isArray(state.pool) ? new Set(strings(state.pool)) : undefined;
    this.flags = new WorkbenchFlags(); this.flags.flag(strings(state.flags), true);
    this.selected = new Set(strings(state.selected)); this.expanded = new Set(strings(state.expanded)); this.scopeState = sidebarState(state.sidebar);
    this.embedded.restore(state.childTabs);
    this.target = Object.hasOwn(TARGET_LABELS, String(state.target)) ? state.target as ActionTarget : 'all-filtered';
    this.assignment = state.assignment === 'manual' || state.assignment === 'automatic' ? state.assignment : 'all';
    this.flagVisibility = flagVisibility(state.flagVisibility);
    this.collapsedPanels = workbenchPanels(state.collapsedPanels);
    this.width = typeof state.width === 'number' && Number.isFinite(state.width) ? state.width : undefined;
    this.sort = Array.isArray(state.sort) ? state.sort.filter((value): value is { column: string; dir: 'asc' | 'desc' } => isObject(value) && typeof value.column === 'string' && (value.dir === 'asc' || value.dir === 'desc')) : [];
    this.columnWidths = new Map(Object.entries(isObject(state.columnWidths) ? state.columnWidths : {}).filter((entry): entry is [string, number] => typeof entry[1] === 'number' && Number.isFinite(entry[1]) && entry[1] >= 36));
    this.collapsedGroups = new Set(strings(state.collapsedGroups));
    await super.setState(state, result);
    this.initializing = true; this.shell();
    try { await this.owner.session.ensure('tags'); if (this.closed) return; this.snapshot = this.owner.session.snapshot; this.initializing = false; this.renderSidebar(); await this.project(); }
    catch (error) { this.initializing = false; if (!this.closed) this.fail(error); }
  }
  override async onOpen(): Promise<void> {
    this.closed = false; this.release = this.owner.session.retain('tags');
    this.unsubscribe = this.owner.session.subscribe(() => {
      if (this.initializing || this.closed) return;
      const snapshot = this.owner.session.snapshot;
      if (snapshot && snapshot !== this.snapshot && snapshot.catalog.tagLibraries !== undefined) {
        this.snapshot = snapshot; if (!this.previewTagID) this.resetPreview(); this.renderSidebar(); void this.project();
      } else this.updateStatus();
    });
  }
  override async onClose(): Promise<void> {
    this.closed = true; this.generation++; this.searchDialog?.close(); this.expressionController?.abort(); window.clearTimeout(this.timer); this.unsubscribe?.(); this.release?.(); this.disposeTable(); this.sidebar?.dispose(); this.resizer?.dispose(); this.resize?.disconnect(); this.renderer.clear();
  }
  private save(): void { this.app.workspace.requestSaveLayout(); }
  private available(): boolean { return this.valid && this.ready && !this.closed && this.snapshot === this.owner.session.snapshot && !this.owner.session.busy && !this.owner.session.refreshing && !this.owner.session.needsRefresh; }
  private shell(): void {
    this.disposeTable(); this.sidebar?.dispose(); this.resizer?.dispose(); this.resize?.disconnect();
    this.searchDialog?.close();
    this.contentEl.empty(); this.contentEl.addClass('zan-workbench', 'zan-tags-workbench');
    const { search: toolbar, left, right, sidebars } = workbenchToolbars(this.contentEl);
    toolbar.addClass('zan-tags-browse-toolbar');
    let assignment: DropdownComponent;
    const clearFilters = (): void => {
      controls.setText(''); this.scopeState = sidebarState(); this.assignment = 'all'; assignment.setValue('all');
      this.flagVisibility = 'all';
      actionControls.setVisibility('all');
      this.renderSidebar(); this.schedule();
    };
    const controls = workbenchSearchControls(toolbar, this.contentEl, {
      text: this.text, syntax: this.searchSyntax, placeholder: 'Search tags…', fields: () => TAG_SEARCH_FIELDS,
      textChanged: text => { this.text = text; }, syntaxChanged: syntax => { this.searchSyntax = syntax; },
      schedule: () => this.schedule(), apply: () => { window.clearTimeout(this.timer); void this.project(); this.save(); },
      clearFilters,
      settings: controls => {
        this.searchDialog?.close();
        const dialog = this.searchDialog = new Modal(this.app); dialog.setTitle('Search settings'); dialog.modalEl.addClass('zan-search-dialog', 'zan-search-settings');
        dialog.contentEl.createEl('p', { text: 'Changes apply to this tab and are saved with it.' });
        new Setting(dialog.contentEl).setName('Search mode').addDropdown(dropdown => { dropdown.addOptions(SEARCH_SYNTAX).setValue(this.searchSyntax).onChange(value => { controls.setSyntax(value as SearchSyntax); this.schedule(); }); dropdown.selectEl.setAttribute('aria-label', 'Search mode'); });
        new Setting(dialog.contentEl).setName('Tag assignment types').setDesc('Include all assignments, only manual assignments, or only automatic assignments.').addDropdown(dropdown => {
          dropdown.addOptions(TAG_ASSIGNMENT_LABELS).setValue(this.assignment).onChange(value => {
            this.assignment = value as typeof this.assignment; assignment.setValue(value); this.schedule();
          });
          dropdown.selectEl.setAttribute('aria-label', 'Tag assignment types');
        });
        const actions = dialog.modalEl.createDiv({ cls: 'zan-dialog-actions' });
        new ButtonComponent(actions).setButtonText('Clear filters').onClick(() => { clearFilters(); dialog.close(); });
        new ButtonComponent(actions).setButtonText('Done').setCta().onClick(() => dialog.close());
        dialog.open();
      },
      afterMode: container => {
        assignment = new DropdownComponent(container).addOptions(TAG_ASSIGNMENT_LABELS).setValue(this.assignment).onChange(value => { this.assignment = value as typeof this.assignment; this.schedule(); });
        assignment.selectEl.setAttribute('aria-label', 'Tag assignment types');
      },
      afterSettings: container => {
        for (const [operation, key] of [['Group', 'grouping'], ['Conflate', 'conflation']] as const) {
          const button = new ButtonComponent(container).setButtonText(`${operation}…`).onClick(() => this.expression(key));
          button.buttonEl.toggleClass('is-active', tagExpressionActive(this[key]));
          button.buttonEl.setAttribute('aria-label', `${operation} tags`);
        }
      },
      help: controls => {
        this.searchDialog?.close();
        const dialog = this.searchDialog = new Modal(this.app); dialog.setTitle('Search help'); dialog.modalEl.addClass('zan-search-dialog');
        renderSearchHelp(dialog.contentEl, { kind: 'tags', syntax: this.searchSyntax, target: 'items', engine: 'snapshot', fields: TAG_SEARCH_FIELDS,
          apply: (text, syntax) => { if (syntax) controls.setSyntax(syntax); controls.setText(text); this.schedule(); dialog.close(); controls.focus(); },
        }); dialog.open();
      },
    });
    const actionControls = workbenchActionControls(left, right, {
      visibility: this.flagVisibility,
      visibilityChanged: visibility => { this.flagVisibility = visibility; this.schedule(); },
      flagIDs: () => this.activeRows().map(row => row.id), available: () => this.available(),
      flag: (ids, value) => { for (const id of ids) this.flags.flag([id], value ?? !this.flags.flagged(id)); this.schedule(); },
      expansionState: () => this.expansionState(), expand: open => this.expandAll(open), target: this.target,
      targetChanged: target => { this.target = target; this.updateStatus(); this.save(); },
      actions: event => this.actions(event),
      refresh: () => { void this.owner.session.refresh().catch(error => this.fail(error)); },
    });
    this.toolbarControls = actionControls;
    const layout = workbenchLayout(this.contentEl, sidebars, 'Tags', this.collapsedPanels, this.width,
      () => this.owner.settings.maximumDefaultSidebarWidth, width => { this.width = width; this.save(); },
      () => this.save(), () => { if (this.ready && this.grid?.clientWidth && this.grid.clientHeight) this.table?.redraw(); });
    this.pane = layout.filters; this.grid = layout.grid; this.preview = layout.preview; this.resizer = layout.resizer;
    this.resetPreview();
    this.resize = new ResizeObserver(() => { this.grid.style.setProperty('--zan-reference-detail-width', `${Math.max(0, this.grid.clientWidth - 2)}px`); if (this.ready) this.table?.redraw(); }); this.resize.observe(this.grid);
    this.status = this.contentEl.createDiv({ cls: 'zan-workbench-status', attr: { role: 'status', 'aria-live': 'polite' } });
  }
  private renderSidebar(): void {
    if (!this.snapshot) return;
    this.sidebar?.dispose(); this.pane.empty();
    const allTags = workbenchIndexes(this.snapshot).tagRecords(this.snapshot.settings);
    this.sidebar = new WorkbenchSidebar(this.pane, this.scopeState, 'references', this.snapshot.catalog, this.snapshot.references,
      filters => { if (filters) this.schedule(); else this.save(); }, width => this.resizer?.fit(width), names => {
        const tags = allTags.filter(tag => names.includes(tag.name)
          && (!this.scopeState.libraries || this.scopeState.libraries.includes(libraryKey(tag.library, ''))));
        this.owner.tagOperations.rename(tags);
      }, allTags.map(tag => tag.library), workbenchIndexes(this.snapshot).tags);
  }
  private schedule(): void { this.valid = false; this.generation++; this.expressionController?.abort(); window.clearTimeout(this.timer); this.timer = window.setTimeout(() => { void this.project(); }, 150); this.save(); }
  private async project(): Promise<void> {
    const snapshot = this.snapshot; if (!snapshot || this.closed) return;
    const generation = ++this.generation; this.valid = false; this.status.setText('Preparing tags…');
    this.expressionController?.abort(); this.expressionController = new AbortController();
    const signal = this.expressionController.signal;
    try {
      const scope = this.sidebar?.scope(), matches = scopePredicate(scope ?? {}, 'references');
      const scoped = !!scope?.collections || Object.keys(this.scopeState.tagConditions).length > 0;
      const owners = scoped ? new Set(snapshot.references.filter(matches).map(reference => reference.id)) : undefined;
      const key = JSON.stringify([scope, this.pool && [...this.pool], this.assignment, this.conflation, this.grouping]);
      let rows = this.projection?.snapshot === snapshot && this.projection.key === key ? this.projection.rows : undefined;
      if (!rows) {
        const tags = workbenchIndexes(snapshot).tagRecords(snapshot.settings, owners, this.assignment).filter(tag => (!this.pool || this.pool.has(tag.id))
          && (!scope?.libraries || scope.libraries.includes(libraryKey(tag.library, ''))));
        rows = await projectTags(tags, new Templates(new ObsidianStore(this.app)), snapshot.settings, {
          conflate: this.conflation, group: this.grouping, signal, regex: (names, expression) => runTagWorker({ operation: 'labels', names, expression }, signal),
        });
        if (!signal.aborted) this.projection = { snapshot, key, rows };
      }
      if (this.closed || generation !== this.generation || snapshot !== this.snapshot) return;
      const matching = new Set(this.text.trim() ? await runTagWorker({ operation: 'search', records: tagSearchRecords(rows), text: this.text, syntax: this.searchSyntax }, signal) : rows.map(row => row.id));
      if (this.closed || generation !== this.generation || snapshot !== this.snapshot) return;
      const visible = new Set(this.flags.visible(matching, this.flagVisibility));
      this.rows = rows.filter(row => visible.has(row.id));
      if (this.previewTagID) {
        const previewed = this.rows.find(row => row.id === this.previewTagID);
        if (previewed) this.tagPreview(previewed); else this.resetPreview();
      }
      this.renderTable(); this.valid = true;
    } catch (error) { if (generation === this.generation) this.fail(error); }
  }
  private disposeTable(): void {
    this.details.forEach(detail => detail.dispose()); this.details.clear();
    if (this.ready) this.table?.destroy();
    // Tabulator builds asynchronously. A superseded table destroys its detached host when ready.
    this.ready = false; this.table = undefined;
  }
  private renderTable(): void {
    this.disposeTable(); this.grid.empty();
    const configured = this.snapshot!.settings.tagWorkbenchColumns;
    const columns: ColumnDefinition[] = [
      { title: '', field: 'expand', width: 36, frozen: true, headerSort: false, formatter: cell => {
        const id = String(cell.getRow().getIndex()), button = createEl('button'); button.className = 'zan-reference-toggle';
        button.setAttribute('aria-label', this.expanded.has(id) ? 'Collapse assigned records' : 'Expand assigned records'); button.setAttribute('aria-expanded', String(this.expanded.has(id))); setIcon(button, this.expanded.has(id) ? 'chevron-down' : 'chevron-right');
        button.addEventListener('click', event => { event.stopPropagation(); this.toggle(cell.getRow()); });
        for (const name of ['mousedown', 'dblclick', 'contextmenu']) button.addEventListener(name, event => event.stopPropagation()); return button;
      } },
      flagColumn(id => this.flags.flagged(id), id => { if (this.available()) { this.flags.flag([id], !this.flags.flagged(id)); this.schedule(); } }),
      ...workbenchColumns({ configured, kind: 'tags', grid: this.grid, renderMarkdown: this.snapshot!.settings.renderMarkdown,
        renderer: this.renderer, observe: () => {} }),
      { title: 'Library', field: 'library', width: 180, visible: new Set(this.rows.flatMap(row => row.members.map(tag => libraryKey(tag.library, '')))).size > 1, formatter: 'plaintext' },
    ];
    for (const column of columns) if (column.field && this.columnWidths.has(column.field)) column.width = this.columnWidths.get(column.field);
    const host = this.grid.createDiv({ cls: 'zan-tags-table' });
    const table = new Tabulator(host, { index: 'id', layout: 'fitData', height: '100%', selectableRows: true, selectableRowsRangeMode: 'click',
      data: this.rows.map(row => ({ ...row, ...Object.fromEntries(row.columns.map((value, index) => [`c${index}`, value])) })), columns,
      initialSort: this.sort.filter(sort => columns.some(column => column.field === sort.column)),
      groupBy: tagExpressionActive(this.grouping) ? 'group' : '', groupStartOpen: value => !this.collapsedGroups.has(String(value)), groupToggleElement: 'header',
      groupHeader: (value, count) => { const element = createEl('button'); element.type = 'button'; element.className = 'zan-group-title'; element.textContent = `${value} (${count} ${count === 1 ? 'row' : 'rows'})`; return element.outerHTML; },
      rowFormatter: row => { if (this.table === table && !this.closed) this.format(row); }, placeholder: 'No matching tags',
    }); this.table = table;
    table.on('tableBuilt', () => { if (this.table !== table || this.closed) { table.destroy(); return; } this.ready = true; table.selectRow([...this.selected].filter(id => this.rows.some(row => row.id === id))); this.updateStatus(); });
    table.on('dataSorted', sorters => { if (this.ready) { this.sort = sorters.map(sort => ({ column: sort.field, dir: sort.dir })); this.save(); } });
    table.on('columnResized', column => { this.columnWidths.set(column.getField(), column.getWidth()); this.save(); });
    table.on('groupVisibilityChanged', (group, visible) => { const key = String(group.getKey()); if (visible) this.collapsedGroups.delete(key); else this.collapsedGroups.add(key); this.save(); this.toolbarControls?.updateExpansion(); });
    table.on('rowSelectionChanged', data => { if (this.ready) { this.selected = new Set((data as TagRow[]).map(row => row.id)); this.updateStatus(); this.save(); } });
    const nested = (event: Event) => (event.target as Element).closest('.zan-reference-details, button');
    table.on('rowClick', (event, row) => { if (!nested(event)) this.tagPreview(row.getData() as TagRow); });
    table.on('rowDblClick', (event, row) => { if (!nested(event)) this.toggle(row); });
    table.on('rowContext', (event, row) => { if (nested(event)) return; event.preventDefault(); const id = String(row.getIndex()); if (!this.selected.has(id)) { table.deselectRow(); table.selectRow(id); } this.actions(event as MouseEvent, 'mouse-selected'); });
  }
  private toggle(row: RowComponent): void {
    const id = String(row.getIndex()); if (this.expanded.has(id)) this.expanded.delete(id); else this.expanded.add(id);
    row.reformat(); row.normalizeHeight(); this.save(); this.toolbarControls?.updateExpansion();
  }
  private format(row: RowComponent): void {
    const tag = row.getData() as TagRow;
    row.getElement().onkeydown = event => { if (event.target === row.getElement() && event.key === 'Enter') { event.preventDefault(); this.toggle(row); } };
    row.getElement().dataset.zoteroTag = tag.id; row.getElement().tabIndex = 0;
    row.getElement().setAttribute('aria-expanded', String(this.expanded.has(tag.id)));
    if (!this.expanded.has(tag.id)) { this.details.get(tag.id)?.dispose(); this.details.delete(tag.id); return; }
    const existing = this.details.get(tag.id);
    if (existing) { row.getElement().append(existing.element); return; }
    const filters = [this.scopeState.collection ? 'collection filter' : '',
      Object.keys(this.scopeState.tagConditions).length ? 'sidebar tag filters' : ''].filter(Boolean).join(' and ');
    this.details.set(tag.id, new TagDetails(row, tag, this.owner, this.snapshot!, this.embedded, filters, () => this.save(),
      (context, data, images) => this.recordPreview(context, data, images)));
  }
  private activeRows(): TagRow[] { return this.ready ? this.table?.getRows('active').map(row => row.getData() as TagRow) ?? [] : []; }
  private targets(target = this.target): TagRow[] { return this.available() ? this.activeRows().filter(row => target === 'all-filtered' || (target === 'mouse-selected' ? this.selected.has(row.id) : this.flags.flagged(row.id) === (target === 'flagged'))) : []; }
  private updateStatus(): void {
    this.toolbarControls?.refresh.setDisabled(this.owner.session.busy || this.owner.session.refreshing);
    this.toolbarControls?.updateExpansion();
    if (!this.status) return;
    if (this.owner.session.refreshing) { this.status.setText('Refreshing Zotero…'); return; }
    if (this.owner.session.busy) { this.status.setText('A Zotero workbench operation is running…'); return; }
    if (this.owner.session.needsRefresh) { this.status.setText('Refresh required before using tag actions.'); return; }
    if (!this.valid) return;
    const rows = this.rows;
    const actionCount = this.available() ? rows.reduce((count, row) => count + Number(this.target === 'all-filtered' || (this.target === 'mouse-selected' ? this.selected.has(row.id) : this.flags.flagged(row.id) === (this.target === 'flagged'))), 0) : 0;
    this.status.setText(`${rows.length} tag ${rows.length === 1 ? 'row' : 'rows'} · ${tagMembers(rows).length} Zotero tags · ${this.selected.size} mouse-selected · Actions: ${actionCount} ${TARGET_LABELS[this.target].toLowerCase()}${this.pool ? ' · bounded tag subset' : ''}`);
  }
  private fail(error: unknown): void { this.valid = false; this.status?.setText(errorMessage(error)); }
  private expression(key: 'grouping' | 'conflation'): void {
    const snapshot = this.snapshot; if (!snapshot) return;
    editTagExpression(this.app, key === 'grouping' ? 'Group' : 'Conflate', this[key], async (expression, signal) => {
      await projectTags(buildTagRecords(snapshot.catalog, snapshot.settings), new Templates(new ObsidianStore(this.app)), snapshot.settings, {
        conflate: key === 'conflation' ? expression : this.conflation, group: key === 'grouping' ? expression : this.grouping,
        signal, regex: (names, input) => runTagWorker({ operation: 'labels', names, expression: input }, signal),
      });
      signal.throwIfAborted();
      if (this.closed || this.snapshot !== snapshot) throw new Error('Tags changed while applying. Reopen the expression editor.');
      this[key] = expression; this.collapsedGroups.clear(); this.shell(); this.renderSidebar(); this.schedule();
    });
  }
  private expansionState(): { available: boolean; expanded: boolean } {
    const rows = this.activeRows(), groups = tagExpressionActive(this.grouping) ? this.table?.getGroups() ?? [] : [];
    return { available: this.available() && rows.length > 0,
      expanded: rows.length > 0 && rows.every(row => this.expanded.has(row.id)) && groups.every(group => group.isVisible()) };
  }
  private expandAll(open: boolean): void {
    if (!this.available()) return;
    for (const row of this.activeRows()) { if (open) this.expanded.add(row.id); else this.expanded.delete(row.id); }
    this.table?.getRows('active').forEach(row => { row.reformat(); row.normalizeHeight(); });
    if (tagExpressionActive(this.grouping)) this.table?.getGroups().forEach(group => open ? group.show() : group.hide());
    this.save();
  }
  private resetPreview(): void {
    this.previewTagID = undefined; this.renderer.clear(); this.preview.empty();
    this.preview.createEl('p', { text: 'Click a tag to preview it. Double-click or use its chevron to show directly assigned records.' });
  }
  private tagPreview(row: TagRow): void {
    this.previewTagID = row.id; this.renderer.clear(); this.preview.empty();
    tagPreview(this.preview, row, this.owner, this.snapshot!);
  }
  private recordPreview(context: NoteLinkContext, row: WorkbenchRow, images?: AnnotationImages): void {
    this.previewTagID = undefined; this.preview.empty(); this.renderer.clear();
    const render = (element: HTMLElement, name: string, value: string) => {
      if (isTagField(name)) renderTagText(element, value);
      else renderRichContent(element, value, this.renderer, this.snapshot!.settings.renderMarkdown);
    };
    recordPreview(this.preview, context, this.owner, this.snapshot!, row, render, images);
  }
  private actions(event: MouseEvent, target = this.target): void {
    const rows = this.targets(target), tags = tagMembers(rows), snapshot = this.snapshot;
    const available = () => this.available() && snapshot === this.snapshot;
    const menu = new Menu(), add = workbenchMenuActions(this.owner, !!tags.length, available);
    menu.addItem(item => item.setTitle(`${rows.length} rows · ${tags.length} Zotero tags · ${TARGET_LABELS[target]}`).setIsLabel(true));
    for (const [label, flag] of [['Flag', true], ['Unflag', false]] as const) add(menu, label, () => { this.flags.flag(rows.map(row => row.id), flag); this.schedule(); });
    menu.addSeparator();
    add(menu, 'Copy tag names', () => { clipboard.writeText([...new Set(tags.map(tag => tag.name))].join('\n')); });
    add(menu, 'Rename tags…', () => this.owner.tagOperations.rename(tags));
    add(menu, 'Find and replace tags…', () => this.owner.tagOperations.rename(tags, true));
    add(menu, 'Set color…', () => this.owner.tagOperations.setColor(tags));
    add(menu, 'Clear color…', () => this.owner.tagOperations.clearColor(tags));
    add(menu, 'Delete tags…', () => this.owner.tagOperations.delete(tags));
    menu.addSeparator();
    workbenchSubmenu(menu, 'Open Zotero workbench for', !!tags.length && available(), child => {
      add(child, 'Selected Tags', () => this.owner.openWorkbench({ pool: tags.map(tag => tag.id) }, 'tab', 'tags'));
      for (const kind of Object.keys(RECORD_WORKBENCH_DEFINITIONS) as WorkbenchKind[]) {
        const ids = new Set(tagRecordIDs(rows, kind));
        const pool = kind === 'annotations' ? snapshot?.catalog.annotations.filter(context => ids.has(libraryKey(context.raw.annotation.library, context.raw.annotation.key))).map(contextID) ?? [] : [...ids];
        add(child, `Assigned ${RECORD_WORKBENCH_DEFINITIONS[kind].title}`, () => this.owner.openWorkbench({ pool }, 'tab', kind), !pool.length);
      }
      const owners = [...new Set(rows.flatMap(row => row.owners))];
      add(child, 'Associated owning References', () => this.owner.openWorkbench({ pool: owners }, 'tab', 'references'), !owners.length);
      add(child, 'Reopen this workbench with selection', async () => { await this.setState({ pool: tags.map(tag => tag.id) }, { history: true }); });
    });
    if (snapshot) {
      const owners = new Set(rows.flatMap(row => row.owners));
      const references = snapshot.catalog.references.filter(context => owners.has(contextID(context)));
      const commentIDs = new Set(tagRecordIDs(rows, 'comments')), annotationIDs = new Set(tagRecordIDs(rows, 'annotations'));
      const comments = projectItemContexts(snapshot.catalog, snapshot.settings).comments.filter(context => commentIDs.has(contextID(context)));
      const annotations = snapshot.catalog.annotations.filter(context => annotationIDs.has(libraryKey(context.raw.annotation.library, context.raw.annotation.key)));
      workbenchSubmenu(menu, 'Associated citation notes', !!references.length && available(), child => {
        add(child, 'Open citation notes', () => this.owner.referenceOperations.openCitationNotes(references));
        add(child, GENERATE_CITATION_NOTES_LABEL, () => this.owner.referenceOperations.generate(references, TARGET_LABELS[target]));
      });
      workbenchSubmenu(menu, 'Associated comment notes', !!comments.length && available(), child => {
        add(child, 'Open comment notes', () => this.owner.itemOperations.openComments(comments, snapshot));
        add(child, 'Generate comment notes', () => this.owner.itemOperations.generateComments(comments, snapshot));
        add(child, 'Copy comment notes to clipboard', () => this.owner.itemOperations.copyComments(comments, snapshot));
      });
      workbenchSubmenu(menu, 'Associated annotation notes', !!annotations.length && available(), child => {
        add(child, 'Open annotation notes', () => this.owner.openAnnotationNotes(annotations, snapshot));
        for (const action of ['annotation-notes', 'markdown'] as const) add(child, ANNOTATION_ACTION_LABELS[action], () => this.owner.annotationAction(action, annotations, snapshot, { targetLabel: TARGET_LABELS[target], table: { availableFields: [], displayedFields: [], rows: [] } }));
        add(child, 'Generate annotation notes to clipboard', () => this.owner.copyAnnotationNotes(annotations, snapshot));
      });
    }
    workbenchSubmenu(menu, 'Export to file', !!rows.length && available(), child => { for (const format of ['csv', 'json'] as const) add(child, format.toUpperCase(), () => this.export(rows, format)); });
    menu.addSeparator(); menu.addItem(item => item.setTitle('Close workbench').onClick(() => this.leaf.detach())); menu.showAtMouseEvent(event);
  }
  private export(rows: TagRow[], format: 'csv' | 'json'): void {
    const names = this.snapshot!.settings.tagWorkbenchColumns.map(column => `column.${column.name}`);
    const data = rows.map(row => ({ 'tag.name': row.name, 'tag.names': row.names.join(', '), 'tag.color': row.color, 'tag.library': row.library,
      ...Object.fromEntries(Object.entries(row.counts).map(([kind, count]) => [`tag.counts.${kind}`, String(count)])),
      ...Object.fromEntries(names.map((name, index) => [name, columnText(row.columns[index]!)])) }));
    const table: ExportTable = { rows: data, availableFields: Object.keys(data[0] ?? {}), displayedFields: names };
    exportTable(this.app, 'Zotero tags', format, table, operation => this.owner.session.run(operation));
  }
}
