import { FILTER_TARGETS } from './filters';
import type { FilterTarget, GlobalFilters } from './types';

/** Commands and Settings both update the same persisted policy. The master switch retains group choices. */
export function filterCommands(read: () => GlobalFilters, write: (settings: GlobalFilters) => Promise<void>) {
  return (['all', ...Object.keys(FILTER_TARGETS)] as ('all' | FilterTarget)[]).flatMap(kind =>
    (['enable', 'disable', 'toggle'] as const).map(action => ({
      id: `${action}-${kind}-filters`,
      name: `${action[0]!.toUpperCase()}${action.slice(1)} ${kind === 'all' ? 'all global filters' : `${FILTER_TARGETS[kind].toLowerCase()} filters`}`,
      callback: async (): Promise<void> => {
        const settings = structuredClone(read());
        const sets = kind === 'all' ? [settings] : Object.values(settings[kind]);
        const enabled = action === 'toggle' ? !sets.some(set => set.enabled) : action === 'enable';
        for (const set of sets) set.enabled = enabled;
        await write(settings);
      },
    })));
}
