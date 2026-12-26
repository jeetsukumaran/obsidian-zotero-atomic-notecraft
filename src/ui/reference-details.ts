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
import { EmbeddedWorkbenchState, EmbeddedWorkbench } from './embedded-workbench';

interface MountedDetails { element: HTMLElement; tables: EmbeddedWorkbench[]; row: RowComponent; disposed: boolean; }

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
    private readonly states: Map<string, EmbeddedWorkbenchState>, private readonly changed: () => void,
    private readonly preview: (context: NoteLinkContext, row: WorkbenchRow, images?: AnnotationImages) => void) {
    this.children = projectReferenceChildren(snapshot.catalog);
    this.tags = buildTagIndex(snapshot.catalog);
    this.templates = new Templates(new ObsidianStore(owner.app));
    this.resize = new ResizeObserver(() => {
      grid.style.setProperty('--zan-reference-detail-width', `${Math.max(0, grid.clientWidth - 2)}px`);
      for (const detail of this.mounted.values()) {
        detail.tables.forEach(table => table.redraw());
        if (detail.element.isConnected) detail.row.normalizeHeight();
      }
    });
    this.resize.observe(grid);
  }

  hasChildren(id: string): boolean { return this.children.has(id); }

  setTagFilter(state: WorkbenchSidebarState): void { this.matchesChild = itemTagPredicate(this.tags, state); }

  column(current: () => ReferenceDetails | undefined): ColumnDefinition {
    return { title: '', field: 'children', width: 36, minWidth: 36, resizable: false, frozen: true, headerSort: false,
      formatter: cell => {
        const row = cell.getRow(), id = String(row.getIndex());
        if (!current()?.children.has(id)) return '';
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
    if (!this.children.has(id)) { element.removeAttribute('aria-expanded'); return; }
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
    detail = { element: host, tables: [], row, disposed: false };
    this.mounted.set(id, detail); element.append(host);
    const mounted = detail;
    let projection = this.pending.get(id);
    if (!projection) { projection = this.project(id); this.pending.set(id, projection); }
    void projection.then(data => {
      if (mounted.disposed) return;
      content.empty();
      const heightChanged = (): void => { if (!mounted.disposed && mounted.element.isConnected) mounted.row.normalizeHeight(); };
      for (const [kind, rows] of [
        ['comments', data.notes], ['attachments', data.attachments], ['annotations', data.annotations],
      ] as const) {
        if (!rows.length) continue;
        const shown = rows.filter(this.matchesChild);
        const section = content.createEl('details', { cls: `zan-reference-child-section zan-reference-${kind}` });
        section.createEl('summary', { text: `${WORKBENCH_DEFINITIONS[kind].title} (${shown.length} shown out of ${rows.length})` });
        const stateID = `${id}/${kind}`;
        let state = this.states.get(stateID);
        if (!state) { state = new EmbeddedWorkbenchState(); this.states.set(stateID, state); }
        section.open = !state.collapsed;
        let table: EmbeddedWorkbench | undefined;
        const show = (): void => {
          if (!table) {
            table = new EmbeddedWorkbench(section.createDiv(), kind, shown, this.owner, this.snapshot, heightChanged, data.contexts, state, this.preview, rows.length);
            mounted.tables.push(table);
          } else table.redraw();
        };
        section.addEventListener('toggle', () => {
          if (mounted.disposed) return;
          state.collapsed = !section.open;
          if (section.open) show();
          heightChanged();
        });
        if (section.open) show();
      }
      heightChanged();
    }).catch(error => {
      this.pending.delete(id);
      if (!mounted.disposed) { content.setText(`Could not load children: ${errorMessage(error)}`); mounted.row.normalizeHeight(); }
    });
  }

  private async project(id: string) {
    const children = this.children.get(id)!;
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
    detail.disposed = true; detail.tables.forEach(table => table.dispose()); detail.element.remove();
  }
  clearMounted(): void { this.mounted.forEach(detail => this.remove(detail)); this.mounted.clear(); }
  dispose(): void { this.resize.disconnect(); this.clearMounted(); this.pending.clear(); }
}

export function referenceDetailsEvent(event: Event): boolean {
  const target = event.target as Node | null;
  return !!(target?.instanceOf(Element) && target.closest('.zan-reference-toggle, .zan-reference-details'));
}
