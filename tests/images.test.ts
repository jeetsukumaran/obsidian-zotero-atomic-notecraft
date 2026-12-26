import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createAssetLoader } from '../src/assets';
import { buildCatalog } from '../src/catalog';
import { defaultSettings, loadSettings } from '../src/defaults';
import { AnnotationExporter } from '../src/exporter';
import { templateFields } from '../src/template-fields';
import { Templates } from '../src/templates';
import { projectAnnotationCatalog } from '../src/workbench/model';
import { queryRows } from '../src/workbench/query';
import { renderTabular } from '../src/workbench/tabular';
import { fixture, MemoryVault, png } from './fixtures';

const directories: string[] = [];
afterEach(async () => { await Promise.all(directories.splice(0).map(path => rm(path, { recursive: true, force: true }))); });

async function setup(hasCachedImage = true) {
  const directory = await mkdtemp(join(tmpdir(), 'zan-images-')); directories.push(directory);
  await mkdir(join(directory, 'cache/library'), { recursive: true });
  if (hasCachedImage) await writeFile(join(directory, 'cache/library/ANNOT002.png'), png);
  const settings = defaultSettings(); settings.zoteroDataDirectory = directory;
  const { catalog } = fixture(settings);
  const source = { loadCatalog: async () => catalog, attachmentFileURL: async () => '' };
  const vault = new MemoryVault();
  const exporter = new AnnotationExporter(vault, settings, createAssetLoader(settings, source));
  return { settings, catalog, vault, exporter };
}

describe('annotation images in Liquid and notes', () => {
  it.each(['image', 'ink', 'highlight'])('exposes image presence for %s before any file reads', async kind => {
    const { records, collections } = fixture(); records[3]!.data.annotationType = kind;
    const context = buildCatalog(records, collections, defaultSettings()).annotations[1]!;
    const templates = new Templates(new MemoryVault());
    expect(context.annotation.hasImage).toBe(kind !== 'highlight');
    expect(context.annotation.image).toBeNull();
    expect(await templates.renderText('{% if annotation.hasImage %}Y{% else %}N{% endif %}', context)).toBe(kind === 'highlight' ? 'N' : 'Y');
    expect(await templates.renderText('{{ annotation.image | image_embed }}', context)).toBe('');
    expect(context.raw.annotation.data).not.toHaveProperty('hasImage');
  });

  it('exports the default image once before the comment, using the capitalized folders', async () => {
    const { settings, catalog, vault, exporter } = await setup();
    const original = JSON.stringify(catalog);
    const result = await exporter.export(catalog.annotations);
    expect(result.errors).toEqual([]);
    expect(settings.annotationsBase).toBe('References/Annotations');
    const path = 'References/Annotations/_assets/lovelace2024-ANNOT002-image.png';
    expect(Buffer.from(await vault.readBinary(path))).toEqual(Buffer.from(png));
    const body = await vault.read(result.notes[1]!.path);
    expect(body.split(`![[${path}]]`)).toHaveLength(2);
    expect(body.indexOf(`![[${path}]]`)).toBeLessThan(body.indexOf('> Species richness across islands'));
    expect(await vault.read(result.notes[0]!.path)).not.toContain('![[');
    expect(JSON.stringify(catalog)).toBe(original);
  });

  it('exposes resolved custom paths in body and property templates and retains the assets list', async () => {
    const { settings, catalog, exporter, vault } = await setup();
    settings.assetPathTemplate = '/Pictures/{{ annotation.key }}';
    settings.bodyTemplate = '{{ annotation.image | image_embed: 160 }}\n{{ assets.first.path }}';
    settings.properties = [{ name: 'image', template: '{{ annotation.image.path }}', type: 'text' }];
    const rendered = await exporter.renderMarkdown(catalog.annotations[1]!);
    expect(rendered.text).toContain('![[Pictures/ANNOT002.png|160]]');
    expect(rendered.text).toContain('image: Pictures/ANNOT002.png');
    expect(rendered.text).toContain('\nPictures/ANNOT002.png');
    expect(vault.writes).toBe(0);
  });

  it.each(['disabled', 'missing'] as const)('leaves image nil when %s, while retaining hasImage', async condition => {
    const { settings, catalog, exporter } = await setup(false);
    settings.importImages = condition !== 'disabled'; settings.missingImagePolicy = 'export';
    settings.bodyTemplate = '{{ annotation.hasImage }}:{% if annotation.image == nil %}nil{% endif %}:{{ annotation.image | image_embed: 160 }}';
    // A previous render must never leak its destination into the new scope.
    catalog.annotations[1]!.annotation.image = { path: 'old.png' };
    const rendered = await exporter.renderMarkdown(catalog.annotations[1]!);
    expect(rendered.text).toContain('true:nil:');
    expect(rendered.text).not.toContain('old.png');
    expect(rendered.warnings).toHaveLength(condition === 'missing' ? 1 : 0);
  });

  it('keeps the missing-image abort policy and rejects invalid embed widths', async () => {
    const { catalog, exporter, vault } = await setup(false);
    const result = await exporter.export([catalog.annotations[1]!]);
    expect(result.errors[0]).toContain('Cached image ANNOT002.png');
    expect(vault.writes).toBe(0);
    const templates = new Templates(vault);
    for (const width of [0, -1, 1.5]) await expect(templates.renderText(`{{ image | image_embed: ${width} }}`, { image: { path: 'image.png' } })).rejects.toThrow('positive integer');
    const fields = templateFields([]);
    for (const name of ['annotation.hasImage', 'annotation.image', 'annotation.image.path']) expect(fields.find(field => field.name === name)?.description).toBeTruthy();
    expect(templateFields(catalog.annotations).find(field => field.name === 'annotation.image')?.type).toBe('Object or empty');
  });
});

describe('image column settings and data', () => {
  it('keeps combined-column highlights searchable and exportable without loading images or rendering templates', async () => {
    const settings = defaultSettings(); settings.annotationWorkbenchSearchReference = false;
    settings.annotationWorkbenchColumns = [{ name: 'Highlight', content: 'highlight-or-image', template: '{{ invalid | invalid_filter }}' }];
    const { catalog } = fixture();
    // Image content takes precedence even if an external source supplies text too.
    catalog.annotations[1]!.annotation.highlight = 'Hidden image text';
    const rows = await projectAnnotationCatalog(catalog, settings, new Templates(new MemoryVault()));
    const highlight = catalog.annotations[0]!.annotation.highlight;
    expect(rows.map(row => row.fields['column.Highlight'])).toEqual([highlight, '']);
    expect(queryRows(rows, { target: 'custom', text: 'Colonization', rules: [], join: 'all' })).toEqual([rows[0]!.id]);
    expect(queryRows(rows, { target: 'custom', text: 'Hidden image text', rules: [], join: 'all' })).toEqual([]);
    expect(JSON.parse(renderTabular(rows.map(row => row.fields), ['column.Highlight'], 'json'))).toEqual([{ 'column.Highlight': highlight }, { 'column.Highlight': '' }]);
  });

  it('projects image columns without rendering their unused templates or exposing transient URLs', async () => {
    const settings = defaultSettings(); settings.annotationWorkbenchSearchReference = false;
    settings.annotationWorkbenchColumns = [{ name: 'Image', content: 'image', template: '{{ invalid | invalid_filter }}' }];
    const templates = new Templates(new MemoryVault());
    const rows = await projectAnnotationCatalog(fixture().catalog, settings, templates);
    expect(rows.map(row => row.fields['column.Image'])).toEqual(['N', 'Y']);
    expect(rows.map(row => row.fields['annotation.hasImage'])).toEqual(['false', 'true']);
    expect(queryRows(rows, { target: 'custom', text: 'Y', rules: [], join: 'all' })).toEqual([]);
    settings.annotationWorkbenchColumns[0]!.content = 'has-image';
    const indicators = await projectAnnotationCatalog(fixture().catalog, settings, templates);
    expect(queryRows(indicators, { target: 'custom', text: 'Y', rules: [], join: 'all' })).toEqual([indicators[1]!.id]);
  });
});
