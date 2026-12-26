import { describe, expect, it } from 'vitest';
import { buildCatalog } from '../src/catalog';
import { defaultSettings } from '../src/defaults';
import { templateFields } from '../src/template-fields';
import { Templates } from '../src/templates';
import { projectAnnotationCatalog } from '../src/workbench/model';
import { queryRows } from '../src/workbench/query';
import { fixture, MemoryVault } from './fixtures';

const compiledFields = [
  ['annotation.compiledText', 'A highlight.\nSecond line.\nA comment.'],
  ['reference.compiledTitleAbstract', 'Island evidence\nA <b>diversity</b> result.\nSecond line.'],
  ['reference.compiledTitleAbstractCreators', 'Island evidence\nA <b>diversity</b> result.\nSecond line.\nAda Lovelace, Research Collective'],
  ['reference.compiledTitleAbstractTags', 'Island evidence\nA <b>diversity</b> result.\nSecond line.\nislands, evolution'],
  ['reference.compiledTitleAbstractCollectionNames', 'Island evidence\nA <b>diversity</b> result.\nSecond line.\nIsland biogeography, Ecology'],
] as const;

function compiledFixture() {
  const { records, collections } = fixture();
  records[0]!.data.title = '  Island evidence  ';
  records[0]!.data.abstractNote = '\nA <b>diversity</b> result.\nSecond line.  ';
  records[0]!.data.creators = [
    { creatorType: 'author', firstName: 'Ada', lastName: 'Lovelace' },
    { creatorType: 'editor', name: 'Research Collective' },
  ];
  records[0]!.data.collections = ['COLLECT2', 'COLLECT1'];
  records[2]!.data.annotationText = '  A highlight.\nSecond line. ';
  records[2]!.data.annotationComment = '\nA comment.  ';
  return { records, collections };
}

describe('compiled template fields', () => {
  it('renders each composition through Liquid without changing catalog data', async () => {
    const { records, collections } = compiledFixture();
    const before = structuredClone({ records, collections });
    const settings = defaultSettings();
    const context = buildCatalog(records, collections, settings).annotations[0]!;
    const templates = new Templates(new MemoryVault());
    const prepared = await templates.prepare(context, settings);
    for (const [field, expected] of compiledFields) {
      expect(await templates.renderText(`{{ ${field} }}`, context)).toBe(expected);
      expect(await templates.renderText(`{{ ${field} }}`, prepared)).toBe(expected);
    }
    expect(context.annotation.highlight).toBe(records[2]!.data.annotationText);
    expect(context.reference.title).toBe(records[0]!.data.title);
    expect(context.reference.abstractNote).toBe(records[0]!.data.abstractNote);
    expect({ records, collections }).toEqual(before);
  });

  it.each([undefined, null, '', ' \n\t '])('renders empty strings when all components are missing or blank (%s)', async value => {
    const { records, collections } = compiledFixture();
    for (const [record, keys] of [
      [records[0]!, ['title', 'abstractNote']],
      [records[2]!, ['annotationText', 'annotationComment']],
    ] as const) {
      for (const key of keys) {
        if (value === undefined) delete record.data[key];
        else record.data[key] = value;
      }
    }
    records[0]!.data.creators = []; records[0]!.data.tags = []; records[0]!.data.collections = [];
    const context = buildCatalog(records, collections, defaultSettings()).annotations[0]!;
    const templates = new Templates(new MemoryVault());
    for (const [field] of compiledFields) expect(await templates.renderText(`{{ ${field} }}`, context)).toBe('');
    expect(context.annotation.compiledText).toBe('');
    expect(context.reference.compiledTitleAbstract).toBe('');
  });

  it('omits empty components without separators at the ends', async () => {
    const { records, collections } = compiledFixture();
    delete records[0]!.data.title; records[0]!.data.abstractNote = '  Abstract only  ';
    delete records[2]!.data.annotationText;
    const context = buildCatalog(records, collections, defaultSettings()).annotations[0]!;
    const templates = new Templates(new MemoryVault());
    expect(await templates.renderText('{{ annotation.compiledText }}', context)).toBe('A comment.');
    expect(await templates.renderText('{{ reference.compiledTitleAbstract }}', context)).toBe('Abstract only');
    expect(await templates.renderText('{{ reference.compiledTitleAbstractCreators }}', context)).toBe('Abstract only\nAda Lovelace, Research Collective');
    expect(await templates.renderText('{{ reference.compiledTitleAbstractTags }}', context)).toBe('Abstract only\nislands, evolution');
    expect(await templates.renderText('{{ reference.compiledTitleAbstractCollectionNames }}', context)).toBe('Abstract only\nIsland biogeography, Ecology');
  });

  it('uses standalone attachment metadata for compiled reference fields', async () => {
    const { records, collections } = compiledFixture();
    delete records[1]!.data.parentItem;
    const context = buildCatalog(records, collections, defaultSettings()).annotations[0]!;
    expect(context.reference).toMatchObject({ key: 'ATTACH01', itemType: 'attachment' });
    const templates = new Templates(new MemoryVault());
    for (const [field, expected] of compiledFields) {
      expect(await templates.renderText(`{{ ${field} }}`, context)).toBe(field.startsWith('reference.') ? 'Article PDF' : expected);
    }
  });

  it('lists all compiled fields in the settings browser with or without loaded annotations', () => {
    for (const contexts of [[], fixture().catalog.annotations]) {
      const fields = templateFields(contexts);
      for (const [name] of compiledFields) {
        expect(fields.find(field => field.name === name)).toMatchObject({ name, type: 'Text', description: expect.stringContaining('newline') });
      }
    }
  });

  it.each(compiledFields)('supports %s in display templates, hidden search templates and field filters', async (name, expected) => {
    const { records, collections } = compiledFixture();
    const settings = defaultSettings();
    settings.annotationWorkbenchColumns = [{ name: 'Compiled', template: `{{ ${name} }}` }];
    settings.annotationWorkbenchSearchFields = [{ name: 'Compiled', template: `{{ ${name} }}` }];
    settings.annotationWorkbenchSearchReference = false; settings.annotationWorkbenchSearchColumns = false;
    const catalog = buildCatalog(records, collections, settings);
    const templates = new Templates(new MemoryVault());
    const rows = await projectAnnotationCatalog(catalog, settings, templates);
    expect(rows[0]!.columns).toEqual([expected]);
    expect(Object.values(rows[0]!.customSearch)).toEqual([expected]);
    expect(rows[0]!.fields[name]).toBe(expected);
    expect(queryRows(rows, { target: 'custom', text: expected, join: 'all', rules: [] })).toContain(rows[0]!.id);
    expect(queryRows(rows, { target: 'custom', text: '', join: 'all', rules: [{ field: name, mode: 'contains', value: expected, negate: false }] })).toContain(rows[0]!.id);
    settings.annotationWorkbenchSearchFields = []; settings.annotationWorkbenchSearchColumns = true;
    const displayed = await projectAnnotationCatalog(catalog, settings, templates);
    expect(Object.values(displayed[0]!.customSearch)).toEqual([expected]);
    expect(queryRows(displayed, { target: 'custom', text: expected, join: 'all', rules: [] })).toContain(rows[0]!.id);
  });
});
