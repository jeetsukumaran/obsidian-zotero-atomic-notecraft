import { setIcon } from 'obsidian';
import type { ColumnDefinition } from 'tabulator-tables';
import type { AnnotationContext, WorkbenchColumn } from '../types';
import type { AnnotationContent } from '../annotation-content';
import { columnText, COLUMN_WIDTH_PREFERENCES, DEFAULT_IMAGE_SIZE, displaysImages, type ColumnValue } from '../workbench/columns';
import type { WorkbenchViewKind } from '../workbench/configuration';
import { workbenchDateColumn, workbenchColumnDateSorter, workbenchDateSorter } from '../workbench/sorting';
import { escapeHTML } from '../workbench/documents';
import { columnRendersMarkdown, type RichContentRenderer } from '../rich-content';
import { renderRichContent } from './rich-content';
import { renderAnnotationContent } from './annotation-content';
import type { AnnotationImages } from './annotation-images';
import { timestampColumnWidth } from './timestamp-column-width';
import { columnHeading } from './column-heading';
import { columnRendersTags, renderTagText } from './tag-text';

export function flagColumn(flagged: (id: string) => boolean, toggle: (id: string) => void): ColumnDefinition {
  return { title: 'Flag', field: 'flagged', width: 56, headerSort: false, frozen: true,
    formatter: cell => {
      const id = String(cell.getRow().getIndex()), pressed = flagged(id);
      const button = createEl('button'); button.type = 'button'; button.className = 'zan-flag-toggle';
      button.setAttribute('aria-label', `Flag ${id}`); button.setAttribute('aria-pressed', String(pressed));
      button.title = pressed ? 'Flagged — click to unflag' : 'Unflagged — click to flag'; setIcon(button, 'flag');
      button.addEventListener('click', event => { event.stopPropagation(); toggle(id); });
      for (const type of ['dblclick', 'contextmenu', 'mousedown']) button.addEventListener(type, event => event.stopPropagation());
      return button;
    } };
}

export const dateColumns: ColumnDefinition[] = [
  { title: 'Date added', field: 'dateAdded', visible: false, sorter: workbenchDateSorter },
  { title: 'Date modified', field: 'dateModified', visible: false, sorter: workbenchDateSorter },
];

/** One renderer for configurable workbench columns, including embedded tables. */
export function workbenchColumns({ configured, kind, grid, renderMarkdown, renderer, observe, annotation, images }: {
  configured: WorkbenchColumn[]; kind: WorkbenchViewKind; grid: HTMLElement; renderMarkdown: boolean;
  renderer: RichContentRenderer; observe: (element: HTMLElement) => void;
  annotation?: (id: string) => AnnotationContext | undefined; images?: () => AnnotationImages | undefined;
}): ColumnDefinition[] {
  const shortWidth = timestampColumnWidth(grid);
  const contentElement = (text: string, enabled: boolean): HTMLElement => {
    const element = createDiv();
    renderRichContent(element, text, renderer, enabled);
    if (enabled) observe(element);
    return element;
  };
  return configured.map((field, index): ColumnDefinition => {
    const markdown = columnRendersMarkdown(field, renderMarkdown);
    const tags = columnRendersTags(field);
    const preference = COLUMN_WIDTH_PREFERENCES[field.widthPreference ?? 'default'].width;
    const width = preference === 'timestamp' ? shortWidth : preference;
    const definition: ColumnDefinition = { title: escapeHTML(field.name), field: `c${index}`, minWidth: 40, width,
      titleFormatter: (cell, _params, onRendered) => {
        const header = cell.getColumn().getElement();
        header.setAttribute('aria-label', field.name); header.title = field.name;
        // Tabulator checks returned nodes against its main-window Node constructor.
        // Insert after rendering so headings also work in a native popout document.
        onRendered(() => header.querySelector('.tabulator-col-title')?.replaceChildren(columnHeading(field, header.ownerDocument)));
        return '';
      } };
    if (field.content === 'number') return { ...definition, hozAlign: 'right', formatter: 'plaintext', sorter: 'number', tooltip: false };
    if (field.content === 'color') return { ...definition, hozAlign: 'center', sorter: 'string', tooltip: false,
      formatter: cell => colorSwatch(columnText(cell.getValue() as ColumnValue)) };
    if (field.content === 'list') return { ...definition,
      cssClass: `zan-cell-list${field.wrap ? ' zan-cell-wrap' : ''}`, variableHeight: true, tooltip: false,
      sorter: (a: ColumnValue, b: ColumnValue) => columnText(a).toLowerCase().localeCompare(columnText(b).toLowerCase()),
      formatter: cell => {
        const values = cell.getValue() as string[];
        if (!values.length) return '';
        const list = createEl('ul');
        for (const value of values) { const item = createEl('li');
          if (tags) renderTagText(item, value);
          else if (markdown) item.append(contentElement(value, true)); else item.textContent = value;
          list.appendChild(item); }
        return list;
      } };
    if (displaysImages(field.content)) return { ...definition,
      cssClass: field.wrap ? 'zan-cell-wrap' : '', variableHeight: true,
      sorter: field.content === 'text-or-image'
        ? (a: ColumnValue, b: ColumnValue) => columnText(a).toLowerCase().localeCompare(columnText(b).toLowerCase()) : 'string', tooltip: false,
      formatter: cell => {
        const context = annotation!(String(cell.getRow().getIndex()))!;
        if (field.content === 'text-or-image') {
          const element = renderAnnotationContent(cell.getValue() as AnnotationContent,
            () => images!()!.render(context, field.imageSize ?? DEFAULT_IMAGE_SIZE), renderer, markdown);
          if (markdown) observe(element);
          return element;
        }
        if (field.content === 'highlight-or-image' && !context.annotation.hasImage) {
          if (markdown) return contentElement(cell.getValue() as string, true);
          if (field.wrap) cell.getElement().classList.add('zan-cell-pre-wrap');
          return escapeHTML(cell.getValue() as string) || '&nbsp;';
        }
        return images!()!.render(context, field.imageSize ?? DEFAULT_IMAGE_SIZE);
      } };
    if (tags) return { ...definition, cssClass: field.wrap ? 'zan-cell-wrap' : '', variableHeight: field.wrap === true, sorter: 'string', tooltip: false,
      formatter: cell => {
        const element = createSpan(); renderTagText(element, cell.getValue() as string);
        if (field.wrap) element.classList.add('zan-cell-pre-wrap');
        return element;
      } };
    const dateField = workbenchDateColumn(field, kind);
    if (markdown) return { ...definition,
      cssClass: 'zan-cell-markdown', variableHeight: true, sorter: 'string', tooltip: false,
      formatter: cell => contentElement(cell.getValue() as string, true) };
    return { ...definition, formatter: field.wrap ? 'textarea' : 'plaintext',
      cssClass: field.wrap ? 'zan-cell-wrap' : '', variableHeight: field.wrap === true, sorter: dateField ? workbenchColumnDateSorter(dateField) : 'string', tooltip: false };
  });
}

/** Color columns and previews share the same visual and accessible representation. */
export function colorSwatch(color: string): HTMLElement {
  const label = color === 'Mixed' ? 'Mixed colors' : color === 'Unavailable' ? 'Color unavailable' : color || 'No color';
  const swatch = createSpan(); swatch.className = 'zan-color-swatch';
  swatch.setAttribute('role', 'img'); swatch.setAttribute('aria-label', label); swatch.title = label;
  if (color === 'Mixed') swatch.classList.add('is-mixed');
  else if (color === 'Unavailable') { swatch.classList.add('is-unavailable'); swatch.textContent = '?'; }
  else if (color) swatch.style.backgroundColor = color;
  return swatch;
}
