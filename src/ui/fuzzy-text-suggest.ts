import { AbstractInputSuggest, prepareFuzzySearch, type App } from 'obsidian';

/** Native input completion with fuzzy matching against current values. */
export class FuzzyTextSuggest extends AbstractInputSuggest<string> {
  constructor(app: App, input: HTMLInputElement, private readonly values: () => string[]) {
    super(app, input);
    this.limit = 30;
  }

  protected override getSuggestions(query: string): string[] {
    const search = prepareFuzzySearch(query.trim());
    return this.values().flatMap(value => {
      const match = query.trim() ? search(value) : { score: 0 };
      return match ? [{ value, score: match.score }] : [];
    }).sort((a, b) => b.score - a.score || a.value.localeCompare(b.value)).map(result => result.value);
  }

  override renderSuggestion(value: string, element: HTMLElement): void { element.setText(value); }
}
