import { isObject, type TagColor } from './types';

/** Zotero stores ordered color assignments independently of item tag arrays. */
export function parseTagColors(value: unknown): TagColor[] {
  if (!Array.isArray(value)) {
    throw new Error('Zotero returned invalid tag colors.');
  }
  const colors = value.map((entry: unknown) => {
    if (!isObject(entry) || typeof entry.name !== 'string' || !entry.name.trim()
      || typeof entry.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(entry.color)) throw new Error('Zotero returned invalid tag colors.');
    return { name: entry.name.trim().normalize(), color: entry.color.toLowerCase() };
  });
  if (new Set(colors.map(entry => entry.name)).size !== colors.length) throw new Error('Zotero returned duplicate tag color names.');
  return colors;
}
