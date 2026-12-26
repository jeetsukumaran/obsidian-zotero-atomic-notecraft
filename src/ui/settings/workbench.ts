import type { SettingDefinition, SettingDefinitionGroup, SettingDefinitionItem, SettingDefinitionList, SettingDefinitionPage } from 'obsidian';
import { defaultSettings } from '../../defaults';
import type { ColumnContent, ColumnWidthPreference, WorkbenchColumn } from '../../types';
import { COLUMN_CONTENT, REFERENCE_COLUMN_CONTENT, COLUMN_WIDTH_PREFERENCES, DEFAULT_IMAGE_SIZE, displaysImages } from '../../workbench/columns';
import { editableList, preview, run, toggle, type SettingsContext } from './context';
import { SettingsEditor, selectField, textField, toggleField } from './editor';
import { REFERENCE_MODES, SEARCH_ENGINES, SEARCH_SYNTAX } from '../../workbench/reference-search';
import { workbenchTableConfiguration, workbenchSearchTargets, WORKBENCH_DEFINITIONS, WORKBENCH_PREFIXES, type WorkbenchTableKind, type WorkbenchViewKind } from '../../workbench/configuration';
import { workbenchSortOptions, WORKBENCH_SORT_DIRECTIONS } from '../../workbench/sorting';
import { columnRendersMarkdown } from '../../rich-content';
import { editTagExpression } from '../tag-expression-editor';
import { columnHeaderFields, validateColumnHeader } from './column-header';

function sidebarSettings(): SettingDefinition {
  return { name: 'Maximum default sidebar width', desc: 'All workbenches fit the sidebar to tag names up to this width in pixels (180–600). Manual resizing is remembered. Double-click the divider to resume automatic sizing. Refresh open workbenches after changing this setting.',
    control: { type: 'number', key: 'maximumDefaultSidebarWidth', min: 180, max: 600, step: 10,
      validate: value => Number.isInteger(value) && value >= 180 && value <= 600 ? undefined : 'Enter a whole number from 180 to 600.' } };
}

function sortSettings(ctx: SettingsContext, kind: WorkbenchTableKind): SettingDefinition[] {
  const prefix = WORKBENCH_PREFIXES[kind];
  return [
    { name: 'Default sort field', desc: `Applied when opening or refreshing a workbench. Dates use the item’s timestamps.`,
      control: { type: 'dropdown', key: `${prefix}DefaultSortField`, options: workbenchSortOptions(workbenchTableConfiguration(ctx.owner.settings, kind).columns) } },
    { name: 'Default sort direction', control: { type: 'dropdown', key: `${prefix}DefaultSortDirection`, options: WORKBENCH_SORT_DIRECTIONS } },
  ];
}

type WorkbenchFieldsKey = 'tagWorkbenchColumns' | `${typeof WORKBENCH_PREFIXES[WorkbenchTableKind]}${'Columns' | 'SearchFields'}`;

function fields(ctx: SettingsContext, key: WorkbenchFieldsKey): SettingDefinitionList {
  const annotations = key.startsWith('annotationWorkbench');
  const display = key.endsWith('Columns');
  const heading = display ? 'Display columns' : 'Additional hidden search fields';
  return editableList<WorkbenchColumn>(ctx, {
    heading, cls: display ? 'zan-settings-columns' : 'zan-settings-search-fields', noun: display ? 'column' : 'search field',
    read: () => ctx.owner.settings[key], write: entries => ctx.patch({ [key]: entries }),
    create: () => ({ name: '', template: '', ...(display ? { widthPreference: 'default' as const, wrap: false } : {}) }),
    name: field => field.name || '(unnamed)',
    describe: field => display ? `${COLUMN_CONTENT[field.content ?? 'text']} · ${COLUMN_WIDTH_PREFERENCES[field.widthPreference ?? 'default'].label}${field.wrap ? ' · Wrap text' : ''}` : preview(field.template),
    copy: field => {
      let name = `${field.name} copy`;
      for (let count = 2; ctx.owner.settings[key].some(other => other.name === name); count++) name = `${field.name} copy ${count}`;
      return { ...field, name };
    },
    edit: (value, save) => new SettingsEditor(ctx.owner.app, display ? 'Display column' : 'Hidden search field', value, {
      save,
      validate: draft => {
        if (!draft.name.trim()) throw new Error('Enter a field name.');
        if (display) validateColumnHeader(draft);
        if (display && displaysImages(draft.content) && (!Number.isInteger(draft.imageSize ?? DEFAULT_IMAGE_SIZE) || (draft.imageSize ?? DEFAULT_IMAGE_SIZE) < 24 || (draft.imageSize ?? DEFAULT_IMAGE_SIZE) > 512)) {
          throw new Error('Image size must be a whole number from 24 to 512.');
        }
      },
      render: (container, draft, validate) => {
        let updateHeader = (): void => {};
        textField(container, 'Name', draft.name, value => { draft.name = value; updateHeader(); validate(); });
        if (display) updateHeader = columnHeaderFields(ctx.owner.app, container, draft, validate);
        const kind = container.createDiv(), presentation = container.createDiv(), image = container.createDiv(), template = container.createDiv();
        let show = (): void => {};
        if (display) {
          selectField(kind, 'Content', draft.content ?? 'text', annotations ? COLUMN_CONTENT : REFERENCE_COLUMN_CONTENT, value => {
            draft.content = value as ColumnContent;
            if (displaysImages(draft.content)) draft.imageSize ??= DEFAULT_IMAGE_SIZE;
            show(); validate();
          });
          selectField(presentation, 'Width preference', draft.widthPreference ?? 'default',
            Object.fromEntries(Object.entries(COLUMN_WIDTH_PREFERENCES).map(([key, value]) => [key, value.label])), value => { draft.widthPreference = value as ColumnWidthPreference; });
          selectField(presentation, 'Text format', draft.textFormat ?? 'auto', { auto: 'Automatic', markdown: 'Markdown and math', plain: 'Literal text' }, value => {
            draft.textFormat = value as WorkbenchColumn['textFormat']; show();
          }).setDesc('Automatic renders annotation content, abstracts, and note fields. Select Markdown and math for other templates, or Literal text to show the source.');
          const wrap = toggleField(presentation, 'Wrap text', draft.wrap === true, value => { draft.wrap = value; }).setDesc('Applies to literal text. Markdown content always uses its formatted layout.');
          const size = textField(image, 'Image size', String(draft.imageSize ?? DEFAULT_IMAGE_SIZE), value => { draft.imageSize = value.trim() ? Number(value) : NaN; validate(); }, 'Maximum thumbnail width and height in pixels (24–512).');
          const input = size.controlEl.querySelector('input')!; input.type = 'number'; input.min = '24'; input.max = '512'; input.step = '1';
          show = () => {
            image.hidden = !displaysImages(draft.content);
            template.hidden = !['text', 'number', 'color', 'list', 'text-or-image'].includes(draft.content ?? 'text');
            wrap.setDisabled(draft.content === 'image' || draft.content === 'has-image' || columnRendersMarkdown(draft, ctx.owner.settings.renderMarkdown));
          };
        }
        textField(template, 'LiquidJS template', draft.template, value => { draft.template = value; show(); }, display
          ? 'Text: use .string or join to format lists. List: use a .list expression or one item per line. Text or image: use {{ annotation.combinedHighlightImageComment }} for highlight, image, and comment sections, with a Comment subtitle. Search uses the full text.'
          : 'Compose text with LiquidJS. Use .string or join for lists. Search uses the full rendered text.', 6);
        show();
      },
    }).open(),
  });
}

function sharedSettings(): SettingDefinitionGroup {
  return {
    type: 'group', heading: 'Shared workbench settings', items: [
      toggle('Render Markdown and math', 'renderMarkdown', 'Render highlight, comment, abstract, and note content in all workbenches, review dialogs, and HTML/PDF/slide exports. Turn off for literal text. Original data and generated Markdown notes are retained. Refresh open workbenches after changing this setting.'),
      sidebarSettings(),
      { name: 'Bulk opening warning threshold', desc: 'Applies across workbenches. Ask before opening more than this many notes or Zotero items; zero always asks.',
        control: { type: 'number', key: 'bulkOpenWarningThreshold', min: 0, step: 1,
          validate: value => Number.isSafeInteger(value) && value >= 0 ? undefined : 'Enter a whole number of zero or more.' } },
    ],
  };
}

function searchSettings(kind: WorkbenchTableKind): SettingDefinitionGroup {
  const prefix = WORKBENCH_PREFIXES[kind];
  return { type: 'group', heading: 'Search', items: [
    { name: 'Default search mode', desc: 'Defaults in this section apply to new tabs; existing tabs retain their search choices. Query filters supports field expressions, Boolean groups, dates, and related records.', control: { type: 'dropdown', key: `${prefix}SearchSyntax`, options: SEARCH_SYNTAX } },
    { name: 'Default search target', control: { type: 'dropdown', key: `${prefix}SearchTarget`, options: workbenchSearchTargets(kind) } },
    { name: 'Default reference fields', control: { type: 'dropdown', key: `${prefix}ReferenceMode`, options: REFERENCE_MODES } },
    { name: 'Default search engine', desc: 'Controls reference matching. Running Zotero requires Zotero to be open. Everything requires this engine. Snapshot searches do not include indexed attachment text.', control: { type: 'dropdown', key: `${prefix}SearchEngine`, options: SEARCH_ENGINES } },
    toggle('Include displayed columns in custom search', `${prefix}SearchColumns`, 'Used only with the Custom fields target. Other search targets are independent of display columns.'),
    toggle('Include Liquid reference variables in custom search', `${prefix}SearchReference`, 'Used only with the Custom fields target, including compiled fields and retained tags.'),
  ] };
}

function openingSetting(kind: WorkbenchTableKind): SettingDefinition {
  const desc = 'Create missing notes when opening them; existing notes are opened without regeneration.';
  switch (kind) {
    case 'references': return toggle('Automatically create missing bibliographic notes', 'autoCreateBibliographicNote', desc);
    case 'comments': return toggle('Automatically create missing Comment notes', 'autoCreateCommentNote', desc);
    case 'annotations': return toggle('Automatically create missing annotation notes', 'autoCreateAnnotationNote', desc);
    case 'attachments': return toggle('Also rename file when editing title', 'attachmentRenameFile', 'Initial choice for the title dialog; your last-used choice is remembered. URL attachments have no file to rename.');
  }
}

function tableOrganizationSettings(ctx: SettingsContext, kind: WorkbenchViewKind): SettingDefinitionGroup {
  const items: SettingDefinition[] = kind === 'tags'
    ? (['tagWorkbenchGrouping', 'tagWorkbenchConflation'] as const).map(key => ({
        name: key === 'tagWorkbenchGrouping' ? 'Default grouping' : 'Default conflation',
        desc: 'Use a regular expression or LiquidJS template. Defaults apply to new tabs; each tab can override them.',
        render: setting => { setting.addButton(button => button.setButtonText('Edit').onClick(() => {
          editTagExpression(ctx.owner.app, key === 'tagWorkbenchGrouping' ? 'Group' : 'Conflate', ctx.owner.settings[key], async expression => { await ctx.patch({ [key]: expression }); });
        })); },
      }))
    : sortSettings(ctx, kind);
  if (kind !== 'tags' && kind !== 'references') items.unshift({
    name: 'Default grouping', desc: 'New tabs use this grouping; existing tabs retain their own.',
    control: { type: 'dropdown', key: `${WORKBENCH_PREFIXES[kind]}DefaultGroup`, options: { none: 'None', reference: 'By reference' } },
  });
  if (kind === 'tags') items.push({ name: 'Membership and counts', desc: 'Counts use direct assignments in the current scope. A standalone attachment can appear in both References and Attachments. Rename and delete affect all records in each selected tag’s library, including trash.' });
  return { type: 'group', heading: 'Table organization', items };
}

function restoreSettings(ctx: SettingsContext, keys: WorkbenchFieldsKey[]): SettingDefinitionGroup {
  return { type: 'group', heading: 'Restore defaults', items: keys.map(key => ({
    name: key.endsWith('Columns') ? 'Restore display columns' : 'Restore additional hidden search fields',
    desc: 'Replace only this list with its defaults, then refresh open workbenches to apply the change.',
    render: setting => { setting.addButton(button => button.setButtonText('Restore').onClick(() => run(ctx, async () => {
      await ctx.patch({ [key]: defaultSettings()[key] }); ctx.update();
    }))); },
  })) };
}

/** Keep section order and shared controls consistent across all five workbench pages. */
export function workbenchPage(ctx: SettingsContext, kind: WorkbenchViewKind): SettingDefinitionPage {
  const columns = kind === 'tags' ? 'tagWorkbenchColumns' : `${WORKBENCH_PREFIXES[kind]}Columns` as const;
  const lists: WorkbenchFieldsKey[] = [columns];
  const items: SettingDefinitionItem[] = [fields(ctx, columns), tableOrganizationSettings(ctx, kind)];
  if (kind !== 'tags') {
    const hidden = `${WORKBENCH_PREFIXES[kind]}SearchFields` as const;
    lists.push(hidden);
    items.push(searchSettings(kind), fields(ctx, hidden), {
      type: 'group', heading: 'Opening and editing', items: [openingSetting(kind)],
    });
  }
  items.push(sharedSettings(), restoreSettings(ctx, lists));
  return {
    type: 'page', name: `${WORKBENCH_DEFINITIONS[kind].title} workbench`,
    desc: kind === 'tags' ? 'Configure columns, grouping, and shared workbench settings.' : 'Configure columns, table organization, search, and opening behavior.',
    items,
  };
}
