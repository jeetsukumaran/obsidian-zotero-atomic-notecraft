import { workbenchActionControls, workbenchSearchControls, workbenchToolbars } from './workbench-controls';
import { contextID } from '../workbench/items';
import { isItemContext, itemActionsMenu } from './item-workbench';
import { canonical } from '../../packages/query-filters/src';
import { snapshotSearch } from '../workbench/snapshot-search';
import { workbenchIndexes } from '../workbench/indexes';
import { migrateCitationName } from '../defaults';
import { ButtonComponent, DropdownComponent, ItemView, Menu, Modal, Setting, TextComponent, type ViewStateResult, type WorkspaceLeaf } from 'obsidian';
import type { ColumnDefinition } from 'tabulator-tables';
import { Tabulator } from './tabulator';
import type AtomicNotecraftPlugin from '../main';
import { createAssetLoader } from '../assets';
import { sidebarState } from '../workbench/scope';
import { WorkbenchSidebar } from './workbench-sidebar';
import { errorMessage, isObject, type AnnotationContext, type NoteLinkContext } from '../types';
import { DEFAULT_ACTION_TARGET, TARGET_LABELS, WorkbenchFlags, flagVisibility, type FlagVisibility, type ActionTarget, type WorkbenchRow } from '../workbench/model';
import { WorkbenchSearch } from '../workbench/search';
import { escapeHTML } from '../workbench/documents';
import { IMAGE_FIELD, QUERY_MODES, isDateMode, needsQueryValue, type QueryResult, type QueryMode, type QueryRule } from '../workbench/query';
import { workbenchRows, type WorkbenchRefreshOptions, type WorkbenchSnapshot } from '../workbench/session';
import { annotationActionsMenu } from './annotation-actions';
import type { SidebarResizer } from './collection-resizer';
import { workbenchLayout, workbenchPanels } from './workbench-layout';
import { recordPreview } from './workbench-preview';
import { displaysImages } from '../workbench/columns';
import { flagColumn, dateColumns, workbenchColumns } from './workbench-columns';
import { AnnotationImages } from './annotation-images';
import { REFERENCE_MODES, SEARCH_ENGINES, SEARCH_SYNTAX, referenceSearchEngine, type ReferenceMode, type SearchEngine, type SearchTarget, type SearchSyntax } from '../workbench/reference-search';
import { WORKBENCH_DEFINITIONS, WORKBENCH_ITEM_FIELDS, workbenchSearchTargets, workbenchConfiguration, type WorkbenchKind } from '../workbench/configuration';
import { workbenchInitialSort } from '../workbench/sorting';
import { citationNoteTargets } from '../citation-notes';
import { referenceActionsMenu } from './reference-workbench';
import { describeMatch } from '../workbench/text-search';
import { RichContentRenderer, columnRendersMarkdown, isRichContentField } from '../rich-content';
import { renderRichContent } from './rich-content';
import { renderSearchHelp } from './workbench-search-help';
import { ReferenceDetails, referenceDetailsEvent } from './reference-details';
import { RecordTabsState } from './record-tabs';
import { applyCompactView, compactViewToggle } from './compact-view';
import { columnRendersTags, isTagField, renderTagText } from './tag-text';

const REFERENCE_PREVIEW_LIMIT = 100;
type TableRow = Pick<WorkbenchRow, 'id' | 'group' | 'groupLabel'> & { similar: boolean };


export class WorkbenchView extends ItemView {
  private readonly contentRenderer = new RichContentRenderer();
  private contentResize?: ResizeObserver;
  private flags = new WorkbenchFlags();
  private legacyUnflagged?: Set<string>;
  private mouseSelected = new Set<string>();
  private doubleClickSelection?: { id: string; ids: string[] };
  private actionTarget: ActionTarget = DEFAULT_ACTION_TARGET;
  private flagVisibility: FlagVisibility = 'all';
  private snapshot?: WorkbenchSnapshot;
  private contexts = new Map<string, NoteLinkContext>();
  private rows = new Map<string, WorkbenchRow>();
  private referenceDetails?: ReferenceDetails;
  private readonly embeddedWorkbenchStates = new RecordTabsState();
  private expandedReferenceItems = new Set<string>();
  private search?: WorkbenchSearch;
  private table?: Tabulator;
  private images?: AnnotationImages;
  private tableReady?: Promise<void>;
  private matches: string[] = [];
  private availableCount = 0;
  private availableReferences = 0;
  private filteredReferences = 0;
  private generation = 0;
  private queryTimer?: number;
  private searchSyntax: SearchSyntax;
  private queryFields: string[] = [];
  private appliedText = '';
  private appliedScope = '';
  private text = '';
  private searchTarget: SearchTarget;
  private referenceMode: ReferenceMode;
  private searchEngine: SearchEngine;
  private similar = false;
  private result?: QueryResult;
  private rules: QueryRule[] = [];
  private join: 'all' | 'any' = 'all';
  private group = false;
  private compact = false;
  private sidebarState = sidebarState();
  private sidebar?: WorkbenchSidebar;
  private toolbarControls?: ReturnType<typeof workbenchActionControls>;
  private focused?: string;
  private valid = false;
  private closed = false;
  private unsubscribe?: () => void;
  private release?: () => void;
  private initializing = true;
  private status!: HTMLElement;
  private preview!: HTMLElement;
  private collectionPane!: HTMLElement;
  private collectionWidth?: number;
  private collapsedPanels = workbenchPanels();
  private sidebarResizer?: SidebarResizer;
  private grid!: HTMLElement;
  private ruleContainer?: HTMLElement;
  private searchDialog?: Modal;
  private searchSettingsButton?: HTMLButtonElement;
  private fieldNames: string[] = [];

  constructor(leaf: WorkspaceLeaf, private readonly owner: AtomicNotecraftPlugin, private readonly kind: WorkbenchKind = 'annotations') {
    super(leaf); this.group = workbenchConfiguration(owner.settings, kind).group === 'reference';
    this.searchSyntax = workbenchConfiguration(owner.settings, kind).syntax;
    this.searchTarget = workbenchConfiguration(owner.settings, kind).target;
    this.referenceMode = workbenchConfiguration(owner.settings, kind).mode;
    this.searchEngine = referenceSearchEngine(this.referenceMode, workbenchConfiguration(owner.settings, kind).engine);
  }
  override getViewType(): string { return WORKBENCH_DEFINITIONS[this.kind ?? 'annotations'].view; }
  override getDisplayText(): string { return `Zotero Atomic: ${WORKBENCH_DEFINITIONS[this.kind ?? 'annotations'].title}${this.flags.pool ? ' · subset' : ''}`; }
  override getIcon(): string { return WORKBENCH_DEFINITIONS[this.kind ?? 'annotations'].icon; }
  override onResize(): void {
    const table = this.table;
    // A hidden-tab redraw clears Tabulator's virtual rows and zeroes its viewport.
    // The pane observer redraws once the view has a visible size again.
    void this.tableReady?.then(() => { if (table && this.table === table && !this.closed && this.grid.clientWidth && this.grid.clientHeight) table.redraw(); });
  }

  override getState(): Record<string, unknown> {
    return { compact: this.compact, ...(this.kind === 'references' ? { referenceWorkbenchColumnsVersion: this.owner.settings.referenceWorkbenchColumnsVersion, expandedReferenceItems: [...this.expandedReferenceItems], childTabs: this.embeddedWorkbenchStates.save() } : {}),
      ...(this.flags.pool ? { pool: [...this.flags.pool] } : {}), ...(this.legacyUnflagged ? { unflagged: [...this.legacyUnflagged] } : { flagged: [...this.flags.flaggedIDs] }), flagVisibility: this.flagVisibility, actionTarget: this.actionTarget, text: this.text, searchSyntax: this.searchSyntax, searchTarget: this.searchTarget, referenceMode: this.referenceMode, searchEngine: this.searchEngine, similar: this.similar, rules: this.rules, join: this.join, group: this.group, sidebar: structuredClone(this.sidebarState), collectionWidth: this.collectionWidth, collapsedPanels: { ...this.collapsedPanels } };
  }
  override async setState(state: Record<string, unknown>, result: ViewStateResult): Promise<void> {
    this.flags = new WorkbenchFlags(Array.isArray(state.pool) ? state.pool.filter((id): id is string => typeof id === 'string') : undefined);
    this.legacyUnflagged = undefined;
    // Earlier layouts stored the exceptions to an all-flagged default. Convert once the catalog is available.
    const unflagged = state.unflagged ?? state.excluded;
    if (Array.isArray(state.flagged)) this.flags.flag(state.flagged.filter((id): id is string => typeof id === 'string'), true);
    else if (this.kind === 'annotations' && Array.isArray(unflagged)) this.legacyUnflagged = new Set(unflagged.filter((id): id is string => typeof id === 'string'));
    this.flagVisibility = flagVisibility(state.flagVisibility);
    this.compact = (this.kind === 'comments' || this.kind === 'annotations') && state.compact === true;
    this.actionTarget = Object.hasOwn(TARGET_LABELS, String(state.actionTarget)) ? state.actionTarget as ActionTarget : DEFAULT_ACTION_TARGET;
    this.mouseSelected.clear(); this.doubleClickSelection = undefined;
    this.expandedReferenceItems = new Set(Array.isArray(state.expandedReferenceItems) ? state.expandedReferenceItems.filter((id): id is string => typeof id === 'string') : []);
    this.embeddedWorkbenchStates.restore(state.childTabs);
    this.text = typeof state.text === 'string' ? state.text : '';
    this.searchSyntax = Object.hasOwn(SEARCH_SYNTAX, String(state.searchSyntax)) ? state.searchSyntax as SearchSyntax : workbenchConfiguration(this.owner.settings, this.kind).syntax;
    this.searchTarget = Object.hasOwn(workbenchSearchTargets(this.kind), String(state.searchTarget)) ? state.searchTarget as SearchTarget : workbenchConfiguration(this.owner.settings, this.kind).target;
    this.referenceMode = Object.hasOwn(REFERENCE_MODES, String(state.referenceMode)) ? state.referenceMode as ReferenceMode : workbenchConfiguration(this.owner.settings, this.kind).mode;
    this.searchEngine = Object.hasOwn(SEARCH_ENGINES, String(state.searchEngine)) ? state.searchEngine as SearchEngine : workbenchConfiguration(this.owner.settings, this.kind).engine;
    this.searchEngine = referenceSearchEngine(this.referenceMode, this.searchEngine);
    this.similar = state.similar === true;
    this.rules = Array.isArray(state.rules) ? state.rules.filter((rule): rule is QueryRule => isObject(rule) && typeof rule.field === 'string' && typeof rule.value === 'string' && typeof rule.negate === 'boolean' && Object.hasOwn(QUERY_MODES, String(rule.mode))) : [];
    this.rules = this.rules.map(rule => ({ ...rule, field: migrateCitationName(rule.field) }));
    // Older workspace layouts refer to the former built-in reference column name.
    const referenceColumns = this.owner.settings.referenceWorkbenchColumns;
    if (this.kind === 'references' && (typeof state.referenceWorkbenchColumnsVersion !== 'number' || state.referenceWorkbenchColumnsVersion < 3)
      && !referenceColumns.some(field => field.name === 'Keywords')
      && referenceColumns.some(field => field.name === 'Tags' && field.template === '{{ reference.tags.list }}' && field.content === 'list')) {
      this.rules = this.rules.map(rule => rule.field === 'column.Keywords' ? { ...rule, field: 'column.Tags' } : rule);
    }
    if (this.kind === 'annotations') {
      const columns = this.owner.settings.annotationWorkbenchColumns;
      const renamed = [
        ['Extract', 'Highlight', '{{ annotation.highlight }}'],
        ['Reference keywords', 'Reference tags', '{{ reference.tags.list }}'],
        ['Annotation keywords', 'Annotation tags', '{{ annotation.tags.list }}'],
      ];
      for (const [previous, current, template] of renamed) {
        if (!columns.some(column => column.name === previous) && columns.some(column => column.name === current && column.template === template)) {
          this.rules = this.rules.map(rule => rule.field === `column.${previous}` ? { ...rule, field: `column.${current}` } : rule);
        }
      }
    }
    this.join = state.join === 'any' ? 'any' : 'all'; this.group = this.kind !== 'references' && (typeof state.group === 'boolean' ? state.group : workbenchConfiguration(this.owner.settings, this.kind).group === 'reference');
    this.sidebarState = sidebarState(state.sidebar);
    this.collapsedPanels = workbenchPanels(state.collapsedPanels);
    this.collectionWidth = typeof state.collectionWidth === 'number' && Number.isFinite(state.collectionWidth) ? state.collectionWidth : undefined;
    this.focused = undefined; this.generation++; window.clearTimeout(this.queryTimer);
    this.initializing = true;
    this.renderShell(); this.snapshot = undefined;
    try { await this.owner.session.ensure(this.kind); this.initializing = false; await this.changed(); }
    catch (error) { this.initializing = false; this.fail(error); }
    await super.setState(state, result);
  }
  override async onOpen(): Promise<void> {
    this.closed = false;
    this.release = this.owner.session.retain(this.kind);
    // Obsidian restores state after onOpen; build once with that state applied.
    this.unsubscribe = this.owner.session.subscribe(options => { if (!this.initializing) void this.changed(options).catch(error => this.fail(error)); });
  }
  override async onClose(): Promise<void> {
    this.searchDialog?.close();
    this.closed = true; this.generation++; window.clearTimeout(this.queryTimer);
    this.sidebar?.dispose(); this.sidebarResizer?.dispose(); this.unsubscribe?.(); this.release?.(); this.search?.dispose(); this.table?.destroy();
    this.referenceDetails?.dispose();
    this.images?.dispose();
    this.contentResize?.disconnect(); this.contentRenderer.clear();
  }

  private renderShell(): void {
    this.searchDialog?.close(); this.ruleContainer = undefined;
    this.referenceDetails?.dispose(); this.referenceDetails = undefined;
    this.images?.dispose(); this.images = undefined;
    this.sidebar?.dispose(); this.sidebar = undefined; this.sidebarResizer?.dispose();
    this.table?.destroy(); this.table = undefined; this.search?.dispose(); this.search = undefined;
    this.contentEl.empty(); this.contentEl.addClass('zan-workbench');
    const { search: toolbar, left, right, sidebars } = workbenchToolbars(this.contentEl);
    const clearFilters = (): void => {
      controls.setText(''); this.rules = []; this.sidebarState = sidebarState();
      this.flagVisibility = 'all';
      actionControls.setVisibility('all'); this.renderRules(); this.renderSidebar(); this.schedule();
    };
    const controls = workbenchSearchControls(toolbar, this.contentEl, {
      text: this.text, syntax: this.searchSyntax, placeholder: 'Search this view…', fields: () => this.queryFields,
      textChanged: text => { this.text = text; }, syntaxChanged: syntax => { this.searchSyntax = syntax; },
      schedule: () => this.schedule(), apply: () => { window.clearTimeout(this.queryTimer); void this.runQuery(); this.app.workspace.requestSaveLayout(); },
      clearFilters, settings: () => this.showSearchSettings(clearFilters),
      afterSettings: container => {
        if (this.kind === 'references') return;
        const grouping = new DropdownComponent(container).addOptions({ reference: 'Group: By reference', none: 'Group: None' }).setValue(this.group ? 'reference' : 'none').onChange(value => {
          this.group = value === 'reference'; groups.buttonEl.hidden = !this.group;
          void this.tableReady?.then(() => { this.table?.setGroupBy(this.group ? 'group' : ''); this.toolbarControls?.updateExpansion(); });
          this.app.workspace.requestSaveLayout();
        });
        grouping.selectEl.setAttribute('aria-label', `Group ${WORKBENCH_DEFINITIONS[this.kind].title.toLowerCase()}`);
        const groups = new ButtonComponent(container).setButtonText('Groups…').onClick(event => this.showGroups(event)); groups.buttonEl.hidden = !this.group;
      },
      help: controls => {
        const dialog = this.openSearchDialog('Search help');
        renderSearchHelp(dialog.contentEl, {
          kind: this.kind, syntax: this.searchSyntax, target: this.searchTarget, engine: this.searchEngine, fields: this.queryFields,
          apply: (text, syntax) => { if (syntax) controls.setSyntax(syntax); controls.setText(text); this.schedule(); dialog.close(); controls.focus(); },
        });
      },
    });
    this.searchSettingsButton = controls.settingsButton;
    this.updateSearchSettingsButton();
    const actionControls = workbenchActionControls(left, right, {
      visibility: this.flagVisibility,
      visibilityChanged: visibility => { this.flagVisibility = visibility; this.schedule(); },
      flagIDs: () => [...this.matches], available: () => this.rowActionsAvailable(),
      flag: (ids, value) => { for (const id of ids) this.flags.flag([id], value ?? !this.flags.flagged(id)); this.flagsChanged(); },
      expansionState: () => this.expansionState(), expand: open => this.expandAll(open), target: this.actionTarget,
      targetChanged: target => { this.actionTarget = target; this.updateStatus(); this.app.workspace.requestSaveLayout(); },
      actions: event => this.showActions(event),
      refresh: () => { void this.owner.session.refresh().catch(error => this.fail(error)); },
    });
    this.toolbarControls = actionControls;
    if (this.kind === 'comments' || this.kind === 'annotations') compactViewToggle(left, this.compact, compact => {
      this.compact = compact;
      const grid = this.grid, table = this.table;
      void this.tableReady?.then(() => {
        if (!this.closed && table === this.table) applyCompactView(grid, table, this.compact);
      });
      grid.classList.toggle('zan-compact-rows', compact);
      this.app.workspace.requestSaveLayout();
    });
    const layout = workbenchLayout(this.contentEl, sidebars, WORKBENCH_DEFINITIONS[this.kind].title, this.collapsedPanels,
      this.collectionWidth, () => this.owner.settings.maximumDefaultSidebarWidth,
      width => { this.collectionWidth = width; this.app.workspace.requestSaveLayout(); },
      () => this.app.workspace.requestSaveLayout(), () => this.onResize());
    this.collectionPane = layout.filters; this.grid = layout.grid; this.preview = layout.preview; this.sidebarResizer = layout.resizer;
    this.grid.classList.toggle('zan-compact-rows', this.compact);
    this.grid.addEventListener('keydown', event => { if (event.key === 'Enter' && !(event.target as HTMLElement).closest('.zan-reference-toggle, .zan-reference-details')) { const row = (event.target as HTMLElement).closest('.tabulator-row'); if (row) { const component = this.table?.getRow(row as HTMLElement); if (component) void this.showPreview((component.getData() as TableRow).id); } } });
    this.grid.addEventListener('click', event => {
      if (event.detail !== 1) return;
      if (event.ctrlKey || event.metaKey || event.shiftKey || (event.target as Element).closest('.zan-flag-toggle, .zan-reference-toggle, .zan-reference-details')) { this.doubleClickSelection = undefined; return; }
      const element = (event.target as Element).closest<HTMLElement>('.tabulator-row:not(.tabulator-group)');
      const row = element && this.table?.getRow(element);
      const id = row ? (row.getData() as TableRow).id : undefined;
      // Capture before Tabulator's normal click handler collapses a multi-selection.
      this.doubleClickSelection = id && this.mouseSelected.has(id) ? { id, ids: [...this.mouseSelected] } : undefined;
    }, true);
    this.preview.createEl('p', { text: 'Click a row to preview it. Ctrl/Cmd-click toggles mouse selection; Shift-click selects a range. Flags are independent. Double-click or right-click acts on mouse-selected rows.' });
    const footer = this.contentEl.createDiv({ cls: 'zan-workbench-footer' });
    this.status = footer.createDiv({ cls: 'zan-workbench-status', attr: { role: 'status', 'aria-live': 'polite' } });
    this.valid = false; this.updateStatus();
  }

  private openSearchDialog(title: string): Modal {
    this.searchDialog?.close();
    const closed = () => { if (this.searchDialog === dialog) { this.searchDialog = undefined; this.ruleContainer = undefined; } };
    const dialog = new class extends Modal {
      override onClose(): void {
        closed();
      }
    }(this.app);
    dialog.modalEl.addClass('zan-search-dialog'); dialog.setTitle(title);
    this.searchDialog = dialog; dialog.open(); return dialog;
  }

  private updateSearchSettingsButton(): void {
    const button = this.searchSettingsButton;
    if (!button) return;
    button.classList.toggle('has-search-options', this.similar || this.rules.length > 0);
    button.setAttribute('title', ['Search settings', this.similar ? 'similar spellings included' : '', this.rules.length ? `${this.rules.length} additional filter rules` : ''].filter(Boolean).join(' · '));
  }

  private showSearchSettings(clearFilters: () => void): void {
    const dialog = this.openSearchDialog('Search settings'), container = dialog.contentEl;
    dialog.modalEl.addClass('zan-search-settings');
    container.createEl('p', { text: 'Changes apply to this tab and are saved with it.' });
    const spelling = new Setting(container).setName('Include similar spellings').setDesc('Also find close spellings of words, such as communcation → communication. Exact phrases and excluded words stay exact.');
    const similar = spelling.controlEl.createEl('input', { type: 'checkbox', attr: { 'aria-label': 'Include similar spellings' } });
    similar.checked = this.similar;
    similar.addEventListener('change', () => { this.similar = similar.checked; this.schedule(); });
    if (this.searchSyntax === 'text') {
      const scope = new Setting(container).setName('Search in').setDesc('Choose the text used by Text search.');
      const scopeControl = new DropdownComponent(scope.controlEl).addOptions(workbenchSearchTargets(this.kind)).setValue(this.searchTarget);
      scopeControl.selectEl.setAttribute('aria-label', 'Search target');
      const referenceFields = new Setting(container).setName('Reference fields');
      const mode = new DropdownComponent(referenceFields.controlEl).addOptions(REFERENCE_MODES).setValue(this.referenceMode);
      mode.selectEl.setAttribute('aria-label', 'Reference search fields');
      const engineSetting = new Setting(container).setName('Search using').setDesc('Library snapshot uses loaded data. Running Zotero requires Zotero to be open and can search indexed attachment text.');
      const engine = new DropdownComponent(engineSetting.controlEl).addOptions(SEARCH_ENGINES).setValue(this.searchEngine);
      engine.selectEl.setAttribute('aria-label', 'Search engine');
      const update = (): void => {
        const references = this.searchTarget === 'references' || this.searchTarget === 'both';
        referenceFields.settingEl.hidden = !references; engineSetting.settingEl.hidden = !references;
      };
      scopeControl.onChange(value => { this.searchTarget = value as SearchTarget; update(); this.schedule(); });
      mode.onChange(value => { this.referenceMode = value as ReferenceMode; this.searchEngine = referenceSearchEngine(this.referenceMode, this.searchEngine); engine.setValue(this.searchEngine); this.schedule(); });
      engine.onChange(value => {
        this.searchEngine = value as SearchEngine;
        if (value === 'snapshot' && this.referenceMode === 'everything') { this.referenceMode = 'titleCreatorYear'; mode.setValue(this.referenceMode); }
        this.schedule();
      });
      update();
    }
    const rules = container.createDiv({ cls: 'zan-query-builder' });
    rules.createEl('h3', { text: 'Additional filter rules' });
    rules.createEl('p', { text: 'Narrow the search with field-by-field rules. These also apply when the search box is empty.' });
    const controls = rules.createDiv({ cls: 'zan-workbench-toolbar' });
    new DropdownComponent(controls).addOptions({ all: 'Match all rules', any: 'Match any rule' }).setValue(this.join).onChange(value => { this.join = value as 'all' | 'any'; this.schedule(); }).selectEl.setAttribute('aria-label', 'Combine filter rules');
    new ButtonComponent(controls).setButtonText('Add rule').onClick(() => { this.rules.push({ field: this.fieldNames[0] ?? (this.kind === 'references' ? 'reference.title' : 'annotation.highlight'), mode: 'contains', value: '', negate: false }); this.renderRules(); this.schedule(); });
    new ButtonComponent(controls).setButtonText('Remove all rules').onClick(() => { this.rules = []; this.renderRules(); this.schedule(); });
    this.ruleContainer = rules.createDiv(); this.renderRules();
    container.createEl('p', { cls: 'zan-search-shortcuts', text: `To define custom search fields, open the plugin’s ${WORKBENCH_DEFINITIONS[this.kind ?? 'annotations'].title} workbench settings page and edit Additional hidden search fields. Refresh the workbench after saving.` });
    const actions = dialog.modalEl.createDiv({ cls: 'zan-dialog-actions' });
    new ButtonComponent(actions).setButtonText('Clear filters').setTooltip('Clear search text, additional rules, scope filters, and flag visibility filters').onClick(clearFilters).buttonEl.setAttribute('aria-label', 'Clear filters');
    new ButtonComponent(actions).setButtonText('Done').setCta().onClick(() => dialog.close());
  }

  private showActions(event: MouseEvent, target: ActionTarget = this.actionTarget): void {
    const menu = new Menu();
    const selected = this.targets(target), snapshot = this.snapshot;
    if (this.kind === 'references') {
      referenceActionsMenu(menu, this.owner, citationNoteTargets(selected).references, snapshot, TARGET_LABELS[target],
        () => this.rowActionsAvailable() && this.snapshot === snapshot,
        flagged => { this.flags.flag(selected.map(contextID), flagged); this.flagsChanged(); },
        replace => this.openSubset(selected, replace));
      menu.showAtMouseEvent(event); return;
    }
    if (this.kind === 'comments' || this.kind === 'attachments') {
      itemActionsMenu(menu, this.owner, selected.filter(isItemContext), snapshot, this.kind, TARGET_LABELS[target],
        () => this.rowActionsAvailable() && this.snapshot === snapshot,
        flagged => { this.flags.flag(selected.map(contextID), flagged); this.flagsChanged(); }, replace => this.openSubset(selected, replace), this.actionPresentation(selected, target).table);
      menu.addSeparator(); menu.addItem(item => item.setTitle('Close workbench').onClick(() => this.leaf.detach()));
      menu.showAtMouseEvent(event); return;
    }
    const targets = annotationsOnly(selected);
    const available = (): boolean => this.rowActionsAvailable() && this.snapshot === snapshot;
    annotationActionsMenu(menu, this.owner, targets, snapshot, TARGET_LABELS[target], available,
      flagged => { this.flags.flag(targets.map(context => context.zt.stableID), flagged); this.flagsChanged(); }, this.actionPresentation(targets, target),
      replace => this.openSubset(targets, replace));
    menu.addSeparator(); menu.addItem(item => item.setTitle('Close workbench').onClick(() => this.leaf.detach()));
    menu.showAtMouseEvent(event);
  }

  private openSubset(targets: NoteLinkContext[], replace: boolean): void {
    const state = { pool: targets.map(contextID), compact: this.compact, group: this.group, searchSyntax: this.searchSyntax, searchTarget: this.searchTarget, referenceMode: this.referenceMode, searchEngine: this.searchEngine, similar: this.similar };
    const opened = replace ? this.leaf.setViewState({ type: this.getViewType(), active: true, state }) : this.owner.openWorkbench(state, 'tab', this.kind);
    void opened.then(() => this.app.workspace.requestSaveLayout()).catch(error => this.fail(error));
  }

  private expansionState(): { available: boolean; expanded: boolean } {
    if (this.kind === 'references') {
      const ids = this.matches;
      return { available: this.rowActionsAvailable() && ids.length > 0, expanded: ids.length > 0 && ids.every(id => this.expandedReferenceItems.has(id)) };
    }
    const groups = this.group ? this.table?.getGroups() ?? [] : [];
    return { available: this.rowActionsAvailable() && groups.length > 0, expanded: groups.length > 0 && groups.every(group => group.isVisible()) };
  }

  private expandAll(expanded?: boolean): void {
    const table = this.table;
    if (!table || !this.rowActionsAvailable()) return;
    if (this.kind === 'references') {
      for (const id of this.matches) {
        const show = expanded ?? !this.expandedReferenceItems.has(id);
        if (show) this.expandedReferenceItems.add(id); else this.expandedReferenceItems.delete(id);
      }
      table.getRows('active').forEach(row => { row.reformat(); row.normalizeHeight(); });
      this.app.workspace.requestSaveLayout();
    } else if (this.group) {
      table.blockRedraw();
      try {
        for (const group of table.getGroups()) {
          const show = expanded ?? !group.isVisible();
          if (show !== group.isVisible()) { if (show) group.show(); else group.hide(); }
        }
      } finally { table.restoreRedraw(); }
    }
  }

  private showGroups(event: MouseEvent): void {
    const menu = new Menu();
    for (const [title, expanded] of [['Collapse all', false], ['Expand all', true], ['Invert collapsed groups', undefined]] as const) {
      menu.addItem(item => item.setTitle(title).setDisabled(!this.rowActionsAvailable() || !this.matches.length).onClick(() => {
        this.expandAll(expanded);
      }));
    }
    menu.showAtMouseEvent(event);
  }

  private flagsChanged(): void {
    if (this.flagVisibility !== 'all') this.schedule();
    else { this.table?.getRows('active').forEach(row => row.reformat()); this.updateStatus(); this.app.workspace.requestSaveLayout(); }
  }

  private rowActionsAvailable(): boolean {
    return this.valid && !this.owner.session.busy && !this.owner.session.refreshing && !this.owner.session.needsRefresh;
  }

  private mouseTargets(id: string): NoteLinkContext[] {
    if (!this.rowActionsAvailable()) return [];
    if (!this.mouseSelected.has(id)) { this.table?.deselectRow(); this.table?.selectRow(id); }
    return this.targets('mouse-selected');
  }

  private openRowNotes(id: string): void {
    if (!this.rowActionsAvailable()) return;
    if (this.doubleClickSelection?.id === id) {
      this.table?.deselectRow(); this.table?.selectRow(this.doubleClickSelection.ids);
    }
    this.doubleClickSelection = undefined;
    const targets = this.mouseTargets(id);
    if (targets.length && this.snapshot) {
      if (this.kind === 'references') void this.owner.referenceOperations.openCitationNotes(citationNoteTargets(targets).references);
      else if (this.kind === 'comments') void this.owner.itemOperations.openComments(targets.filter((context): context is import('../types').CommentContext => 'comment' in context), this.snapshot);
      else if (this.kind === 'attachments') void this.owner.itemOperations.openItems(targets.filter(isItemContext), this.snapshot);
      else void this.owner.openAnnotationNotes(annotationsOnly(targets), this.snapshot);
    }
  }

  private actionPresentation(targets: NoteLinkContext[], target: ActionTarget): import('./annotation-action-dialog').ActionPresentation {
    const displayedFields = (this.table?.getColumns() ?? []).filter(column => column.isVisible()).flatMap(column => {
      const match = /^c(\d+)$/.exec(column.getField());
      const field = match && (this.snapshot && workbenchConfiguration(this.snapshot.settings, this.kind).columns[Number(match[1])]);
      return field ? [`column.${field.name}`] : [];
    });
    return { targetLabel: `${TARGET_LABELS[target].toLowerCase()} rows`,
      table: { availableFields: this.fieldNames, displayedFields, rows: targets.map(context => this.rows.get(contextID(context))!.fields) } };
  }

  private showRowActions(event: MouseEvent, id: string): void {
    event.preventDefault(); event.stopPropagation();
    if (this.mouseTargets(id).length) this.showActions(event, 'mouse-selected');
  }

  private renderRules(): void {
    this.updateSearchSettingsButton();
    if (!this.ruleContainer) return;
    this.ruleContainer.empty();
    for (const [index, rule] of this.rules.entries()) {
      const row = this.ruleContainer.createDiv({ cls: 'zan-query-rule' });
      const field = new DropdownComponent(row);
      for (const name of [...new Set([rule.field, ...(this.kind === 'annotations' ? [IMAGE_FIELD] : []), ...this.fieldNames])]) field.addOption(name, name === IMAGE_FIELD ? 'Annotation image' : name);
      field.setValue(rule.field).onChange(value => {
        rule.field = value;
        if (value === IMAGE_FIELD) { rule.mode = 'is-true'; rule.value = ''; }
        else if (rule.mode === 'is-true' || rule.mode === 'is-false') rule.mode = 'contains';
        this.renderRules(); this.schedule();
      }); field.selectEl.setAttribute('aria-label', 'Filter field');
      const modes = Object.fromEntries(Object.entries(QUERY_MODES).filter(([mode]) => rule.field === IMAGE_FIELD ? mode === 'is-true' || mode === 'is-false' : mode !== 'is-true' && mode !== 'is-false'));
      new DropdownComponent(row).addOptions(modes).setValue(rule.mode).onChange(value => {
        const mode = value as QueryMode;
        if (isDateMode(mode) !== isDateMode(rule.mode)) rule.value = '';
        rule.mode = mode; this.renderRules(); this.schedule();
      }).selectEl.setAttribute('aria-label', 'Match mode');
      if (needsQueryValue(rule.mode)) {
        const input = new TextComponent(row).setValue(rule.value).setPlaceholder('Value').onChange(value => { rule.value = value; this.schedule(); }); input.inputEl.setAttribute('aria-label', 'Filter value');
        if (isDateMode(rule.mode)) {
          input.inputEl.type = 'date';
          row.createSpan({ cls: 'zan-query-hint', text: 'Whole local days; excludes this date.' });
        }
      }
      const label = row.createEl('label', { text: 'Exclude ' });
      label.title = 'Invert this rule: match rows that do not satisfy it. With Match any rule, another rule can still include them.';
      const negate = label.createEl('input', { type: 'checkbox' }); negate.checked = rule.negate;
      negate.addEventListener('change', () => { rule.negate = negate.checked; this.schedule(); });
      new ButtonComponent(row).setButtonText('Remove').onClick(() => { this.rules.splice(index, 1); this.renderRules(); this.schedule(); });
    }
  }

  private renderSidebar(): void {
    this.sidebar?.dispose();
    if (!this.snapshot) return;
    const scroll = this.collectionPane.scrollTop;
    this.sidebar = new WorkbenchSidebar(this.collectionPane, this.sidebarState, this.kind, this.snapshot.catalog,
      [...this.rows.values()].filter(row => this.flags.contains(row.id)), filters => {
        if (filters) this.schedule(); else this.app.workspace.requestSaveLayout();
      }, width => this.sidebarResizer?.fit(width), names => this.owner.tagOperations.open(names, this.sidebarState.libraries), [], workbenchIndexes(this.snapshot).tags);
    this.collectionPane.scrollTop = scroll;
  }

  private async changed(options?: WorkbenchRefreshOptions): Promise<void> {
    if (this.closed) return;
    const snapshot = this.owner.session.snapshot;
    if (!snapshot) {
      this.snapshot = undefined; this.valid = false; this.generation++;
      this.result = undefined; this.matches = []; this.mouseSelected.clear(); this.focused = undefined;
      this.contentRenderer.clear();
      this.contexts.clear(); this.rows.clear(); this.preview.empty(); this.collectionPane.empty();
      this.sidebar?.dispose(); this.referenceDetails?.dispose(); this.images?.dispose();
      this.sidebar = undefined; this.referenceDetails = undefined; this.images = undefined;
      this.search?.dispose(); this.search = undefined;
      this.contentResize?.disconnect(); this.table?.destroy(); this.table = undefined; this.grid.empty();
      this.updateStatus(); return;
    }
    if (snapshot === this.snapshot) { this.updateStatus(); return; }
    const projectedRows = workbenchRows(snapshot, this.kind);
    if (!projectedRows) { this.updateStatus(); return; }
    const configuredColumns = workbenchConfiguration(snapshot.settings, this.kind).columns;
    const preserveView = options?.preserveView && this.table && this.snapshot
      && snapshot.settings.renderMarkdown === this.snapshot.settings.renderMarkdown
      && JSON.stringify(configuredColumns) === JSON.stringify(workbenchConfiguration(this.snapshot.settings, this.kind).columns);
    const collectionScroll = this.collectionPane.scrollTop, previewScroll = this.preview.scrollTop;
    const previewDetails = [...this.preview.querySelectorAll('details')].map(details => details.open);
    this.snapshot = snapshot; this.valid = false;
    if (this.legacyUnflagged) {
      this.flags.flag(projectedRows.filter(row => !this.legacyUnflagged!.has(row.id)).map(row => row.id), true);
      this.legacyUnflagged = undefined;
    }
    this.contexts = new Map<string, NoteLinkContext>((snapshot.catalog[this.kind] ?? []).map(context => [contextID(context), context]));
    this.images?.dispose();
    const loadImages = createAssetLoader({ ...snapshot.settings, importImages: true, importAttachment: false }, snapshot.source);
    this.images = this.kind === 'annotations' ? new AnnotationImages(this.grid, async context => {
      const assets = await loadImages(context, await this.owner.renderDataDirectory(context, snapshot.settings));
      const image = assets.find(asset => asset.kind === 'image');
      if (!image) throw new Error('No cached annotation image is available.');
      return image.bytes;
    }, this.owner.imageActions) : undefined;
    this.rows = new Map(projectedRows.map(row => [row.id, row]));
    const available = projectedRows.filter(row => this.flags.contains(row.id));
    this.availableCount = available.length; this.availableReferences = new Set(available.map(row => row.group)).size;
    const fieldNames = new Set<string>();
    for (const row of projectedRows) for (const field of Object.keys(row.fields)) fieldNames.add(field);
    this.fieldNames = [...fieldNames].sort();
    this.renderRules(); this.renderSidebar(); this.search?.dispose();
    const search = snapshotSearch(snapshot);
    this.referenceDetails?.dispose();
    this.referenceDetails = this.kind === 'references' ? new ReferenceDetails(this.grid, this.owner, snapshot, this.expandedReferenceItems,
      this.embeddedWorkbenchStates, () => { this.app.workspace.requestSaveLayout(); this.toolbarControls?.updateExpansion(); },
      (context, row, images) => { this.focused = undefined; this.preview.empty();
        recordPreview(this.preview, context, this.owner, snapshot, row,
          (element, name, value, embeddedImages) => this.renderField(element, name, value, 'annotation' in context ? 'annotations' : 'comment' in context ? 'comments' : 'attachments', embeddedImages), images);
      }) : undefined;
    this.queryFields = [...new Set([...search.fields, ...this.fieldNames, ...this.fieldNames.filter(field => field.startsWith('search.')).map(field => `computed.${field.slice(7)}`)].map(canonical))].sort();
    this.search = new WorkbenchSearch(projectedRows, snapshot.references, (text, mode, library) => this.owner.searchReferences(snapshot, text, mode, library), { engine: search.engine, annotated: search.annotated, content: search.content,
      fields: workbenchConfiguration(snapshot.settings, this.kind).fields.map(field => `computed.${field.name}`) });
    if (preserveView) {
      this.collectionPane.scrollTop = collectionScroll;
      await this.runQuery(true);
      if (!this.closed && this.snapshot === snapshot) {
        this.preview.querySelectorAll('details').forEach((details, index) => { details.open = previewDetails[index] ?? false; });
        this.preview.scrollTop = previewScroll;
      }
      return;
    }
    // A retained table still represents its applied scope. Reset only when
    // rebuilding, so same-scope refreshes capture the scroll anchor before replacement.
    this.appliedScope = '';
    this.contentResize?.disconnect(); this.table?.destroy(); this.grid.empty();
    // Images and embedded fonts can change cell height after the synchronous render.
    this.contentResize = new ResizeObserver(entries => {
      const rows = new Set(entries.map(entry => entry.target.closest<HTMLElement>('.tabulator-row')));
      for (const element of rows) if (element?.isConnected) {
        const row = this.table?.getRow(element);
        if (row) row.normalizeHeight();
      }
    });
    const columns: ColumnDefinition[] = [...(this.referenceDetails ? [this.referenceDetails.column(() => this.referenceDetails)] : []), flagColumn(id => this.flags.flagged(id), id => {
      if (this.rowActionsAvailable()) { this.flags.flag([id], !this.flags.flagged(id)); this.flagsChanged(); }
    }), ...workbenchColumns({ configured: configuredColumns, kind: this.kind, grid: this.grid,
      renderMarkdown: snapshot.settings.renderMarkdown, renderer: this.contentRenderer, observe: element => this.contentResize?.observe(element),
      annotation: id => { const context = this.contexts.get(id); return context && 'annotation' in context ? context : undefined; }, images: () => this.images,
    }), ...dateColumns,
      { title: 'Match', field: 'matchReason', width: 260, minWidth: 120, formatter: 'plaintext', visible: !!this.text.trim(), tooltip: true }];
    let ready!: () => void;
    this.tableReady = new Promise(resolve => { ready = resolve; });
    this.table = new Tabulator(this.grid, { data: [], columns, index: 'id', height: '100%', ...(this.kind !== 'attachments' || configuredColumns.some(field => field.wrap || field.content === 'list' || displaysImages(field.content) || columnRendersMarkdown(field, snapshot.settings.renderMarkdown)) ? {} : { rowHeight: 36 }), layout: 'fitData', autoResize: false,
      selectableRows: true, selectableRowsRangeMode: 'click',
      initialSort: workbenchInitialSort(configuredColumns, this.kind, workbenchConfiguration(this.owner.settings, this.kind).sort),
      groupBy: this.group ? 'group' : '', groupStartOpen: true, groupToggleElement: 'header',
      groupHeader: (_value: string, count: number, data: TableRow[]) => `<button type="button" class="zan-group-title">${escapeHTML(data[0]?.groupLabel ?? '')} <span>(${count})</span></button>`,
      placeholder: `No matching ${WORKBENCH_DEFINITIONS[this.kind].title.toLowerCase()}`,
      rowFormatter: row => { const element = row.getElement(); element.classList.toggle('zan-match-similar', !!(row.getData() as TableRow).similar); element.tabIndex = 0; element.setAttribute('aria-label', (row.getData() as TableRow).groupLabel); this.referenceDetails?.format(row); },
    });
    this.table.on('tableBuilt', ready);
    this.table.on('groupVisibilityChanged', () => this.toolbarControls?.updateExpansion());
    this.table.on('rowClick', (event, row) => {
      const target = event.target as Node | null;
      if (!referenceDetailsEvent(event) && !(target?.instanceOf(Element) && target.closest('a'))) void this.showPreview((row.getData() as TableRow).id);
    });
    this.table.on('rowContext', (event, row) => { if (!referenceDetailsEvent(event)) this.showRowActions(event as MouseEvent, (row.getData() as TableRow).id); });
    this.table.on('rowDblClick', (event, row) => { if (!referenceDetailsEvent(event)) this.openRowNotes((row.getData() as TableRow).id); });
    this.table.on('rowSelectionChanged', data => {
      if (this.valid) this.mouseSelected = new Set((data as TableRow[]).map(row => row.id));
      this.updateStatus();
    });
    this.table.on('rowSelected', row => row.getElement().setAttribute('aria-selected', 'true'));
    this.table.on('rowDeselected', row => row.getElement().setAttribute('aria-selected', 'false'));
    await this.runQuery();
    if (this.focused) await this.showPreview(this.focused);
  }

  private schedule(): void {
    this.updateSearchSettingsButton();
    this.valid = false; this.generation++; this.updateStatus(); window.clearTimeout(this.queryTimer);
    this.queryTimer = window.setTimeout(() => { void this.runQuery(); }, 300); this.app.workspace.requestSaveLayout();
  }
  private async runQuery(preserveView = false): Promise<void> {
    const generation = ++this.generation; this.valid = false; this.updateStatus();
    if (!this.snapshot || !this.search) return;
    try {
      const scope = this.sidebar?.scope() ?? {};
      const scopeKey = JSON.stringify([scope, this.flags.pool ? [...this.flags.pool] : null, this.searchSyntax]);
      if (this.appliedScope !== scopeKey) {
        this.matches = []; this.result = undefined; const table = this.table; await this.tableReady;
        if (generation !== this.generation || this.closed || table !== this.table) return;
        if (table?.getDataCount('all')) { this.referenceDetails?.clearMounted(); await table.setData([]); }
      }
      const result = await this.search.run({ syntax: this.searchSyntax, text: this.text, target: this.searchTarget, referenceMode: this.referenceMode, engine: this.searchEngine, similar: this.similar, rules: this.rules, join: this.join, ...(this.flags.pool ? { pool: [...this.flags.pool] } : {}), ...scope });
      const matches = this.flags.visible(result.matches, this.flagVisibility);
      await this.tableReady;
      if (generation !== this.generation || this.closed) return;
      const holder = preserveView ? this.grid.querySelector<HTMLElement>('.tabulator-tableholder') : null;
      const firstVisible = holder ? this.table?.getRows('visible')[0] : undefined;
      const scroll = holder ? { top: holder.scrollTop, left: holder.scrollLeft,
        anchor: firstVisible ? { id: String(firstVisible.getIndex()), offset: firstVisible.getElement().getBoundingClientRect().top - holder.getBoundingClientRect().top } : undefined } : undefined;
      const mouseSelected = matches.filter(id => this.mouseSelected.has(id));
      this.doubleClickSelection = undefined;
      this.referenceDetails?.clearMounted();
      this.referenceDetails?.setTagFilter(this.sidebarState);
      this.images?.clearCells();
      this.contentResize?.disconnect();
      // Keep lazy search fields and source records outside table rendering and sorting.
      const datePrefix = WORKBENCH_ITEM_FIELDS[this.kind];
      const data = matches.flatMap(id => { const row = this.rows.get(id); return row ? [{ id: row.id, group: row.group, groupLabel: row.groupLabel,
        dateAdded: row.dateAdded ?? row.fields[`${datePrefix}.dateAdded`] ?? '', dateModified: row.dateModified ?? row.fields[`${datePrefix}.dateModified`] ?? '',
        matchReason: (this.text.trim() || this.rules.length) && result.evidence[id] ? describeMatch(result.evidence[id]) : '', similar: result.evidence[id]?.kind === 'similar',
        ...Object.fromEntries(row.columns.map((value, index) => [`c${index}`, value])) }] : []; });
      if (preserveView) await this.table?.replaceData(data);
      else await this.table?.setData(data);
      if (generation !== this.generation || this.closed) return;
      this.mouseSelected = new Set(mouseSelected); this.table?.selectRow(mouseSelected);
      this.matches = matches;
      this.filteredReferences = new Set(this.matches.map(id => this.rows.get(id)!.group)).size;
      this.result = result; this.valid = true; this.appliedScope = scopeKey; this.appliedText = this.text;
      if (this.text.trim() || this.rules.length) this.table?.showColumn('matchReason'); else this.table?.hideColumn('matchReason');
      this.updateStatus();
      if (this.focused) await this.showPreview(this.focused);
      // Virtual row-height estimates can change on replacement. Retain the visible row's screen position.
      if (holder && scroll) {
        this.valid = false;
        const row = scroll.anchor && matches.includes(scroll.anchor.id) ? this.table?.getRow(scroll.anchor.id) : undefined;
        if (row && scroll.anchor) {
          await this.table?.scrollToRow(row, 'top', true);
          // The scroll event finishes virtual-row measurements before the next animation frame.
          const win = holder.ownerDocument.defaultView;
          if (win && holder.clientHeight) await new Promise<void>(resolve => win.requestAnimationFrame(() => resolve()));
          if (generation !== this.generation || this.closed) return;
          holder.scrollTop += row.getElement().getBoundingClientRect().top - holder.getBoundingClientRect().top - scroll.anchor.offset;
        } else holder.scrollTop = scroll.top;
        holder.scrollLeft = scroll.left;
        this.valid = true; this.updateStatus();
      }
    } catch (error) { if (generation === this.generation && !this.closed) this.fail(new Error(`${errorMessage(error)}${this.result ? ` Showing previous results for “${this.appliedText}”; actions disabled.` : ' No results applied.'}`)); }
  }
  private orderedIDs(): string[] {
    // Group collapse is presentation only; all filtered rows remain action targets.
    if (this.group) return (this.table?.getGroups() ?? []).flatMap(group => group.getRows().map(row => String(row.getIndex())));
    return (this.table?.getRows('active') ?? []).map(row => String(row.getIndex()));
  }
  private targets(target = this.actionTarget): NoteLinkContext[] {
    if (!this.rowActionsAvailable()) return [];
    return this.flags.targets(this.orderedIDs(), this.contexts, target, this.mouseSelected);
  }
  private updateStatus(): void {
    if (!this.status) return;
    this.toolbarControls?.refresh.setDisabled(this.owner.session.busy || this.owner.session.refreshing);
    this.toolbarControls?.updateExpansion();
    const message = this.owner.session.busy ? 'A workbench operation is running…' : this.owner.session.refreshing ? 'Refreshing Zotero library…' : this.owner.session.needsRefresh ? 'Refresh required before continuing.' : !this.valid ? 'Loading or filtering…' : undefined;
    if (message) {
      // Keep progress messages from resizing the table and triggering a virtual-row redraw.
      if (!this.status.style.minHeight) this.status.style.minHeight = `${this.status.getBoundingClientRect().height}px`;
      this.status.setText(message); return;
    }
    const availableCount = this.availableCount, availableReferences = this.availableReferences, filteredReferences = this.filteredReferences;
    const describe = (annotations: number, references: number): string => `${annotations.toLocaleString()} ${annotations === 1 ? WORKBENCH_DEFINITIONS[this.kind ?? 'annotations'].noun : WORKBENCH_DEFINITIONS[this.kind].title.toLowerCase()} from ${references.toLocaleString()} ${references === 1 ? 'reference' : 'references'}`;
    this.status.empty();
    const summary = this.status.createDiv({ cls: 'zan-workbench-summary' });
    summary.createEl('strong', { text: this.kind === 'references' ? `${this.matches.length.toLocaleString()} ${this.matches.length === 1 ? 'reference' : 'references'}` : describe(this.matches.length, filteredReferences) });
    summary.createSpan({ text: ` shown out of ${this.kind === 'references' ? `${availableCount.toLocaleString()} ${availableCount === 1 ? 'reference' : 'references'}` : describe(availableCount, availableReferences)} available` });
    if (this.text.trim() && this.result) {
      const expanded = this.matches.filter(id => this.result!.evidence[id]?.kind === 'similar').length;
      this.status.createDiv({ text: `${this.matches.length - expanded} baseline matches · ${expanded} similar-spelling additions` });
      if (this.kind === 'annotations' && (this.searchTarget === 'references' || this.searchTarget === 'both')) {
        this.status.createDiv({ text: `${this.result.referenceMatches.length} reference matches before annotation filters · ${this.result.referencesWithoutAnnotations.length} without annotations` });
        if (this.result.referencesWithoutAnnotations.length) {
          const details = this.status.createEl('details'); details.createEl('summary', { text: 'Matching references without annotations' });
          const references = new Map(this.snapshot!.references.map(reference => [reference.id, reference]));
          for (const id of this.result.referencesWithoutAnnotations.slice(0, REFERENCE_PREVIEW_LIMIT)) {
            const title = references.get(id)?.basic['Reference title'] || id;
            const [library, key] = id.split(':');
            details.createEl('p').createEl('a', { text: `${title} (${id})`, href: `zotero://select/${library!.startsWith('group-') ? `groups/${library!.slice(6)}` : 'library'}/items/${key}` });
          }
          if (this.result.referencesWithoutAnnotations.length > REFERENCE_PREVIEW_LIMIT) details.createEl('p', { text: `Showing the first ${REFERENCE_PREVIEW_LIMIT}; narrow the query to see other references.` });
        }
      }
    }
    if (this.result?.unknownCount) this.status.createDiv({ text: `${this.result.unknownCount} rows could not be evaluated because requested data is unavailable.` });
    const count = this.matches.reduce((count, id) => count + Number(this.flags.flagged(id)), 0);
    const actionCount = this.actionTarget === 'all-filtered' ? this.matches.length : this.actionTarget === 'flagged' ? count
      : this.actionTarget === 'unflagged' ? this.matches.length - count : this.mouseSelected.size;
    this.status.createDiv({ text: `${this.matches.length} filtered · ${count} flagged · ${this.matches.length - count} unflagged · ${this.mouseSelected.size} mouse selected · Actions: ${actionCount} ${TARGET_LABELS[this.actionTarget].toLowerCase()}${this.flags.pool ? ` · pool limited to ${this.flags.pool.size} ${WORKBENCH_DEFINITIONS[this.kind].title.toLowerCase()}` : ''}${this.snapshot?.catalog.warnings.length ? ` · ${this.snapshot.catalog.warnings.length} catalog warnings (see console)` : ''}` });
    this.status.style.removeProperty('min-height');
  }
  private fail(error: unknown): void { this.valid = false; this.updateStatus(); this.status.setText(errorMessage(error)); }

  private async showPreview(id: string): Promise<void> {
    this.focused = id; this.preview.empty();
    const context = this.contexts.get(id);
    if (!context) { this.preview.createEl('p', { text: 'This item is no longer available.' }); return; }
    if (this.text.trim()) {
      const match = this.valid && this.matches.includes(id) ? this.result?.evidence[id] : undefined;
      this.preview.createEl('p', { cls: 'zan-match-reason', text: match ? describeMatch(match) : `This ${WORKBENCH_DEFINITIONS[this.kind ?? 'annotations'].noun} is outside the current results.` });
    }
    if (this.snapshot) recordPreview(this.preview, context, this.owner, this.snapshot, this.rows.get(id),
      (element, name, value, embeddedImages) => this.renderField(element, name, value, this.kind, embeddedImages), this.images);
    const match = this.preview.querySelector('.zan-match-reason');
    if (match) this.preview.querySelector('.zan-preview-card')?.after(match);
  }

  private renderField(element: HTMLElement, name: string, value: string, kind = this.kind, embeddedImages?: ReadonlySet<string>): void {
    const settings = this.snapshot?.settings ?? this.owner.settings;
    const configuration = workbenchConfiguration(settings, kind);
    const field = name.startsWith('column.') ? configuration.columns.find(column => `column.${column.name}` === name)
      : name.startsWith('search.') ? configuration.fields.find(field => `search.${field.name}` === name) : undefined;
    if (field ? columnRendersTags(field) : isTagField(name)) renderTagText(element, value);
    else renderRichContent(element, value, embeddedImages?.size ? new RichContentRenderer(embeddedImages) : this.contentRenderer,
      field ? columnRendersMarkdown(field, settings.renderMarkdown) : settings.renderMarkdown && isRichContentField(name));
  }
}

function annotationsOnly(contexts: NoteLinkContext[]): AnnotationContext[] {
  return contexts.map(context => {
    if (!('annotation' in context)) throw new Error('Annotation actions require annotation rows.');
    return context;
  });
}
