import { type SettingDefinitionItem, type SettingDefinitionPage, type SettingGroupItem } from 'obsidian';
import { ANNOTATION_COLORS } from '../../annotation-colors';
import { COLOR_PREDICATES, compileFilterRule, FILTER_TARGETS, FILTER_MODES, TEXT_PREDICATES } from '../../filters';
import type { FilterTarget, FilterMode, FilterRule } from '../../types';
import { editableList, run, type SettingsContext } from './context';
import { SettingsEditor, selectField, textField } from './editor';

const FIELDS: Record<FilterTarget, Record<string, string>> = {
  references: { title: 'Title', itemType: 'Item type', 'tags.tag': 'Tag name', 'creators.lastName': 'Creator surname',
    date: 'Date', publicationTitle: 'Publication title', abstractNote: 'Abstract', extra: 'Extra', note: 'Note text', key: 'Item key', 'library.name': 'Library name' },
  comments: { note: 'Note text', 'tags.tag': 'Tag name', key: 'Item key', parentItem: 'Parent item key', dateAdded: 'Date added', dateModified: 'Date modified' },
  annotations: { annotationColor: 'Annotation color', annotationText: 'Highlighted text', annotationComment: 'Comment text',
    annotationType: 'Annotation type', annotationPageLabel: 'Page label', 'tags.tag': 'Tag name', key: 'Item key' },
  tags: { tag: 'Tag name', type: 'Tag type (0 manual, 1 automatic)' },
};

export function globalFiltersPage(ctx: SettingsContext): SettingDefinitionPage {
  const save = async (change: (settings: typeof ctx.owner.settings.globalFilters) => void): Promise<void> => {
    const settings = structuredClone(ctx.owner.settings.globalFilters); change(settings);
    await ctx.owner.setGlobalFilters(settings); ctx.update();
  };
  const items: SettingDefinitionItem[] = [{ name: 'Apply global filters', desc: 'Keep any inclusion match, then remove any exclusion match. Empty inclusion sets allow everything. Reference filters also remove descendants; tag filters remove tags only.', render: setting => {
    setting.addToggle(input => {
      input.toggleEl.setAttribute('aria-label', 'Apply global filters');
      input.setValue(ctx.owner.settings.globalFilters.enabled).onChange(enabled => run(ctx, () => save(settings => { settings.enabled = enabled; })));
    });
  } }];
  for (const kind of Object.keys(FILTER_TARGETS) as FilterTarget[]) {
    const sections: SettingGroupItem[] = [];
    for (const mode of Object.keys(FILTER_MODES) as FilterMode[]) {
      const rules = editableList(ctx, {
        heading: FILTER_MODES[mode], reorder: false, cls: '', noun: 'filter',
        read: () => ctx.owner.settings.globalFilters[kind][mode].rules,
        write: rules => save(settings => { settings[kind][mode].rules = rules; }),
        create: (): FilterRule => ({ field: kind === 'tags' ? 'tag' : kind === 'comments' ? 'note' : kind === 'annotations' ? 'annotationText' : 'title', predicate: 'contains', value: '' }),
        name: rule => `${FIELDS[kind][rule.field] ?? rule.field} · ${({ ...TEXT_PREDICATES, ...COLOR_PREDICATES })[rule.predicate]}`,
        describe: rule => Array.isArray(rule.value) ? rule.value.map(color => ANNOTATION_COLORS[color] ?? color).join(', ')
          : rule.value || '(empty)',
        edit: (rule, persist) => new SettingsEditor(ctx.owner.app, `${FILTER_TARGETS[kind]} ${mode === 'inclusions' ? 'inclusion' : 'exclusion'} filter`, rule, {
          save: persist, validate: draft => { compileFilterRule(draft, kind); },
          render: (container, draft, validate) => {
            let custom = !Object.hasOwn(FIELDS[kind], draft.field);
            const fieldDetails = container.createDiv(), controls = container.createDiv();
            const renderValue = (): void => {
              controls.empty();
              const color = draft.field === 'annotationColor';
              selectField(controls, 'Predicate', draft.predicate, color ? COLOR_PREDICATES : TEXT_PREDICATES, value => {
                draft.predicate = value as FilterRule['predicate']; renderValue(); validate();
              });
              if (color) {
                const choices = controls.createEl('fieldset', { cls: 'zan-filter-colors' });
                choices.createEl('legend', { text: 'Annotation colors' });
                for (const [value, name] of Object.entries(ANNOTATION_COLORS)) {
                  const label = choices.createEl('label');
                  const input = label.createEl('input', { type: 'checkbox', attr: { 'aria-label': name } });
                  input.checked = Array.isArray(draft.value) && draft.value.includes(value);
                  const swatch = label.createSpan({ cls: 'zan-color-swatch' }); swatch.style.backgroundColor = value;
                  label.createSpan({ text: `${name} (${value})` });
                  input.addEventListener('change', () => {
                    const selected = Array.isArray(draft.value) ? draft.value : [];
                    draft.value = input.checked ? [...selected, value] : selected.filter(color => color !== value); validate();
                  });
                }
              } else if (!['is-empty', 'is-not-empty'].includes(draft.predicate)) {
                textField(controls, 'Value', typeof draft.value === 'string' ? draft.value : '', value => { draft.value = value; validate(); },
                  'Case-sensitive text or /regex/flags, such as /^private\\//i. Equals matches the entire value; Starts with and Ends with anchor the match.');
              }
            };
            const changeField = (value: string): void => {
              draft.field = value;
              if (value === 'annotationColor') { draft.predicate = 'is-any-of'; draft.value = []; }
              else if (Array.isArray(draft.value)) { draft.predicate = 'contains'; draft.value = ''; }
              renderValue(); validate();
            };
            const field = selectField(container, 'Field', custom ? '__custom' : draft.field,
              { ...FIELDS[kind], ...(kind !== 'tags' ? { __custom: 'Other Zotero field…' } : {}) }, value => {
                custom = value === '__custom'; fieldDetails.empty();
                if (custom) {
                  changeField('');
                  textField(fieldDetails, 'Field name', draft.field, changeField, 'A Zotero field or dotted path, such as DOI or creators.name.');
                } else changeField(value);
              });
            container.prepend(field.settingEl);
            if (custom) textField(fieldDetails, 'Field name', draft.field, changeField);
            renderValue();
          },
        }).open(),
      });
      for (const item of rules.items ?? []) {
        if ('render' in item && item.render) {
          const render = item.render;
          item.render = (setting, group) => { setting.settingEl.addClass(`zan-${mode}-rule`); return render(setting, group); };
        }
      }
      sections.push({ name: FILTER_MODES[mode], desc: ctx.owner.settings.globalFilters[kind][mode].rules.length ? undefined : 'No filters configured.', render: setting => {
        setting.settingEl.addClass('zan-filter-set-header', `zan-${mode}-header`);
        const label = setting.controlEl.createEl('label', { cls: 'zan-filter-enabled' });
        const input = label.createEl('input', { type: 'checkbox', attr: { 'aria-label': `${FILTER_TARGETS[kind]} ${FILTER_MODES[mode].toLowerCase()} enabled` } });
        input.checked = ctx.owner.settings.globalFilters[kind][mode].enabled;
        label.createSpan({ text: 'Enabled' });
        input.addEventListener('change', () => {
          const enabled = input.checked; input.disabled = true;
          run(ctx, () => save(settings => { settings[kind][mode].enabled = enabled; }));
        });
        setting.addExtraButton(button => button.setIcon('plus').setTooltip('Add filter').onClick(() => { rules.addItem!.action(button.extraSettingsEl); }));
      } }, ...(rules.items ?? []));
    }
    items.push({ type: 'group', heading: FILTER_TARGETS[kind], cls: `zan-global-filter-target zan-filters-${kind}`, items: sections });
  }
  return { type: 'page', name: 'Global filters', desc: 'Inclusion and exclusion filters for References, child notes, annotations, and tags.', items };
}
