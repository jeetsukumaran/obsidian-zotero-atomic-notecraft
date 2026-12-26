import type { App } from 'obsidian';
import { isObject, type LinkedNoteSettings } from './types';

export interface PreparedTypedNote {
  readonly path: string;
  create(): Promise<{ path: string }>;
}

/** Local adapter to TNW's versioned public API; no access to its internal services. */
export interface TypedNoteWorkflowsClient {
  getNoteTypes(): string[];
  getNoteTypePropertyName(): string;
  prepareNote(options: { noteType: string; title: string }): Promise<PreparedTypedNote>;
}

export interface TypedNoteIntegration {
  client(): TypedNoteWorkflowsClient | undefined;
  chooseUnmatched(tag: string, noteTypes: string[]): Promise<UnmatchedTagChoice | undefined>;
}

export interface UnmatchedTagChoice { noteType?: string; applyToAll: boolean; }

export class LinkedNoteCreationCancelled extends Error {
  constructor() { super('Linked note creation cancelled.'); }
}

export function typedNoteWorkflowsPlugin(app: App): unknown {
  return (app as App & { plugins?: { plugins?: Record<string, unknown> } }).plugins?.plugins?.['typed-note-workflows'];
}

export function typedNoteWorkflowsClient(app: App): TypedNoteWorkflowsClient | undefined {
  const plugin = typedNoteWorkflowsPlugin(app);
  if (!isObject(plugin) || !isObject(plugin.api) || plugin.api.version !== 1
    || typeof plugin.api.prepareNote !== 'function' || typeof plugin.api.getNoteTypes !== 'function'
    || typeof plugin.api.getNoteTypePropertyName !== 'function') return undefined;
  const api = plugin.api as unknown as TypedNoteWorkflowsClient;
  return {
    getNoteTypes: () => api.getNoteTypes(),
    getNoteTypePropertyName: () => api.getNoteTypePropertyName(),
    prepareNote: async options => {
      const prepared = await api.prepareNote(options);
      if (!prepared || typeof prepared.path !== 'string' || typeof prepared.create !== 'function') {
        throw new Error('Typed Note Workflows returned an invalid prepared note.');
      }
      const path = prepared.path;
      // Preserve TNW's exact path. Reject paths that cannot be represented as vault wikilinks.
      // eslint-disable-next-line no-control-regex -- Deliberately reject forbidden control characters in user-provided names and paths.
      if (!path.endsWith('.md') || /[\\:*?"<>|#^[\]\x00-\x1f\x7f]/.test(path)
        || path.split('/').some(part => !part || part.startsWith('.') || part.endsWith('.') || part.endsWith(' '))) {
        throw new Error(`Typed Note Workflows returned a destination that cannot be used as a vault note link: ${path}`);
      }
      return { path, create: async () => {
        const file = await prepared.create();
        if (!file || file.path !== path) throw new Error('Typed Note Workflows did not retain the prepared destination.');
        return file;
      } };
    },
  };
}

export function validateTypedNoteSettings(settings: LinkedNoteSettings, client?: TypedNoteWorkflowsClient): void {
  if (settings.creationMode === 'template' && (!settings.create || !settings.noteType)) return;
  if (!client) throw new Error('Enable a Typed Note Workflows build with integration API version 1, or choose the template protocol without a type.');
  if (settings.creationMode === 'typed-note-workflows' && settings.typeSource !== 'fixed') return;
  if (!settings.noteType || !client.getNoteTypes().includes(settings.noteType)) throw new Error('Choose an available linked note type.');
}
