import type { Catalog, Settings, ZoteroSource } from '../types';
import type { WorkbenchRow } from './model';
import type { SearchReference } from './reference-search';
import type { WorkbenchKind, WorkbenchViewKind } from './configuration';

export interface WorkbenchSnapshot { catalog: Catalog; annotationRows?: WorkbenchRow[]; referenceRows?: WorkbenchRow[]; commentRows?: WorkbenchRow[]; attachmentRows?: WorkbenchRow[]; references: SearchReference[]; source: ZoteroSource; settings: Settings; }
export interface WorkbenchRefreshOptions { preserveView?: boolean; }

export function workbenchRows(snapshot: WorkbenchSnapshot, kind: WorkbenchKind): WorkbenchRow[] | undefined {
  return snapshot[ROW_KEYS[kind]];
}

const ROW_KEYS = { annotations: 'annotationRows', references: 'referenceRows', comments: 'commentRows', attachments: 'attachmentRows' } as const;

/** One catalog and operation lock for all tabs; no partial refresh is ever published. */
export class WorkbenchSession {
  snapshot?: WorkbenchSnapshot;
  busy = false;
  needsRefresh = false;
  private loading?: Promise<void>;
  get refreshing(): boolean { return this.loading !== undefined; }
  private readonly listeners = new Set<(options?: WorkbenchRefreshOptions) => void>();
  private readonly requestedKinds = new Set<WorkbenchViewKind>();
  private readonly views = new Map<WorkbenchViewKind, number>();
  retain(kind: WorkbenchViewKind): () => void {
    this.views.set(kind, (this.views.get(kind) ?? 0) + 1);
    this.requestedKinds.add(kind);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const remaining = this.views.get(kind)! - 1;
      if (remaining) this.views.set(kind, remaining);
      else { this.views.delete(kind); this.requestedKinds.delete(kind); }
    };
  }
  constructor(private readonly load: () => Promise<WorkbenchSnapshot>,
    private readonly project: (snapshot: WorkbenchSnapshot, kind: WorkbenchKind) => Promise<WorkbenchRow[]>) {}
  subscribe(listener: (options?: WorkbenchRefreshOptions) => void): () => void { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }
  private publish(options?: WorkbenchRefreshOptions): void { for (const listener of this.listeners) listener(options); }
  async refresh(options?: WorkbenchRefreshOptions): Promise<void> {
    if (this.busy) throw new Error('A workbench operation is running. Wait for it to finish before refreshing.');
    if (this.loading) return this.loading;
    return this.update(async () => {
      const snapshot = await this.load();
      for (const kind of this.requestedKinds) await this.projectKind(snapshot, kind);
      return snapshot;
    }, options);
  }
  /** New tabs share the catalog but prepare only the row sets requested this session. */
  async ensure(kind: WorkbenchViewKind): Promise<void> {
    this.requestedKinds.add(kind);
    while (this.loading || this.busy) {
      if (this.loading) await this.loading;
      else await new Promise<void>(resolve => {
        const unsubscribe = this.subscribe(() => { if (!this.busy) { unsubscribe(); resolve(); } });
      });
    }
    if (!this.snapshot || this.needsRefresh) return this.refresh();
    if (kind === 'tags' ? this.snapshot.catalog.tagLibraries !== undefined : workbenchRows(this.snapshot, kind)) return;
    const snapshot = this.snapshot;
    return this.update(async () => { await this.projectKind(snapshot, kind); return snapshot; });
  }
  private async projectKind(snapshot: WorkbenchSnapshot, kind: WorkbenchViewKind): Promise<void> {
    if (kind === 'tags') {
      snapshot.catalog.tagLibraries ??= await snapshot.source.loadTagLibraries?.() ?? [];
      return;
    }
    const rows = await this.project(snapshot, kind);
    snapshot[ROW_KEYS[kind]] = rows;
  }
  private update(load: () => Promise<WorkbenchSnapshot>, options?: WorkbenchRefreshOptions): Promise<void> {
    this.loading = load().then(snapshot => { this.snapshot = snapshot; this.needsRefresh = false; this.publish(options); })
      .catch(error => { this.needsRefresh = true; throw error; })
      .finally(() => { this.loading = undefined; this.publish(); });
    this.publish();
    return this.loading;
  }
  async run<T>(action: () => Promise<T>): Promise<T> {
    if (this.needsRefresh) throw new Error('Refresh the workbench after the last Zotero operation before continuing.');
    if (this.busy || this.loading) throw new Error('Another workbench operation is running.');
    this.busy = true; this.publish();
    try { return await action(); }
    finally { this.busy = false; this.publish(); }
  }
  assertGlobalFilters(settings: Settings): void {
    if (!this.snapshot || JSON.stringify(settings.globalFilters) !== JSON.stringify(this.snapshot.settings.globalFilters)) {
      throw new Error('Global filters changed. Reopen this action from the refreshed workbench.');
    }
  }
  /** Persist a new ingestion policy under the operation lock, then discard every old projection. */
  async reconfigure(change: () => Promise<void>): Promise<void> {
    if (this.busy || this.loading) throw new Error('Wait for the current workbench operation or refresh before changing global filters.');
    const reload = !!this.snapshot || this.requestedKinds.size > 0;
    this.busy = true; this.publish();
    try {
      await change();
      this.snapshot = undefined; this.needsRefresh = true;
    } finally { this.busy = false; this.publish(); }
    if (reload) await this.refresh();
  }
  invalidate(): void { this.needsRefresh = true; this.publish(); }
}
