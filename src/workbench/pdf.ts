import { BrowserWindow } from '@electron/remote';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** A separate sandboxed renderer prints the self-contained document without running scripts. */
export async function printPDF(html: string): Promise<Uint8Array> {
  const directory = await mkdtemp(join(tmpdir(), 'annotation-pdf-'));
  let window: BrowserWindow | undefined;
  try {
    const path = join(directory, 'document.html');
    await writeFile(path, html);
    window = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false } });
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', event => event.preventDefault());
    await window.loadFile(path);
    return await window.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true });
  } finally { window?.destroy(); await rm(directory, { recursive: true, force: true }); }
}
