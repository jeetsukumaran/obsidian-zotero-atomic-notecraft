import { AbstractInputSuggest, ButtonComponent, Modal, Setting, TFolder, type App } from 'obsidian';
import { resolveVaultFolder, resolveVaultPath } from '../paths';
import { errorMessage } from '../types';

/** Choose a literal vault path; cancellation leaves files unchanged. */
export function chooseVaultNoteLocation(app: App, folder: string, filename: string, maxFilenameLength: number | null, title = 'Save note'): Promise<string | undefined> {
  return new Promise(resolve => {
    let selected: string | undefined;
    let suggestions: AbstractInputSuggest<string>;
    const modal = new class extends Modal {
      override onClose(): void { suggestions.close(); resolve(selected); }
    }(app);
    modal.modalEl.addClass('zan-modal');
    modal.titleEl.setText(title);
    modal.contentEl.createEl('p', { text: 'Choose a location inside this vault.' });
    let update: () => void = () => {};
    new Setting(modal.contentEl).setName('Folder').setDesc('Use / for the vault root. You can enter a new folder.').addText(input => {
      input.setValue(folder || '/').onChange(value => { folder = value; update(); });
      input.inputEl.setAttribute('aria-label', 'Folder');
      suggestions = new class extends AbstractInputSuggest<string> {
        protected override getSuggestions(query: string): string[] {
          return app.vault.getAllLoadedFiles().filter((file): file is TFolder => file instanceof TFolder)
            .map(file => file.path).filter(path => path.toLowerCase().includes(query.toLowerCase())).sort().slice(0, 30);
        }
        override renderSuggestion(value: string, element: HTMLElement): void { element.setText(value); }
      }(app, input.inputEl).onSelect(value => { input.setValue(value); folder = value; suggestions.close(); update(); });
    });
    new Setting(modal.contentEl).setName('Filename').addText(input => {
      input.setValue(filename).onChange(value => { filename = value; update(); });
      input.inputEl.setAttribute('aria-label', 'Filename');
    });
    const status = modal.contentEl.createDiv({ cls: 'zan-operation-status', attr: { role: 'status' } });
    const destination = (): string => {
      if (!filename.trim() || /[/\\]/.test(filename)) throw new Error('Enter a filename without directory separators.');
      const path = resolveVaultPath(filename, resolveVaultFolder(folder), 'md', maxFilenameLength);
      if (app.vault.getAbstractFileByPath(path)) throw new Error(`Destination already exists: ${path}. Choose another filename.`);
      return path;
    };
    const buttons = modal.contentEl.createDiv({ cls: 'zan-dialog-actions' });
    new ButtonComponent(buttons).setButtonText('Cancel').onClick(() => modal.close());
    const save = new ButtonComponent(buttons).setButtonText('Save').setCta().onClick(() => {
      try { selected = destination(); modal.close(); }
      catch (error) { status.setText(errorMessage(error)); }
    });
    update = () => {
      try { status.setText(destination()); save.setDisabled(false); }
      catch (error) { status.setText(errorMessage(error)); save.setDisabled(true); }
    };
    update(); modal.open();
  });
}
