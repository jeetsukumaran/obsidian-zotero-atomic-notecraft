import { getIcon } from 'obsidian';
import type { WorkbenchColumn } from '../types';

/** Visual heading only; the column name remains its search, export, and accessible label. */
export function columnHeading(column: WorkbenchColumn, document: Document): HTMLElement {
  const heading = document.adoptNode(createSpan()); heading.className = 'zan-column-heading';
  heading.setAttribute('aria-hidden', 'true'); heading.title = column.name;
  const display = column.headerDisplay ?? 'text', icon = column.headerIcon;
  if (display !== 'text' && icon?.value.trim()) {
    const glyph = icon.kind === 'lucide' ? getIcon(icon.value) : document.createTextNode(icon.value);
    if (glyph) {
      const element = document.adoptNode(createSpan()); element.className = 'zan-column-heading-icon';
      element.setAttribute('aria-hidden', 'true'); element.append(glyph); heading.append(element);
    }
  }
  // An absent or unavailable icon must never leave an unnamed, empty heading.
  if (display !== 'icon' || !heading.childElementCount) {
    const text = document.adoptNode(createSpan()); text.className = 'zan-column-heading-text'; text.textContent = column.name;
    heading.append(text);
  }
  return heading;
}
