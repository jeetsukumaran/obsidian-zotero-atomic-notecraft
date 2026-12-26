import { ButtonComponent, Modal, Setting, type App } from 'obsidian';
import { typedNoteWorkflowsClient, type TypedNoteIntegration, type UnmatchedTagChoice } from '../typed-note-workflows';

export function typedNoteIntegration(app: App): TypedNoteIntegration {
  return {
    client: () => typedNoteWorkflowsClient(app),
    chooseUnmatched: (tag, noteTypes) => new Promise(resolve => {
      let noteType = noteTypes[0] ?? '', action = 'skip', applyToAll = false;
      let selected: UnmatchedTagChoice | undefined;
      const modal = new class extends Modal {
        override onClose(): void { this.contentEl.empty(); resolve(selected); }
      }(app);
      modal.modalEl.addClass('zan-unmatched-tag-dialog');
      modal.setTitle('Unmatched tag');
      modal.contentEl.createEl('p', { text: `No tag-to-type rule matches “${tag}”.` });
      const typeSetting = new Setting(modal.contentEl).setName('Assign type').addDropdown(input => {
        input.selectEl.setAttribute('aria-label', 'Unmatched tag type');
        input.addOptions(Object.fromEntries(noteTypes.map(type => [type, type]))).setValue(noteType).onChange(value => { noteType = value; });
      });
      typeSetting.settingEl.hidden = true;
      const actionSetting = new Setting(modal.contentEl).setName('Action').addDropdown(input => {
        input.selectEl.setAttribute('aria-label', 'Unmatched tag action');
        input.addOptions({ skip: 'Skip', assign: 'Assign type' }).onChange(value => {
          action = value; typeSetting.settingEl.hidden = action !== 'assign';
          confirm.setDisabled(action === 'assign' && !noteType);
        });
      });
      typeSetting.settingEl.before(actionSetting.settingEl);
      new Setting(modal.contentEl).setName('Apply to all unmatched').setDesc('Use this choice for remaining unmatched tags in this export. Matching rules still take precedence.').addToggle(input => {
        input.toggleEl.setAttribute('aria-label', 'Apply to all unmatched');
        input.setValue(false).onChange(value => { applyToAll = value; });
      });
      const buttons = modal.contentEl.createDiv({ cls: 'zan-dialog-actions' });
      new ButtonComponent(buttons).setButtonText('Cancel export').onClick(() => modal.close());
      const confirm = new ButtonComponent(buttons).setButtonText('Continue').setCta().onClick(() => {
        selected = { noteType: action === 'assign' ? noteType : undefined, applyToAll }; modal.close();
      });
      modal.open();
    }),
  };
}
