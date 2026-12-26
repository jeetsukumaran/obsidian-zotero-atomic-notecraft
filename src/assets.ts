import { readFile } from 'node:fs/promises';
import { extname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isObject, type AnnotationContext, type Asset, type Settings, type ZoteroSource } from './types';

export type AssetLoader = (context: AnnotationContext, renderedDataDirectory: string, onMissingImage?: (error: Error) => void) => Promise<Asset[]>;

export function createAssetLoader(settings: Settings, client: ZoteroSource): AssetLoader {
  return async (context, renderedDataDirectory, onMissingImage) => {
    const dataDirectory = renderedDataDirectory || client.dataDirectory || '';
    const assets: Asset[] = [];
    if (settings.importImages && context.annotation.hasImage) {
      if (!dataDirectory || !isAbsolute(dataDirectory)) throw new Error('Set the absolute Zotero data directory in plugin settings to import image and ink annotations.');
      const libraryPath = context.zt.libraryType === 'group' ? ['groups', String(context.zt.libraryID)] : ['library'];
      const imagePath = join(dataDirectory, 'cache', ...libraryPath, `${context.zt.itemKey}.png`);
      let bytes: Uint8Array | undefined;
      try { bytes = await readFile(imagePath); }
      catch (error) {
        if (!isObject(error) || error.code !== 'ENOENT') throw new Error(`Cannot read cached image at ${imagePath}.`, { cause: error });
        const missing = new Error(`Cached image ${context.zt.itemKey}.png is unavailable at ${imagePath}. Verify the Zotero data directory and open the attachment in Zotero to generate its annotation images.`, { cause: error });
        if (!onMissingImage) throw missing;
        onMissingImage(missing);
      }
      if (bytes) {
        if (Buffer.from(bytes.slice(0, 8)).toString('hex') !== '89504e470d0a1a0a') throw new Error(`Cached image ${context.zt.itemKey}.png is not a PNG file.`);
        assets.push({ key: 'image', kind: 'image', extension: 'png', bytes });
      }
    }
    if (settings.importAttachment) {
      const fileURL = new URL(await client.attachmentFileURL(context.raw.attachment));
      if (fileURL.protocol !== 'file:' || (fileURL.hostname && fileURL.hostname !== 'localhost')) throw new Error('Zotero did not return a local attachment file.');
      const path = fileURLToPath(fileURL);
      const extension = extname(path).slice(1).toLowerCase();
      if (!/^[a-z0-9]{1,12}$/.test(extension)) throw new Error('The attachment has no supported filename extension.');
      assets.push({ key: context.zt.attachmentKey, kind: 'attachment', extension, bytes: await readFile(path) });
    }
    return assets;
  };
}
