import { bibliographicNoteTargets } from '../bibliographic-notes';
import { libraryKey, type AnnotationContext, type CommentContext, type AttachmentContext, type NoteLinkContext } from '../types';
import type { WorkbenchKind } from './configuration';
import { contextID, projectItemContexts } from './items';
import type { WorkbenchSnapshot } from './session';

/** References define association; attachment selections narrow annotation membership to those attachments. */
export function associatedItems(targets: NoteLinkContext[], kind: WorkbenchKind, snapshot?: WorkbenchSnapshot) {
  const references = bibliographicNoteTargets(targets).references;
  const referenceIDs = new Set(references.map(contextID));
  const selected = new Set(targets.map(contextID));
  const children = snapshot ? projectItemContexts(snapshot.catalog, snapshot.settings) : { comments: [], attachments: [] };
  const belongs = (context: NoteLinkContext): boolean => referenceIDs.has(libraryKey(
    { type: context.zt.libraryType, id: context.zt.libraryID }, context.zt.referenceKey));
  return {
    references,
    comments: kind === 'comments' ? targets.filter((context): context is CommentContext => 'comment' in context)
      : children.comments.filter(belongs),
    attachments: kind === 'attachments' ? targets.filter((context): context is AttachmentContext => 'itemURI' in context.zt && 'attachment' in context)
      : children.attachments.filter(belongs),
    annotations: kind === 'annotations' ? targets.filter((context): context is AnnotationContext => 'annotation' in context)
      : snapshot?.catalog.annotations.filter(context => kind === 'attachments'
        ? selected.has(libraryKey(context.raw.attachment.library, context.zt.attachmentKey)) : belongs(context)) ?? [],
  };
}
