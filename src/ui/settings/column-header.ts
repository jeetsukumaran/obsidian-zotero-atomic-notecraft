import { FuzzySuggestModal, getIcon, getIconIds, setIcon, Setting, type App, type FuzzyMatch } from 'obsidian';
import type { ColumnHeaderDisplay, ColumnHeaderIcon, WorkbenchColumn } from '../../types';
import { COLUMN_HEADER_DISPLAY } from '../../workbench/columns';
import { columnHeading } from '../column-heading';
import { selectField, textField } from './editor';

class LucidePicker extends FuzzySuggestModal<string> {
  private readonly icons = getIconIds().sort();
  constructor(app: App, private readonly choose: (id: string) => void) {
    super(app); this.setPlaceholder('Find a Lucide icon…');
  }
  override getItems(): string[] { return this.icons; }
  override getItemText(id: string): string { return id; }
  override renderSuggestion(match: FuzzyMatch<string>, element: HTMLElement): void {
    const heading = element.createSpan({ cls: 'zan-column-heading' });
    setIcon(heading.createSpan({ cls: 'zan-column-heading-icon', attr: { 'aria-hidden': 'true' } }), match.item);
    heading.createSpan({ text: match.item });
  }
  override onChooseItem(id: string): void { this.choose(id); }
}

export function validateColumnHeader(column: WorkbenchColumn): void {
  if (column.headerIcon?.kind === 'lucide' && column.headerIcon.value.trim() && !getIcon(column.headerIcon.value)) {
    throw new Error('Choose a valid Lucide icon.');
  }
}

/** All configurable workbench columns use these controls, independent of cell content. */
export function columnHeaderFields(app: App, container: HTMLElement, draft: WorkbenchColumn, validate: () => void): () => void {
  selectField(container, 'Header display', draft.headerDisplay ?? 'text', COLUMN_HEADER_DISPLAY, value => {
    draft.headerDisplay = value as ColumnHeaderDisplay; update();
  }).setDesc('The text name is retained for search and export. Without an icon, the header shows text.');
  selectField(container, 'Header icon type', draft.headerIcon?.kind ?? 'none', { none: 'None', emoji: 'Emoji', lucide: 'Lucide' }, value => {
    draft.headerIcon = value === 'none' ? undefined : { kind: value as ColumnHeaderIcon['kind'], value: '' };
    renderIcon(); update(); validate();
  });
  const iconFields = container.createDiv();
  const preview = new Setting(container).setName('Header preview').controlEl;
  preview.setAttribute('role', 'img');
  const update = (): void => {
    preview.setAttribute('aria-label', `Header preview: ${draft.name}`); preview.replaceChildren(columnHeading(draft, preview.ownerDocument));
  };
  const renderIcon = (): void => {
    iconFields.empty();
    const icon = draft.headerIcon;
    if (!icon) return;
    const setting = textField(iconFields, icon.kind === 'emoji' ? 'Header emoji' : 'Header Lucide icon', icon.value, value => {
      icon.value = value.trim(); update(); validate();
    });
    if (icon.kind === 'lucide') setting.addButton(button => button.setButtonText('Choose…').setTooltip('Choose Lucide icon').onClick(() => {
      new LucidePicker(app, id => { icon.value = id; renderIcon(); update(); validate(); }).open();
    }));
  };
  renderIcon(); update();
  return update;
}
