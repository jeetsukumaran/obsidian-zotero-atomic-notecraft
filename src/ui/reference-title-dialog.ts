import { scalarText } from '../scalar-text';
import { ButtonComponent, Modal, TextAreaComponent, type App } from 'obsidian';
import { errorMessage, type ReferenceContext } from '../types';

/** Resolve true only after Update succeeds; dismissal stops the remaining editors. */
export function editReferenceTitle(app: App, context: ReferenceContext, position: string,
  update: (title: string, signal: AbortSignal, progress: (message: string) => void) => Promise<void>): Promise<boolean> {
  return new Promise(resolve => {
    const controller = new AbortController();
    let saved = false, running = false;
    const modal = new class extends Modal {
      override onClose(): void { controller.abort(); resolve(saved); }
    }(app);
    modal.modalEl.addClass('zan-modal'); modal.titleEl.setText('Edit title');
    modal.contentEl.createEl('p', { text: position });
    modal.contentEl.createEl('p', { text: [context.reference.citationKey || context.zt.referenceKey,
      context.reference.authors?.string || context.reference.creators?.string].filter(Boolean).join(' · ') });
    const editor = new TextAreaComponent(modal.contentEl).setValue(scalarText(context.raw.reference.data.title ?? ''));
    editor.inputEl.addClass('zan-title-editor'); editor.inputEl.setAttribute('aria-label', 'Title');
    const status = modal.contentEl.createDiv({ cls: 'zan-operation-status', attr: { role: 'status' } });
    const buttons = modal.contentEl.createDiv({ cls: 'zan-dialog-actions' });
    new ButtonComponent(buttons).setButtonText('Cancel').onClick(() => modal.close());
    const submit = new ButtonComponent(buttons).setButtonText('Update').setCta().onClick(async () => {
      if (running || !editor.getValue().trim()) return;
      running = true; submit.setDisabled(true); editor.setDisabled(true);
      status.setText('Updating title in Zotero…');
      try {
        await update(editor.getValue(), controller.signal, message => status.setText(message));
        if (!controller.signal.aborted) { saved = true; modal.close(); }
      } catch (error) {
        status.setText(errorMessage(error)); running = false; editor.setDisabled(false); submit.setDisabled(!editor.getValue().trim());
      }
    });
    editor.onChange(value => submit.setDisabled(running || !value.trim()));
    submit.setDisabled(!editor.getValue().trim());
    modal.open(); editor.inputEl.focus(); editor.inputEl.select();
  });
}
