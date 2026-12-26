import type { Tabulator } from 'tabulator-tables';

export function compactViewToggle(container: HTMLElement, checked: boolean, changed: (checked: boolean) => void): void {
  const label = container.createEl('label', { cls: 'zan-visibility-toggle', attr: { title: 'Show one line per row; select a row to read its full preview' } });
  const toggle = label.createEl('input', { type: 'checkbox' }); toggle.checked = checked;
  label.createSpan({ text: 'Compact view' });
  toggle.addEventListener('change', () => changed(toggle.checked));
}

/** Recalculate cached row heights without replacing data, columns, or selection. */
export function applyCompactView(grid: HTMLElement, table: Tabulator | undefined, compact: boolean): void {
  grid.classList.toggle('zan-compact-rows', compact);
  if (!table) return;
  table.blockRedraw();
  try { for (const row of table.getRows()) row.reformat(); }
  finally { table.restoreRedraw(); }
  if (grid.clientWidth && grid.clientHeight) table.redraw();
}
