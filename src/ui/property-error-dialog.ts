import { ButtonComponent, Modal, type App } from 'obsidian';
import type { PropertyErrorDecision } from '../property-processing';

/** Closing or pressing Escape stops the current operation. Skip all lasts for this operation only. */
export function propertyErrorDecision(app: App): PropertyErrorDecision {
  return message => new Promise(resolve => {
    class PropertyErrorDialog extends Modal {
      private decision: 'stop' | 'skip' = 'stop';
      override onOpen(): void {
        this.setTitle('Property processing error');
        this.contentEl.createEl('p', { text: message });
        this.contentEl.createEl('p', { text: 'Stop the current operation, or skip this and subsequent property errors and log them to the console. Notes already written are kept.' });
        const actions = this.contentEl.createDiv({ cls: 'zan-dialog-actions' });
        new ButtonComponent(actions).setButtonText('Stop all').onClick(() => this.close());
        new ButtonComponent(actions).setButtonText('Skip all errors').onClick(() => { this.decision = 'skip'; this.close(); });
      }
      override onClose(): void { this.contentEl.empty(); resolve(this.decision); }
    }
    new PropertyErrorDialog(app).open();
  });
}
