import { describe, expect, it } from 'vitest';
import { defaultSettings, loadSettings } from '../src/defaults';
import { Templates } from '../src/templates';
import { buildCatalog } from '../src/catalog';
import { selectionRows } from '../src/selection';
import { parse } from 'yaml';
import { AnnotationExporter } from '../src/exporter';
import type { Fields, PropertyType } from '../src/types';
import { fixture, MemoryVault } from './fixtures';

describe('default reference authors', () => {
  it.each<[string, Fields[], string[], string[]]>([
    ['mixed roles', [
      { creatorType: 'editor', firstName: 'Pat', lastName: 'Smith' },
      { creatorType: 'author', firstName: 'Jane', lastName: 'Doe' },
      { creatorType: 'author', name: 'Institute: "Ecology"' },
    ], ['Jane Doe', 'Institute: "Ecology"'], ['Pat Smith', 'Jane Doe', 'Institute: "Ecology"']],
    ['non-author roles', [
      { creatorType: 'director', firstName: 'Alex', lastName: 'Jones' },
      { creatorType: 'editor', name: 'Editorial Board' },
    ], ['Editorial Board'], ['Alex Jones', 'Editorial Board']],
    ['fallback to all creators', [{ creatorType: 'translator', name: 'Translation Team' }], [], ['Translation Team']],
    ['no creators', [], [], []],
  ])('exports authors or falls back to creators as a YAML list for %s', async (_label, creators, authors, names) => {
    const settings = defaultSettings();
    const { records, collections } = fixture();
    records[0]!.data.creators = creators;
    const context = buildCatalog(records, collections, settings).annotations[0]!;
    expect(context.reference.creators?.raw).toEqual(creators);
    expect(context.reference.authors?.list).toEqual(authors);
    expect(context.reference.creators?.list).toEqual(names);
    expect(selectionRows([context], collections, 'reference')[0]!.detail).toContain(names.join(', '));
    const result = await new Templates(new MemoryVault()).properties(settings, context);
    expect(result['reference-authors']).toEqual(authors.length ? authors : names);
  });
});

describe('explicit tag property mappings', () => {
  it('exports the requested Keyword mapping as a list without a json filter', async () => {
    const settings = defaultSettings();
    settings.properties = [{ name: 'Keyword', template: '{{ annotation.tagsCombined.list }}', type: 'list' }];
    settings.globalFilters.tags.exclusions.rules = [{ field: 'tag', predicate: 'starts-with', value: 'private/' }];
    const { records, collections } = fixture();
    records[0]!.data.tags = [{ tag: 'Z/parent, topic' }, { tag: 'private/parent' }];
    records[2]!.data.tags = [{ tag: 'Z/child topic' }, { tag: 'Z/parent, topic' }];
    const context = buildCatalog(records, collections, settings).annotations[0]!;
    const templates = new Templates(new MemoryVault(), { ...defaultSettings(), propertyErrorPolicy: 'stop' });
    expect(await templates.properties(settings, context)).toEqual({ Keyword: ['Z/parent, topic', 'Z/child topic'] });
    settings.properties = [];
    expect(await templates.properties(settings, context)).toEqual({});
    expect(context.annotation.tags.list).toEqual(['Z/child topic', 'Z/parent, topic']);
  });

  it('preserves filtered lists and empty lists for arbitrary property names', async () => {
    const templates = new Templates(new MemoryVault(), { ...defaultSettings(), propertyErrorPolicy: 'stop' });
    expect(await templates.renderProperties([
      { name: 'Authors', type: 'list', template: '{{ names | uniq }}' },
      { name: 'Empty', type: 'list', template: '{{ emptyValues }}' },
    ], { names: ['A, B', 'A, B', 'C'], emptyValues: [] })).toEqual({ Authors: ['A, B', 'C'], Empty: [] });
  });

  it('round-trips explicit types without adding removed property mappings', () => {
    const settings = defaultSettings();
    settings.properties = [{ name: 'keywords', type: 'list', template: '{{ annotation.tagsCombined.list }}' }];
    expect(loadSettings(JSON.parse(JSON.stringify(settings)))).toEqual(settings);
    expect(loadSettings({ properties: [] }).properties).toEqual([]);
  });
});

describe('property types', () => {
  const templates = new Templates(new MemoryVault(), { ...defaultSettings(), propertyErrorPolicy: 'stop' });
  const property = async (type: PropertyType, template: string, context: object = {}) =>
    (await templates.renderProperties([{ name: type === 'tags' ? 'tags' : 'value', type, template }], context))[type === 'tags' ? 'tags' : 'value'];

  it.each(['00123', '1984', 'true', 'null', 'A: title', '[apple, pear]', '[[A note]]', 'one\ntwo', '"quoted"'])('preserves Text input %s literally', async value => {
    expect(await property('text', value)).toBe(value);
    expect(await property('text', '{{ value }}', { value })).toBe(value);
  });

  it('stores arrays and objects deliberately as JSON text', async () => {
    expect(await property('text', '{{ value }}', { value: ['A, B', 'C'] })).toBe('["A, B","C"]');
    expect(await property('text', '{{ value }}', { value: { title: 'A: B' } })).toBe('{"title":"A: B"}');
    expect(await property('text', '{{ false }}')).toBe('false');
    expect(await property('text', '{{ 42 }}')).toBe('42');
  });

  it.each<PropertyType>(['text', 'list', 'number', 'checkbox', 'date', 'datetime', 'tags'])('handles missing and blank %s values', async type => {
    const expected = type === 'text' ? '' : type === 'list' || type === 'tags' ? [] : null;
    expect(await property(type, '')).toEqual(expected);
    expect(await property(type, '{{ missing }}')).toBeUndefined();
  });

  it('preserves native list values without guessing the types of their strings', async () => {
    const value = ['00123', 'true', '[topic]', 'Smith, Jane', ' two words ', 'line one\nline two', 42, false, null];
    expect(await property('list', ' \n {{ value }} \n ', { value })).toEqual(value);
    expect(await property('list', '{{ value | uniq }}', { value: ['A', 'A', 'B'] })).toEqual(['A', 'B']);
    expect(await property('list', '{{ value }}', { value: [] })).toEqual([]);
    expect(await property('list', '{{ false }}')).toEqual([false]);
    expect(await property('list', '{{ 42 }}')).toEqual([42]);
  });

  it('uses one text item per line without splitting punctuation or parsing YAML', async () => {
    expect(await property('list', 'Smith, Jane\n[[A note]]\ntrue\n42\n\nA: B\n[apple, pear]'))
      .toEqual(['Smith, Jane', '[[A note]]', 'true', '42', 'A: B', '[apple, pear]']);
    expect(await property('list', '- apple\n- pear')).toEqual(['- apple', '- pear']);
    expect(await property('list', '{{ value | json }}', { value: ['A', 'B'] })).toEqual(['["A","B"]']);
  });

  it('keeps list results through conditions, assignments, includes, and render tags', async () => {
    const vault = new MemoryVault();
    vault.files.set('names.md', '\n{{ names }}\n');
    const engine = new Templates(vault);
    for (const template of [
      '{% if enabled %}\n  {{ names }}\n{% endif %}',
      '{% assign selected = names | uniq %}\n{{ selected }}',
      '{% include "names" %}',
      '{% render "names", names: names %}',
    ]) {
      expect(await engine.renderProperties([{ name: 'names', type: 'list', template }], { enabled: true, names: ['A, B', 'C'] }))
        .toEqual({ names: ['A, B', 'C'] });
    }
    expect(await property('list', '{% for name in names %}[[{{ name }}]]\n{% endfor %}', { names: ['A, B', 'C'] }))
      .toEqual(['[[A, B]]', '[[C]]']);
    expect(await property('list', '{% if false %}{{ names }}{% endif %}', { names: ['A'] })).toEqual([]);
  });

  it.each<[PropertyType, string, unknown]>([
    ['number', '42', 42], ['number', '-1.5e2', -150], ['number', '{{ count | plus: 2 }}', 5],
    ['checkbox', 'false', false], ['checkbox', '{{ true }}', true],
    ['checkbox', '{% if count > 2 %}true{% else %}false{% endif %}', true],
    ['date', '2024-02-29', '2024-02-29'], ['date', '{{ date }}', '2024-02-29'],
    ['datetime', '2024-02-29T12:30', '2024-02-29T12:30'],
    ['datetime', '2024-02-29 12:30:05', '2024-02-29T12:30:05'],
    ['datetime', '2024-02-29T12:30:05Z', '2024-02-29T12:30:05Z'],
    ['datetime', '2024-02-29T12:30:05-08:00', '2024-02-29T12:30:05-08:00'],
  ])('converts %s from %s', async (type, template, expected) => {
    expect(await property(type, template, { count: 3, date: '2024-02-29' })).toBe(expected);
  });

  it.each<[PropertyType, string]>([
    ['number', 'not a number'], ['number', 'Infinity'], ['number', '1e999'], ['number', '"42"'], ['number', '{{ true }}'],
    ['checkbox', 'yes'], ['checkbox', '0'], ['checkbox', '"false"'],
    ['date', '2023-02-29'], ['date', '2024-05'], ['date', 'tomorrow'],
    ['datetime', '2024-02-30T12:00'], ['datetime', '2024-01-01T25:00'], ['datetime', '2024-01-01'],
    ['list', '{{ nested }}'], ['tags', '{{ nested }}'],
  ])('rejects invalid %s input %s with the property name', async (type, template) => {
    await expect(property(type, template, { nested: [{ tag: 'a' }] })).rejects.toThrow(`Property “${type === 'tags' ? 'tags' : 'value'}”`);
  });

  it('only normalizes tag spelling for the Tags type', async () => {
    const value = ['two words', 'one, two', '[topic]', '1984', '#topic//child/', 'TOPIC/CHILD', 'évolution/生態', '👩🏽‍🔬'];
    expect(await property('tags', '{{ value }}', { value })).toEqual(['two-words', 'one-two', 'topic', 'tag-1984', 'topic/child', 'évolution/生態', '👩🏽‍🔬']);
    expect(await templates.renderProperties([{ name: 'keywords', type: 'text', template: 'one, two' }], {})).toEqual({ keywords: 'one, two' });
    expect(await templates.renderProperties([{ name: 'keywords', type: 'list', template: '{{ value }}' }], { value })).toEqual({ keywords: value });
  });

  it('validates reserved names, duplicate names, and obsolete types', async () => {
    for (const name of ['tags', 'aliases', 'cssclasses']) {
      await expect(templates.renderProperties([{ name, type: 'text', template: 'x' }], {})).rejects.toThrow('requires');
    }
    await expect(templates.renderProperties([{ name: 'other', type: 'tags', template: 'x' }], {})).rejects.toThrow('cannot use Tags');
    await expect(templates.renderProperties([{ name: 'x', type: 'text', template: '' }, { name: 'x', type: 'list', template: '' }], {})).rejects.toThrow('more than once');
    await expect(templates.renderProperties([{ name: 'x', type: 'yaml' as PropertyType, template: '' }], {})).rejects.toThrow('choose a property type');
    await expect(templates.renderProperties([{ name: 'bad\nname', type: 'text', template: '' }], {})).rejects.toThrow('no newlines');
  });

  it('serializes typed annotation properties and stops invalid exports before writes', async () => {
    const settings = defaultSettings();
    settings.propertyErrorPolicy = 'stop';
    settings.properties = [
      { name: 'title', type: 'text', template: '1984' },
      { name: 'count', type: 'number', template: '42' },
      { name: 'checked', type: 'checkbox', template: 'false' },
      { name: 'names', type: 'list', template: 'Smith, Jane\n[[A note]]' },
      { name: 'empty', type: 'number', template: '{{ missing }}' },
    ];
    const vault = new MemoryVault();
    const exporter = new AnnotationExporter(vault, settings, async () => []);
    const context = fixture().catalog.annotations[0]!;
    const markdown = await exporter.renderMarkdown(context);
    expect(parse(markdown.text.split('---\n')[1]!)).toEqual({ title: '1984', count: 42, checked: false, names: ['Smith, Jane', '[[A note]]'] });
    settings.properties[1]!.template = 'not a number';
    expect((await exporter.export([context])).errors[0]).toContain('Property “count” (Number)');
    expect(vault.writes).toBe(0);
  });
});
