import { SearchEngine } from './search-engine';
import { searchAll } from './search-all';
import { needsQueryValue } from './query';
import type { QueryContent } from '../types';
import { usesField } from '../../packages/query-filters/src';
import { workbenchExpression } from './query-filters';
import type { WorkbenchRow } from './model';
import type { QueryResult, WorkbenchQuery } from './query';
import type { ReferenceMode, SearchReference } from './reference-search';

export interface SearchResources { engine: SearchEngine; annotated: ReadonlySet<string>; fields?: string[]; content: () => Promise<QueryContent[] | undefined>; }

/** A disposable worker contains expensive regexes; failed searches never leave actionable stale matches. */
export class WorkbenchSearch {
  private readonly engine: SearchEngine;
  private readonly release: () => void;
  private controller?: AbortController;
  private sequence = 0;
  constructor(private readonly rows: WorkbenchRow[], private readonly references: SearchReference[],
    private readonly nativeSearch: (text: string, mode: ReferenceMode, library?: string) => Promise<string[]>, private readonly shared?: SearchResources) {
    this.engine = shared?.engine ?? new SearchEngine(references);
    this.release = this.engine.retain();
  }

  async run(query: WorkbenchQuery): Promise<QueryResult> {
    const id = ++this.sequence;
    this.controller?.abort(); this.controller = new AbortController();
    const signal = this.controller.signal;
    if (!query.text.trim() && !query.rules.some(rule => !needsQueryValue(rule.mode) || rule.value !== '')) return searchAll(this.rows, this.references, query, this.shared?.annotated);
    if (query.syntax !== 'filters' && query.text.trim() && query.engine === 'zotero' && (!query.target || ['references', 'both'].includes(query.target))) {
      const collectionLibraries = new Set(query.collections?.map(id => id.slice(0, id.indexOf(':') + 1)));
      const libraries = query.libraries ?? (collectionLibraries.size === 1 ? [...collectionLibraries] : [undefined]);
      const referenceIDs = (await Promise.all(libraries.map(library => this.nativeSearch(query.text, query.referenceMode ?? 'titleCreatorYear', library)))).flat();
      query = { ...query, referenceIDs };
    }
    if (id !== this.sequence) throw new Error('Search superseded.');
    let content: QueryContent[] | undefined;
    if (query.syntax === 'filters' && this.shared) {
      const ast = workbenchExpression(query);
      if (['content', 'indexed', 'indexstate'].some(field => usesField(ast, field))) {
        const loading = this.shared.content();
        let timer: number | undefined;
        try { content = await Promise.race([loading, new Promise<never>((_, reject) => { timer = window.setTimeout(() => reject(new Error('Full-text loading exceeded 30 seconds. Refresh and try again.')), 30_000); })]); }
        finally { window.clearTimeout(timer); }
        if (id !== this.sequence) throw new Error('Search superseded.');
      }
    }
    return this.engine.run(this.rows, query, signal, content, this.shared?.fields);
  }
  dispose(): void { this.sequence++; this.controller?.abort(); this.release(); }
}
