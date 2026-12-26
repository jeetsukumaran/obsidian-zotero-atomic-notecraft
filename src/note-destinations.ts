import { resolveVaultFolder, resolveVaultPath } from './paths';
import type { Templates } from './templates';
import { stringValue, type CommentContext, type AnnotationContext, type NoteLinkContext, type ReferenceContext, type Settings } from './types';
import { parseReferenceDate } from './reference-date';

type Renderer = Pick<Templates, 'renderText' | 'renderTextTemplate'>;
type ReadField = (name: string) => Promise<string>;

/** Resolve actual template dependencies, including file templates, without retaining promises in contexts. */
function derivedFields(definitions: Record<string, (read: ReadField) => Promise<string>>) {
  const values = new Map<string, string>();
  const read = async (name: string, chain: string[]): Promise<string> => {
    if (chain.includes(name)) throw new Error(`Circular note-template dependency: ${[...chain, name].join(' → ')}`);
    const cached = values.get(name);
    if (cached !== undefined) return cached;
    const definition = definitions[name];
    if (!definition) throw new Error(`Unknown note-template field: ${name}`);
    const value = await definition(next => read(next, [...chain, name]));
    values.set(name, value);
    return value;
  };
  return { read: (name: string) => read(name, []), values };
}

/** Isolate reference metadata from the annotation that supplied the context. */
export function referenceContext(context: NoteLinkContext): ReferenceContext | undefined {
  if (!context.raw.reference || !context.zt.referenceKey) return undefined;
  const { library, libraryType, libraryID, libraryIdentity, referenceKey, referenceURI, referenceID, localLibraryID } = context.zt;
  // Dialog captures use structuredClone, which drops date methods and Temporal internals.
  const date = context.reference.date;
  const reference = date && !Object.hasOwn(date, 'toString')
    ? { ...context.reference, date: parseReferenceDate(date.raw, stringValue(context.raw.reference.meta?.parsedDate)) } : context.reference;
  return {
    reference, collections: context.collections,
    zt: { library, libraryType, libraryID, libraryIdentity, referenceKey, referenceURI, referenceID, localLibraryID },
    raw: { reference: context.raw.reference },
  };
}

function bibliographicNoteResolution(renderer: Renderer, settings: Settings, input: NoteLinkContext, baseOverride?: string) {
  const context = referenceContext(input);
  if (!context) throw new Error('A bibliographic-note destination requires a parent reference.');
  // LiquidJS awaits own-property functions (Context.readProperty/_getFromScope).
  // Keep them inside destination rendering; exported contexts contain only resolved values.
  const scope = (read: ReadField) => ({ ...context, bibliographicNotesBase: () => read('bibliographicNotesBase'), bibliographicNote: {
    title: () => read('bibliographicNote.title'), vaultNotePath: () => read('bibliographicNote.vaultNotePath'),
  } });
  const { read, values } = derivedFields({
    'bibliographicNote.title': read => renderer.renderTextTemplate('bibliographicNoteTitle', settings, scope(read)),
    bibliographicNotesBase: async read => resolveVaultFolder(await renderer.renderText(baseOverride?.trim() || settings.bibliographicNotesBase, scope(read))),
    'bibliographicNote.vaultNotePath': async read => resolveVaultPath(
      await renderer.renderTextTemplate('bibliographicNoteFilename', settings, scope(read)),
      await read('bibliographicNotesBase'), 'md', settings.maxFilenameLength),
  });
  return {
    scope: () => scope(read),
    context: (): ReferenceContext => ({ ...context, bibliographicNotesBase: values.get('bibliographicNotesBase'), bibliographicNote: {
      title: values.get('bibliographicNote.title'), vaultNotePath: values.get('bibliographicNote.vaultNotePath') } }),
    destination: async () => {
      const title = await read('bibliographicNote.title');
      const base = await read('bibliographicNotesBase');
      const path = await read('bibliographicNote.vaultNotePath');
      return { path, title, context: { ...context, bibliographicNotesBase: base, bibliographicNote: { title, vaultNotePath: path } } };
    },
  };
}

function annotationResolution(renderer: Renderer, settings: Settings, context: AnnotationContext, baseOverride?: string) {
  const bibliographicNote = context.raw.reference && context.zt.referenceKey ? bibliographicNoteResolution(renderer, settings, context) : undefined;
  const scope = (read: ReadField) => ({ ...context, annotationsBase: () => read('annotationsBase'),
    ...(bibliographicNote ? { reference: bibliographicNote.scope().reference, bibliographicNote: bibliographicNote.scope().bibliographicNote, bibliographicNotesBase: bibliographicNote.scope().bibliographicNotesBase } : {}),
    annotation: { ...context.annotation, heading: () => read('annotation.heading'), vaultNotePath: () => read('annotation.vaultNotePath') },
    zt: { ...context.zt, blockID: () => read('zt.blockID') },
  });
  const { read, values } = derivedFields({
    'zt.blockID': async read => {
      const blockID = (await renderer.renderText(settings.blockIDTemplate, scope(read))).trim();
      if (!/^[A-Za-z0-9-]+$/.test(blockID)) throw new Error('Block ID template must produce a nonempty identifier containing only letters A–Z/a–z, digits, and hyphens (without ^).');
      return blockID;
    },
    'annotation.heading': read => renderer.renderTextTemplate('heading', settings, scope(read)),
    annotationsBase: async read => resolveVaultFolder(await renderer.renderText(baseOverride?.trim() || settings.annotationsBase, scope(read))),
    'annotation.vaultNotePath': async read => resolveVaultPath(
      await renderer.renderTextTemplate('filename', settings, scope(read)),
      await read('annotationsBase'), 'md', settings.maxFilenameLength),
  });
  const prepare = async (): Promise<AnnotationContext> => {
    const blockID = await read('zt.blockID');
    const heading = await read('annotation.heading');
    const resolved = bibliographicNote?.context();
    return { ...context, annotationsBase: values.get('annotationsBase'),
      ...(resolved ? { reference: resolved.reference, bibliographicNote: resolved.bibliographicNote, bibliographicNotesBase: resolved.bibliographicNotesBase } : {}),
      annotation: { ...context.annotation, heading, vaultNotePath: values.get('annotation.vaultNotePath') }, zt: { ...context.zt, blockID } };
  };
  return {
    scope: () => scope(read), prepare,
    destination: async () => {
      const path = await read('annotation.vaultNotePath');
      const base = await read('annotationsBase');
      const prepared = await prepare();
      return { path, title: prepared.annotation.heading, annotationsBase: base, context: prepared };
    },
  };
}

function commentResolution(renderer: Renderer, settings: Settings, input: CommentContext, baseOverride?: string) {
  const bibliographicNote = bibliographicNoteResolution(renderer, settings, input);
  const scope = (read: ReadField) => ({ ...input, ...bibliographicNote.scope(), zt: input.zt, raw: input.raw,
    commentsBase: () => read('commentsBase'),
    comment: { ...input.comment, title: () => read('comment.title'), vaultNotePath: () => read('comment.vaultNotePath') } });
  const { read } = derivedFields({
    'comment.title': read => renderer.renderTextTemplate('commentTitle', settings, scope(read)),
    commentsBase: async read => resolveVaultFolder(await renderer.renderText(baseOverride?.trim() || settings.commentsBase, scope(read))),
    'comment.vaultNotePath': async read => resolveVaultPath(await renderer.renderTextTemplate('commentFilename', settings, scope(read)),
      await read('commentsBase'), 'md', settings.maxFilenameLength),
  });
  return { scope: () => scope(read), destination: async () => {
    const title = await read('comment.title'), path = await read('comment.vaultNotePath'), commentsBase = await read('commentsBase');
    const bibliography = await bibliographicNote.destination();
    return { path, title, context: { ...input, ...bibliography.context, commentsBase,
      zt: input.zt, raw: input.raw, comment: { ...input.comment, title, vaultNotePath: path } } };
  } };
}

export function commentDestination(renderer: Renderer, settings: Settings, context: CommentContext, baseOverride?: string) {
  return commentResolution(renderer, settings, context, baseOverride).destination();
}

export function bibliographicNoteDestination(renderer: Renderer, settings: Settings, input: NoteLinkContext, baseOverride?: string) {
  return bibliographicNoteResolution(renderer, settings, input, baseOverride).destination();
}

export function annotationDestination(renderer: Renderer, settings: Settings, input: AnnotationContext, baseOverride?: string) {
  return annotationResolution(renderer, settings, input, baseOverride).destination();
}

export function prepareAnnotation(renderer: Renderer, settings: Settings, input: AnnotationContext) {
  return annotationResolution(renderer, settings, input).prepare();
}

/** Add lazy values only for rendering. Keep actual operation destinations, including overrides. */
export function noteTemplateScope(renderer: Renderer, settings: Settings, input: NoteLinkContext): object {
  if ('comment' in input) {
    if (input.comment.vaultNotePath !== undefined) return input;
    return commentResolution(renderer, settings, input).scope();
  }
  if ('annotation' in input) {
    const scope = annotationResolution(renderer, settings, input).scope();
    if (input.annotation.vaultNotePath !== undefined) {
      Object.assign(scope, { annotation: input.annotation, annotationsBase: input.annotationsBase, zt: input.zt });
    }
    // Aggregate exports supply their own asset base without changing atomic-note destinations.
    if (input.annotationsBase !== undefined) Object.assign(scope, { annotationsBase: input.annotationsBase });
    if (input.bibliographicNote?.vaultNotePath !== undefined) {
      Object.assign(scope, { bibliographicNote: { ...input.bibliographicNote, title: input.bibliographicNote.title ?? scope.bibliographicNote?.title }, bibliographicNotesBase: input.bibliographicNotesBase });
    }
    if (input.bibliographicNotesBase !== undefined) Object.assign(scope, { bibliographicNotesBase: input.bibliographicNotesBase });
    return scope;
  }
  if (input.bibliographicNote?.vaultNotePath !== undefined) return input;
  const scope = bibliographicNoteResolution(renderer, settings, input).scope();
  return { ...input, reference: scope.reference, bibliographicNote: scope.bibliographicNote, bibliographicNotesBase: scope.bibliographicNotesBase };
}
