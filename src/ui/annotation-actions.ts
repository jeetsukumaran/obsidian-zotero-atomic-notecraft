import type { Menu } from 'obsidian';
import type AtomicNotecraftPlugin from '../main';
import type { AnnotationContext } from '../types';
import type { WorkbenchSnapshot } from '../workbench/session';
import { planZoteroOpen } from '../workbench/zotero-open';
import { ANNOTATION_ACTION_LABELS, type AnnotationAction, type ActionPresentation } from './annotation-action-dialog';
import { associatedWorkbenchActions, noteActionMenus, zoteroEditActions } from './workbench-actions';

export function annotationActionsMenu(menu: Menu, owner: AtomicNotecraftPlugin, targets: AnnotationContext[],
  snapshot: WorkbenchSnapshot | undefined, label: string, available: () => boolean, flag: (flagged: boolean) => void, presentation: ActionPresentation, subset: (replace: boolean) => void, embedded = false): void {
  const hasTargets = targets.length > 0;
  menu.addItem(item => item.setTitle(`${targets.length} ${targets.length === 1 ? 'annotation' : 'annotations'} · ${label}`).setIsLabel(true));
  menu.addSeparator();
  for (const [title, flagged] of [['Flag', true], ['Unflag', false]] as const) {
    menu.addItem(item => item.setTitle(title).setDisabled(!hasTargets).onClick(() => {
      if (!available() || !hasTargets) return;
      flag(flagged);
    }));
  }
  menu.addSeparator();
  const action = (key: AnnotationAction, parent = menu): void => {
    parent.addItem(item => item.setTitle(ANNOTATION_ACTION_LABELS[key]).setDisabled(!hasTargets).onClick(() => {
      if (available() && targets.length && snapshot) owner.annotationAction(key, targets, snapshot, presentation);
    }));
  };
  const associated = noteActionMenus(menu, owner, targets, 'annotations', snapshot, label, available, presentation.table);
  menu.addSeparator(); action('export'); menu.addSeparator();
  associatedWorkbenchActions(menu, owner, 'annotations', associated, available, subset, embedded);
  menu.addSeparator();
  menu.addItem(item => {
    const zotero = item.setTitle('Zotero').setSubmenu();
    zoteroEditActions(zotero, owner, targets, snapshot, label, available);
    for (const kind of ['annotations', 'references'] as const) {
      const plan = planZoteroOpen(targets, kind);
      zotero.addItem(item => item.setTitle(`Open ${kind} in Zotero`).setDisabled(!plan.uris.length).onClick(() => {
        if (available()) void owner.openZoteroTargets(targets, kind);
      }));
      if (plan.unavailableReason) zotero.addItem(item => item.setTitle(plan.unavailableReason!).setIsLabel(true));
    }
    zotero.addSeparator(); action('delete', zotero);
  });
}
