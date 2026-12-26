import { TFile, TFolder, normalizePath, type App } from 'obsidian';
import { isObject, type VaultStore } from './types';
import { templatePath } from './paths';

/** Validate vault boundaries before the host normalizes separators and spelling. */
function vaultPath(path: string): string { return normalizePath(templatePath(path)); }

export class ObsidianStore implements VaultStore {
  constructor(private readonly app: App) {}

  exists(path: string): boolean { return this.app.vault.getAbstractFileByPath(vaultPath(path)) !== null; }

  private file(path: string): TFile {
    const file = this.app.vault.getAbstractFileByPath(vaultPath(path));
    if (!(file instanceof TFile)) throw new Error(`File not found: ${path}`);
    return file;
  }

  async read(path: string): Promise<string> { return this.app.vault.read(this.file(path)); }
  async readBinary(path: string): Promise<Uint8Array> { return new Uint8Array(await this.app.vault.readBinary(this.file(path))); }

  private async folders(path: string): Promise<void> {
    const parts = path.split('/').slice(0, -1);
    for (let length = 1; length <= parts.length; length++) {
      const folder = parts.slice(0, length).join('/');
      const existing = this.app.vault.getAbstractFileByPath(folder);
      if (existing && !(existing instanceof TFolder)) throw new Error(`A file occupies the required folder: ${folder}`);
      if (!existing) {
        try { await this.app.vault.createFolder(folder); }
        catch (error) { if (!(this.app.vault.getAbstractFileByPath(folder) instanceof TFolder)) throw error; }
      }
    }
  }

  async create(path: string, text: string): Promise<void> {
    path = vaultPath(path);
    await this.folders(path);
    await this.app.vault.create(path, text);
  }

  async createBinary(path: string, bytes: Uint8Array): Promise<void> {
    path = vaultPath(path);
    await this.folders(path);
    await this.app.vault.createBinary(path, Uint8Array.from(bytes).buffer);
  }

  async writeBinary(path: string, bytes: Uint8Array): Promise<void> {
    await this.app.vault.modifyBinary(this.file(path), Uint8Array.from(bytes).buffer);
  }

  async process(path: string, update: (text: string) => string): Promise<void> {
    await this.app.vault.process(this.file(path), update);
  }

  async processFrontMatter(path: string, update: (properties: Record<string, unknown>) => void): Promise<void> {
    await this.app.fileManager.processFrontMatter(this.file(path), (properties: unknown) => {
      if (!isObject(properties)) throw new Error('Note frontmatter must be a property map.');
      update(properties);
    });
  }
}
