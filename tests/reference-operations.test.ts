import { afterEach, describe, expect, it, vi } from 'vitest';
import type AtomicNotecraftPlugin from '../src/main';
import { ReferenceOperations } from '../src/ui/reference-operations';
import { ReferenceWriter, type WriteOutcome } from '../src/workbench/writes';
import { WorkbenchSession, type WorkbenchSnapshot } from '../src/workbench/session';
import { defaultSettings } from '../src/defaults';
import { fixture } from './fixtures';

vi.mock('@electron/remote', () => ({ app: {}, clipboard: {}, dialog: {}, BrowserWindow: class {} }));

vi.mock('obsidian', () => ({
  Modal: class {}, AbstractInputSuggest: class {}, ButtonComponent: class {},
  Notice: class {}, Setting: class {}, TFile: class {}, TFolder: class {},
  TextAreaComponent: class {}, sanitizeHTMLToDom: vi.fn(), htmlToMarkdown: vi.fn(), normalizePath: (path: string) => path,
}));

afterEach(() => vi.restoreAllMocks());

describe('title writes followed by a failed refresh', () => {
  function setup() {
    const settings = defaultSettings(), catalog = fixture().catalog;
    const snapshot = { settings, catalog, references: [] } as unknown as WorkbenchSnapshot;
    const session = new WorkbenchSession(async () => { throw new Error('Connection unavailable'); }, async () => []);
    session.snapshot = snapshot;
    const report = vi.fn();
    const owner = { session, report, writeClient: vi.fn() } as unknown as AtomicNotecraftPlugin;
    const operations = new ReferenceOperations(owner);
    vi.spyOn(ReferenceWriter.prototype, 'review').mockResolvedValue({ server: 'fixture', items: [], operation: { kind: 'sentence-case' } });
    return { operations, session, snapshot, report, contexts: catalog.references };
  }

  it.each(['changed', 'failed', 'unknown'] as const)('retains %s item outcomes and prevents a second write', async status => {
    const { operations, session, snapshot, report, contexts } = setup();
    const outcomes: WriteOutcome[] = [{ id: 'user:1:PARENT01', action: 'set-title', status, detail: 'Item result' }];
    const apply = vi.spyOn(ReferenceWriter.prototype, 'apply').mockResolvedValue(outcomes);
    await expect(operations['updateTitles']({ kind: 'sentence-case' }, contexts, snapshot)).resolves.toBe(outcomes);
    expect(report).toHaveBeenCalledWith('Workbench refresh failed', [expect.stringContaining('Refresh before continuing')]);
    expect(session.needsRefresh).toBe(true);
    await expect(operations['updateTitles']({ kind: 'sentence-case' }, contexts, snapshot)).rejects.toThrow('Refresh the workbench');
    expect(apply).toHaveBeenCalledOnce();
  });

  it('keeps the original write exception when refresh also fails', async () => {
    const { operations, session, snapshot, contexts, report } = setup();
    const original = new Error('Write transport failed');
    vi.spyOn(ReferenceWriter.prototype, 'apply').mockRejectedValue(original);
    await expect(operations['updateTitles']({ kind: 'sentence-case' }, contexts, snapshot)).rejects.toBe(original);
    expect(session.needsRefresh).toBe(true);
    expect(report).toHaveBeenCalledOnce();
  });
});
