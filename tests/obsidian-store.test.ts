import { describe, expect, it, vi } from 'vitest';
import { TFile, TFolder, type App, normalizePath } from 'obsidian';
import { ObsidianStore } from '../src/obsidian-store';

vi.mock('obsidian', () => ({ TFile: class {}, TFolder: class {}, normalizePath: vi.fn((path: string) => path) }));

describe('Obsidian vault file boundary', () => {
  it('delegates metadata edits to the host and propagates its failures', async () => {
    const file = new TFile(), properties = { manual: 'retained' };
    const process = vi.fn();
    const processFrontMatter = vi.fn(async (_file, update) => update(properties));
    const store = new ObsidianStore({ vault: { getAbstractFileByPath: () => file, process }, fileManager: { processFrontMatter } } as unknown as App);
    await store.processFrontMatter('Notes/Topic.md', current => { current.backlinks = ['[[Annotation]]']; });
    expect(processFrontMatter).toHaveBeenCalledWith(file, expect.any(Function));
    expect(properties).toEqual({ manual: 'retained', backlinks: ['[[Annotation]]'] });
    expect(process).not.toHaveBeenCalled();
    processFrontMatter.mockRejectedValueOnce(new Error('Host write failed'));
    await expect(store.processFrontMatter('Notes/Topic.md', () => {})).rejects.toThrow('Host write failed');
  });

  it.each(['../outside.md', '.obsidian/config', 'C:/outside.md', '\\outside.md', 'A/../../outside.md', 'A/\0.md'])('rejects %s before calling the host', async path => {
    vi.mocked(normalizePath).mockClear();
    const create = vi.fn(), getAbstractFileByPath = vi.fn();
    const store = new ObsidianStore({ vault: { create, getAbstractFileByPath } } as unknown as App);
    await expect(store.create(path, 'Body')).rejects.toThrow();
    expect(normalizePath).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(getAbstractFileByPath).not.toHaveBeenCalled();
  });

  it('normalizes validated paths and refuses to read a folder as a template', async () => {
    const file = new TFile(), folder = new TFolder(), read = vi.fn().mockResolvedValue('Template');
    const getAbstractFileByPath = vi.fn((path: string) => path.endsWith('.md') ? file : folder);
    const store = new ObsidianStore({ vault: { read, getAbstractFileByPath } } as unknown as App);
    await expect(store.read('/Notes/../Templates/Note.md')).resolves.toBe('Template');
    expect(normalizePath).toHaveBeenCalledWith('Templates/Note.md');
    expect(read).toHaveBeenCalledWith(file);
    await expect(store.read('Templates')).rejects.toThrow('File not found');
  });
});
