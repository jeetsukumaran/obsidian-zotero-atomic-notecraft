import { ButtonComponent, DropdownComponent, Menu, TextComponent } from 'obsidian';
import { SEARCH_SYNTAX, type SearchSyntax } from '../workbench/reference-search';
import { TARGET_LABELS, type ActionTarget, type FlagVisibility } from '../workbench/model';

export function iconButton(container: HTMLElement, icon: string, title: string, action: () => void): ButtonComponent {
  const button = new ButtonComponent(container).setIcon(icon).setTooltip(title).onClick(action);
  button.buttonEl.addClass('zan-search-icon'); button.buttonEl.setAttribute('aria-label', title);
  return button;
}

interface SearchControls {
  setText(text: string): void;
  setSyntax(syntax: SearchSyntax): void;
  focus(): void;
  group: HTMLElement;
  settingsButton: HTMLButtonElement;
}

/** Both rows span the workbench; action controls stay together on the right. */
export function workbenchToolbars(container: HTMLElement) {
  const search = container.createDiv({ cls: 'zan-workbench-toolbar zan-workbench-search-toolbar' });
  const actions = container.createDiv({ cls: 'zan-workbench-toolbar zan-workbench-action-toolbar' });
  const left = actions.createDiv({ cls: 'zan-workbench-toolbar-start' });
  const sidebars = left.createDiv({ cls: 'zan-workbench-panel-controls', attr: { role: 'group', 'aria-label': 'Workbench sidebars' } });
  const right = actions.createDiv({ cls: 'zan-workbench-toolbar-end' });
  return { search, left, right, sidebars };
}

/** Common flag operations, visibility toggles, expansion, targets, and actions. */
export function workbenchActionControls(left: HTMLElement, right: HTMLElement, options: {
  visibility: FlagVisibility;
  visibilityChanged(visibility: FlagVisibility): void;
  flagIDs(): string[];
  available(): boolean;
  flag(ids: string[], value: boolean | undefined): void;
  expansionState(): { available: boolean; expanded: boolean };
  expand(open: boolean): void;
  target: ActionTarget;
  targetChanged(target: ActionTarget): void;
  actions(event: MouseEvent): void;
  refresh(): void;
}) {
  new ButtonComponent(left).setButtonText('Flags…').onClick(event => {
    const ids = options.flagIDs(), menu = new Menu();
    for (const [title, value] of [['Flag all', true], ['Unflag all', false], ['Invert flags', undefined]] as const) {
      menu.addItem(item => item.setTitle(title).setDisabled(!options.available() || !ids.length).onClick(() => {
        if (options.available()) options.flag(ids, value);
      }));
    }
    menu.showAtMouseEvent(event);
  });
  const visibilityStates = {
    all: { icon: 'list-filter', label: 'All rows', next: 'flagged' },
    flagged: { icon: 'flag', label: 'Flagged only', next: 'unflagged' },
    unflagged: { icon: 'flag-off', label: 'Unflagged only', next: 'all' },
  } as const;
  let visibility = options.visibility;
  const visibilityButton = iconButton(left, visibilityStates[visibility].icon, 'Flag visibility', () => {
    setVisibility(visibilityStates[visibility].next); options.visibilityChanged(visibility);
  });
  visibilityButton.buttonEl.addClass('zan-flag-visibility');
  const setVisibility = (value: FlagVisibility): void => {
    visibility = value;
    const state = visibilityStates[value], tooltip = `Flag visibility: ${state.label}. Click to show ${visibilityStates[state.next].label.toLowerCase()}.`;
    visibilityButton.setIcon(state.icon).setTooltip(tooltip);
    visibilityButton.buttonEl.setAttribute('aria-label', tooltip);
    visibilityButton.buttonEl.setAttribute('aria-description', tooltip);
    visibilityButton.buttonEl.setAttribute('aria-pressed', String(value !== 'all'));
    visibilityButton.buttonEl.dataset.visibility = value;
  };
  setVisibility(visibility);
  const expansion = iconButton(left, 'unfold-vertical', 'Expand all', () => {
    const state = options.expansionState();
    if (!state.available) return;
    options.expand(!state.expanded); updateExpansion();
  });
  expansion.buttonEl.addClass('zan-expansion-toggle');
  const updateExpansion = (): void => {
    const state = options.expansionState(), title = state.expanded ? 'Collapse all' : 'Expand all';
    expansion.setIcon(state.expanded ? 'fold-vertical' : 'unfold-vertical').setTooltip(title).setDisabled(!state.available);
    expansion.buttonEl.setAttribute('aria-label', title);
    expansion.buttonEl.setAttribute('aria-expanded', String(state.expanded));
  };
  const target = right.createEl('label', { cls: 'zan-action-target', text: 'Apply to: ' });
  new DropdownComponent(target).addOptions(TARGET_LABELS).setValue(options.target).onChange(value => options.targetChanged(value as ActionTarget))
    .selectEl.setAttribute('aria-label', 'Action target');
  new ButtonComponent(right).setButtonText('Actions…').setCta().onClick(event => options.actions(event));
  const refresh = new ButtonComponent(right).setButtonText('Refresh').onClick(() => options.refresh());
  refresh.buttonEl.addClass('zan-workbench-refresh');
  return { refresh, updateExpansion, setVisibility };
}

/** All workbenches use the same search mode, keyboard shortcuts, and field completion. */
export function workbenchSearchControls(toolbar: HTMLElement, parent: HTMLElement, options: {
  text: string; syntax: SearchSyntax; placeholder: string;
  fields(): readonly string[];
  textChanged(text: string): void;
  syntaxChanged(syntax: SearchSyntax): void;
  schedule(): void;
  apply(): void;
  help(controls: SearchControls): void;
  afterMode?(container: HTMLElement): void;
  afterSettings?(container: HTMLElement): void;
  clearFilters(controls: SearchControls): void;
  settings(controls: SearchControls): void;
}): SearchControls {
  let text = options.text, syntax = options.syntax;
  const group = toolbar.createDiv({ cls: 'zan-workbench-search-group' });
  const completions = parent.createDiv({ cls: 'zan-search-completions', attr: { role: 'status' } }); completions.hidden = true;
  const mode = new DropdownComponent(group).addOptions(SEARCH_SYNTAX).setValue(syntax).onChange(value => { controls.setSyntax(value as SearchSyntax); options.schedule(); });
  mode.selectEl.setAttribute('aria-label', 'Search mode');
  options.afterMode?.(group);
  iconButton(group, 'circle-help', 'Search help', () => options.help(controls));
  const search = new TextComponent(group).setPlaceholder(options.placeholder).setValue(text).onChange(value => { controls.setText(value); options.schedule(); });
  search.inputEl.setAttribute('aria-label', 'Search Zotero'); search.inputEl.addClass('zan-workbench-search');
  const clearSearch = (): void => { controls.setText(''); options.apply(); controls.focus(); };
  iconButton(group, 'x', 'Clear search', clearSearch);
  iconButton(group, 'filter-x', 'Clear filters', () => options.clearFilters(controls));
  const settingsButton = iconButton(group, 'settings-2', 'Search settings', () => options.settings(controls)).buttonEl;
  options.afterSettings?.(group);
  const controls: SearchControls = {
    group, settingsButton, focus: () => search.inputEl.focus(),
    setText: value => { text = value; options.textChanged(value); search.setValue(value); completions.hidden = true; },
    setSyntax: value => { syntax = value; options.syntaxChanged(value); mode.setValue(value); completions.hidden = true; },
  };
  search.inputEl.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'Enter') { event.preventDefault(); options.apply(); }
    else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); clearSearch(); }
    else if (event.key === 'Tab' && syntax === 'filters') {
      const end = search.inputEl.selectionStart ?? text.length;
      const match = /(?:^|[\s(])([a-zA-Z][\w.-]*)$/.exec(text.slice(0, end));
      const found = match && options.fields().filter(field => field.toLowerCase().startsWith(match[1]!.toLowerCase()));
      const complete = (field: string): void => {
        search.inputEl.setRangeText(`${field}:`, end - match![1]!.length, end, 'end');
        controls.setText(search.inputEl.value); controls.focus(); options.schedule();
      };
      if (found?.length === 1) { event.preventDefault(); complete(found[0]!); }
      else if (found?.length) {
        event.preventDefault(); completions.empty(); completions.hidden = false;
        completions.createSpan({ text: 'Choose a field: ' });
        for (const field of found) new ButtonComponent(completions).setButtonText(field).onClick(() => complete(field));
      }
    }
  });
  return controls;
}
