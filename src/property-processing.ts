import { validatePropertyUpdate } from './properties';
import { obsidianTagNames } from './obsidian-tags';
import { errorMessage, type Json, type LinkedNoteProperty, type PropertyErrorPolicy } from './types';

export const PROPERTY_ERROR_POLICIES: Record<PropertyErrorPolicy, string> = {
  stop: 'Stop on any error',
  ask: 'On error, ask to stop all or skip all',
  'skip-log': 'Skip on error and log to console',
  'skip-warn': 'Skip on error and warn',
  'skip-silent': 'Skip on error silently',
};

export type PropertyErrorDecision = (message: string) => Promise<'stop' | 'skip'>;

/** Export loops recognize this error and stop the operation before writing the current note. */
export class PropertyProcessingStopped extends Error {}

/** One instance per operation, shared by annotation, reference, and linked-note rendering. */
export class PropertyProcessing {
  private skipAll = false;

  constructor(private readonly policy: PropertyErrorPolicy = 'skip-log',
    private readonly warnings: string[] = [], private readonly decide?: PropertyErrorDecision) {}

  async failure(error: unknown, location: string): Promise<void> {
    if (error instanceof PropertyProcessingStopped) throw error;
    const message = `${location}: ${errorMessage(error)}`;
    if (this.policy !== 'skip-silent') console.warn('[Zotero Atomic Notecraft]', message);
    if (this.policy === 'stop') throw new PropertyProcessingStopped(message);
    if (this.policy === 'ask' && !this.skipAll) {
      if (!this.decide || await this.decide(message) === 'stop') throw new PropertyProcessingStopped(message);
      this.skipAll = true;
    }
    if (this.policy === 'skip-warn') this.warnings.push(message);
  }
}

/** Collect all property producers for one note; a rejected addition leaves earlier values intact. */
export class PropertyOutput {
  readonly values: Record<string, Json> = Object.create(null) as Record<string, Json>;
  readonly rules = new Map<string, LinkedNoteProperty>();

  constructor(private readonly reserved: ReadonlySet<string> = new Set()) {}

  add(property: LinkedNoteProperty, value: Json): void {
    const name = property.name;
    validatePropertyUpdate(property);
    if (this.reserved.has(name)) throw new Error(`Property “${name}” conflicts with a backlink or assigned note type.`);
    if (Object.hasOwn(this.values, name)) {
      const previous = this.values[name];
      if (!Array.isArray(previous) || !Array.isArray(value)) throw new Error(`Property “${name}” is configured more than once. Only list or tag values can merge; scalar collisions are errors.`);
      if ((this.rules.get(name)?.ifExists ?? 'overwrite') !== (property.ifExists ?? 'overwrite')) throw new Error(`Property “${name}” has conflicting update policies.`);
      const items = [...previous, ...value];
      this.values[name] = name === 'tags' ? obsidianTagNames(items.filter(item => item != null).map(String))
        : [...new Map(items.map(item => [JSON.stringify(item), item])).values()];
      return;
    }
    this.values[name] = value;
    this.rules.set(name, property);
  }
}
