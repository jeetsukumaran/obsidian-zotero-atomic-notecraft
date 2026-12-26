import { Menu } from 'obsidian';
import type AtomicNotecraftPlugin from '../main';
import type { ReferenceContext } from '../types';
import type { WorkbenchSnapshot } from '../workbench/session';
import { planZoteroOpen } from '../workbench/zotero-open';
import { associatedWorkbenchActions, noteActionMenus, zoteroEditActions, workbenchMenuActions } from './workbench-actions';

export function referenceActionsMenu(menu: Menu, owner: AtomicNotecraftPlugin, targets: ReferenceContext[], snapshot: WorkbenchSnapshot | undefined,
  targetLabel: string, available: () => boolean, flag: (flagged: boolean) => void, subset: (replace: boolean) => void, embedded = false): void {
  const enabled = targets.length > 0 && !!snapshot;
  const action = workbenchMenuActions(owner, enabled, available);
  const add = (title: string, run: () => void | Promise<void>, parent = menu, disabled = false): void => action(parent, title, run, disabled);
  menu.addItem(item => item.setTitle(`${targets.length} ${targets.length === 1 ? 'reference' : 'references'} · ${targetLabel}`).setIsLabel(true)); menu.addSeparator();
  add('Flag', () => flag(true)); add('Unflag', () => flag(false)); menu.addSeparator();
  const associated = noteActionMenus(menu, owner, targets, 'references', snapshot, targetLabel, available);
  menu.addSeparator();
  menu.addItem(item => {
    const child = item.setTitle('Citations and bibliography').setSubmenu();
    add('Copy Pandoc citations', () => owner.referenceOperations.copy(targets, 'pandoc'), child);
    add('Copy LaTeX citations', () => owner.referenceOperations.copy(targets, 'latex'), child);
    add('Copy BibTeX bibliography', () => owner.referenceOperations.copy(targets, 'bibtex'), child);
    add('Copy APA bibliography', () => owner.referenceOperations.copy(targets, 'apa'), child);
    child.addSeparator();
    add('Export BibTeX…', () => owner.referenceOperations.exportFile(targets, 'bibtex'), child);
    add('Export APA Markdown…', () => owner.referenceOperations.exportFile(targets, 'apa'), child);
  });
  menu.addSeparator();
  const { annotations } = associated;
  associatedWorkbenchActions(menu, owner, 'references', associated, available, subset, embedded);
  menu.addSeparator();
  menu.addItem(item => {
    const child = item.setTitle('Zotero').setSubmenu();
    zoteroEditActions(child, owner, targets, snapshot, targetLabel, available);
    const hasNote = targets.some(context => context.reference.itemType === 'note');
    add('Edit title…', () => owner.referenceOperations.editTitles(targets, snapshot!, targetLabel), child, hasNote);
    add('Set title casing: sentence case', () => owner.referenceOperations.sentenceCaseTitles(targets, snapshot!), child, hasNote);
    child.addSeparator();
    for (const kind of ['annotations', 'references'] as const) {
      const items = kind === 'annotations' ? annotations : targets;
      const plan = planZoteroOpen(items, kind);
      add(`Open ${kind} in Zotero`, () => owner.openZoteroTargets(items, kind), child, !plan.uris.length);
      if (plan.unavailableReason) child.addItem(item => item.setTitle(plan.unavailableReason!).setIsLabel(true));
    }
    child.addSeparator();
    add('Delete references in Zotero…', () => owner.referenceOperations.review({ kind: 'delete' }, targets, snapshot!, targetLabel), child);
  });
}
