import { scalarText } from '../scalar-text';
import { renderTagText } from './tag-text';
import { ButtonComponent, Menu, TextComponent, setIcon } from 'obsidian';
import { collectionClosure } from '../selection';
import { errorMessage, libraryKey, type Catalog, type ZoteroRecord } from '../types';
import { buildTagIndex, matchingTagIDs, tagNames, TAG_SOURCES, FILTER_SCOPES, TAG_CONDITIONS, type TagIndex, type ScopeItem, type TagCondition, type TagSource, type WorkbenchScope, type WorkbenchSidebarState } from '../workbench/scope';
import { SidebarNameSearch } from './sidebar-name-search';
import { TagSelection } from '../workbench/tag-selection';
import type { WorkbenchKind } from '../workbench/configuration';

const TAG_PAGE_SIZE = 100;
const CONDITION_STATES = ['neutral', ...TAG_CONDITIONS] as const;
const CONDITION_LABELS = {
  neutral: 'Unconstrained: this tag does not filter rows',
  include: 'Include (+): at least one + tag must match',
  require: 'Require (=): every = tag must match',
  exclude: 'Exclude (−): a matching tag removes the Reference family',
};

/** Shared sidebar for all workbench kinds; persisted state belongs to the containing view. */
export class WorkbenchSidebar {
  private readonly index;
  private readonly search = new SidebarNameSearch();
  private readonly collectionSearch = new SidebarNameSearch();
  private collectionGeneration = 0;
  private collectionTimer?: number;
  private collectionStatus!: HTMLElement;
  private generation = 0;
  private searchTimer?: number;
  private tagList!: HTMLElement;
  private tagStatus!: HTMLElement;
  private tagPagination!: HTMLElement;
  private activeCount!: HTMLElement;
  private tagLimit = TAG_PAGE_SIZE;
  private readonly tagSelection = new TagSelection();
  private visibleTags: string[] = [];
  private readonly tagRows = new Map<string, { row: HTMLElement; control: HTMLButtonElement }>();
  private readonly libraries: Map<string, ZoteroRecord['library']>;
  private collectionTree!: HTMLElement;

  constructor(private readonly container: HTMLElement, private readonly state: WorkbenchSidebarState, private readonly kind: WorkbenchKind,
    private readonly catalog: Catalog, private readonly rows: readonly ScopeItem[], private readonly changed: (filters: boolean) => void,
    private readonly fitWidth: (width: number) => void, private readonly renameTags: (names: string[]) => void, extraLibraries: NonNullable<ZoteroRecord['library']>[] = [], index?: TagIndex) {
    this.index = index ?? buildTagIndex(catalog);
    this.libraries = new Map([...extraLibraries.map(library => [libraryKey(library, ''), library] as const), ...[...catalog.items, ...catalog.collections].map(item => [libraryKey(item.library, ''), item.library] as const)]);
    this.render();
  }
  scope(tags = true): WorkbenchScope {
    return { libraries: this.state.libraries,
      collections: this.state.collection ? this.state.descendants ? [...collectionClosure(new Set([this.state.collection]), this.catalog.collections)] : [this.state.collection] : undefined,
      ...(tags ? { tagIDs: matchingTagIDs(this.index, this.state, this.kind) } : {}) };
  }
  dispose(): void {
    this.generation++; this.collectionGeneration++; window.clearTimeout(this.searchTimer); window.clearTimeout(this.collectionTimer);
    this.search.dispose(); this.collectionSearch.dispose();
  }
  private section(parent: HTMLElement, title: string, key: string, nested = false): HTMLElement {
    const details = parent.createEl('details', { cls: nested ? 'zan-sidebar-subsection' : 'zan-sidebar-section' });
    details.open = !this.state.collapsed.includes(key);
    details.createEl('summary', { text: title });
    details.addEventListener('toggle', event => {
      if (event.target !== details || !this.container.contains(details)) return;
      this.state.collapsed = this.state.collapsed.filter(item => item !== key);
      if (!details.open) this.state.collapsed.push(key);
      this.changed(false);
    });
    return details.createDiv({ cls: 'zan-sidebar-section-body' });
  }
  private checkbox(parent: HTMLElement, text: string, checked: boolean, changed: (checked: boolean) => void): HTMLInputElement {
    const label = parent.createEl('label', { cls: 'zan-sidebar-option' });
    const input = label.createEl('input', { type: 'checkbox' }); input.checked = checked;
    label.createSpan({ text }); input.addEventListener('change', () => changed(input.checked)); return input;
  }
  private render(): void {
    this.container.empty();
    this.renderLibraries(this.section(this.container, 'Libraries', 'libraries'));
    const collections = this.section(this.container, 'Collections', 'collections');
    const collectionSearch = new TextComponent(collections).setPlaceholder('Find collection or /regex/…').setValue(this.state.collectionSearch).onChange(value => {
      this.state.collectionSearch = value; this.changed(false);
      window.clearTimeout(this.collectionTimer); this.collectionGeneration++; this.collectionSearch.dispose();
      this.collectionTimer = window.setTimeout(() => { void this.renderCollections(); }, 150);
    });
    collectionSearch.inputEl.setAttribute('aria-label', 'Find collections'); collectionSearch.inputEl.addClass('zan-sidebar-search');
    collectionSearch.inputEl.title = 'Search collection names with plain text or /pattern/i. Matching collections keep their ancestor path.';
    this.checkbox(collections, 'Include subcollections', this.state.descendants, value => {
      this.state.descendants = value; this.changed(true); void this.renderTags();
    });
    const controls = collections.createDiv({ cls: 'zan-library-controls' });
    for (const [title, expanded] of [['Collapse all', false], ['Expand all', true]] as const) {
      new ButtonComponent(controls).setButtonText(title).onClick(() => {
        this.collectionTree.querySelectorAll<HTMLDetailsElement>('details').forEach(details => {
          this.state.collectionExpansion[details.dataset.key!] = expanded; details.open = expanded;
        });
        this.changed(false);
      }).buttonEl.setAttribute('aria-label', `${title} libraries and collections`);
    }
    this.collectionStatus = collections.createDiv({ cls: 'zan-sidebar-hint', attr: { role: 'status', 'aria-live': 'polite' } });
    this.collectionTree = collections.createDiv({ cls: 'zan-collection-tree' }); void this.renderCollections();
    const tags = this.section(this.container, 'Tags', 'tags');
    const sources = this.section(tags, 'Tag sources', 'tag-sources', true);
    sources.title = 'Choose which record types supply tag names. Reference tags includes each item’s parent Reference. Notes includes standalone Zotero notes.';
    for (const [key, title] of Object.entries(TAG_SOURCES) as [TagSource, string][]) this.checkbox(sources, title, this.state.tagSources.includes(key), checked => {
      this.state.tagSources = this.state.tagSources.filter(item => item !== key);
      if (checked) this.state.tagSources.push(key);
      this.changed(false); void this.renderTags();
    });
    const scope = this.section(tags, 'Filter scope', 'filter-scope', true);
    scope.title = 'Match selected record types within each Reference family. In all workbenches and expanded child tables, enabled item classes must also match their own tags, plus Reference tags when selected. Disabled item classes show all rows in matching families. Excluded tags remove the family.';
    for (const [key, title] of Object.entries(FILTER_SCOPES) as [TagSource, string][]) this.checkbox(scope, title, this.state.filterScope.includes(key), checked => {
      this.state.filterScope = this.state.filterScope.filter(item => item !== key);
      if (checked) this.state.filterScope.push(key);
      this.changed(true);
    });
    const filters = this.section(tags, 'Tag filters', 'tag-filters', true);
    const search = new TextComponent(filters).setPlaceholder('Find tag or /regex/…').setValue(this.state.tagSearch).onChange(value => {
      this.state.tagSearch = value; this.changed(false); this.tagLimit = TAG_PAGE_SIZE;
      window.clearTimeout(this.searchTimer); this.generation++; this.search.dispose();
      this.tagList.empty(); this.tagPagination.empty(); this.tagStatus.setText('Searching tags…');
      this.searchTimer = window.setTimeout(() => { void this.renderTags(); }, 150);
    });
    search.inputEl.setAttribute('aria-label', 'Find tags'); search.inputEl.addClass('zan-sidebar-search');
    search.inputEl.title = 'Fuzzy text search, or /pattern/i. This searches tag names; choose + (any), = (required), or − (exclude) to filter rows.';
    const actions = filters.createDiv({ cls: 'zan-tag-actions' });
    this.activeCount = actions.createSpan();
    new ButtonComponent(actions).setButtonText('Clear').setTooltip('Clear tag conditions').onClick(() => {
      this.state.tagConditions = Object.create(null) as Record<string, TagCondition>; this.changed(true); void this.renderTags();
    }).buttonEl.setAttribute('aria-label', 'Clear tag conditions');
    this.tagList = filters.createDiv({ cls: 'zan-sidebar-tag-list', attr: { role: 'grid', 'aria-label': 'Tag filters', 'aria-multiselectable': 'true' } });
    this.tagList.title = 'Click a tag name to select it. Ctrl/Cmd-click toggles selection; Shift-click selects a range. Right-click to set conditions or rename selected tags.';
    this.tagPagination = filters.createDiv();
    this.tagStatus = filters.createDiv({ cls: 'zan-sidebar-hint', attr: { role: 'status', 'aria-live': 'polite' } });
    void this.renderTags();
  }
  private renderLibraries(parent: HTMLElement): void {
    for (const [key, library] of this.libraries) {
      this.checkbox(parent, libraryName(library), !this.state.libraries || this.state.libraries.includes(key), checked => {
        const selected = new Set(this.state.libraries ?? this.libraries.keys());
        if (checked) selected.add(key); else selected.delete(key);
        this.state.libraries = [...selected];
        // A collection outside the library scope must not leave an invisible restriction.
        if (this.state.collection && !selected.has(this.state.collection.slice(0, this.state.collection.indexOf(':') + 1))) this.state.collection = '';
        void this.renderCollections(); this.changed(true); void this.renderTags();
      });
    }
  }
  private collectionOption(parent: HTMLElement, text: string, key: string): void {
    const button = parent.createEl('button', { cls: 'zan-collection-option', text, attr: { type: 'button', 'data-key': key, 'aria-pressed': String(this.state.collection === key), title: text } });
    button.addEventListener('click', event => {
      event.preventDefault(); event.stopPropagation();
      this.state.collection = key;
      this.collectionTree.querySelectorAll<HTMLButtonElement>('.zan-collection-option').forEach(option => {
        option.setAttribute('aria-pressed', String(option.dataset.key === key));
      });
      this.changed(true); void this.renderTags();
    });
  }
  private async renderCollections(): Promise<void> {
    if (!this.collectionTree) return;
    const generation = ++this.collectionGeneration;
    const collections = this.catalog.collections.filter(record => !this.state.libraries || this.state.libraries.includes(libraryKey(record.library, '')));
    const searching = !!this.state.collectionSearch.trim();
    let matching: Set<string>;
    try {
      matching = new Set(await this.collectionSearch.run(collections.map(record => scalarText(record.data.name ?? record.key)), this.state.collectionSearch, 'text'));
    } catch (error) {
      if (generation !== this.collectionGeneration) return;
      this.collectionTree.empty(); this.collectionOption(this.collectionTree, 'All collections', '');
      this.collectionStatus.setText(errorMessage(error)); this.collectionStatus.addClass('is-error'); return;
    }
    if (generation !== this.collectionGeneration) return;
    this.collectionStatus.removeClass('is-error'); this.collectionStatus.setText('');
    this.collectionTree.empty();
    this.collectionOption(this.collectionTree, 'All collections', '');
    const byID = new Map(collections.map(record => [libraryKey(record.library, record.key), record]));
    const visible = new Set<string>();
    for (const record of collections) {
      if (!matching.has(scalarText(record.data.name ?? record.key)) && libraryKey(record.library, record.key) !== this.state.collection) continue;
      let item: ZoteroRecord | undefined = record;
      while (item) {
        const id = libraryKey(item.library, item.key); if (visible.has(id)) break; visible.add(id);
        item = byID.get(libraryKey(item.library, scalarText(item.data.parentCollection)));
      }
    }
    if (searching && !matching.size) this.collectionStatus.setText(this.state.collection ? 'No matches · selected collection stays visible' : 'No matching collections');
    const byParent = new Map<string, ZoteroRecord[]>(), keys = new Set(collections.map(record => libraryKey(record.library, record.key)));
    for (const record of collections) {
      const parent = libraryKey(record.library, scalarText(record.data.parentCollection));
      const key = keys.has(parent) ? parent : libraryKey(record.library, '');
      const children = byParent.get(key) ?? []; children.push(record); byParent.set(key, children);
    }
    for (const children of byParent.values()) children.sort((a, b) => scalarText(a.data.name).localeCompare(scalarText(b.data.name)));
    const visited = new Set<string>();
    const branch = (parent: HTMLElement, key: string, title: string, initial: boolean): [HTMLDetailsElement, HTMLElement] => {
      const details = parent.createEl('details', { cls: 'zan-collection-branch', attr: { 'data-key': key } });
      details.open = searching || (this.state.collectionExpansion[key] ?? initial);
      details.addEventListener('toggle', event => {
        if (event.target !== details || !this.container.contains(details) || searching) return;
        this.state.collectionExpansion[key] = details.open; this.changed(false);
      });
      const summary = details.createEl('summary'); summary.title = title;
      return [details, summary];
    };
    const add = (record: ZoteroRecord, parent: HTMLElement): void => {
      const key = libraryKey(record.library, record.key); if (visited.has(key) || !visible.has(key)) return; visited.add(key);
      const children = (byParent.get(key) ?? []).filter(child => visible.has(libraryKey(child.library, child.key)));
      const [details, summary] = branch(parent, key, scalarText(record.data.name ?? record.key), !record.data.parentCollection || this.state.collection === key);
      this.collectionOption(summary, scalarText(record.data.name ?? record.key), key);
      if (children.length) { const group = details.createDiv({ cls: 'zan-collection-children' }); for (const child of children) add(child, group); }
      else details.addClass('zan-collection-leaf');
    };
    for (const [key, library] of this.libraries) {
      if (this.state.libraries && !this.state.libraries.includes(key)) continue;
      const records = collections.filter(record => libraryKey(record.library, '') === key && visible.has(libraryKey(record.library, record.key)));
      if (searching && !records.length) continue;
      const [details, summary] = branch(this.collectionTree, key, `${libraryName(library)} collections`, true);
      details.addClass('zan-library-group'); summary.createSpan({ text: libraryName(library) });
      const children = details.createDiv({ cls: 'zan-collection-children' });
      for (const record of byParent.get(key) ?? []) add(record, children);
      // Retain orphaned or cyclic collections without recursing forever.
      for (const record of records) if (!visited.has(libraryKey(record.library, record.key))) add(record, children);
      if (!records.length) children.createDiv({ cls: 'zan-sidebar-hint', text: 'No collections' });
    }
  }
  private async renderTags(): Promise<void> {
    if (!this.tagList) return;
    const generation = ++this.generation;
    const names = tagNames(this.index, this.rows, this.scope(false), this.state.tagSources);
    const available = new Set(names);
    this.measureTags([...new Set([...names, ...Object.keys(this.state.tagConditions)])]);
    this.updateTagSelection();
    try {
      const matches = await this.search.run(names, this.state.tagSearch);
      if (generation !== this.generation) return;
      this.tagList.empty(); this.tagPagination.empty(); this.tagRows.clear(); this.tagStatus.removeClass('is-error');
      const active = Object.keys(this.state.tagConditions).sort((a, b) => a.localeCompare(b));
      const visible = [...active, ...matches.filter(name => !Object.hasOwn(this.state.tagConditions, name))];
      this.visibleTags = visible.slice(0, Math.max(this.tagLimit, active.length));
      this.tagSelection.retain(this.visibleTags);
      for (const name of this.visibleTags) {
        const row = this.tagList.createDiv({ cls: 'zan-sidebar-tag-row', attr: { role: 'row', tabindex: '0', 'aria-label': name } });
        row.addEventListener('click', event => {
          this.tagSelection.select(name, this.visibleTags, event.ctrlKey || event.metaKey, event.shiftKey);
          row.focus(); this.updateTagSelection();
        });
        row.addEventListener('contextmenu', event => {
          event.preventDefault(); event.stopPropagation();
          this.tagMenu(name, event.clientX, event.clientY);
        });
        row.addEventListener('keydown', event => this.tagKeydown(name, event));
        const cell = row.createDiv({ attr: { role: 'gridcell' } });
        const control = cell.createEl('button', { cls: 'zan-tag-condition', attr: { type: 'button', 'aria-label': `Condition for ${name}` } });
        this.tagRows.set(name, { row, control });
        control.addEventListener('click', event => {
          event.stopPropagation();
          this.setTagConditions([name], CONDITION_STATES[(CONDITION_STATES.indexOf(this.state.tagConditions[name] ?? 'neutral') + (event.shiftKey ? CONDITION_STATES.length - 1 : 1)) % CONDITION_STATES.length]!);
        });
        control.addEventListener('keydown', event => {
          if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); this.setTagConditions([name], 'neutral'); }
        });
        this.paintTagCondition(name);
        renderTagText(row.createSpan({ cls: 'zan-tag-name', attr: { role: 'gridcell', title: available.has(name) ? name : `${name} (not present in this scope)` } }), name);
        row.toggleClass('is-unavailable', !available.has(name));
      }
      this.updateTagSelection();
      this.tagStatus.setText(`${matches.length} matching tags${active.length ? ' · active filters stay visible' : ''}`);
      if (visible.length > this.visibleTags.length) new ButtonComponent(this.tagPagination).setButtonText(`Show more (${visible.length - this.visibleTags.length})`).onClick(() => {
        this.tagLimit += TAG_PAGE_SIZE; void this.renderTags();
      });
    } catch (error) {
      if (generation !== this.generation) return;
      this.tagList.empty(); this.tagPagination.empty(); this.tagRows.clear(); this.visibleTags = []; this.tagSelection.clear(); this.updateTagSelection();
      this.tagStatus.addClass('is-error'); this.tagStatus.setText(errorMessage(error));
    }
  }
  private updateTagSelection(): void {
    for (const [name, { row }] of this.tagRows) row.setAttribute('aria-selected', String(this.tagSelection.has(name)));
    this.activeCount.setText(`${Object.keys(this.state.tagConditions).length} active · ${this.tagSelection.size} selected`);
  }
  private paintTagCondition(name: string): void {
    const elements = this.tagRows.get(name);
    if (!elements) return;
    const { row, control } = elements, condition = this.state.tagConditions[name] ?? 'neutral';
    row.dataset.condition = condition; control.dataset.condition = condition;
    control.empty();
    if (condition !== 'neutral') setIcon(control, condition === 'include' ? 'plus' : condition === 'require' ? 'equal' : 'minus');
    const description = `${CONDITION_LABELS[condition]}. Click to cycle Unconstrained → Include → Require → Exclude. Shift-click reverses; Delete clears. Exclusion takes precedence.`;
    control.title = description; control.setAttribute('aria-description', description);
  }
  private setTagConditions(names: readonly string[], condition: TagCondition | 'neutral'): void {
    for (const name of names) {
      if (condition === 'neutral') delete this.state.tagConditions[name]; else this.state.tagConditions[name] = condition;
      this.paintTagCondition(name);
    }
    this.updateTagSelection(); this.changed(true);
  }
  private tagMenu(name: string, x: number, y: number): void {
    const names = this.tagSelection.context(name, this.visibleTags);
    this.updateTagSelection();
    const row = this.tagRows.get(name)!.row;
    row.focus();
    const menu = new Menu();
    for (const [condition, title, icon] of [['neutral', 'Unconstrained', 'square'], ['include', 'Include', 'plus'], ['require', 'Require', 'equal'], ['exclude', 'Exclude', 'minus']] as const) {
      menu.addItem(item => item.setTitle(title).setIcon(icon)
        .setChecked(names.every(name => (this.state.tagConditions[name] ?? 'neutral') === condition))
        .onClick(() => this.setTagConditions(names, condition)));
    }
    menu.addSeparator();
    menu.addItem(item => item.setTitle('Rename').setIcon('pencil').onClick(() => this.renameTags(names)));
    menu.setParentElement(row); menu.showAtPosition({ x, y }, row.ownerDocument);
  }
  private tagKeydown(name: string, event: KeyboardEvent): void {
    if (event.target !== event.currentTarget) return;
    const additive = event.ctrlKey || event.metaKey, index = this.visibleTags.indexOf(name);
    const next = event.key === 'ArrowDown' ? index + 1 : event.key === 'ArrowUp' ? index - 1
      : event.key === 'Home' ? 0 : event.key === 'End' ? this.visibleTags.length - 1 : undefined;
    if (next !== undefined) {
      const target = this.visibleTags[Math.max(0, Math.min(next, this.visibleTags.length - 1))]!;
      if (!additive || event.shiftKey) this.tagSelection.select(target, this.visibleTags, additive, event.shiftKey);
      this.tagRows.get(target)!.row.focus();
    } else if (additive && event.key.toLowerCase() === 'a') this.tagSelection.all(this.visibleTags);
    else if (event.key === 'Escape') this.tagSelection.clear();
    else if (event.key === ' ' || event.key === 'Enter') this.tagSelection.select(name, this.visibleTags, additive || event.key === ' ', event.shiftKey);
    else if (event.key === 'Delete' || event.key === 'Backspace') this.setTagConditions(this.tagSelection.names(this.visibleTags), 'neutral');
    else if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
      const rect = this.tagRows.get(name)!.row.getBoundingClientRect(); this.tagMenu(name, rect.left, rect.bottom);
    } else return;
    event.preventDefault(); event.stopPropagation(); this.updateTagSelection();
  }
  private measureTags(names: string[]): void {
    const context = createEl('canvas').getContext('2d');
    if (!context) return;
    const style = this.container.ownerDocument.defaultView!.getComputedStyle(this.tagList);
    context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    // Section insets, condition icon, gap, hanging indent, and scrollbar space.
    const chrome = 76;
    this.fitWidth(Math.ceil(names.reduce((width, name) => Math.max(width, context.measureText(name).width), 0) + chrome));
  }
}
function libraryName(library: ZoteroRecord['library']): string {
  return library?.name || (library?.type === 'group' ? `Group ${library.id}` : 'My library');
}
