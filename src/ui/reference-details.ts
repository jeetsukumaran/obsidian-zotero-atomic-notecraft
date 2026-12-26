import { setIcon } from 'obsidian';
import type { ColumnDefinition, RowComponent } from 'tabulator-tables';
import type AtomicNotecraftPlugin from '../main';
import { ObsidianStore } from '../obsidian-store';
import { Templates } from '../templates';
import { libraryKey, type NoteLinkContext } from '../types';
import { type WorkbenchRow } from '../workbench/model';
import { workbenchIndexes } from '../workbench/indexes';
import { tagRecordTable } from './tag-details';
import type { WorkbenchKind } from '../workbench/configuration';
import { WORKBENCH_DEFINITIONS } from '../workbench/configuration';
import type { WorkbenchSnapshot } from '../workbench/session';
import { itemTagPredicate, type WorkbenchSidebarState } from '../workbench/scope';
import type { AnnotationImages } from './annotation-images';
import { RecordTabs, type RecordTabsState } from './record-tabs';

interface MountedDetails { element: HTMLElement; tabs?: RecordTabs; row: RowComponent; disposed: boolean; }

/** Own full-width detail rows independently of the Reference table's configured columns. */
export class ReferenceDetails {
  private readonly children;
  private readonly mounted = new Map<string, MountedDetails>();
  private readonly pending = new Map<string, { ids: string[]; value: ReturnType<typeof tagRecordTable> }>();
  private readonly resize: ResizeObserver;
  private readonly templates;
  private readonly tags;
  private matchesChild: (row: { id: string }) => boolean = () => true;

  constructor(private readonly grid: HTMLElement, private readonly owner: AtomicNotecraftPlugin,
    private readonly snapshot: WorkbenchSnapshot, private readonly expanded: Set<string>,
    private readonly states: RecordTabsState, private readonly changed: () => void,
    private readonly preview: (context: NoteLinkContext, row: WorkbenchRow, images?: AnnotationImages) => void) {
    const index = workbenchIndexes(snapshot);
    this.children = index.children;
    this.tags = index.tags;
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
    const children = this.children.get(id);
    const records = {
      comments: children?.notes.map(note => note.id) ?? [],
      attachments: children?.attachments.map(record => libraryKey(record.library, record.key)) ?? [],
      annotations: children?.annotations.map(context => libraryKey(context.raw.annotation.library, context.raw.annotation.key)) ?? [],
    };
    content.empty();
    const heightChanged = (): void => { if (!mounted.disposed && mounted.element.isConnected) mounted.row.normalizeHeight(); };
    const definitions = (['comments', 'attachments', 'annotations'] as const).map(kind => {
      const ids = records[kind], shown = ids.filter(id => this.matchesChild({ id }));
      const title = WORKBENCH_DEFINITIONS[kind].title.toLowerCase();
      return { kind, shown: shown.length, available: ids.length,
        emptyMessage: ids.length ? `No ${title} match the sidebar tag filters (${ids.length} available). Change the tag conditions or Filter scope to show them.`
          : `No ${title} available for this Reference.`,
        load: () => this.project(id, kind, shown) };
    });
    mounted.tabs = new RecordTabs(content, definitions, id, this.states, this.owner, this.snapshot, heightChanged, this.changed, this.preview);
    heightChanged();
  }

  private project(id: string, kind: WorkbenchKind, ids: string[]): ReturnType<typeof tagRecordTable> {
    const key = `${id}/${kind}`;
    const cached = this.pending.get(key);
    if (cached && cached.ids.length === ids.length && cached.ids.every((id, index) => id === ids[index])) return cached.value;
    const value = tagRecordTable(this.snapshot, kind, ids, this.templates).catch(error => {
      if (this.pending.get(key)?.value === value) this.pending.delete(key);
      throw error;
    });
    this.pending.set(key, { ids, value });
    return value;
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
