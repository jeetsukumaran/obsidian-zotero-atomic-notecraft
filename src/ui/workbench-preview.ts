import { scalarText } from '../scalar-text';
import { ButtonComponent } from 'obsidian';
import type AtomicNotecraftPlugin from '../main';
import { bibliographicNoteTargets } from '../bibliographic-notes';
import { CommentExporter } from '../comment-exporter';
import { ObsidianStore } from '../obsidian-store';
import { libraryKey, stringValue, type NoteLinkContext } from '../types';
import { attachmentAvailability } from '../workbench/attachments';
import { contextID } from '../workbench/items';
import type { WorkbenchRow } from '../workbench/model';
import type { WorkbenchSnapshot } from '../workbench/session';
import type { TagRow } from '../workbench/tags';
import { RECORD_WORKBENCH_DEFINITIONS, type WorkbenchKind } from '../workbench/configuration';
import type { AnnotationImages } from './annotation-images';
import { colorSwatch } from './workbench-columns';
import { renderTagText } from './tag-text';
import { isItemContext } from './item-workbench';

type RenderField = (element: HTMLElement, name: string, value: string, embeddedImages?: ReadonlySet<string>) => void;

function previewCard(container: HTMLElement, kind: string, title: string, tag = false): HTMLElement {
  const card = container.createEl('section', { cls: 'zan-preview-card', attr: { 'aria-label': `${kind} identity` } });
  card.createDiv({ cls: 'zan-preview-kind', text: kind });
  const heading = card.createEl('h3', { cls: 'zan-preview-title' });
  if (tag) renderTagText(heading.createSpan({ cls: 'zan-tag-preview-name' }), title);
  else heading.setText(title);
  return card;
}

function previewFields(parent: HTMLElement): HTMLDListElement { return parent.createEl('dl', { cls: 'zan-preview-fields' }); }
function previewField(fields: HTMLElement, label: string, value?: string): HTMLElement {
  fields.createEl('dt', { text: label });
  return fields.createEl('dd', { text: value || '—' });
}
function previewSection(parent: HTMLElement, title: string): HTMLElement {
  const section = parent.createEl('section', { cls: 'zan-preview-section' });
  section.createEl('h4', { text: title }); return section;
}
function previewActions(parent: HTMLElement, label: string): HTMLElement {
  const group = parent.createDiv({ cls: 'zan-preview-actions', attr: { role: 'group', 'aria-label': label } });
  group.createDiv({ cls: 'zan-preview-action-label', text: label }); return group;
}
function action(parent: HTMLElement, title: string, run: () => void | Promise<void>, disabled = false): void {
  new ButtonComponent(parent).setButtonText(title).setDisabled(disabled).onClick(() => { void run(); });
}
function tags(parent: HTMLElement, text: string): void {
  renderTagText(previewField(previewFields(parent), 'Tags', ''), text || '—');
}
function allFields(parent: HTMLElement, row: WorkbenchRow | undefined, render: RenderField): void {
  const details = parent.createEl('details', { cls: 'zan-preview-section zan-preview-all-fields' });
  details.createEl('summary', { text: 'Fields' });
  const fields = previewFields(details);
  for (const [name, value] of Object.entries(row?.fields ?? {})) render(previewField(fields, name), name, value);
}

/** Identity, Reference context, and navigation precede record-specific content everywhere. */
export function recordPreview(container: HTMLElement, context: NoteLinkContext, owner: AtomicNotecraftPlugin,
  snapshot: WorkbenchSnapshot, row: WorkbenchRow | undefined, render: RenderField, images?: AnnotationImages): void {
  const annotation = 'annotation' in context, comment = isItemContext(context) && 'comment' in context;
  const attachment = isItemContext(context) && 'attachment' in context;
  const kind = annotation ? 'Annotation' : comment ? 'Child note' : attachment ? 'Attachment' : 'Reference';
  const referenceTitle = stringValue(context.reference.title) || context.reference.citationKey || context.zt.referenceKey;
  const page = annotation ? scalarText(context.annotation.annotationPageLabel ?? context.annotation.page ?? '—') : '';
  const title = annotation ? `Annotation · page ${page}` : comment ? context.comment.title || 'Child note'
    : attachment ? stringValue(context.attachment.title) || context.zt.itemKey : referenceTitle;
  const card = previewCard(container, kind, title);
  const identity = previewFields(card);
  previewField(identity, `${kind} ID`, libraryKey({ type: context.zt.libraryType, id: context.zt.libraryID }, 'itemKey' in context.zt ? context.zt.itemKey : context.zt.referenceKey));
  previewField(identity, 'Library', stringValue(context.zt.library.name) || context.zt.libraryIdentity);
  previewField(identity, 'Library ID', context.zt.libraryIdentity);
  const reference = kind === 'Reference' ? card : card.createDiv({ cls: 'zan-preview-reference' });
  if (reference !== card) {
    reference.createDiv({ cls: 'zan-preview-kind', text: 'Reference' });
    reference.createDiv({ cls: 'zan-preview-reference-title', text: referenceTitle });
  }
  const citation = [context.reference.authors?.string || context.reference.creators?.string, context.reference.date?.year].filter(Boolean).join(' · ');
  if (citation) reference.createDiv({ cls: 'zan-preview-citation', text: citation });
  const referenceFields = previewFields(reference);
  if (kind !== 'Reference') previewField(referenceFields, 'Reference ID', libraryKey({ type: context.zt.libraryType, id: context.zt.libraryID }, context.zt.referenceKey));
  previewField(referenceFields, 'Citation key', context.reference.citationKey);
  const references = bibliographicNoteTargets([context]).references;
  const zotero = previewActions(card, 'Zotero');
  if (annotation) action(zotero, 'Open annotation in Zotero', () => owner.openZoteroTargets([context], 'annotations'));
  else if (comment || attachment) action(zotero, `Select ${kind.toLowerCase()} in Zotero`, () => owner.itemOperations.openItems([context], snapshot, 'zotero'));
  action(zotero, 'Open Reference in Zotero', () => owner.openZoteroTargets(references, 'references'), !references.length);
  const notes = previewActions(card, 'Obsidian');
  if (annotation) action(notes, 'Open Annotation note', () => owner.openAnnotationNotes([context], snapshot));
  if (comment) action(notes, 'Open Comment note', () => owner.itemOperations.openComments([context], snapshot));
  action(notes, 'Open bibliographic note', () => owner.referenceOperations.openBibliographicNotes(references), !references.length);
  const related = previewActions(card, 'Workbenches');
  action(related, 'Show Reference workbench', () => owner.openWorkbench({ pool: references.map(contextID) }, 'tab', 'references'), !references.length);

  if (annotation) {
    const metadata = previewFields(previewSection(container, 'Annotation'));
    previewField(metadata, 'Page', page);
    previewField(metadata, 'Attachment ID', libraryKey({ type: context.zt.libraryType, id: context.zt.libraryID }, context.zt.attachmentKey));
    tags(container, context.annotation.tagsCombined.string);
    if (context.annotation.highlight) render(previewSection(container, 'Highlight').createEl('blockquote'), 'annotation.highlight', context.annotation.highlight);
    if (context.annotation.hasImage && images) previewSection(container, 'Image').append(images.render(context));
    if (context.annotation.comment) render(previewSection(container, 'Comment').createDiv({ cls: 'zan-preview-comment' }), 'annotation.comment', context.annotation.comment);
  } else if (comment) {
    tags(container, context.comment.tagsCombined.string);
    const content = previewSection(container, 'Note').createDiv();
    render(content, 'comment.note', context.comment.note);
    const exporter = new CommentExporter(new ObsidianStore(owner.app), { ...snapshot.settings, importImages: true, missingImagePolicy: 'export' }, snapshot.catalog, snapshot.source);
    void exporter.renderContent({ ...context, commentsBase: 'References/Comments' }, true).then(entry => {
      if (content.isConnected) { content.empty(); render(content, 'comment.note', entry.scope.comment.note, entry.embeddedImages); }
    }).catch(error => { if (content.isConnected) content.createEl('p', { text: `Preview: ${String(error)}` }); });
  } else if (attachment) {
    const section = previewSection(container, 'Attachment');
    const metadata = previewFields(section);
    previewField(metadata, 'Filename', stringValue(context.attachment.filename));
    previewField(metadata, 'Content type', stringValue(context.attachment.contentType));
    const availability = previewField(metadata, 'Local file', 'Checking local file…');
    void attachmentAvailability(snapshot.source, context.raw.attachment).then(text => { if (availability.isConnected) availability.setText(text); });
    action(section, 'Open attachment', () => owner.itemOperations.openItems([context], snapshot));
    const annotations = snapshot.catalog.annotations.filter(item => libraryKey(item.raw.attachment.library, item.zt.attachmentKey) === contextID(context));
    action(related, `Annotations (${annotations.length})`, () => owner.openWorkbench({ pool: annotations.map(contextID) }, 'tab', 'annotations'), !annotations.length);
    tags(container, context.attachment.tagsCombined.string);
    if (context.attachment.note) render(previewSection(container, 'Attachment note').createDiv(), 'attachment.note', stringValue(context.attachment.note));
  } else {
    const metadata = previewFields(previewSection(container, 'Reference'));
    previewField(metadata, 'Date added', stringValue(context.reference.dateAdded));
    previewField(metadata, 'Annotations', String(row?.annotationCount ?? 0));
    tags(container, context.reference.tags?.string || '');
    if (context.reference.abstractNote) render(previewSection(container, 'Abstract').createDiv({ cls: 'zan-preview-comment' }), 'reference.abstractNote', scalarText(context.reference.abstractNote));
  }
  allFields(container, row, render);
}

/** Tags use name and library identity, with navigation to all associated References. */
export function tagPreview(container: HTMLElement, row: TagRow, owner: AtomicNotecraftPlugin, snapshot: WorkbenchSnapshot): void {
  const card = previewCard(container, 'Tag', row.name, true);
  const fields = previewFields(card);
  previewField(fields, 'Library', row.library);
  previewField(fields, 'Library ID', [...new Set(row.members.map(member => libraryKey(member.library, '').slice(0, -1)))].join(', '));
  const color = previewField(fields, 'Color'); color.empty(); color.append(colorSwatch(row.color));
  previewField(fields, 'References', String(row.owners.length));
  const ids = new Set(row.owners);
  const references = snapshot.catalog.references.filter(reference => ids.has(contextID(reference)));
  action(previewActions(card, 'Zotero'), 'Open References in Zotero', () => owner.openZoteroTargets(references, 'references'), !references.length);
  action(previewActions(card, 'Obsidian'), 'Open bibliographic notes', () => owner.referenceOperations.openBibliographicNotes(references), !references.length);
  action(previewActions(card, 'Workbenches'), 'Show Reference workbench', () => owner.openWorkbench({ pool: row.owners }, 'tab', 'references'), !references.length);
  const counts = previewFields(previewSection(container, 'Tagged'));
  for (const kind of Object.keys(RECORD_WORKBENCH_DEFINITIONS) as WorkbenchKind[]) previewField(counts, RECORD_WORKBENCH_DEFINITIONS[kind].title, String(row.counts[kind]));
  if (row.members.length > 1 || row.members[0]?.name !== row.name) {
    const members = previewSection(container, 'Zotero tags').createEl('ul', { cls: 'zan-tag-preview-members' });
    for (const member of row.members) {
      const item = members.createEl('li'); item.append(colorSwatch(member.color));
      renderTagText(item.createSpan({ cls: 'zan-tag-preview-name' }), member.name);
    }
  }
  if (references.length) {
    const section = previewSection(container, 'Associated References');
    const list = section.createEl('ul', { cls: 'zan-preview-reference-list' });
    let shown = 0;
    const more = new ButtonComponent(section).setButtonText('Show more References').onClick(() => append());
    const append = (): void => {
      for (const reference of references.slice(shown, shown + 25)) {
        const item = list.createEl('li');
        const link = item.createEl('a', { text: stringValue(reference.reference.title) || reference.zt.referenceKey, href: reference.zt.referenceURI });
        link.addEventListener('click', event => { event.preventDefault(); void owner.openZoteroTargets([reference], 'references'); });
        item.createDiv({ cls: 'zan-preview-id', text: contextID(reference) });
      }
      shown += 25; more.buttonEl.hidden = shown >= references.length;
    };
    append();
  }
}
