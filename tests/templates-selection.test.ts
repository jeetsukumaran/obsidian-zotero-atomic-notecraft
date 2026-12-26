import { describe, expect, it } from 'vitest';
import { defaultSettings } from '../src/defaults';
import { buildCatalog } from '../src/catalog';
import { templateFields } from '../src/template-fields';
import { resolveVaultPath } from '../src/paths';
import { Templates } from '../src/templates';
import { matcher, selectAnnotations, selectionRows } from '../src/selection';
import { fixture, MemoryVault } from './fixtures';

describe('Liquid and paths', () => {
  it('sanitizes filenames with the default 80-byte limit or an explicit maximum', async () => {
    const templates = new Templates(new MemoryVault());
    const context = { title: 'x'.repeat(140) };
    expect(await templates.renderText('{{ title | sanitizeFilepath }}', context)).toBe('x'.repeat(80));
    expect(await templates.renderText('{{ title | sanitizeFilepath: 120 }}', context)).toBe('x'.repeat(120));
    expect(await templates.renderText('{{ title | sanitizeFilepath: 5 }}', { title: 'ééé' })).toBe('éé');
    expect(await templates.renderText('{{ title | sanitizeFilepath }}', { title: ' A/B: C? ' })).toBe('A-B- C-');
    await expect(templates.renderText('{{ title | sanitize }}', context)).rejects.toThrow('undefined filter');
    await expect(templates.renderText('{{ title | sanitizeFilepath: 0 }}', context)).rejects.toThrow('positive integer');
  });

  it.each(['heading', 'filename', 'assetPath', 'body'] as const)('supports full Liquid tags, filters, includes, and layouts in a %s template file', async kind => {
    const vault = new MemoryVault();
    vault.files.set('templates/body.md', '{% layout "templates/layout" %}{% block content %}{% for tag in reference.tags.list %}{{ tag | upcase }} {% endfor %}{% include "templates/partial" %}{% endblock %}');
    vault.files.set('templates/partial.md', '{{ reference.title }}');
    vault.files.set('templates/layout.md', 'BEFORE {% block content %}{% endblock %} AFTER');
    const settings = defaultSettings(); settings[`${kind}Source`] = 'file'; settings[`${kind}TemplatePath`] = '/templates/{{ "body" }}.md';
    const result = await new Templates(vault).renderTextTemplate(kind, settings, fixture().catalog.annotations[0]!);
    expect(result).toBe('BEFORE ISLANDS EVOLUTION The evolution of island diversity AFTER');
    vault.files.set('templates/body.md', '{% include "./partial" %}');
    expect(await new Templates(vault).renderTextTemplate(kind, settings, fixture().catalog.annotations[0]!)).toBe('The evolution of island diversity');
    settings[`${kind}Source`] = 'inline';
    settings[`${kind}Template`] = 'Inline {{ annotation.key }}';
    expect(await new Templates(vault).renderTextTemplate(kind, settings, fixture().catalog.annotations[0]!)).toBe('Inline ANNOT001');
  });

  it('rejects traversal and renders vault-rooted or base-relative paths', async () => {
    expect(resolveVaultPath('/notes/Test', 'References/Annotations', 'md')).toBe('notes/Test.md');
    expect(resolveVaultPath('nested/Test', 'References/Annotations', 'md')).toBe('References/Annotations/nested/Test.md');
    for (const path of ['../outside', '/.obsidian/data', 'a/../../b', 'C:\\data', 'a//b']) expect(() => resolveVaultPath(path)).toThrow();
    expect(resolveVaultPath('CON/a:b?c', '', 'md')).toBe('_CON/a-b-c.md');
    const templates = new Templates(new MemoryVault());
    await expect(templates.renderText('{% include "../outside" %}', {})).rejects.toThrow();
  });

  it('leaves lengths unchanged unless a final limit is supplied, preserving extensions and folders', async () => {
    const templates = new Templates(new MemoryVault());
    const filename = await templates.renderText('{{ title | sanitizeFilepath: 220 }}', { title: 'x'.repeat(240) });
    const folder = 'f'.repeat(200);
    expect(resolveVaultPath(filename, folder, 'md')).toBe(`${folder}/${'x'.repeat(220)}.md`);
    expect(resolveVaultPath(filename, folder, 'md', 12)).toBe(`${folder}/xxxxxxxxx.md`);
    expect(resolveVaultPath('éééé.PNG', 'assets', 'png', 9)).toBe('assets/éé.PNG');
    expect(() => resolveVaultPath('title', '', 'pdf', 4)).toThrow('too small');
    expect(() => resolveVaultPath('title', '', 'md', 0)).toThrow('positive integer');
  });

  it('evaluates explicit property templates using their declared property types', async () => {
    const settings = defaultSettings();
    const context = fixture().catalog.annotations[0]!;
    settings.properties.push({ name: 'identity', template: '{{ zt.stableID }}', type: 'text' });
    settings.properties.push({ name: 'native-tags', template: '{{ annotation.tags.raw | json }}', type: 'text' });
    settings.properties.push({ name: 'tag-list', template: '{{ annotation.tags.list }}', type: 'list' });
    const properties = await new Templates(new MemoryVault()).properties(settings, context);
    expect(properties['native-tags']).toBe('[{"tag":"theory"}]');
    expect(properties['tag-list']).toEqual(['theory']);
    expect(properties.identity).toBe('zotero-user-12345-ANNOT001');
    expect(properties['reference-citation-key']).toBe('lovelace2024');
    expect(context.raw.reference!.data).not.toHaveProperty('citationKey');
    expect(context.reference.citationKey).toBe('lovelace2024');
  });
});

describe('selection and catalog', () => {
  it('selects annotations directly, through references, and through descendant collections', () => {
    const { catalog, collections } = fixture();
    expect(selectAnnotations(catalog.annotations, 'annotation', new Set(['zotero-user-12345-ANNOT001']), collections, true)).toHaveLength(1);
    expect(selectAnnotations(catalog.annotations, 'reference', new Set(['user-12345:PARENT01']), collections, true)).toHaveLength(2);
    expect(selectAnnotations(catalog.annotations, 'collection', new Set(['user-12345:COLLECT1']), collections, true)).toHaveLength(2);
    expect(selectAnnotations(catalog.annotations, 'collection', new Set(['user-12345:COLLECT1']), collections, false)).toHaveLength(0);
  });

  it('matches any field and selected nested fields with fuzzy or regular expressions', () => {
    const { catalog, collections } = fixture();
    const rows = selectionRows(catalog.annotations, collections, 'reference');
    expect(rows.filter(row => matcher('lovelce', 'fuzzy', 'creators.raw.lastName')(row.fields))).toHaveLength(1);
    expect(rows.filter(row => matcher('^Ada$', 'regexp', 'creators.raw.firstName')(row.fields))).toHaveLength(1);
    expect(rows.filter(row => matcher('2024', 'regexp')(row.fields))).toHaveLength(1);
    expect(rows.filter(row => matcher('no match here', 'fuzzy')(row.fields))).toHaveLength(0);
    expect(() => matcher('[', 'regexp')).toThrow('Invalid regular expression');
    const collectionRows = selectionRows(catalog.annotations, collections, 'collection');
    expect(collectionRows.filter(row => matcher('^Ecology$', 'regexp', 'name')(row.fields))).toHaveLength(1);
  });

  it('uses library IDs and keys for identities, falls back for missing citekeys, and distinguishes groups', () => {
    const settings = defaultSettings();
    const { records, collections } = fixture();
    records[0]!.data.extra = '';
    const user = buildCatalog(records, collections, settings).annotations[0]!;
    expect(user.reference.citationKey).toBe('');
    expect(user.raw.reference!.data).not.toHaveProperty('citationKey');
    for (const record of records) record.library = { type: 'group', id: 12345 };
    const group = buildCatalog(records, collections, settings).annotations[0]!;
    expect(group.zt.stableID).not.toBe(user.zt.stableID);
    expect(group.zt.annotationURI).toContain('groups/12345/items/ATTACH01');
  });

  it('browses all available fields without creating export properties or changing settings', async () => {
    const settings = defaultSettings();
    const { catalog, records, collections } = fixture();
    const before = structuredClone(settings);
    catalog.annotations[0]!.reference.unexpectedField = 'Available without automatic export';
    const names = templateFields(catalog.annotations).map(field => field.name);
    expect(names).toContain('reference.unexpectedField');
    expect(names).toContain('annotation.annotationColor');
    expect(names).toContain('attachment.contentType');
    expect(names).toContain('zt.library.id');
    const properties = await new Templates(new MemoryVault()).properties(settings, catalog.annotations[0]!);
    expect(Object.keys(properties).some(key => key.includes('unexpectedField'))).toBe(false);
    expect(settings).toEqual(before);
    const broken = buildCatalog(records.filter(record => record.key !== 'ATTACH01'), collections, settings);
    expect(broken.annotations).toHaveLength(0);
    expect(broken.warnings).toHaveLength(2);
  });

  it('resolves standalone attachments as references and keeps all three Zotero links', async () => {
    const { records, collections } = fixture();
    delete records[1]!.data.parentItem;
    const catalog = buildCatalog(records, collections, defaultSettings());
    const context = catalog.annotations[0]!;
    expect(context.reference).toMatchObject({ key: 'ATTACH01', title: 'Article PDF' });
    expect(context.attachment.title).toBe('Article PDF');
    expect(context.zt.referenceKey).toBe('ATTACH01'); expect(context.zt.referenceURI).toBe('zotero://select/library/items/ATTACH01');
    expect(context.zt.attachmentURI).toBe('zotero://open/library/items/ATTACH01');
    expect(context.zt.annotationURI).toContain('annotation=ANNOT001');
    expect(selectionRows(catalog.annotations, collections, 'reference').map(row => row.key)).toEqual(['user-12345:ATTACH01']);
    const body = await new Templates(new MemoryVault()).renderTextTemplate('body', defaultSettings(), context);
    expect(body).toContain('[Reference](zotero://select/library/items/ATTACH01)');
    expect(body).toContain('[Attachment]'); expect(body).toContain('[Annotation]');
  });
});
