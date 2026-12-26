import { ButtonComponent, ItemView, SearchComponent, type WorkspaceLeaf } from 'obsidian';
import { templateFields, type TemplateField } from '../template-fields';
import { errorMessage, type NoteLinkContext } from '../types';

export const TEMPLATE_FIELDS_VIEW = 'zotero-atomic-notecraft-template-fields';

export class TemplateFieldsView extends ItemView {
  private fields: TemplateField[] = templateFields([]);
  private query = '';
  private generation = 0;
  private rows!: HTMLElement;
  private status!: HTMLElement;

  constructor(leaf: WorkspaceLeaf, private readonly loadContexts: () => Promise<NoteLinkContext[]>) { super(leaf); this.navigation = false; }

  override getViewType(): string { return TEMPLATE_FIELDS_VIEW; }
  override getDisplayText(): string { return 'Template variables'; }
  override getIcon(): string { return 'book-open'; }

  override async onOpen(): Promise<void> {
    this.contentEl.empty();
    this.contentEl.addClass('zan-template-fields');
    this.contentEl.createEl('h2', { text: 'Template variables' });
    this.contentEl.createEl('p', { text: 'Use {{ reference.title }} or another variable in a LiquidJS template. Creator and tag views provide .raw, .list, and .string. Choose List for a property that uses .list. Use .string or a join filter in text templates; loop over .raw to access fields on each entry. Variables restricted to export or index templates are identified below. Missing values render empty.' });
    const toolbar = this.contentEl.createDiv({ cls: 'zan-template-fields-toolbar' });
    const search = new SearchComponent(toolbar).setPlaceholder('Filter variables or descriptions…').setValue(this.query).onChange(value => { this.query = value.toLocaleLowerCase(); this.render(); });
    search.inputEl.setAttribute('aria-label', 'Filter template variables');
    new ButtonComponent(toolbar).setButtonText('Refresh template variables').onClick(() => { void this.refresh(); });
    this.status = this.contentEl.createEl('p', { attr: { role: 'status' } });
    const table = this.contentEl.createDiv({ cls: 'zan-field-browser' }).createEl('table');
    const header = table.createEl('thead').createEl('tr');
    for (const label of ['Template variable', 'Value type', 'Description']) header.createEl('th', { text: label });
    this.rows = table.createEl('tbody');
    this.render();
    void this.refresh();
  }

  private async refresh(): Promise<void> {
    const generation = ++this.generation;
    this.status.setText(`${this.fields.length} variables available. Loading library-specific fields…`);
    try {
      const contexts = await this.loadContexts();
      if (generation !== this.generation) return;
      this.fields = templateFields(contexts);
      this.status.setText(`${this.fields.length} variables · ${contexts.length} items inspected. Native fields vary by item type and data.`);
      this.render();
    } catch (error) {
      if (generation === this.generation) this.status.setText(`${this.fields.length} variables available. Could not load library-specific fields: ${errorMessage(error)}`);
    }
  }

  private render(): void {
    this.rows.empty();
    const matches = this.fields.filter(field => `${field.name} ${field.description}`.toLocaleLowerCase().includes(this.query));
    for (const field of matches) {
      const row = this.rows.createEl('tr');
      row.createEl('td').createEl('code', { text: field.name });
      row.createEl('td', { text: field.type });
      row.createEl('td', { text: field.description });
    }
    if (!matches.length) this.rows.createEl('tr').createEl('td', { text: 'No variables match this filter.', attr: { colspan: '3' } });
  }

  override async onClose(): Promise<void> { this.generation++; this.contentEl.empty(); }
}
