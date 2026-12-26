import { DropdownComponent } from 'obsidian';
import type AtomicNotecraftPlugin from '../main';
import { errorMessage, libraryKey } from '../types';
import { LibraryTagWriter, resolvedTagColors, type LibraryTagChange, type LibraryTagReview } from '../workbench/library-tags';
import type { TagIdentity } from '../workbench/tags';
import { SettingsEditor, textField } from './settings/editor';
import { reviewOperation, type ReviewResult } from './review-dialog';
import { TagReplacementDialog } from './tag-replacement-dialog';

export function tagColorsReady(review: LibraryTagReview): boolean {
  return review.libraries.every(plan => !plan.colors || plan.colors.choices.every(choice => choice.color !== undefined));
}

/** Shared by the rename preview and the other tag operations. Choices never trigger another read. */
export function renderTagColors(container: HTMLElement, review: LibraryTagReview, changed: () => void): void {
  container.empty();
  for (const plan of review.libraries) {
    const library = plan.library.name || libraryKey(plan.library, '').slice(0, -1);
    if (!plan.colors) {
      container.createEl('p', { cls: 'zan-warning', text: `${library}: this Zotero instance cannot read or change tag colors through its local API. Only tag assignments will change; existing color settings will remain unchanged.` });
      continue;
    }
    for (const choice of plan.colors.choices.filter(choice => choice.candidates.length > 1)) {
      const row = container.createDiv({ cls: 'zan-tag-color-choice' });
      row.createSpan({ text: `${library} · ${choice.name}` });
      const swatch = row.createSpan({ cls: 'zan-tag-color-swatch', attr: { 'aria-hidden': 'true' } });
      const select = new DropdownComponent(row).addOption('', 'Choose merged tag color');
      choice.candidates.forEach(color => { select.addOption(color, color); });
      select.addOption('clear', 'Clear color').setValue(choice.color === null ? 'clear' : choice.color ?? '').onChange(value => {
        choice.color = value === 'clear' ? null : value || undefined;
        swatch.style.backgroundColor = choice.color || 'transparent'; changed();
      });
      select.selectEl.setAttribute('aria-label', `Color for ${choice.name} in ${library}`);
    }
  }
}

/** Every library-wide tag entry point uses the same native lookup and write service. */
export class TagOperations {
  constructor(private readonly owner: AtomicNotecraftPlugin) {}
  open(names?: readonly string[], libraries?: readonly string[]): void {
    new TagReplacementDialog(this.owner, this, { names, libraries }).open();
  }
  rename(tags: TagIdentity[], regex = false): void {
    if (tags.length) new TagReplacementDialog(this.owner, this, { tags, literal: new Set(tags.map(tag => tag.name)).size === 1 && !regex }).open();
  }
  writer(): LibraryTagWriter { return new LibraryTagWriter(this.owner.writeClient(this.owner.settings.endpoint)); }
  delete(tags: TagIdentity[]): void { void this.preview(tags.map(tag => ({ tag, kind: 'delete' }))); }
  clearColor(tags: TagIdentity[]): void { void this.preview(tags.map(tag => ({ tag, kind: 'color', color: null }))); }
  setColor(tags: TagIdentity[]): void {
    new SettingsEditor(this.owner.app, 'Set Zotero tag color', { color: '#ff8800' }, {
      saveLabel: 'Preview changes',
      render: (container, draft, validate) => {
        textField(container, 'Color', draft.color, value => { draft.color = value; validate(); }, 'Six-digit hex color. Zotero supports nine colored tags per library.');
        const picker = container.createEl('input', { type: 'color', value: draft.color, attr: { 'aria-label': 'Choose tag color' } });
        picker.addEventListener('input', () => { draft.color = picker.value; const input = container.querySelector<HTMLInputElement>('input[aria-label="Color"]'); if (input) input.value = picker.value; validate(); });
      },
      validate: draft => { if (!/^#[0-9a-f]{6}$/i.test(draft.color)) throw new Error('Enter a six-digit hex color.'); },
      save: async draft => { void this.preview(tags.map(tag => ({ tag, kind: 'color', color: draft.color }))); },
    }).open();
  }

  async apply(writer: LibraryTagWriter, review: LibraryTagReview, signal: AbortSignal, progress: (message: string) => void): Promise<ReviewResult> {
    let attempted = false;
    try {
      return await this.owner.session.run(async () => {
        attempted = true; this.owner.session.invalidate();
        const results = await writer.apply(review, signal, progress);
        return { title: 'Zotero tag change results', summary: `${results.filter(result => result.status === 'changed').length} changed; ${results.filter(result => result.status !== 'changed' && result.status !== 'unchanged').length} failed, unconfirmed, or not attempted`,
          notice: 'Completed changes remain in Zotero. Check unconfirmed results before retrying. Assignments and colors are separate requests; stopped operations can leave colors pending.',
          columns: [{ label: 'Library', width: 20 }, { label: 'Item', width: 25 }, { label: 'Result', width: 55 }],
          rows: results.map(result => [result.library, result.item, `${result.status}: ${result.detail}`]) };
      });
    } finally {
      if (attempted) try { await this.owner.session.refresh({ preserveView: true }); }
      catch (error) { this.owner.report('Refresh required', [errorMessage(error)]); }
    }
  }

  private async preview(changes: LibraryTagChange[]): Promise<void> {
    if (!changes.length) return;
    const writer = this.writer();
    await reviewOperation(this.owner.app, {
      title: 'Preview Zotero tag changes', summary: `${changes.length} tags`,
      description: 'Library-wide, including matching records in trash and outside workbench filters. Deleting tags removes assignments, not records.',
      confirmLabel: 'Apply', destructive: changes.some(change => change.kind === 'delete'),
      canApply: tagColorsReady,
      renderPrepared: (container, review, changed) => renderTagColors(container, review, changed),
      prepare: async (signal, progress) => {
        const review = await writer.review(changes, signal, progress);
        return { value: review, summary: `${changes.length} tags · ${review.libraries.reduce((sum, library) => sum + library.items.length, 0)} records will change`,
          columns: [{ label: 'Library / item', width: 35 }, { label: 'Before', width: 32 }, { label: 'After', width: 33 }],
          rows: review.libraries.flatMap(plan => {
            const library = plan.library.name || libraryKey(plan.library, '').slice(0, -1);
            const rows: string[][] = plan.items.map(({ record, tags }) => [`${library} / ${record.key}${record.data.deleted ? ' (trash)' : ''}`, JSON.stringify(record.data.tags ?? []), JSON.stringify(tags)]);
            if (plan.colors) {
              const after = resolvedTagColors(plan.colors.choices);
              if (JSON.stringify(plan.colors.before) !== JSON.stringify(after)) rows.push([`${library} / Tag colors`, JSON.stringify(plan.colors.before), JSON.stringify(after)]);
            }
            return rows;
          }) };
      },
      apply: (review, signal, progress) => this.apply(writer, review, signal, progress),
    });
  }
}
