import type { App } from 'obsidian';
import type { TagViewExpression } from '../types';
import { tagViewExpression, validateTagExpression } from '../workbench/tag-expression';
import { SettingsEditor, selectField, textField } from './settings/editor';

export function editTagExpression(app: App, operation: 'Group' | 'Conflate', value: TagViewExpression,
  apply: (expression: TagViewExpression, signal: AbortSignal) => Promise<void>): void {
  new SettingsEditor(app, `${operation} tags`, value, {
    saveLabel: 'Apply', save: apply, clear: signal => apply(tagViewExpression(), signal),
    validate: validateTagExpression, cancellable: true,
    render: (container, draft, validate) => {
      container.createEl('p', { text: operation === 'Group' ? 'Arrange rows by a virtual label.' : 'Union records under a virtual label within each library. Original Zotero tags stay unchanged.' });
      const mode = container.createDiv();
      const fields = container.createDiv();
      const render = (): void => {
        fields.empty();
        if (draft.mode === 'template') textField(fields, 'LiquidJS template', draft.template, value => { draft.template = value; validate(); },
          operation === 'Group' ? "Example: {{ tag.name | split: '/' | first }}" : 'Example: {{ tag.name | downcase }}', 4);
        else {
          textField(fields, 'Regex pattern', draft.pattern, value => { draft.pattern = value; validate(); }, 'Match the tag name. Example: ^([^/]+).*$');
          textField(fields, 'Replacement label', draft.replacement, value => { draft.replacement = value; }, 'Replace the match with a label. Use $1, $2, or $<name> for captures.');
          textField(fields, 'Regex flags', draft.flags, value => { draft.flags = value; validate(); }, 'For example, i ignores case; g replaces every match.');
        }
        fields.createEl('p', { cls: 'zan-query-hint', text: operation === 'Group'
          ? 'Unmatched or empty labels appear under Ungrouped. Clear removes grouping.'
          : 'Unmatched or empty labels keep tags separate. Clear removes conflation.' });
      };
      selectField(mode, 'Expression type', draft.mode, { template: 'Template', regex: 'Regular expression' }, value => { draft.mode = value as TagViewExpression['mode']; render(); validate(); });
      render();
    },
  }).open();
}
