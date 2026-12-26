import { ObsidianStore } from '../obsidian-store';
import { ButtonComponent, Modal, Setting, type App } from 'obsidian';
import { validateNoteLinkMapping } from '../note-links';
import { loadTypeRules, TYPE_MAPPINGS_PROPERTY } from '../type-mappings';
import { errorMessage, type NoteLinkMapping, type TemplateSource } from '../types';
import { textField, selectField, toggleField } from './settings/editor';
import { metadataSelectionFields } from './settings/metadata-selection';
import { propertyTable } from './settings/property-table';
import { typedNoteWorkflowsClient, typedNoteWorkflowsPlugin } from '../typed-note-workflows';
import { typeMappingEditor } from './type-mapping-editor';
import { FuzzyTextSuggest } from './fuzzy-text-suggest';

/** A private draft keeps Cancel, Escape, and closing the dialog free of settings writes. */
export class NoteLinkProfileDialog extends Modal {
  private readonly draft: NoteLinkMapping;
  private readonly closeSuggestions: (() => void)[] = [];

  constructor(app: App, profile: NoteLinkMapping, title: string, private readonly saveProfile: (profile: NoteLinkMapping) => Promise<void>, private readonly kind: 'annotation' | 'bibliographic' | 'comment' = 'annotation') {
    super(app);
    this.draft = structuredClone(profile);
    this.setTitle(title);
  }

  override onOpen(): void {
    this.modalEl.addClass('zan-note-link-dialog');
    const editor = this.contentEl.createDiv({ cls: 'zan-note-link-editor' });
    const draft = this.draft, linked = draft.linkedNote;
    let validate = async (): Promise<boolean> => true;
    textField(editor, 'Target property name', draft.propertyName, value => { draft.propertyName = value; void validate(); },
      `Literal name or LiquidJS template for the property on each ${this.kind} note. Use tag.name or collection.name. Blank results skip the item.`).controlEl.querySelector('input')!.setAttribute('aria-label', 'Link target property name');
    metadataSelectionFields(editor, draft, this.kind, () => { void validate(); });
    const noteTypes = typedNoteWorkflowsClient(this.app)?.getNoteTypes() ?? [];
    const typeOptions = (): Record<string, string> => ({
      ...Object.fromEntries(noteTypes.map(name => [name, name])),
      ...(linked.noteType && !noteTypes.includes(linked.noteType) ? { [linked.noteType]: `${linked.noteType} (unavailable)` } : {}),
    });
    const hasTyped = !!typedNoteWorkflowsPlugin(this.app) || linked.creationMode === 'typed-note-workflows' || !!linked.noteType;
    editor.createEl('h3', { text: 'Note creation' });
    toggleField(editor, 'Create linked note if it does not exist', linked.create, value => { linked.create = value; refresh(); void validate(); });
    const tablist = editor.createDiv({ cls: 'zan-note-link-tabs', attr: { role: 'tablist', 'aria-label': 'Note creation method' } });
    tablist.hidden = !hasTyped;
    const panels = editor.createDiv({ cls: 'zan-note-link-panels zan-note-link-method-panels' });
    const typeDetails = panels.createDiv(), protocol = panels.createDiv();
    const group = `zan-${crypto.randomUUID()}`;
    const tabs = ([['typed-note-workflows', 'Typed note', typeDetails], ['template', 'Template', protocol]] as const).map(([mode, label, panel]) => {
      const tab = tablist.createEl('button', { text: label, attr: { type: 'button', role: 'tab', id: `${group}-${mode}`, 'aria-controls': `${group}-${mode}-panel` } });
      panel.setAttrs({ role: 'tabpanel', id: `${group}-${mode}-panel`, 'aria-labelledby': tab.id, tabindex: '0' });
      tab.addEventListener('click', () => {
        linked.creationMode = mode;
        if (mode === 'typed-note-workflows' && !linked.noteType) linked.noteType = noteTypes[0] ?? '';
        refresh(); void validate();
      });
      return { tab, panel, mode };
    });
    tablist.addEventListener('keydown', event => {
      const index = tabs.findIndex(({ tab }) => tab === event.target);
      if (index < 0 || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
        : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
      tabs[next]!.tab.focus(); tabs[next]!.tab.click();
    });
    typeDetails.hidden = !hasTyped;
    typeDetails.createEl('p', { cls: 'zan-note-link-help', text: 'Create notes with Typed Note Workflows using the selected type and resolved note title. Its settings determine the properties, body, folder, and filename.' });
    selectField(typeDetails, 'Note type source', linked.typeSource,
      { fixed: 'One type for all notes', inline: 'Tag mapping table', file: 'Markdown note in vault' }, value => {
        linked.typeSource = value as typeof linked.typeSource; refresh(); void validate();
      });
    const typePanels = typeDetails.createDiv({ cls: 'zan-note-link-panels' });
    const fixed = typePanels.createDiv(), inlineRules = typePanels.createDiv(), fileRules = typePanels.createDiv();
    const fixedSetting = selectField(fixed, 'Note type', linked.noteType, { '': 'Choose a note type', ...typeOptions() }, value => {
      linked.noteType = value; void validate();
    });
    this.closeSuggestions.push(typeMappingEditor(this.app, inlineRules, linked.typeMappings, noteTypes, value => { linked.typeMappings = value; void validate(); }));
    new Setting(fileRules).setName('Mapping note')
      .setDesc(`Search Markdown notes in this vault by name or path. Add an ordered ${TYPE_MAPPINGS_PROPERTY} list to the note's YAML frontmatter.`)
      .addText(input => {
        input.inputEl.setAttribute('aria-label', 'Mapping note');
        input.setPlaceholder('Find a mapping note…').setValue(linked.typeMappingPath)
          .onChange(value => { linked.typeMappingPath = value; void validate(); });
        const suggestions = new FuzzyTextSuggest(this.app, input.inputEl, () => this.app.vault.getMarkdownFiles().map(file => file.path))
          .onSelect(value => { input.setValue(value); linked.typeMappingPath = value; suggestions.close(); void validate(); });
        this.closeSuggestions.push(() => suggestions.close());
      });
    fileRules.createEl('pre', { text: `---\n${TYPE_MAPPINGS_PROPERTY}:\n  - pattern: '^/?Classifiers/([^/]+)/(.+)$'\n    type: 'Classifier--$1'\n    title: '$2'\n---` });
    fileRules.createEl('p', { cls: 'zan-note-link-help', text: 'Use single quotes around regex patterns. Type and optional title fields support $1, $2, or $<name>; $$ means a literal dollar sign. A rule title overrides the note title template below. Saving checks rule syntax; expanded titles and current target types are checked during execution.' });
    textField(typeDetails, 'Note title template', linked.titleTemplate, value => { linked.titleTemplate = value; },
      'Literal title or Liquid template, used in every type source unless a matching rule supplies a title. Blank keeps the selected tag or collection name. For the last tag component: {{ tag.name | split: "/" | last }}. For collections: {{ collection.name }}.', 2);

    for (const [key, label, description] of [
      ['pathTemplate', 'Path template', 'Literal path or LiquidJS template, relative to the base directory. A leading / uses the vault root. An empty result skips this value.'],
      ['titleTemplate', 'Title template', 'Literal title or LiquidJS template for [[path|title]]. Blank produces [[path]].'],
    ] as const) {
      new Setting(protocol).setClass('zan-template-editor').setName(label).setDesc(description).addTextArea(input => {
        input.inputEl.setAttribute('aria-label', `Link ${label.toLowerCase()}`); input.inputEl.rows = 2;
        input.setValue(draft[key]).onChange(value => { draft[key] = value; });
      });
    }
    if (hasTyped) selectField(protocol, 'Assign note type', linked.noteType, { '': 'Do not assign type', ...typeOptions() }, value => {
      linked.noteType = value; void validate();
    }).setDesc('On creation, set the canonical type property configured by Typed Note Workflows.');

    const content = protocol.createEl('fieldset', { cls: 'zan-note-link-content', attr: { 'aria-label': 'New note content' } });
    selectField(content, 'Linked note template source', linked.source, { inline: 'Inline text', file: 'Note in this vault' }, value => {
      linked.source = value as TemplateSource; refresh(); void validate();
    });
    const templatePanels = content.createDiv({ cls: 'zan-note-link-panels' });
    const inline = templatePanels.createDiv(), file = templatePanels.createDiv();
    textField(inline, 'Linked note template text', linked.template, value => { linked.template = value; }, 'Initial Markdown with LiquidJS and vault includes.', 6);
    textField(file, 'Linked note template path', linked.templatePath, value => { linked.templatePath = value; void validate(); }, 'Vault-relative path or LiquidJS path template.');
    textField(protocol, 'Base directory', draft.baseDirectory, value => { draft.baseDirectory = value; },
      'Vault-relative folder or LiquidJS template. Leave blank for the vault root.')
      .controlEl.querySelector('input')!.setAttribute('aria-label', 'Link base directory');

    toggleField(editor, `Add backlink to ${this.kind} in linked note`, linked.backlinkEnabled, value => {
      linked.backlinkEnabled = value; refresh(); void validate();
    }).setDesc('Append a unique backlink on new and existing notes, independently of additional-property updates.');
    const backlink = textField(editor, 'Backlink property name', linked.backlinkProperty, value => { linked.backlinkProperty = value; void validate(); },
      `Literal name or LiquidJS template, evaluated for each tag or collection. Use tag.name, collection.name, targetPath, targetTitle, and standard variables. Default: reference-${this.kind === 'bibliographic' ? 'bibliographic-notes' : 'annotations'}. Null or blank names silently skip the backlink; conflicts are checked during generation.`, 2);

    editor.createEl('h3', { text: 'Additional properties' });
    editor.createEl('p', { cls: 'zan-note-link-help', text: 'New notes receive these properties. Enable updates below to also apply them to existing notes. Existing note bodies are preserved.' });
    const properties = editor.createDiv({ cls: 'zan-linked-note-properties' });
    propertyTable(this.app, properties, { read: () => linked.properties,
      write: async values => { linked.properties = values; await validate(); },
      label: 'Linked note properties', linked: true, namespace: draft.source === 'reference-collections' ? 'collection' : 'tag' });
    toggleField(editor, 'Update linked note properties below', linked.update, value => { linked.update = value; void validate(); })
      .setDesc('Apply the additional properties to existing linked notes.');
    editor.createEl('p', { cls: 'zan-note-link-help', text: this.kind === 'bibliographic'
      ? 'Templates expose bibliographicNote.vaultNotePath (the bibliographic note path), targetPath, targetTitle, and reference variables. Writes run when generating bibliographic notes.'
      : 'Templates expose annotation.vaultNotePath (the annotation path), targetPath, targetTitle, and all standard annotation variables. Writes run only when generating atomic annotation notes.' });
    const refresh = (): void => {
      tabs.forEach(({ tab, panel, mode }) => {
        const active = linked.creationMode === mode;
        tab.setAttribute('aria-selected', String(active)); tab.tabIndex = active ? 0 : -1;
        showPanel(panel, active);
      });
      showPanel(fixed, linked.typeSource === 'fixed'); showPanel(inlineRules, linked.typeSource === 'inline'); showPanel(fileRules, linked.typeSource === 'file');
      fixedSetting.controlEl.querySelector('select')!.value = linked.noteType;
      const protocolType = protocol.querySelector('select');
      if (hasTyped && protocolType) protocolType.value = linked.noteType;
      content.disabled = !linked.create;
      showPanel(inline, linked.source === 'inline'); showPanel(file, linked.source === 'file');
      backlink.setDisabled(!linked.backlinkEnabled);
    };
    refresh();
    const error = this.contentEl.createDiv({ cls: 'zan-error', attr: { role: 'status' } });
    const actions = this.contentEl.createDiv({ cls: 'zan-dialog-actions' });
    const cancel = new ButtonComponent(actions).setButtonText('Cancel').onClick(() => this.close());
    let saving = false, validation = 0;
    const save = new ButtonComponent(actions).setButtonText('Save profile').setCta().onClick(async () => {
      if (saving || !await validate()) return;
      saving = true; save.setDisabled(true); cancel.setDisabled(true);
      try { await this.saveProfile(structuredClone({ ...draft, propertyName: draft.propertyName.trim() })); this.close(); }
      catch (cause) {
        error.setText(`Could not save profile: ${errorMessage(cause)}`);
        saving = false; save.setDisabled(false); cancel.setDisabled(false);
      }
    });
    validate = async () => {
      const revision = ++validation;
      save.setDisabled(true);
      try {
        validateNoteLinkMapping(draft);
        await loadTypeRules(linked, path => new ObsidianStore(this.app).read(path));
        if (revision !== validation) return false;
        error.setText(''); save.setDisabled(saving); return true;
      } catch (cause) {
        if (revision === validation) error.setText(errorMessage(cause));
        return false;
      }
    };
    void validate();
  }

  override onClose(): void { this.closeSuggestions.splice(0).forEach(close => close()); this.contentEl.empty(); }
}

/** Retain panel space and drafts while removing inactive controls from keyboard navigation. */
function showPanel(panel: HTMLElement, active: boolean): void {
  panel.toggleClass('is-inactive', !active);
  panel.inert = !active;
  panel.setAttribute('aria-hidden', String(!active));
}
