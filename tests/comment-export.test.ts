import { afterEach, expect, it } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CommentExporter } from '../src/comment-exporter';
import { RichContentRenderer } from '../src/rich-content';
import { commentMarkdown } from '../src/comment-content';
import { parseNote } from '../src/note';
import { Templates } from '../src/templates';
import { defaultNoteLinkMapping } from '../src/note-links';
import { MemoryVault, png } from './fixtures';
import { itemFixture } from './item-fixtures';
const directories: string[] = [];
afterEach(async () => { await Promise.all(directories.splice(0).map(path => rm(path, { recursive: true, force: true }))); });

it('converts formatting, math, links, citation text, and embedded-image references in one direction', () => {
  const html = '<p><strong>Question</strong> <em>emphasis</em> <a href="https://example.org">link</a></p><p><span class="math-inline">x^2</span></p><span class="citation" data-citation="{&quot;citationItems&quot;:[{&quot;uris&quot;:[&quot;http://zotero.org/users/123/items/PARENT01&quot;]}]}">(Lovelace, 2024)</span><img data-attachment-key="EMBED001"><script>bad()</script>';
  const text = commentMarkdown(html, ({ key }) => `![[${key}.png]]`);
  expect(text).toContain('**Question**'); expect(text).toContain('*emphasis*'); expect(text).toContain('$x^2$');
  expect(text).toContain('[link](https://example.org)'); expect(text).toContain('[(Lovelace, 2024)](zotero://select/library/items/PARENT01)');
  expect(text).toContain('![[EMBED001.png]]'); expect(text).not.toContain('bad()');
});

it('generates stable Comment destinations, properties, Markdown and citation backlinks', async () => {
  const input = itemFixture(), vault = new MemoryVault(), exporter = new CommentExporter(vault, input.settings, input.catalog, input.source);
  const result = await exporter.export(input.comments, { citationNotes: true });
  expect(result.errors).toEqual([]); expect(result.created).toBe(2); expect(result.citationNotes?.created).toBe(1);
  const timestamp = String(input.comments[0]!.comment.dateAdded).replace(/[-:T]/g, '');
  const path = result.notes[0]!.path; expect(path).toBe(`Sources/Notes/lovelace2024/lovelace2024--${timestamp}__First research question.md`);
  const note = await vault.read(path); expect(note).toContain('First **research** question');
  expect(note).toContain('zotero://select/library/items/COMMENT1'); expect(note).toContain('reference-citation-note');
  expect(parseNote(note).document.toJS()).toMatchObject({ title: 'First research question', keywords: ['question', 'islands', 'evolution'] });
  const citationNote = await vault.read(result.citationNotes!.notes[0]!.path);
  expect(parseNote(citationNote).document.toJS()['reference-comments']).toEqual(result.notes.map(note => `[[${note.path}]]`));
  expect(input.comments[0]!.comment.title).toBe('');
});

it('opens existing outputs without regenerating; explicit regeneration preserves only configured unmanaged YAML', async () => {
  const input = itemFixture(), vault = new MemoryVault(), exporter = new CommentExporter(vault, input.settings, input.catalog, input.source);
  const note = await exporter.destination(input.comments[0]!);
  vault.files.set(note.path, '---\npersonal: keep\n---\n\nUser body\n');
  await exporter.export([input.comments[0]!], { createOnly: true }); expect(await vault.read(note.path)).toContain('User body');
  input.settings.commentPreserveUnmanagedFields = true;
  await exporter.export([input.comments[0]!]); expect(await vault.read(note.path)).toContain('personal: keep'); expect(await vault.read(note.path)).not.toContain('User body');
});

it('updates existing Citation-note backlinks without replacing its user-written body', async () => {
  const input = itemFixture(), vault = new MemoryVault(), exporter = new CommentExporter(vault, input.settings, input.catalog, input.source);
  const destination = await exporter.destination(input.comments[0]!);
  vault.files.set(destination.context.citationNote!.vaultNotePath!, '---\nreference-comments: ["[[Other.md]]"]\n---\nPersonal Citation-note body');
  const result = await exporter.export(input.comments); expect(result.errors).toEqual([]);
  const text = await vault.read(destination.context.citationNote!.vaultNotePath!);
  expect(text).toContain('Personal Citation-note body');
  expect(parseNote(text).document.toJS()['reference-comments']).toEqual(['[[Other.md]]', ...result.notes.map(note => `[[${note.path}]]`)]);
});

it('detects destination collisions and circular templates before writing notes', async () => {
  const input = itemFixture(), vault = new MemoryVault(); input.settings.commentFilenameTemplate = 'same';
  const exporter = new CommentExporter(vault, input.settings, input.catalog, input.source);
  const result = await exporter.export(input.comments); expect(result.errors).toHaveLength(2); expect(vault.writes).toBe(0);
  input.settings.commentFilenameTemplate = '{{ comment.title }}'; input.settings.commentTitleTemplate = '{{ comment.vaultNotePath }}';
  await expect(exporter.destination(input.comments[0]!)).rejects.toThrow('Circular');
});

it('copies only images owned by the Comment, reports missing images, and embeds clipboard images without writes', async () => {
  const input = itemFixture(), vault = new MemoryVault();
  const directory = await mkdtemp(join(tmpdir(), 'zan-comment-')); directories.push(directory);
  const image = join(directory, 'image.png'); await writeFile(image, png);
  input.comments[0]!.comment.note += '<img data-attachment-key="EMBED001">';
  input.source.attachmentFileURL = async () => pathToFileURL(image).href;
  const exporter = new CommentExporter(vault, input.settings, input.catalog, input.source);
  const clipboard = await exporter.renderMarkdown(input.comments[0]!); expect(clipboard.text).toContain('data:image/png;base64,'); expect(vault.writes).toBe(0);
  const entry = await exporter.renderEntry(input.comments[0]!, true);
  expect(new RichContentRenderer(entry.embeddedImages).render(entry.body)).toContain('<img src="data:image/png;base64,');
  const result = await exporter.export([input.comments[0]!]); expect(result.errors).toEqual([]);
  expect([...vault.files.keys()].filter(path => path.endsWith('.png'))).toEqual(['Sources/Notes/_assets/user-12345/COMMENT1/EMBED001.png']);
  input.comments[1]!.comment.note += '<img data-attachment-key="EMBED001">';
  const missing = await exporter.export([input.comments[1]!]); expect(missing.errors[0]).toContain('unavailable');
  input.settings.missingImagePolicy = 'export';
  const continued = await exporter.export([input.comments[1]!]); expect(continued.errors).toEqual([]); expect(continued.warnings).toHaveLength(1);
});

it('uses Comment metadata profiles and linked-note infrastructure without annotation fields', async () => {
  const input = itemFixture(), vault = new MemoryVault();
  const profile = defaultNoteLinkMapping('comment-tags'); profile.propertyName = 'topics'; profile.baseDirectory = 'Topics';
  profile.pathTemplate = '{{ tag.name }}'; profile.linkedNote.create = true; input.settings.commentNoteLinks = [profile];
  const result = await new CommentExporter(vault, input.settings, input.catalog, input.source).export([input.comments[0]!]);
  expect(result.errors).toEqual([]); expect(vault.exists('Topics/question.md')).toBe(true);
  expect(await vault.read(result.notes[0]!.path)).toContain('[[Topics/question]]');
});

it('uses catalog tags and supports cancellation before any writes', async () => {
  const input = itemFixture(), vault = new MemoryVault();
  input.settings.commentProperties = [{ name: 'processed', type: 'list', template: '{{ comment.tags.list }}' }];
  const exporter = new CommentExporter(vault, input.settings, input.catalog, input.source);
  const destination = await exporter.destination(input.comments[0]!);
  expect(destination.context.comment.tags.list).toEqual(['question']);
  const controller = new AbortController(); controller.abort();
  const result = await exporter.export(input.comments, {}, controller.signal);
  expect(result.cancelled).toBe(true); expect(vault.writes).toBe(0);
});
