import { bibliographicNoteTargets } from '../bibliographic-notes';
import { referenceActionsMenu } from './reference-workbench';
import { contextID } from '../workbench/items';
import { isItemContext, itemActionsMenu } from './item-workbench';
import { ButtonComponent, DropdownComponent, Menu } from 'obsidian';
import { Tabulator } from './tabulator';
import type AtomicNotecraftPlugin from '../main';
import { createAssetLoader } from '../assets';
import { RichContentRenderer } from '../rich-content';
import type { AnnotationContext, NoteLinkContext } from '../types';
import { WORKBENCH_DEFINITIONS, workbenchTableConfiguration, type WorkbenchTableKind } from '../workbench/configuration';
import { WorkbenchFlags, type ActionTarget, type WorkbenchRow } from '../workbench/model';
import type { WorkbenchSnapshot } from '../workbench/session';
import { workbenchInitialSort, workbenchSortOptions, type WorkbenchSort } from '../workbench/sorting';
import { AnnotationImages } from './annotation-images';
import { annotationActionsMenu } from './annotation-actions';
import { dateColumns, flagColumn, workbenchColumns } from './workbench-columns';
import { applyCompactView, compactViewToggle } from './compact-view';

const TARGETS: Record<ActionTarget, string> = { 'all-filtered': 'All rows', 'mouse-selected': 'Mouse-selected', flagged: 'Flagged', unflagged: 'Unflagged' };
export class EmbeddedWorkbenchState {
  readonly flags = new WorkbenchFlags();
  selected = new Set<string>();
  target: ActionTarget = 'all-filtered';
  collapsed = false;
  compact = false;
  sort?: WorkbenchSort[];
}

/** A table body shared with the workbench, with selection scoped to this child set. */
export class EmbeddedWorkbench {
  private readonly table: Tabulator;
  private readonly renderer = new RichContentRenderer();
  private readonly resize: ResizeObserver;
  private readonly images?: AnnotationImages;
  private ready = false;
  private disposed = false;

  constructor(container: HTMLElement, kind: WorkbenchTableKind, rows: WorkbenchRow[],
    owner: AtomicNotecraftPlugin, snapshot: WorkbenchSnapshot, heightChanged: () => void,
    inputContexts: NoteLinkContext[] = [], state = new EmbeddedWorkbenchState(),
    preview?: (context: NoteLinkContext, row: WorkbenchRow, images?: AnnotationImages) => void, totalRows = rows.length) {
    const config = workbenchTableConfiguration(snapshot.settings, kind);
    if (state.sort?.some(sort => !Object.hasOwn(workbenchSortOptions(config.columns), sort.field))) state.sort = undefined;
    const contexts = new Map<string, NoteLinkContext>(inputContexts.filter(context => rows.some(row => row.id === contextID(context))).map(context => [contextID(context), context]));
    const projected = new Map(rows.map(row => [row.id, row]));
    const available = (): boolean => !this.disposed && owner.session.snapshot === snapshot && !owner.session.busy && !owner.session.refreshing && !owner.session.needsRefresh;
    const grid = createDiv(); grid.className = 'zan-embedded-grid';
    grid.classList.toggle('zan-compact-rows', state.compact);
    const toolbar = container.createDiv({ cls: 'zan-embedded-toolbar' });
    container.append(grid);
    const status = toolbar?.createSpan({ cls: 'zan-embedded-status', attr: { role: 'status' } });
    const ids = (): string[] => this.table.getRows('active').map(row => String(row.getIndex()));
    const update = (): void => { status?.setText(`${rows.length} shown out of ${totalRows} · ${ids().filter(id => state.selected.has(id)).length} selected · ${ids().filter(id => state.flags.flagged(id)).length} flagged`); };
    const flag = (ids: string[], value: boolean): void => {
      if (!available()) return;
      state.flags.flag(ids, value);
      // Reformat the flag cells without rebuilding images or resetting selection.
      for (const row of this.table.getRows()) row.getCell('flagged').setValue(state.flags.flagged(String(row.getIndex())), true);
      update();
    };
    const showActions = (event: MouseEvent, target = state.target): void => {
      const targets = available() ? state.flags.targets(ids(), contexts, target, state.selected) : [];
      const menu = new Menu();
      const table = {
        availableFields: [...new Set(rows.flatMap(row => Object.keys(row.fields)))],
        displayedFields: this.table.getColumns().filter(column => column.isVisible()).flatMap(column => {
          const match = /^c(\d+)$/.exec(column.getField()), field = match && config.columns[Number(match[1])];
          return field ? [`column.${field.name}`] : [];
        }), rows: targets.map(context => projected.get(contextID(context))!.fields),
      };
      const open = () => { if (available()) void owner.openWorkbench({ pool: targets.map(contextID) }, 'tab', kind); };
      if (kind === 'references') {
        referenceActionsMenu(menu, owner, bibliographicNoteTargets(targets).references, snapshot, TARGETS[target], available, value => flag(targets.map(contextID), value), open, true);
      } else if (kind === 'annotations') {
        annotationActionsMenu(menu, owner, targets.filter((context): context is AnnotationContext => 'annotation' in context), snapshot, TARGETS[target], available,
          value => flag(targets.map(contextID), value), { targetLabel: `${TARGETS[target].toLowerCase()} rows`, table }, open, true);
      } else itemActionsMenu(menu, owner, targets.filter(isItemContext), snapshot, kind, TARGETS[target], available, value => flag(targets.map(contextID), value), open, table, true);
      menu.showAtMouseEvent(event);
    };
    if (toolbar) {
      if (kind === 'comments' || kind === 'annotations') compactViewToggle(toolbar, state.compact, compact => {
        state.compact = compact;
        applyCompactView(grid, this.ready ? this.table : undefined, compact); heightChanged();
      });
      const target = toolbar.createEl('label', { text: 'Apply to: ' });
      new DropdownComponent(target).addOptions(TARGETS).setValue(state.target).onChange(value => { state.target = value as ActionTarget; }).selectEl.setAttribute('aria-label', `${WORKBENCH_DEFINITIONS[kind].title.toLowerCase()} action target`);
      new ButtonComponent(toolbar).setButtonText('Actions…').onClick(event => showActions(event));
    }
    this.resize = new ResizeObserver(entries => {
      for (const entry of entries) {
        const element = entry.target.closest<HTMLElement>('.tabulator-row');
        const row = element?.isConnected && this.table.getRow(element);
        if (row) row.normalizeHeight();
      }
      heightChanged();
    });
    if (kind === 'annotations') {
      const load = createAssetLoader({ ...snapshot.settings, importImages: true, importAttachment: false }, snapshot.source);
      this.images = new AnnotationImages(grid, async context => {
        const assets = await load(context, await owner.renderDataDirectory(context, snapshot.settings));
        const image = assets.find(asset => asset.kind === 'image');
        if (!image) throw new Error('No cached annotation image is available.');
        return image.bytes;
      }, owner.imageActions);
    }
    this.table = new Tabulator(grid, {
      data: rows.map(row => ({ id: row.id, dateAdded: row.dateAdded, dateModified: row.dateModified, flagged: state.flags.flagged(row.id),
        ...Object.fromEntries(row.columns.map((value, index) => [`c${index}`, value])) })),
      columns: [
        flagColumn(id => state.flags.flagged(id), id => flag([id], !state.flags.flagged(id))),
        ...workbenchColumns({ configured: config.columns, kind, grid, renderMarkdown: snapshot.settings.renderMarkdown,
          renderer: this.renderer, observe: element => this.resize.observe(element), annotation: id => { const context = contexts.get(id); return context && 'annotation' in context ? context : undefined; }, images: () => this.images }), ...dateColumns,
      ],
      index: 'id', layout: 'fitData', maxHeight: '400px', autoResize: false,
      selectableRows: true, selectableRowsRangeMode: 'click',
      initialSort: (state.sort ?? [config.sort]).flatMap(sort => workbenchInitialSort(config.columns, kind, sort)),
      placeholder: 'No matching items',
      rowFormatter: row => { row.getElement().dataset.zoteroItem = String(row.getIndex()); row.getElement().tabIndex = 0; },
    });
    this.table.on('tableBuilt', () => {
      if (this.disposed) { this.ready = true; this.dispose(); return; }
      this.table.selectRow([...state.selected].filter(id => projected.has(id)));
      this.ready = true;
      update(); heightChanged();
    });
    this.table.on('dataSorted', sorters => {
      if (!this.ready || this.disposed) return;
      state.sort = sorters.flatMap(({ field, dir }): WorkbenchSort[] => {
        const column = /^c(\d+)$/.exec(field), configured = column && config.columns[Number(column[1])];
        if (configured) return [{ field: `column.${configured.name}`, direction: dir }];
        return field === 'dateAdded' || field === 'dateModified' ? [{ field, direction: dir }] : [];
      });
    });
    this.table.on('renderComplete', heightChanged);
    this.table.on('rowSelectionChanged', data => {
      if (this.ready) state.selected = new Set([...state.selected].filter(id => !projected.has(id)).concat((data as WorkbenchRow[]).map(row => row.id)));
      if (this.ready) update();
    });
    this.table.on('rowSelected', row => row.getElement().setAttribute('aria-selected', 'true'));
    this.table.on('rowDeselected', row => row.getElement().setAttribute('aria-selected', 'false'));
    {
      let doubleClickSelection: string[] | undefined;
      grid.addEventListener('click', event => {
        if (event.detail !== 1) return;
        const element = (event.target as Element).closest<HTMLElement>('.tabulator-row');
        const row = element && this.table.getRow(element), id = row && String(row.getIndex());
        doubleClickSelection = id && state.selected.has(id) && !event.ctrlKey && !event.metaKey && !event.shiftKey ? [...state.selected].filter(id => projected.has(id)) : undefined;
      }, true);
      const select = (id: string): NoteLinkContext[] => {
        if (!available()) return [];
        if (!state.selected.has(id)) { this.table.deselectRow(); this.table.selectRow(id); }
        return state.flags.targets(ids(), contexts, 'mouse-selected', state.selected);
      };
      this.table.on('rowClick', (event, row) => {
        if ((event.target as Element).closest('a, button')) return;
        const id = String(row.getIndex()), context = contexts.get(id);
        if (context) preview?.(context, projected.get(id) as WorkbenchRow, this.images);
      });
      this.table.on('rowContext', (event, row) => {
        event.preventDefault(); event.stopPropagation();
        if (select(String(row.getIndex())).length) showActions(event as MouseEvent, 'mouse-selected');
      });
      this.table.on('rowDblClick', (_event, row) => {
        if (!available()) return;
        if (doubleClickSelection) { this.table.deselectRow(); this.table.selectRow(doubleClickSelection); }
        doubleClickSelection = undefined;
        const targets = select(String(row.getIndex()));
        if (!targets.length) return;
        if (kind === 'references') void owner.referenceOperations.openBibliographicNotes(bibliographicNoteTargets(targets).references);
        else if (kind === 'annotations') void owner.openAnnotationNotes(targets.filter((context): context is AnnotationContext => 'annotation' in context), snapshot);
        else if (kind === 'comments') void owner.itemOperations.openComments(targets.filter((context): context is import('../types').CommentContext => 'comment' in context), snapshot);
        else void owner.itemOperations.openItems(targets.filter(isItemContext), snapshot);
      });
    }
  }

  redraw(): void { if (this.ready && !this.disposed) this.table.redraw(); }
  dispose(): void { this.disposed = true; this.resize.disconnect(); this.images?.dispose(); this.renderer.clear(); if (this.ready) this.table.destroy(); }
}
