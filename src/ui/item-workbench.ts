import { Menu } from 'obsidian';
import type AtomicNotecraftPlugin from '../main';
import type { AttachmentContext, ItemContext, NoteLinkContext } from '../types';
import { WORKBENCH_DEFINITIONS } from '../workbench/configuration';
import type { WorkbenchSnapshot } from '../workbench/session';
import type { ExportTable } from '../workbench/tabular';
import { associatedWorkbenchActions, noteActionMenus, zoteroEditActions, workbenchMenuActions } from './workbench-actions';

export function isItemContext(context: NoteLinkContext): context is ItemContext { return 'itemURI' in context.zt; }

export function itemActionsMenu(menu: Menu, owner: AtomicNotecraftPlugin, targets: ItemContext[], snapshot: WorkbenchSnapshot | undefined,
  kind: 'comments' | 'attachments', label: string, available: () => boolean, flag: (value: boolean) => void,
  subset: (replace: boolean) => void, table: ExportTable, embedded = false): void {
  const action = workbenchMenuActions(owner, targets.length > 0 && !!snapshot, available);
  const add = (title: string, run: () => void | Promise<void>, disabled = false, parent = menu): void => action(parent, title, run, disabled);
  const title = WORKBENCH_DEFINITIONS[kind].title.toLowerCase();
  menu.addItem(item => item.setTitle(`${targets.length} ${targets.length === 1 ? kind === 'comments' ? 'child note' : 'attachment' : title} · ${label}`).setIsLabel(true)); menu.addSeparator();
  add('Flag', () => flag(true)); add('Unflag', () => flag(false)); menu.addSeparator();
  const associated = noteActionMenus(menu, owner, targets, kind, snapshot, label, available, table);
  if (kind === 'attachments') {
    const attachments = targets as AttachmentContext[];
    menu.addItem(item => {
      const files = item.setTitle('Files and links').setSubmenu();
      add('Open files with system application', () => owner.itemOperations.openItems(attachments, snapshot!, 'system'), false, files);
      add('Open attachment URLs', () => owner.itemOperations.openItems(attachments, snapshot!, 'url'), false, files);
      files.addSeparator();
      add('Copy original files…', () => owner.itemOperations.copyFiles(attachments, snapshot!), false, files);
    });
  }
  menu.addItem(item => {
    const child = item.setTitle('Export to file').setSubmenu();
    for (const [format, title] of [['csv', 'CSV'], ['json', 'JSON'], ...(kind === 'comments' ? [['html', 'HTML'], ['slides', 'HTML slides'], ['pdf', 'PDF'], ['pdf-slides', 'PDF slides']] : [])] as const) {
      add(title, () => owner.itemOperations.exportItems(targets, snapshot!, format as import('../workbench/documents').DocumentFormat, table), false, child);
    }
  });
  menu.addSeparator();
  const { references } = associated;
  associatedWorkbenchActions(menu, owner, kind, associated, available, subset, embedded);
  menu.addSeparator();
  menu.addItem(item => {
    const zotero = item.setTitle('Zotero').setSubmenu();
    zoteroEditActions(zotero, owner, targets, snapshot, label, available);
    if (kind === 'attachments') {
      add('Edit attachment title…', () => owner.itemOperations.editTitle(targets[0] as AttachmentContext, snapshot!), targets.length !== 1, zotero);
      zotero.addSeparator();
      add('Open attachments with Zotero', () => owner.itemOperations.openItems(targets, snapshot!), false, zotero);
    }
    add(`Select ${title} in Zotero`, () => owner.itemOperations.openItems(targets, snapshot!, 'zotero'), false, zotero);
    add('Open references in Zotero', () => owner.openZoteroTargets(references, 'references'), !references.length, zotero);
    zotero.addSeparator();
    add(`Delete ${title} in Zotero…`, () => owner.itemOperations.review(targets, snapshot!, { kind: 'delete' }), false, zotero);
  });
}
