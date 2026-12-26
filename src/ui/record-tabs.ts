import type AtomicNotecraftPlugin from '../main';
import { errorMessage, isObject, type NoteLinkContext } from '../types';
import { RECORD_WORKBENCH_DEFINITIONS, type WorkbenchKind } from '../workbench/configuration';
import type { WorkbenchRow } from '../workbench/model';
import type { WorkbenchSnapshot } from '../workbench/session';
import type { AnnotationImages } from './annotation-images';
import { EmbeddedWorkbench, EmbeddedWorkbenchState } from './embedded-workbench';

export class RecordTabsState {
  readonly tables = new Map<string, EmbeddedWorkbenchState>();
  selected = new Map<string, WorkbenchKind>();
  save(): Record<string, WorkbenchKind> { return Object.fromEntries(this.selected); }
  restore(value: unknown): void {
    this.selected = new Map(isObject(value) ? Object.entries(value).filter((entry): entry is [string, WorkbenchKind] =>
      typeof entry[1] === 'string' && Object.hasOwn(RECORD_WORKBENCH_DEFINITIONS, entry[1])) : []);
  }
}

export interface RecordTab {
  kind: WorkbenchKind;
  shown: number;
  available: number;
  emptyMessage: string;
  load: () => Promise<{ rows: WorkbenchRow[]; contexts: NoteLinkContext[] }>;
}
interface MountedTab {
  definition: RecordTab;
  button: HTMLButtonElement;
  panel: HTMLElement;
  data?: Awaited<ReturnType<RecordTab['load']>>;
  loading?: Promise<void>;
  table?: EmbeddedWorkbench;
}

/** Fixed record tabs share selection, lazy table mounting, and keyboard navigation in both workbenches. */
export class RecordTabs {
  private readonly tabs: MountedTab[] = [];
  private active?: MountedTab;
  private disposed = false;
  constructor(container: HTMLElement, definitions: RecordTab[], private readonly id: string,
    private readonly state: RecordTabsState, private readonly owner: AtomicNotecraftPlugin,
    private readonly snapshot: WorkbenchSnapshot, private readonly heightChanged: () => void,
    private readonly changed: () => void,
    private readonly preview: (context: NoteLinkContext, row: WorkbenchRow, images?: AnnotationImages) => void) {
    const tablist = container.createDiv({ cls: 'zan-record-tabs', attr: { role: 'tablist', 'aria-label': 'Record types' } });
    for (const definition of definitions) {
      const title = RECORD_WORKBENCH_DEFINITIONS[definition.kind].title, key = `zan-record-${crypto.randomUUID()}`;
      const button = tablist.createEl('button', { cls: 'zan-record-tab', text: `${title} (${definition.shown}/${definition.available})`,
        attr: { type: 'button', role: 'tab', id: `${key}-tab`, 'aria-controls': `${key}-panel`,
          title: `${definition.shown} shown out of ${definition.available} available` } });
      const panel = container.createDiv({ cls: `zan-record-panel zan-reference-${definition.kind}`,
        attr: { role: 'tabpanel', id: `${key}-panel`, 'aria-labelledby': `${key}-tab`, tabindex: '0' } });
      panel.hidden = true;
      const tab = { definition, button, panel };
      this.tabs.push(tab);
      button.addEventListener('click', () => this.select(tab));
      button.addEventListener('keydown', event => {
        const index = this.tabs.indexOf(tab);
        const next = event.key === 'ArrowRight' ? (index + 1) % this.tabs.length
          : event.key === 'ArrowLeft' ? (index + this.tabs.length - 1) % this.tabs.length
          : event.key === 'Home' ? 0 : event.key === 'End' ? this.tabs.length - 1 : undefined;
        if (next === undefined) return;
        event.preventDefault(); this.tabs[next]!.button.focus();
      });
    }
    const selected = this.tabs.find(tab => tab.definition.kind === state.selected.get(id))
      ?? this.tabs.find(tab => tab.definition.shown > 0) ?? this.tabs[0];
    if (selected) this.select(selected, false);
  }

  private select(tab: MountedTab, notify = true): void {
    if (this.disposed || this.active === tab) return;
    const selectionChanged = this.state.selected.get(this.id) !== tab.definition.kind;
    this.active = tab;
    this.state.selected.set(this.id, tab.definition.kind);
    for (const candidate of this.tabs) {
      const selected = candidate === tab;
      candidate.button.setAttribute('aria-selected', String(selected));
      candidate.button.tabIndex = selected ? 0 : -1;
      candidate.panel.hidden = !selected;
    }
    if (!tab.definition.shown) {
      tab.panel.empty();
      tab.panel.createDiv({ cls: 'zan-record-empty', text: tab.definition.emptyMessage, attr: { role: 'status' } });
    } else if (tab.table) tab.table.redraw();
    else if (tab.data) this.mount(tab);
    else if (!tab.loading) {
      tab.panel.setText('Loading records…');
      tab.loading = tab.definition.load().then(data => {
        if (this.disposed) return;
        tab.data = data;
        if (this.active === tab) this.mount(tab);
      }).catch(error => {
        if (!this.disposed) tab.panel.setText(`Could not load records: ${errorMessage(error)}`);
      }).finally(() => {
        tab.loading = undefined;
        if (!this.disposed && this.active === tab) this.heightChanged();
      });
    }
    this.heightChanged(); if (notify && selectionChanged) this.changed();
  }

  private mount(tab: MountedTab): void {
    const key = `${this.id}/${tab.definition.kind}`;
    let state = this.state.tables.get(key);
    if (!state) { state = new EmbeddedWorkbenchState(); this.state.tables.set(key, state); }
    tab.panel.empty();
    tab.table = new EmbeddedWorkbench(tab.panel, tab.definition.kind, tab.data!.rows, this.owner, this.snapshot,
      () => { if (!this.disposed && this.active === tab) this.heightChanged(); }, tab.data!.contexts, state, this.preview, tab.definition.available);
  }
  redraw(): void { this.active?.table?.redraw(); }
  dispose(): void { this.disposed = true; this.tabs.forEach(tab => tab.table?.dispose()); }
}
