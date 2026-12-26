import type { RowComponent } from 'tabulator-tables';
import type AtomicNotecraftPlugin from '../main';
import { Templates } from '../templates';
import { ObsidianStore } from '../obsidian-store';
import { libraryKey, type NoteLinkContext } from '../types';
import { projectAnnotationCatalog, projectReferenceCatalog, type WorkbenchRow } from '../workbench/model';
import { contextID, projectItemCatalog } from '../workbench/items';
import { RECORD_WORKBENCH_DEFINITIONS, type WorkbenchKind } from '../workbench/configuration';
import type { TagRow } from '../workbench/tags';
import type { WorkbenchSnapshot } from '../workbench/session';
import { RecordTabs, type RecordTabsState } from './record-tabs';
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
  private readonly tabs: RecordTabs;
  private disposed = false;
  readonly element: HTMLElement;
  constructor(row: RowComponent, tag: TagRow, owner: AtomicNotecraftPlugin, snapshot: WorkbenchSnapshot,
    states: RecordTabsState, filters: string, changed: () => void,
    preview: (context: NoteLinkContext, row: WorkbenchRow, images?: AnnotationImages) => void) {
    this.element = row.getElement().createDiv({ cls: 'zan-reference-details zan-tag-details' });
    this.element.setAttribute('role', 'region'); this.element.setAttribute('aria-label', `Records assigned to ${tag.name}`);
    for (const name of ['click', 'mousedown', 'dblclick', 'contextmenu', 'keydown']) this.element.addEventListener(name, event => event.stopPropagation());
    const content = this.element.createDiv({ cls: 'zan-reference-details-content' });
    const templates = new Templates(new ObsidianStore(owner.app));
    const heightChanged = () => { if (!this.disposed && this.element.isConnected) row.normalizeHeight(); };
    const definitions = (Object.keys(RECORD_WORKBENCH_DEFINITIONS) as WorkbenchKind[]).map(kind => {
      const ids = tag.records[kind];
      const available = tag.availableRecords[kind].length, title = RECORD_WORKBENCH_DEFINITIONS[kind].title.toLowerCase();
      return { kind, shown: ids.length, available,
        emptyMessage: available ? `No ${title} match the ${filters} (${available} available). Change these filters to show them.`
          : `No ${title} assigned to this tag.`,
        load: () => tagRecordTable(snapshot, kind, ids, templates) };
    });
    this.tabs = new RecordTabs(content, definitions, tag.id, states, owner, snapshot, heightChanged, changed, preview);
    heightChanged();
  }
  dispose(): void { this.disposed = true; this.tabs.dispose(); this.element.remove(); }
}
