import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createAssetLoader } from '../src/assets';
import { defaultSettings } from '../src/defaults';
import { AnnotationExporter } from '../src/exporter';
import type { MissingImagePolicy } from '../src/types';
import { ZoteroClient, localEndpoint, type HttpResponse } from '../src/zotero';
import { fixture, MemoryVault, png, schema } from './fixtures';

function response(payload: unknown, headers: Record<string, string> = {}): HttpResponse { return { status: 200, text: JSON.stringify(payload), headers }; }

describe('Zotero local API', () => {
  it('loads tag colors separately from records and treats a missing setting as uncolored', async () => {
    const settings = defaultSettings(); settings.libraryType = 'group'; settings.libraryID = '77';
    const client = new ZoteroClient(settings, async url => {
      expect(url).toBe('http://127.0.0.1:23119/api/groups/77/settings/tagColors');
      return response({ value: [{ name: 'topic', color: '#FF0000' }], version: 9 });
    });
    expect(await client.loadTagLibraries()).toEqual([{ library: { type: 'group', id: 77 }, colors: [{ name: 'topic', color: '#ff0000' }] }]);
    expect(await new ZoteroClient(settings, async () => ({ status: 404, text: 'Setting not found', headers: { 'Zotero-Server-ID': 'test-instance' } })).loadTagLibraries()).toEqual([{ library: { type: 'group', id: 77 }, colors: [] }]);
    expect(await new ZoteroClient(settings, async () => ({ status: 404, text: 'No endpoint found', headers: {} })).loadTagLibraries()).toEqual([{ library: { type: 'group', id: 77 } }]);
    await expect(new ZoteroClient(settings, async () => ({ status: 500, text: '', headers: {} })).loadTagLibraries()).rejects.toThrow();
  });

  it('applies exclusions before exposing API records and raw context fields', async () => {
    const { records, collections } = fixture(), settings = defaultSettings();
    settings.globalFilters.tags.exclusions.rules = [{ field: 'tag', predicate: 'equals', value: 'theory' }];
    settings.globalFilters.annotations.inclusions.rules = [{ field: 'key', predicate: 'equals', value: 'ANNOT001' }];
    const client = new ZoteroClient(settings, async url => response(
      url.endsWith('/api/schema') ? schema : url.includes('/collections?') ? collections : records));
    const catalog = await client.loadCatalog();
    expect(catalog.annotations).toHaveLength(1);
    expect(catalog.annotations[0]!.raw.annotation.data.tags).toEqual([]);
    expect(catalog.items.some(item => item.key === 'ANNOT002')).toBe(false);
  });

  it('reads the primary creator role from the local schema instead of assuming author', async () => {
    const { records, collections } = fixture();
    delete records[0]!.primaryCreatorType;
    records[0]!.data.itemType = 'film';
    records[0]!.data.creators = [{ creatorType: 'director', name: 'Film Collective' }, { creatorType: 'author', name: 'Writer' }];
    const client = new ZoteroClient(defaultSettings(), async url => response(
      url.endsWith('/api/schema') ? schema : url.includes('/collections?') ? collections : records));
    const context = (await client.loadCatalog()).annotations[0]!;
    expect(context.reference.authors?.list).toEqual(['Film Collective']);
    expect(context.reference.authorCreators?.list).toEqual(['Writer']);
  });

  it('paginates items and uses Better BibTeX citation keys', async () => {
    const settings = defaultSettings(); settings.betterBibtex = true;
    const { records, collections } = fixture();
    const filler = Array.from({ length: 98 }, (_, index) => ({ key: `F${String(index).padStart(7, '0')}`, version: 1, data: { itemType: 'note' } }));
    const items = [...records, ...filler];
    const urls: string[] = [];
    const client = new ZoteroClient(settings, async (url, options) => {
      urls.push(url);
      if (url.includes('json-rpc')) {
        expect(JSON.parse(options?.body ?? '').method).toBe('item.citationkey');
        return response({ result: { '1:PARENT01': 'newCiteKey' } });
      }
      if (url.endsWith('/api/schema')) return response(schema);
      const start = Number(new URL(url).searchParams.get('start'));
      return response(url.includes('/collections?') ? collections : items.slice(start, start + 100));
    });
    const catalog = await client.loadCatalog();
    expect(catalog.annotations).toHaveLength(2);
    expect(catalog.annotations[0]!.reference.citationKey).toBe('newCiteKey');
    expect(catalog.annotations[0]!.raw.reference!.data).not.toHaveProperty('citationKey');
    expect(urls.some(url => url.includes('start=100'))).toBe(true);
  });

  it('rejects malformed responses, nonlocal hosts, pagination drift, and reports optional BBT failure', async () => {
    expect(() => localEndpoint('https://example.com')).toThrow('local HTTP');
    expect(() => localEndpoint('http://localhost:23119@evil.test')).toThrow();
    const settings = defaultSettings();
    await expect(new ZoteroClient(settings, async () => response({ data: [] })).loadCatalog()).rejects.toThrow('array');
    const { records, collections } = fixture();
    settings.betterBibtex = true;
    const client = new ZoteroClient(settings, async url => url.includes('json-rpc') ? { status: 404, text: 'Setting not found', headers: { 'Zotero-Server-ID': 'test-instance' } } : response(url.endsWith('/api/schema') ? schema : url.includes('/collections?') ? collections : records));
    expect((await client.loadCatalog()).warnings[0]).toContain('Better BibTeX');
    const many = Array.from({ length: 100 }, (_, index) => ({ key: `F${String(index).padStart(7, '0')}`, version: 1, data: { itemType: 'note' } }));
    const changed = new ZoteroClient(defaultSettings(), async url => response(url.includes('/collections?') ? [] : url.includes('start=100') ? [] : many, { 'Last-Modified-Version': url.includes('start=100') ? '2' : '1' }));
    await expect(changed.loadCatalog()).rejects.toThrow('changed during loading');
  });
});

describe('local secondary assets', () => {
  it.each([
    ['abort', undefined, false], ['export', undefined, true],
    ['abort', 'export', true], ['export', 'abort', false],
  ] as [MissingImagePolicy, MissingImagePolicy | undefined, boolean][])('handles missing images with setting %s and override %s', async (saved, override, exportAnyway) => {
    const directory = await mkdtemp(join(tmpdir(), 'zan-missing-image-'));
    try {
      const settings = defaultSettings();
      expect(settings.missingImagePolicy).toBe('abort');
      settings.missingImagePolicy = saved; settings.zoteroDataDirectory = directory; settings.importAttachment = true;
      await writeFile(join(directory, 'source.pdf'), '%PDF-1.7');
      const client = new ZoteroClient(settings, async () => ({ status: 200, text: pathToFileURL(join(directory, 'source.pdf')).href, headers: {} }));
      const contexts = fixture().catalog.annotations;
      const vault = new MemoryVault();
      const exporter = new AnnotationExporter(vault, settings, createAssetLoader(settings, client));
      const path = (await exporter.destination(contexts[1]!)).path;
      vault.files.set(path, 'Existing image annotation');
      const result = await exporter.export(contexts, { missingImagePolicy: override });
      expect(settings.missingImagePolicy).toBe(saved);
      expect(result.created).toBe(1); // The highlight still exports in both modes.
      expect(result.updated).toBe(exportAnyway ? 1 : 0);
      expect(result.errors).toHaveLength(exportAnyway ? 0 : 1);
      expect(result.warnings).toHaveLength(exportAnyway ? 1 : 0);
      const message = (exportAnyway ? result.warnings : result.errors)[0]!;
      expect(message).toContain('lovelace2024 / ANNOT002');
      expect(message).toContain(join(directory, 'cache/library/ANNOT002.png'));
      if (exportAnyway) {
        const text = await vault.read(path);
        expect(text).toContain('Species richness across islands');
        expect(text).toContain('Original attachment]]');
        expect(text).toContain('^zotero-12345-ANNOT002');
        expect(text).not.toContain('.png');
        expect(new Uint8Array(await vault.readBinary('References/Annotations/_assets/lovelace2024-ANNOT002-ATTACH01.pdf'))).toEqual(new TextEncoder().encode('%PDF-1.7'));
      } else expect(await vault.read(path)).toBe('Existing image annotation');
      expect([...vault.files.keys()].some(name => name.endsWith('.png'))).toBe(false);
    } finally { await rm(directory, { recursive: true, force: true }); }
  });

  it('does not ignore corrupt images or missing original attachments when exporting without missing images', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'zan-invalid-image-'));
    try {
      const settings = defaultSettings(); settings.zoteroDataDirectory = directory; settings.missingImagePolicy = 'export';
      await mkdir(join(directory, 'cache/library'), { recursive: true });
      await writeFile(join(directory, 'cache/library/ANNOT002.png'), 'not a PNG');
      const client = new ZoteroClient(settings, async () => ({ status: 200, text: pathToFileURL(join(directory, 'missing.pdf')).href, headers: {} }));
      const vault = new MemoryVault();
      const exporter = new AnnotationExporter(vault, settings, createAssetLoader(settings, client));
      const context = fixture().catalog.annotations[1]!;
      const corrupt = await exporter.export([context]);
      expect(corrupt.errors[0]).toContain('not a PNG'); expect(corrupt.warnings).toEqual([]);
      await writeFile(join(directory, 'cache/library/ANNOT002.png'), png);
      settings.importAttachment = true;
      expect((await exporter.export([context])).errors[0]).toContain('missing.pdf');
      expect(vault.writes).toBe(0);
    } finally { await rm(directory, { recursive: true, force: true }); }
  });

  it('copies image caches for personal and group libraries and local original attachments', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'zan-assets-'));
    try {
      await mkdir(join(directory, 'cache/library'), { recursive: true });
      await mkdir(join(directory, 'cache/groups/12345'), { recursive: true });
      await writeFile(join(directory, 'cache/library/ANNOT002.png'), png);
      await writeFile(join(directory, 'cache/groups/12345/ANNOT002.png'), png);
      await writeFile(join(directory, 'source.pdf'), '%PDF-1.7');
      const settings = defaultSettings(); settings.importAttachment = true;
      const client = new ZoteroClient(settings, async () => ({ status: 200, text: pathToFileURL(join(directory, 'source.pdf')).href, headers: {} }));
      const loader = createAssetLoader(settings, client);
      const context = fixture().catalog.annotations[1]!;
      const assets = await loader(context, directory);
      expect(assets.map(asset => asset.extension)).toEqual(['png', 'pdf']);
      expect(new Uint8Array(assets[0]!.bytes)).toEqual(png);
      context.zt.libraryType = 'group';
      expect(new Uint8Array((await loader(context, directory))[0]!.bytes)).toEqual(png);
      await expect(loader(context, '')).rejects.toThrow('data directory');
      context.zt.itemKey = 'MISSING1';
      await expect(loader(context, directory)).rejects.toThrow('Cached image');
    } finally { await rm(directory, { recursive: true, force: true }); }
  });
});
