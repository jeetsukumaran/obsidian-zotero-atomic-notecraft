import type { RowComponent } from 'tabulator-tables';
import type AtomicNotecraftPlugin from '../main';
import { Templates } from '../templates';
import { ObsidianStore } from '../obsidian-store';
import { libraryKey, errorMessage, type NoteLinkContext } from '../types';
import { projectAnnotationCatalog, projectReferenceCatalog, type WorkbenchRow } from '../workbench/model';
import { contextID, projectItemCatalog } from '../workbench/items';
import { RECORD_WORKBENCH_DEFINITIONS, type WorkbenchKind } from '../workbench/configuration';
import type { TagRow } from '../workbench/tags';
import type { WorkbenchSnapshot } from '../workbench/session';
import { EmbeddedWorkbench, EmbeddedWorkbenchState } from './embedded-workbench';
import type { AnnotationImages } from './annotation-images';

export async function tagRecordTable(snapshot: WorkbenchSnapshot, kind: WorkbenchKind, ids: string[], templates: Templates): Promise<{ rows: WorkbenchRow[]; contexts: NoteLinkContext[] }> {
  const pool = new Set(ids), catalog = { ...snapshot.catalog };
  if (kind === 'references') {
    catalog.references = catalog.references.filter(context => pool.has(contextID(context)));
    return { rows: await projectReferenceCatalog(catalog, snapshot.settings, templates, snapshot.references), contexts: catalog.references };
  }
  if (kind === 'annotations') {
    catalog.annotations = catalog.annotations.filter(context => pool.has(libraryKey(context.raw.annotation.library, context.raw.annotation.key)));
    const rows = await projectAnnotationCatalog(catalog, snapshot.settings, templates, snapshot.references);
    return { rows, contexts: catalog.annotations };
  }
  const rows = await projectItemCatalog(catalog, kind, snapshot.settings, templates, snapshot.references, pool);
  return { rows, contexts: kind === 'comments' ? catalog.comments ?? [] : catalog.attachments ?? [] };
}

/** Tag membership selects the exact record pool for each embedded workbench. */
export class TagDetails {
  private readonly tables: EmbeddedWorkbench[] = [];
  private disposed = false;
  readonly element: HTMLElement;
  constructor(row: RowComponent, tag: TagRow, owner: AtomicNotecraftPlugin, snapshot: WorkbenchSnapshot,
    states: Map<string, EmbeddedWorkbenchState>, preview: (context: NoteLinkContext, row: WorkbenchRow, images?: AnnotationImages) => void) {
    this.element = row.getElement().createDiv({ cls: 'zan-reference-details zan-tag-details' });
    this.element.setAttribute('role', 'region'); this.element.setAttribute('aria-label', `Records assigned to ${tag.name}`);
    for (const name of ['click', 'mousedown', 'dblclick', 'contextmenu', 'keydown']) this.element.addEventListener(name, event => event.stopPropagation());
    const content = this.element.createDiv({ cls: 'zan-reference-details-content' });
    const templates = new Templates(new ObsidianStore(owner.app));
    const heightChanged = () => { if (!this.disposed && this.element.isConnected) row.normalizeHeight(); };
    for (const kind of Object.keys(RECORD_WORKBENCH_DEFINITIONS) as WorkbenchKind[]) {
      const ids = tag.records[kind];
      const section = content.createEl('details', { cls: 'zan-reference-child-section' });
      section.createEl('summary', { text: `${RECORD_WORKBENCH_DEFINITIONS[kind].title} (${ids.length})` });
      const key = `${tag.id}/${kind}`;
      let state = states.get(key); if (!state) { state = new EmbeddedWorkbenchState(); states.set(key, state); }
      section.open = !state.collapsed && ids.length > 0;
      let loaded = false;
      const show = async () => {
        if (loaded || !ids.length) return; loaded = true;
        const host = section.createDiv({ text: 'Loading records…' });
        try {
          const data = await tagRecordTable(snapshot, kind, ids, templates);
          if (this.disposed) return;
          host.empty();
          this.tables.push(new EmbeddedWorkbench(host, kind, data.rows, owner, snapshot, heightChanged, data.contexts, state, preview));
          heightChanged();
        } catch (error) { if (!this.disposed) { host.setText(errorMessage(error)); heightChanged(); } }
      };
      section.addEventListener('toggle', () => { state.collapsed = !section.open; if (section.open) void show(); heightChanged(); });
      if (section.open) void show();
    }
    heightChanged();
  }
  dispose(): void { this.disposed = true; this.tables.forEach(table => table.dispose()); this.element.remove(); }
}
