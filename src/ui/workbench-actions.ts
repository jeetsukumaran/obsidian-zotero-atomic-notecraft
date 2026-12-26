import type { Menu } from 'obsidian';
import type AtomicNotecraftPlugin from '../main';
import type { NoteLinkContext } from '../types';
import { associatedItems } from '../workbench/associated-items';
import { WORKBENCH_DEFINITIONS, type WorkbenchKind } from '../workbench/configuration';
import { contextID } from '../workbench/items';
import type { WorkbenchSnapshot } from '../workbench/session';
import type { ExportTable } from '../workbench/tabular';
import { ANNOTATION_ACTION_LABELS, type ActionPresentation } from './annotation-action-dialog';
import { GENERATE_BIBLIOGRAPHIC_NOTES_LABEL } from './reference-operations';

export function workbenchMenuActions(owner: AtomicNotecraftPlugin, enabled: boolean, available: () => boolean) {
  return (menu: Menu, title: string, action: () => void | Promise<void>, disabled = false): void => {
    menu.addItem(item => item.setTitle(title).setDisabled(!enabled || disabled || !available()).onClick(() => {
      if (enabled && !disabled && available()) void Promise.resolve().then(action).catch(error => owner.report(title, [String(error)]));
    }));
  };
}

export function workbenchSubmenu(menu: Menu, title: string, enabled: boolean, build: (submenu: Menu) => void): void {
  menu.addItem(item => build(item.setTitle(title).setDisabled(!enabled).setSubmenu()));
}

const EMPTY_TABLE: ExportTable = { availableFields: [], displayedFields: [], rows: [] };

/** Every workbench uses these labels, note operations, and association rules. */
export function noteActionMenus(menu: Menu, owner: AtomicNotecraftPlugin, targets: NoteLinkContext[], kind: WorkbenchKind,
  snapshot: WorkbenchSnapshot | undefined, label: string, available: () => boolean, table = EMPTY_TABLE): ReturnType<typeof associatedItems> {
  const associated = associatedItems(targets, kind, snapshot);
  const enabled = !!snapshot && targets.length > 0 && available();
  const add = workbenchMenuActions(owner, enabled, available);
  const title = (type: WorkbenchKind, name: string) => kind === type ? name : `Associated ${name.toLowerCase()}`;
  const bibliographic = () => workbenchSubmenu(menu, title('references', 'Bibliographic notes'), enabled && associated.references.length > 0, child => {
    add(child, 'Open bibliographic notes', () => owner.referenceOperations.openBibliographicNotes(associated.references), !associated.references.length);
    child.addSeparator();
    add(child, GENERATE_BIBLIOGRAPHIC_NOTES_LABEL, () => owner.referenceOperations.generate(associated.references, label), !associated.references.length);
  });
  const annotations = () => workbenchSubmenu(menu, title('annotations', 'Annotation notes'), enabled && associated.annotations.length > 0, child => {
    const contexts = associated.annotations;
    const presentation: ActionPresentation = { table, targetLabel: label };
    add(child, 'Open annotation notes', () => owner.openAnnotationNotes(contexts, snapshot!), !contexts.length);
    child.addSeparator();
    for (const action of ['annotation-notes', 'markdown'] as const) {
      add(child, ANNOTATION_ACTION_LABELS[action], () => owner.annotationAction(action, contexts, snapshot!, presentation), !contexts.length);
    }
    add(child, 'Generate annotation notes to clipboard', () => owner.copyAnnotationNotes(contexts, snapshot!), !contexts.length);
  });
  const comments = () => workbenchSubmenu(menu, title('comments', 'Comment notes'), enabled && associated.comments.length > 0, child => {
    const contexts = associated.comments;
    add(child, 'Open comment notes', () => owner.itemOperations.openComments(contexts, snapshot!), !contexts.length);
    child.addSeparator();
    add(child, 'Generate comment notes', () => owner.itemOperations.generateComments(contexts, snapshot!), !contexts.length);
    add(child, 'Copy comment notes to clipboard', () => owner.itemOperations.copyComments(contexts, snapshot!), !contexts.length);
    add(child, 'Generate aggregate comment note', () => owner.itemOperations.exportItems(contexts, snapshot!, 'markdown', table), !contexts.length);
  });
  if (kind === 'annotations') { annotations(); bibliographic(); }
  else if (kind === 'comments') { comments(); bibliographic(); annotations(); }
  else { bibliographic(); if (kind === 'attachments') { annotations(); comments(); } else { comments(); annotations(); } }
  return associated;
}

export function associatedWorkbenchActions(menu: Menu, owner: AtomicNotecraftPlugin, kind: WorkbenchKind,
  associated: ReturnType<typeof associatedItems>, available: () => boolean, subset: (replace: boolean) => void, embedded = false): void {
  const selected = associated[kind];
  const add = workbenchMenuActions(owner, selected.length > 0, available);
  workbenchSubmenu(menu, 'Open Zotero workbench for', selected.length > 0 && available(), child => {
    add(child, `Selected ${WORKBENCH_DEFINITIONS[kind].title}`, () => subset(false));
    child.addSeparator();
    for (const type of ['references', 'comments', 'attachments', 'annotations'] as const) {
      if (type === kind) continue;
      const targets = associated[type];
      add(child, `Associated ${WORKBENCH_DEFINITIONS[type].title}`,
        () => owner.openWorkbench({ pool: targets.map(contextID) }, 'tab', type), !targets.length);
    }
    if (!embedded) {
      child.addSeparator();
      add(child, 'Reopen this workbench with selection', () => subset(true));
    }
  });
}

export function zoteroEditActions(menu: Menu, owner: AtomicNotecraftPlugin, targets: NoteLinkContext[], snapshot: WorkbenchSnapshot | undefined,
  label: string, available: () => boolean): void {
  const add = workbenchMenuActions(owner, !!snapshot && targets.length > 0, available);
  add(menu, 'Edit fields…', () => owner.recordOperations.editFields(targets, snapshot!, label));
  add(menu, 'Edit tags…', () => owner.recordOperations.editTags(targets, snapshot!, label));
  menu.addSeparator();
}
