/** Measure a local timestamp using the table's font, padding, and borders. */
export function timestampColumnWidth(grid: HTMLElement): number {
  const document = grid.ownerDocument;
  const table = grid.createDiv({ cls: 'tabulator' });
  let cell = table;
  for (const className of ['tabulator-tableholder', 'tabulator-table', 'tabulator-row', 'tabulator-cell']) {
    const child = cell.createDiv({ cls: className });
    cell = child;
  }
  table.classList.add('zan-timestamp-measure-table');
  const probe = document.body.createSpan();
  try {
    const style = document.defaultView!.getComputedStyle(cell);
    const inset = (['paddingLeft', 'paddingRight', 'borderLeftWidth', 'borderRightWidth'] as const)
      .reduce((total, property) => total + parseFloat(style[property]), 0);
    probe.classList.add('zan-timestamp-measure-text');
    for (const property of ['font', 'fontVariant', 'fontFeatureSettings', 'fontVariationSettings', 'fontKerning', 'letterSpacing'] as const) {
      probe.style[property] = style[property];
    }
    probe.textContent = '2000-01-01T00:00:00';
    // Measure outside the pane so a workbench rebuilt in a hidden tab still gets its width.
    return Math.ceil(probe.getBoundingClientRect().width + inset);
  } finally {
    probe.remove(); table.remove();
  }
}
