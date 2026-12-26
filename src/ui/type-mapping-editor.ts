import { ButtonComponent, ExtraButtonComponent, TextComponent, type App } from 'obsidian';
import { stringify } from 'yaml';
import { readTypeMappings, type TypeMapping } from '../type-mappings';
import { errorMessage } from '../types';
import { textField } from './settings/editor';
import { FuzzyTextSuggest } from './fuzzy-text-suggest';

/** Keep the existing YAML storage format behind an editable table. */
export function typeMappingEditor(app: App, container: HTMLElement, value: string, noteTypes: string[], change: (value: string) => void): () => void {
  let mappings: TypeMapping[];
  try { mappings = readTypeMappings(value); }
  catch (cause) {
    let closeTable = (): void => {};
    // Preserve malformed saved text so it can be repaired without losing any mappings.
    const error = container.createEl('p', { cls: 'zan-error', text: errorMessage(cause) });
    textField(container, 'Saved mapping text', value, text => { value = text; change(text); }, 'Correct the saved YAML to open it as a table.', 6);
    new ButtonComponent(container).setButtonText('Use table').onClick(() => {
      try { readTypeMappings(value); }
      catch (cause) { error.setText(errorMessage(cause)); return; }
      closeTable(); container.empty(); closeTable = typeMappingEditor(app, container, value, noteTypes, change);
    });
    return () => closeTable();
  }
  container.createEl('p', { cls: 'zan-note-link-help', text: 'Rules match tags after global filters and this profile’s selection filters; the first match wins. Type and title accept capture expressions such as $1 or $<kind>. Blank titles use the note title template below. Expanded titles and current target types are checked during execution.' });
  const table = container.createEl('table', { cls: 'zan-type-mapping-table', attr: { 'aria-label': 'Tag to type mappings' } });
  const header = table.createEl('thead').createEl('tr');
  for (const name of ['Tag pattern', 'Note type', 'Title', 'Flags', '']) header.createEl('th', { text: name, attr: { scope: 'col' } });
  const body = table.createEl('tbody');
  const empty = container.createEl('p', { cls: 'zan-note-link-help', text: 'No mappings yet.' });
  const save = (): void => change(mappings.length ? stringify(mappings) : '');
  const literalType = (name: string): string => name.replace(/\$/g, () => '$$');
  let suggestions: FuzzyTextSuggest[] = [];
  const closeSuggestions = (): void => { suggestions.forEach(suggestion => suggestion.close()); suggestions = []; };
  const render = (): void => {
    closeSuggestions();
    body.empty(); empty.hidden = mappings.length > 0;
    mappings.forEach((mapping, index) => {
      const row = body.createEl('tr');
      const pattern = new TextComponent(row.createEl('td')).setPlaceholder('^theory').setValue(mapping.pattern)
        .onChange(value => { mapping.pattern = value; save(); });
      pattern.inputEl.setAttribute('aria-label', `Tag pattern ${index + 1}`);
      const type = new TextComponent(row.createEl('td')).setPlaceholder('Type or $1').setValue(mapping.type)
        .onChange(value => { mapping.type = value; save(); });
      type.inputEl.setAttribute('aria-label', `Note type ${index + 1}`);
      const suggestion = new FuzzyTextSuggest(app, type.inputEl, () => noteTypes)
        .onSelect(value => { mapping.type = literalType(value); type.setValue(mapping.type); suggestion.close(); save(); });
      suggestions.push(suggestion);
      const title = new TextComponent(row.createEl('td')).setPlaceholder('Default or $2').setValue(mapping.title ?? '')
        .onChange(value => { if (value.trim()) mapping.title = value; else delete mapping.title; save(); });
      title.inputEl.setAttribute('aria-label', `Note title ${index + 1}`);
      title.inputEl.title = 'Optional title with regex captures. Blank uses the profile note title template. This field does not evaluate Liquid.';
      const flags = new TextComponent(row.createEl('td')).setPlaceholder('i').setValue(mapping.flags ?? '')
        .onChange(value => { if (value) mapping.flags = value; else delete mapping.flags; save(); });
      flags.inputEl.setAttribute('aria-label', `Flags ${index + 1}`);
      flags.inputEl.title = 'Optional: i ignores case; m matches lines; s lets . match newlines; u enables Unicode matching.';
      const actions = row.createEl('td');
      const move = (offset: number): void => {
        [mappings[index], mappings[index + offset]] = [mappings[index + offset]!, mappings[index]!];
        render(); save();
      };
      new ExtraButtonComponent(actions).setIcon('arrow-up').setTooltip(`Move mapping ${index + 1} up`)
        .setDisabled(index === 0).onClick(() => move(-1));
      new ExtraButtonComponent(actions).setIcon('arrow-down').setTooltip(`Move mapping ${index + 1} down`)
        .setDisabled(index === mappings.length - 1).onClick(() => move(1));
      new ExtraButtonComponent(actions).setIcon('trash').setTooltip(`Delete mapping ${index + 1}`).onClick(() => {
        mappings.splice(index, 1); render(); save();
      });
    });
  };
  render();
  new ButtonComponent(container).setButtonText('Add mapping').onClick(() => {
    mappings.push({ pattern: '', type: literalType(noteTypes[0] ?? '') }); render(); save();
    body.lastElementChild?.querySelector('input')?.focus();
  });
  return closeSuggestions;
}
