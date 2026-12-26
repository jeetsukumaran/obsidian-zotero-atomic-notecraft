import { ButtonComponent, TextComponent } from 'obsidian';
import type { WorkbenchViewKind } from '../workbench/configuration';
import type { SearchEngine, SearchSyntax, SearchTarget } from '../workbench/reference-search';

interface SearchHelpOptions {
  kind: WorkbenchViewKind;
  syntax: SearchSyntax;
  target: SearchTarget;
  engine: SearchEngine;
  fields: string[];
  apply: (query: string, syntax?: SearchSyntax) => void;
}

/** Explain searches in terms of the rows in the current workbench. */
export function renderSearchHelp(container: HTMLElement, options: SearchHelpOptions): void {
  const annotations = options.kind === 'annotations';
  const tags = options.kind === 'tags';
  const comments = options.kind === 'comments', attachments = options.kind === 'attachments';
  const child = annotations || comments || attachments;
  container.addClass('zan-search-guide');
  container.createEl('p', { text: options.syntax === 'filters'
    ? tags ? 'Search tag names and metadata, or use fields such as references:>=3 and childNotes:>0. Counts use the current scope and virtual unions.'
      : annotations ? 'Start with a word to find it in a highlight, comment, or Zotero tag. Add a field name to search something specific.'
      : 'Start with a word to search item details and notes. Add a field name to search something specific.'
    : 'Enter words to find them together in your chosen search scope. Put a phrase in double quotes to keep its words together.' });
  if (options.syntax === 'text') container.createEl('p', { text: tags ? 'Search the displayed tag name, original names, library, color, group, and counts. All words must match the same tag row.' : options.target === 'custom'
    ? 'This search uses your custom search fields and enabled display columns.'
    : options.target === 'items' ? `This search looks in the current ${comments ? 'child note' : 'attachment'}. All words must match the same item.`
    : options.target === 'annotations' ? 'This search looks in highlights and comments. All words must match the same annotation.'
    : `This search includes reference details${options.target === 'both' ? comments ? ' and child-note text' : attachments ? ' and attachment details' : ' and annotation text' : ''}. ${options.engine === 'zotero' ? 'Zotero must be open. Full-text searches use its attachment index.' : 'It uses the library data already loaded into this workbench.'}${child ? ' A matching reference includes its rows in this view.' : ''}` });
  const example = (parent: HTMLElement, description: string, query: string, syntax?: SearchSyntax): void => {
    const row = parent.createDiv({ cls: 'zan-search-example' });
    const text = row.createDiv(); text.createSpan({ text: description }); text.createEl('code', { text: query });
    new ButtonComponent(row).setButtonText('Try').setTooltip(`Search for ${query}`).onClick(() => options.apply(query, syntax));
  };
  if (options.syntax === 'text') {
    example(container, 'Find both words, anywhere in the chosen scope', 'island ecology');
    example(container, 'Find these words together as a phrase', '"natural selection"');
    container.createEl('p', { text: 'Choose Query filters before the search box to search specific fields or combine conditions.' });
  } else {
    example(container, tags ? 'Find a word in tag names or metadata' : annotations ? 'Find a word in a highlight, comment, or tag' : 'Find a word in item details, notes, or tags', 'ecology');
    example(container, 'Find tags containing a phrase', '"Concept >"');
    if (tags) {
      example(container, 'Find tags assigned to at least three References', 'references:>=3');
      example(container, 'Find tags used on Child notes and Attachments', 'childNotes:>0 attachments:>0');
      example(container, 'Find an original tag within a virtual union', 'names:"Topic/A"');
      example(container, 'Find colored tags in a library', '[color] library:"My library"');
    } else {
    example(container, annotations ? 'Find annotations from a particular author' : child ? 'Find rows belonging to a particular author' : 'Find an author', child ? 'reference:(author:Darwin)' : 'author:Darwin');
    example(container, annotations ? 'Find annotations on recent papers about ecology' : child ? 'Find rows from recent papers about ecology' : 'Find recent papers with ecology in the title', child ? 'reference:(title:ecology year:>=2020)' : 'title:ecology year:>=2020');
    if (comments) example(container, 'Find a child note with a particular tag', 'comment:(text:selection tag:definition)');
    else if (attachments) example(container, 'Find PDF attachments', 'attachment:(contentType:application/pdf)');
    else example(container, annotations ? 'Find a highlight with a particular comment' : 'Find items with a highlight and comment in the same annotation', 'annotation:(text:selection comment:definition)');
    if (comments || attachments) container.createEl('p', { text: `Queries on ${comments ? 'comment or note' : 'attachment'} fields stay bound to the displayed item, including inside reference:(...). Sibling items cannot satisfy those conditions.` });
    }
    const combine = container.createEl('details'); combine.createEl('summary', { text: 'Combine conditions' });
    example(combine, 'Find either word', 'ecology OR evolution');
    example(combine, 'Find ecology but exclude marine', 'ecology -marine');
    example(combine, 'Find an exact phrase', '"natural selection"');
    example(combine, tags ? 'Require a color' : 'Require a tag', tags ? '[color]' : '[tag]');
    combine.createEl('p', { text: 'Spaces mean both conditions must match. Parentheses keep conditions together. Capitalization and accents are ignored by default: cafe also finds Café.' });
    const fields = container.createEl('details'); fields.createEl('summary', { text: 'Find a searchable field' });
    fields.createEl('p', { text: 'Choose a name to put it in the search box, then enter the value to find. Names beginning with computed. are your custom search fields or display columns.' });
    const search = new TextComponent(fields).setPlaceholder('Find a field…'); search.inputEl.setAttribute('aria-label', 'Find a searchable field');
    const list = fields.createDiv({ cls: 'zan-search-field-list' });
    const render = (value = ''): void => {
      list.empty();
      const matches = options.fields.filter(field => field.toLowerCase().includes(value.toLowerCase()));
      for (const field of matches) new ButtonComponent(list).setButtonText(field).onClick(() => options.apply(`${field}:`));
      if (!matches.length) list.createEl('p', { text: 'No matching fields. Refresh the workbench if the library has changed.' });
    };
    search.onChange(render); render();
    const advanced = container.createEl('details'); advanced.createEl('summary', { text: 'More query options' });
    example(advanced, 'Match the original capitalization', 'match-case:DNA');
    example(advanced, 'Match a regular expression', tags ? 'name:/ecolog/i' : annotations || comments ? 'text:/ecolog/i' : 'title:/ecolog/i');
    if (!tags) {
    example(advanced, 'Search cached attachment text', 'content:"natural selection"');
    advanced.createEl('p', { text: 'Attachment text must already be available in Zotero. Missing text is reported; searching does not download or index files.' });
    }
  }
  container.createEl('p', { cls: 'zan-search-shortcuts', text: 'Search updates as you type. Enter applies immediately; Escape clears. In Query filters, Tab completes a field name.' + (tags ? '' : ' Search settings contains spelling options and additional filter rules.') });
}
