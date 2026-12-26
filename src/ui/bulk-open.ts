import { ButtonComponent, Modal, type App } from 'obsidian';

export function confirmBulkOpen(app: App, title: string, count: number, threshold: number, description: string): Promise<boolean> {
  if (count <= threshold) return Promise.resolve(true);
  return new Promise(resolve => {
    let accepted = false;
    const modal = new class extends Modal { override onClose(): void { resolve(accepted); } }(app);
    modal.modalEl.addClass('zan-modal'); modal.titleEl.setText(title);
    modal.contentEl.createEl('p', { text: description });
    modal.contentEl.createEl('p', { text: `This exceeds your bulk opening warning threshold of ${threshold}. Continue?` });
    const buttons = modal.contentEl.createDiv({ cls: 'zan-dialog-actions' });
    const cancel = new ButtonComponent(buttons).setButtonText('Cancel').onClick(() => modal.close());
    new ButtonComponent(buttons).setButtonText('Proceed').setCta().onClick(() => { accepted = true; modal.close(); });
    modal.open(); cancel.buttonEl.focus();
  });
}

