/** Desktop APIs supplied by Obsidian; Electron is external to the plugin bundle. */
declare module '@electron/remote' {
  export class BrowserWindow {
    constructor(options: object);
    loadFile(path: string): Promise<void>;
    show(): void;
    destroy(): void;
    isDestroyed(): boolean;
    removeMenu(): void;
    once(event: 'closed', callback: () => void): void;
    webContents: {
      printToPDF(options: { printBackground: boolean; preferCSSPageSize: boolean }): Promise<Uint8Array>;
      setWindowOpenHandler(handler: () => { action: 'deny' }): void;
      on(event: 'will-navigate', callback: (event: { preventDefault(): void }) => void): void;
    };
  }
  export interface NativeImage { isEmpty(): boolean; }
  export const nativeImage: { createFromDataURL(src: string): NativeImage };
  export const clipboard: { writeText(text: string): void; writeImage(image: NativeImage): void };
  export const app: { getPath(name: 'documents'): string };
  export const dialog: {
    showOpenDialog(options: object): Promise<{ canceled: boolean; filePaths: string[] }>;
    showSaveDialog(options: object): Promise<{ canceled: boolean; filePath?: string }>;
  };
}

declare module 'electron' {
  export const shell: { openExternal(uri: string): Promise<void>; openPath(path: string): Promise<string> };
}
