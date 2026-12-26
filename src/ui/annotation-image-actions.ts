import { BrowserWindow, clipboard, dialog, nativeImage } from '@electron/remote';
import { shell } from 'electron';
import { Menu, Notice } from 'obsidian';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { errorMessage } from '../types';

/** Image actions share the displayed PNG and keep viewers alive across workbench refreshes. */
export class AnnotationImageActions {
  private readonly windows = new Set<BrowserWindow>();
  private readonly directories = new Set<string>();
  private disposed = false;

  bind(img: HTMLImageElement, key: string, preview: boolean): void {
    const src = img.src;
    const filename = `annotation-${key.replace(/[^a-zA-Z0-9_-]/g, '_')}.png`;
    img.tabIndex = 0; img.setAttribute('role', 'button');
    img.setAttribute('aria-label', 'Open annotation image in new window');
    img.title = 'Open image in new window';
    img.addEventListener('click', event => {
      event.preventDefault(); event.stopPropagation();
      if (event.detail <= 1) this.run(() => this.open(src, filename));
    });
    for (const type of ['mousedown', 'dblclick']) img.addEventListener(type, event => event.stopPropagation());
    img.addEventListener('keydown', event => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault(); event.stopPropagation();
      if (!event.repeat) this.run(() => this.open(src, filename));
    });
    if (preview) img.addEventListener('contextmenu', event => {
      event.preventDefault(); event.stopPropagation();
      const menu = new Menu();
      menu.addItem(item => item.setTitle('Open image in new window').setIcon('external-link').onClick(() => this.run(() => this.open(src, filename))));
      menu.addItem(item => item.setTitle('Copy image to clipboard').setIcon('copy').onClick(() => this.run(() => this.copy(src))));
      menu.addItem(item => item.setTitle('Save image…').setIcon('download').onClick(() => this.run(() => this.save(src, filename))));
      menu.addItem(item => item.setTitle('Open image in system app').setIcon('image').onClick(() => this.run(() => this.openSystem(src, filename))));
      menu.showAtPosition({ x: event.clientX, y: event.clientY }, img.ownerDocument);
    });
  }

  private run(action: () => void | Promise<void>): void {
    if (this.disposed) return;
    void Promise.resolve().then(action).catch(error => { new Notice(`Annotation image: ${errorMessage(error)}`, 8000); });
  }

  private bytes(src: string): Buffer { return Buffer.from(src.slice(src.indexOf(',') + 1), 'base64'); }

  private async temporaryImage(src: string, filename: string): Promise<{ directory: string; path: string }> {
    const directory = await mkdtemp(join(tmpdir(), 'zotero-annotation-image-'));
    this.directories.add(directory);
    try {
      const path = join(directory, filename);
      await writeFile(path, this.bytes(src));
      if (this.disposed) throw new Error('The plugin was unloaded.');
      return { directory, path };
    } catch (error) { await this.removeDirectory(directory); throw error; }
  }

  private async removeDirectory(directory: string): Promise<void> {
    await rm(directory, { recursive: true, force: true });
    this.directories.delete(directory);
  }

  private async open(src: string, filename: string): Promise<void> {
    const { directory } = await this.temporaryImage(src, filename);
    let viewer: BrowserWindow | undefined;
    try {
      const html = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self'; style-src 'unsafe-inline'"><title>${filename}</title><style>html,body{margin:0;min-height:100%;background:#202020}body{display:flex;align-items:center;justify-content:center;min-height:100vh}img{display:block;max-width:100%;max-height:100vh;object-fit:contain}</style></head><body><img src="${filename}" alt="Annotation image"></body></html>`;
      await writeFile(join(directory, 'index.html'), html);
      if (this.disposed) return;
      const window = new BrowserWindow({ width: 1000, height: 760, show: false, title: filename, backgroundColor: '#202020',
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false } });
      viewer = window; this.windows.add(window); window.removeMenu();
      window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      window.webContents.on('will-navigate', event => event.preventDefault());
      window.once('closed', () => {
        this.windows.delete(window);
        void this.removeDirectory(directory).catch(error => { console.error('[Zotero Atomic Notecraft] Image cleanup', error); });
      });
      await window.loadFile(join(directory, 'index.html'));
      if (!window.isDestroyed()) window.show();
    } catch (error) { if (viewer && !viewer.isDestroyed()) viewer.destroy(); throw error; }
    finally { if (!viewer) await this.removeDirectory(directory); }
  }

  private copy(src: string): void {
    const image = nativeImage.createFromDataURL(src);
    if (image.isEmpty()) throw new Error('The annotation image could not be decoded.');
    clipboard.writeImage(image); new Notice('Image copied to clipboard.');
  }

  private async save(src: string, filename: string): Promise<void> {
    const choice = await dialog.showSaveDialog({ title: 'Save annotation image', defaultPath: filename, filters: [{ name: 'PNG image', extensions: ['png'] }] });
    if (choice.canceled || !choice.filePath || this.disposed) return;
    const path = choice.filePath.toLowerCase().endsWith('.png') ? choice.filePath : `${choice.filePath}.png`;
    try { await writeFile(path, this.bytes(src), { flag: 'wx' }); }
    catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'EEXIST') throw new Error(`Destination already exists: ${path}. Choose another filename.`);
      throw error;
    }
    new Notice(`Saved image to ${path}`);
  }

  private async openSystem(src: string, filename: string): Promise<void> {
    const { directory, path } = await this.temporaryImage(src, filename);
    try {
      const error = await shell.openPath(path);
      if (error) throw new Error(error);
      // The external application may read later; retain its copy until plugin unload.
    } catch (error) { await this.removeDirectory(directory); throw error; }
  }

  dispose(): void {
    this.disposed = true;
    for (const window of this.windows) if (!window.isDestroyed()) window.destroy();
    this.windows.clear();
    for (const directory of this.directories) void this.removeDirectory(directory).catch(error => { console.error('[Zotero Atomic Notecraft] Image cleanup', error); });
  }
}
