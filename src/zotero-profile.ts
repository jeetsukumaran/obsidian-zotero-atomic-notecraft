import { access, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { errorMessage, type DeviceSettings } from './types';

export interface ZoteroProfile { name: string; directory: string; isDefault: boolean; }
export interface ZoteroLocation {
  profileDirectory: string;
  dataDirectory: string;
  databasePath: string;
  baseAttachmentPath: string;
  httpPort: number | null;
  profiles: ZoteroProfile[];
  warnings: string[];
}

export function parseProfiles(text: string, root: string): ZoteroProfile[] {
  const sections: Record<string, string>[] = [];
  let section: Record<string, string> | undefined;
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*\[/.test(line)) {
      section = /^\s*\[Profile\d+\]\s*$/.test(line) ? {} : undefined;
      if (section) sections.push(section);
    } else {
      const pair = /^\s*([^=;#]+?)\s*=\s*(.*?)\s*$/.exec(line);
      if (section && pair) section[pair[1]!] = pair[2]!;
    }
  }
  return sections.filter(row => row.Path).map(row => ({
    name: row.Name || row.Path!,
    directory: row.IsRelative === '1' ? resolve(root, row.Path!) : row.Path!,
    isDefault: row.Default === '1',
  }));
}

/** prefs.js is data here, never executable JavaScript. */
export function parsePreferences(text: string): Map<string, string | number | boolean> {
  const result = new Map<string, string | number | boolean>();
  for (const line of text.split(/\r?\n|\r/)) {
    const match = /^\s*user_pref\(\s*("(?:[^"\\]|\\.)*")\s*,\s*(.+)\)\s*;\s*$/.exec(line);
    if (!match) continue;
    try {
      const key: unknown = JSON.parse(match[1]!);
      const value: unknown = JSON.parse(match[2]!);
      if (typeof key === 'string' && (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')) result.set(key, value);
    } catch { /* Ignore non-preference lines without evaluating them. */ }
  }
  return result;
}

async function profilesRoot(home: string): Promise<string> {
  if (process.platform === 'win32') return join(process.env.APPDATA || join(home, 'AppData', 'Roaming'), 'Zotero', 'Zotero');
  if (process.platform === 'darwin') return join(home, 'Library', 'Application Support', 'Zotero');
  const legacy = join(home, '.zotero', 'zotero');
  if (process.env.MOZ_LEGACY_HOME?.startsWith('1')) return legacy;
  try { await access(legacy); return legacy; }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  return join(process.env.XDG_CONFIG_HOME || join(home, '.config'), 'zotero', 'zotero');
}

export async function resolveZoteroLocation(device: DeviceSettings, environment: { home?: string; profilesRoot?: string } = {}): Promise<ZoteroLocation> {
  const home = environment.home ?? homedir();
  const root = environment.profilesRoot ?? await profilesRoot(home);
  const warnings: string[] = [];
  let profiles: ZoteroProfile[] = [];
  try { profiles = parseProfiles(await readFile(join(root, 'profiles.ini'), 'utf8'), root); }
  catch (error) { if (!device.profileDirectory) warnings.push(`Could not read Zotero profiles.ini: ${errorMessage(error)}`); }
  const profileDirectory = device.profileDirectory.trim() || (profiles.find(profile => profile.isDefault) ?? profiles.at(-1))?.directory || '';
  let prefs = new Map<string, string | number | boolean>();
  if (profileDirectory) {
    if (!isAbsolute(profileDirectory)) throw new Error('Zotero profile must be an absolute directory path.');
    try { prefs = parsePreferences(await readFile(join(profileDirectory, 'prefs.js'), 'utf8')); }
    catch (error) {
      if (device.profileDirectory && !device.dataDirectory) throw new Error(`Cannot read the selected Zotero profile: ${errorMessage(error)}`);
      warnings.push(`Could not read Zotero prefs.js: ${errorMessage(error)}`);
    }
  }
  const pref = (key: string) => prefs.get(`extensions.zotero.${key}`);
  const configuredData = pref('dataDir');
  const dataDirectory = device.dataDirectory.trim() || (pref('useDataDir') === true && typeof configuredData === 'string' && configuredData ? configuredData : join(home, 'Zotero'));
  if (!isAbsolute(dataDirectory)) throw new Error('Zotero data directory must be an absolute directory path.');
  const databasePath = join(dataDirectory, 'zotero.sqlite');
  try { await access(databasePath); }
  catch { throw new Error(`Zotero database not found at ${databasePath}. Select a Zotero profile or set the data directory override.`); }
  const port = pref('httpServer.port');
  return {
    profileDirectory, dataDirectory, databasePath, profiles, warnings,
    baseAttachmentPath: typeof pref('baseAttachmentPath') === 'string' ? String(pref('baseAttachmentPath')) : '',
    httpPort: port === -1 ? null : typeof port === 'number' && Number.isInteger(port) && port > 0 && port <= 65535 ? port : 23119,
  };
}
