import { ButtonComponent, Modal, type App } from 'obsidian';
import type { WriteProgress } from '../workbench/write-client';

/** Progress for an already requested operation that does not need a separate review. */
export function writeProgress<T>(app: App, title: string, run: (signal: AbortSignal, progress: WriteProgress) => Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const controller = new AbortController();
    const modal = new class extends Modal {
      override onOpen(): void {
        this.modalEl.addClass('zan-modal'); this.titleEl.setText(title);
        const status = this.contentEl.createDiv({ cls: 'zan-operation-status', attr: { role: 'status', 'aria-live': 'polite' } });
        const stop = new ButtonComponent(this.contentEl.createDiv({ cls: 'zan-dialog-actions' })).setButtonText('Stop').onClick(() => {
          controller.abort(); stop.setDisabled(true); status.setText('Stopping after the current request…');
        });
        void run(controller.signal, message => status.setText(message)).then(resolve, reject).finally(() => this.close());
      }
      override onClose(): void { controller.abort(); }
    }(app);
    modal.open();
  });
}
