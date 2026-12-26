import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { buildCatalog } from '../src/catalog';
import { defaultSettings } from '../src/defaults';
import { AnnotationExporter } from '../src/exporter';
import { defaultNoteLinkMapping } from '../src/note-links';
import { CitationNoteExporter, citationNoteTargets } from '../src/citation-notes';
import { Templates } from '../src/templates';
import { projectAnnotationCatalog } from '../src/workbench/model';
import { fixture, MemoryVault } from './fixtures';

function setup() {
  const settings = defaultSettings(), vault = new MemoryVault();
  settings.filenameTemplate = '{{ annotation.key }}';
  settings.annotationsBase = 'Annotations';
  const { catalog } = fixture(settings);
  const context = catalog.annotations[0]!;
  const templates = new Templates(vault, settings);
  return { settings, vault, catalog, context, templates,
    annotations: new AnnotationExporter(vault, settings, async () => []), references: new CitationNoteExporter(vault, settings) };
}

describe('vault note path variables', () => {
  it('resolves both paths in annotation Liquid templates and workbench columns without creating notes', async () => {
    const { settings, templates, catalog, context, vault } = setup();
    const before = JSON.stringify(context);
    const template = '{{ citationNote.vaultNotePath }} | {{ annotation.vaultNotePath }}';
    const expected = 'Sources/Notes/lovelace2024/@lovelace2024.md | Annotations/ANNOT001.md';
    expect(await templates.renderText(template, context)).toBe(expected);
    settings.annotationWorkbenchColumns = [{ name: 'Destinations', template }];
    settings.annotationWorkbenchSearchFields = [{ name: 'Citation-note path', template: '{{ citationNote.vaultNotePath }}' }];
    const rows = await projectAnnotationCatalog(catalog, settings, templates);
    expect(rows[0]!.columns).toEqual([expected]);
    expect(rows[0]!.fields['search.Citation-note path']).toBe('Sources/Notes/lovelace2024/@lovelace2024.md');
    expect(vault.writes).toBe(0);
    expect(JSON.stringify(context)).toBe(before);
  });

  it('uses the same citation-note path for generation, annotation properties, file templates, and link profiles', async () => {
    const { settings, templates, context, annotations, references, vault } = setup();
    settings.citationNoteFilenameSource = 'file'; settings.citationNoteFilenameTemplatePath = 'Templates/reference-name.md';
    vault.files.set('Templates/reference-name.md', '{% include "./reference-part" %}');
    vault.files.set('Templates/reference-part.md', '/References/{{ reference.key }}');
    const path = 'References/PARENT01.md';
    settings.filenameTemplate = '{{ citationNote.vaultNotePath | remove: ".md" }}/{{ annotation.key }}';
    settings.properties = [{ name: 'reference', template: '[[{{ citationNote.vaultNotePath }}]]', type: 'text' },
      { name: 'self', template: '{{ annotation.vaultNotePath }}', type: 'text' }];
    settings.bodySource = 'file'; settings.bodyTemplatePath = 'Templates/{{ citationNote.vaultNotePath }}';
    vault.files.set(`Templates/${path}`, '[[{{ citationNote.vaultNotePath }}]]\n{{ annotation.vaultNotePath }}');
    const profile = defaultNoteLinkMapping(); profile.propertyName = 'topics';
    profile.baseDirectory = '{{ citationNote.vaultNotePath | remove: ".md" }}/Topics';
    profile.linkedNote.create = true;
    profile.linkedNote.template = '{{ citationNote.vaultNotePath }}\n{{ annotation.vaultNotePath }}';
    settings.annotationNoteLinks = [profile];
    expect((await references.export([context])).notes[0]!.path).toBe(path);
    const result = await annotations.export([context]);
    expect(result.errors).toEqual([]);
    const annotationPath = result.notes[0]!.path;
    expect(annotationPath).toBe('Annotations/References/PARENT01/ANNOT001.md');
    const text = await vault.read(annotationPath);
    expect(parse(text.split('---\n')[1]!)).toMatchObject({ reference: `[[${path}]]`, self: annotationPath });
    expect(text).toContain(`[[${path}]]\n${annotationPath}`);
    expect(await vault.read('References/PARENT01/Topics/theory.md')).toContain(`${path}\n${annotationPath}`);
    expect(await templates.renderText('{{ citationNote.vaultNotePath }}', context)).toBe(path);
  });

  it('retains generation overrides and re-evaluates paths after settings or template files change', async () => {
    const { settings, templates, context, annotations, references, vault } = setup();
    const annotationNote = await annotations.destination(context, 'Chosen');
    expect(await templates.renderText('{{ annotation.vaultNotePath }}', annotationNote.context!)).toBe('Chosen/ANNOT001.md');
    const reference = await references.destination(citationNoteTargets([context]).references[0]!, 'Chosen citation notes');
    expect(await templates.renderText('{{ citationNote.vaultNotePath }}', reference.context)).toBe('Chosen citation notes/lovelace2024/@lovelace2024.md');
    settings.citationNotesBase = 'Changed';
    expect(await templates.renderText('{{ citationNote.vaultNotePath }}', context)).toBe('Changed/lovelace2024/@lovelace2024.md');
    settings.citationNoteFilenameSource = 'file'; settings.citationNoteFilenameTemplatePath = 'name.md';
    vault.files.set('name.md', 'First');
    expect(await templates.renderText('{{ citationNote.vaultNotePath }}', context)).toBe('Changed/First.md');
    vault.files.set('name.md', 'Second');
    expect(await templates.renderText('{{ citationNote.vaultNotePath }}', context)).toBe('Changed/Second.md');
  });

  it('supports noncircular path use in titles and headings and rejects actual dependency cycles', async () => {
    const { settings, templates, context, annotations, references, vault } = setup();
    settings.citationNoteTitleTemplate = '{{ citationNote.vaultNotePath }}';
    settings.headingTemplate = '{{ annotation.vaultNotePath }}';
    expect((await annotations.destination(context)).title).toBe('Annotations/ANNOT001.md');
    const reference = citationNoteTargets([context]).references[0]!;
    expect((await references.destination(reference)).title).toBe('Sources/Notes/lovelace2024/@lovelace2024.md');
    settings.citationNoteFilenameSource = 'file'; settings.citationNoteFilenameTemplatePath = 'cycle.md';
    vault.files.set('cycle.md', '{{ citationNote.title }}');
    await expect(templates.renderText('{{ citationNote.vaultNotePath }}', context)).rejects.toThrow(/Circular note-template dependency: citationNote.vaultNotePath → citationNote.title → citationNote.vaultNotePath/);
    settings.citationNoteTitleTemplate = '{{ reference.title }}';
    settings.filenameTemplate = '{{ annotation.heading }}';
    await expect(annotations.destination(context)).rejects.toThrow(/annotation.vaultNotePath → annotation.heading → annotation.vaultNotePath/);
  });

  it('does not resolve unused destinations or leak annotation data into a citation-note destination', async () => {
    const { settings, templates, context, catalog } = setup();
    settings.citationNoteFilenameTemplate = '{% broken'; settings.filenameTemplate = '';
    expect(await templates.renderText('{{ reference.title }}', context)).toBe('The evolution of island diversity');
    expect((await templates.prepare(context, settings)).annotation.heading).toBeTruthy();
    expect(await projectAnnotationCatalog(catalog, settings, templates)).toHaveLength(2);
    settings.citationNoteFilenameTemplate = '{{ annotation.key | default: reference.key }}';
    const paths = await Promise.all(catalog.annotations.map(item => templates.renderText('{{ citationNote.vaultNotePath }}', item)));
    expect(paths).toEqual(['Sources/Notes/PARENT01.md', 'Sources/Notes/PARENT01.md']);
  });

  it('resolves the citation-note path for standalone attachments and keeps prepared contexts cloneable', async () => {
    const { templates, context, settings } = setup();
    settings.headingTemplate = '{{ citationNote.vaultNotePath }}';
    const withReferencePath = await templates.prepare(context, settings);
    expect(withReferencePath.citationNote?.vaultNotePath).toBe('Sources/Notes/lovelace2024/@lovelace2024.md');
    expect(await templates.renderText('{{ citationNote.title }}', withReferencePath)).toBe('Lovelace, A. (2024). The evolution of island diversity.');
    const { records, collections } = fixture(settings);
    delete records[1]!.data.parentItem;
    const standalone = buildCatalog(records, collections, settings).annotations[0]!;
    expect(await templates.renderText('{{ citationNote.vaultNotePath }}', standalone)).toBe('Sources/Notes/ATTACH01/@ATTACH01.md');
    const prepared = await templates.prepare(standalone, settings);
    expect(() => structuredClone(prepared)).not.toThrow();
    expect(context.annotation.vaultNotePath).toBeUndefined();
  });
});
