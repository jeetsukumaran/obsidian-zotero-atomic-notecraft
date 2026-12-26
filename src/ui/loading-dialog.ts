import { ButtonComponent, Modal, type App } from 'obsidian';
import { errorMessage } from '../types';

/** A cancellable read. Closing it cannot open a late editor or leave an indefinite notice. */
export function loadWithProgress<T>(app: App, title: string,
  load: (signal: AbortSignal, progress: (message: string) => void) => Promise<T>): Promise<T | undefined> {
  return new Promise(resolve => {
    const controller = new AbortController(), modal = new Modal(app);
    let closed = false;
    modal.setTitle(title);
    const status = modal.contentEl.createEl('p', { text: 'Loading…', attr: { role: 'status', 'aria-live': 'polite' } });
    const actions = modal.contentEl.createDiv({ cls: 'zan-dialog-actions' });
    const cancel = new ButtonComponent(actions).setButtonText('Cancel').onClick(() => modal.close());
    modal.onClose = () => { closed = true; controller.abort(); };
    modal.open();
    void load(controller.signal, message => { if (!closed) status.setText(message); }).then(value => {
      const result = closed ? undefined : value;
      modal.close(); resolve(result);
    }).catch(error => {
      if (closed) { resolve(undefined); return; }
      status.setText(errorMessage(error)); cancel.setButtonText('Close');
      modal.onClose = () => { closed = true; controller.abort(); resolve(undefined); };
    });
  });
}
