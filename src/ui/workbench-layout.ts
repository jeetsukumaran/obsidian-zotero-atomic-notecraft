import { iconButton } from './workbench-controls';
import { isObject } from '../types';
import { collectionResizer, type SidebarResizer } from './collection-resizer';

export interface WorkbenchPanels { filters: boolean; details: boolean; }

/** Collapsed panels are independent of the filters and selected record. */
export function workbenchPanels(value?: unknown): WorkbenchPanels {
  const state = isObject(value) ? value : {};
  return { filters: state.filters === true, details: state.details === true };
}

/** Shared pane layout, visibility controls, and filter width management for all workbenches. */
export function workbenchLayout(container: HTMLElement, controls: HTMLElement, title: string, collapsed: WorkbenchPanels,
  width: number | undefined, maximumDefault: () => number, widthChanged: (width: number | undefined) => void,
  save: () => void, redraw: () => void): { filters: HTMLElement; grid: HTMLElement; preview: HTMLElement; resizer: SidebarResizer } {
  const body = container.createDiv({ cls: 'zan-workbench-body' });
  const filters = body.createEl('nav', { cls: 'zan-workbench-collections', attr: { 'aria-label': 'Zotero scope filters' } });
  const divider = body.createDiv({ cls: 'zan-collection-divider', attr: { role: 'separator', tabindex: '0', 'aria-label': 'Resize filters pane', 'aria-orientation': 'vertical' } });
  // Tabulator requires nodes from the module window, including in native popouts.
  const grid = createDiv(); grid.className = 'zan-workbench-grid'; body.append(grid);
  const preview = body.createEl('aside', { cls: 'zan-workbench-preview', attr: { 'aria-label': `${title} preview` } });
  for (const [key, label, pane, icon] of [
    ['filters', 'Left sidebar', filters, 'panel-left'], ['details', 'Right sidebar', preview, 'panel-right'],
  ] as const) {
    pane.id = `zan-${key}-${crypto.randomUUID()}`;
    const action = `Toggle ${label.toLowerCase()}`;
    const button = iconButton(controls, icon, action, () => { collapsed[key] = !collapsed[key]; apply(); resizer.refresh(); save(); });
    button.buttonEl.setAttribute('aria-controls', pane.id);
    const apply = (): void => {
      pane.hidden = collapsed[key];
      body.classList.toggle(`zan-${key}-collapsed`, collapsed[key]);
      if (key === 'filters') divider.hidden = collapsed[key];
      button.buttonEl.setAttribute('aria-expanded', String(!collapsed[key]));
      button.buttonEl.setAttribute('aria-pressed', String(!collapsed[key]));
      button.buttonEl.setAttribute('aria-description', `${label} is ${collapsed[key] ? 'collapsed' : 'expanded'}.`);
    };
    apply();
  }
  const resizer = collectionResizer(filters, divider, grid, preview, width, maximumDefault, widthChanged, redraw);
  return { filters, grid, preview, resizer };
}
