import { projectItemCatalog } from '../workbench/items';
import { setIcon } from 'obsidian';
import type { ColumnDefinition, RowComponent } from 'tabulator-tables';
import type AtomicNotecraftPlugin from '../main';
import { ObsidianStore } from '../obsidian-store';
import { Templates } from '../templates';
import { errorMessage, libraryKey, type NoteLinkContext } from '../types';
import { projectAnnotationCatalog, type WorkbenchRow } from '../workbench/model';
import { projectReferenceChildren } from '../workbench/reference-children';
import { WORKBENCH_DEFINITIONS } from '../workbench/configuration';
import type { WorkbenchSnapshot } from '../workbench/session';
import { buildTagIndex, itemTagPredicate, type WorkbenchSidebarState } from '../workbench/scope';
import type { AnnotationImages } from './annotation-images';
import { RecordTabs, type RecordTabsState } from './record-tabs';

interface MountedDetails { element: HTMLElement; tabs?: RecordTabs; row: RowComponent; disposed: boolean; }

/** Own full-width detail rows independently of the Reference table's configured columns. */
export class ReferenceDetails {
  private readonly children;
  private readonly mounted = new Map<string, MountedDetails>();
  private readonly pending = new Map<string, ReturnType<ReferenceDetails['project']>>();
  private readonly resize: ResizeObserver;
  private readonly templates;
  private readonly tags;
  private matchesChild: (row: WorkbenchRow) => boolean = () => true;

  constructor(private readonly grid: HTMLElement, private readonly owner: AtomicNotecraftPlugin,
    private readonly snapshot: WorkbenchSnapshot, private readonly expanded: Set<string>,
    private readonly states: RecordTabsState, private readonly changed: () => void,
    private readonly preview: (context: NoteLinkContext, row: WorkbenchRow, images?: AnnotationImages) => void) {
    this.children = projectReferenceChildren(snapshot.catalog);
    this.tags = buildTagIndex(snapshot.catalog);
    this.templates = new Templates(new ObsidianStore(owner.app));
    this.resize = new ResizeObserver(() => {
      grid.style.setProperty('--zan-reference-detail-width', `${Math.max(0, grid.clientWidth - 2)}px`);
      for (const detail of this.mounted.values()) {
        detail.tabs?.redraw();
        if (detail.element.isConnected) detail.row.normalizeHeight();
      }
    });
    this.resize.observe(grid);
  }

  setTagFilter(state: WorkbenchSidebarState): void { this.matchesChild = itemTagPredicate(this.tags, state); }

  column(current: () => ReferenceDetails | undefined): ColumnDefinition {
    return { title: '', field: 'children', width: 36, minWidth: 36, resizable: false, frozen: true, headerSort: false,
      formatter: cell => {
        const row = cell.getRow(), id = String(row.getIndex());
        const button = createEl('button'); button.type = 'button'; button.className = 'zan-reference-toggle';
        const update = (): void => {
          const expanded = current()?.expanded.has(id) ?? false;
          button.setAttribute('aria-label', expanded ? 'Collapse children' : 'Expand children');
          button.setAttribute('aria-expanded', String(expanded)); setIcon(button, expanded ? 'chevron-down' : 'chevron-right');
        };
        update();
        button.addEventListener('click', event => {
          event.stopPropagation();
          const details = current();
          if (!details) return;
          if (details.expanded.has(id)) details.expanded.delete(id); else details.expanded.add(id);
          update(); details.format(row); row.normalizeHeight(); details.changed();
        });
        for (const type of ['mousedown', 'dblclick', 'contextmenu']) button.addEventListener(type, event => event.stopPropagation());
        return button;
      } };
  }

  format(row: RowComponent): void {
    const id = String(row.getIndex()), element = row.getElement();
    element.dataset.zoteroItem = id;
    element.setAttribute('aria-expanded', String(this.expanded.has(id)));
    let detail = this.mounted.get(id);
    if (!this.expanded.has(id)) {
      if (detail) { this.remove(detail); this.mounted.delete(id); }
      return;
    }
    if (detail) { detail.row = row; element.append(detail.element); row.normalizeHeight(); return; }
    const host = createDiv(); host.className = 'zan-reference-details';
    host.setAttribute('role', 'region'); host.setAttribute('aria-label', 'Reference children');
    for (const type of ['click', 'mousedown', 'dblclick', 'contextmenu', 'keydown']) host.addEventListener(type, event => event.stopPropagation());
    const content = host.createDiv({ cls: 'zan-reference-details-content', text: 'Loading children…' });
    detail = { element: host, row, disposed: false };
    this.mounted.set(id, detail); element.append(host);
    const mounted = detail;
    let projection = this.pending.get(id);
    if (!projection) { projection = this.project(id); this.pending.set(id, projection); }
    void projection.then(data => {
      if (mounted.disposed) return;
      content.empty();
      const heightChanged = (): void => { if (!mounted.disposed && mounted.element.isConnected) mounted.row.normalizeHeight(); };
      const definitions = ([
        ['comments', data.notes], ['attachments', data.attachments], ['annotations', data.annotations],
      ] as const).map(([kind, rows]) => {
        const shown = rows.filter(this.matchesChild);
        const title = WORKBENCH_DEFINITIONS[kind].title.toLowerCase();
        return { kind, shown: shown.length, available: rows.length,
          emptyMessage: rows.length ? `No ${title} match the sidebar tag filters (${rows.length} available). Change the tag conditions or Filter scope to show them.`
            : `No ${title} available for this Reference.`,
          load: () => Promise.resolve({ rows: shown, contexts: data.contexts }) };
      });
      mounted.tabs = new RecordTabs(content, definitions, id, this.states, this.owner, this.snapshot, heightChanged, this.changed, this.preview);
      heightChanged();
    }).catch(error => {
      this.pending.delete(id);
      if (!mounted.disposed) { content.setText(`Could not load children: ${errorMessage(error)}`); mounted.row.normalizeHeight(); }
    });
  }

  private async project(id: string) {
    const children = this.children.get(id);
    if (!children) return { annotations: [], attachments: [], notes: [], contexts: [] };
    // Prepare only this Reference's annotations. Opening References alone does not project all annotation columns.
    const catalog = { ...this.snapshot.catalog, annotations: [...children.annotations] };
    const annotations = children.annotations.length ? await projectAnnotationCatalog(catalog, this.snapshot.settings, this.templates, this.snapshot.references) : [];
    const [attachments, notes] = await Promise.all([
      projectItemCatalog(catalog, 'attachments', this.snapshot.settings, this.templates, this.snapshot.references, new Set(children.attachments.map(record => libraryKey(record.library, record.key)))),
      projectItemCatalog(catalog, 'comments', this.snapshot.settings, this.templates, this.snapshot.references, new Set(children.notes.map(note => note.id))),
    ]);
    return { annotations, attachments, notes, contexts: [...catalog.annotations, ...(catalog.comments ?? []), ...(catalog.attachments ?? [])] };
  }

  private remove(detail: MountedDetails): void {
    detail.disposed = true; detail.tabs?.dispose(); detail.element.remove();
  }
  clearMounted(): void { this.mounted.forEach(detail => this.remove(detail)); this.mounted.clear(); }
  dispose(): void { this.resize.disconnect(); this.clearMounted(); this.pending.clear(); }
}

export function referenceDetailsEvent(event: Event): boolean {
  const target = event.target as Node | null;
  return !!(target?.instanceOf(Element) && target.closest('.zan-reference-toggle, .zan-reference-details'));
}
