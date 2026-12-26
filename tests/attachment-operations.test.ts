import { writeAPI, isWriteCall } from './write-api-fixture';
import { afterEach, expect, it } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { attachmentAvailability, copyAttachments, prepareAttachmentRename } from '../src/workbench/attachments';
import { AttachmentWriter, CommentWriter } from '../src/workbench/writes';
import { itemFixture } from './item-fixtures';
const directories: string[] = [];
afterEach(async () => { await Promise.all(directories.splice(0).map(path => rm(path, { recursive: true, force: true }))); });
async function setup() {
  const input = itemFixture(), directory = await mkdtemp(join(tmpdir(), 'zan-attachments-')); directories.push(directory);
  await writeFile(join(directory, 'paper.pdf'), 'original PDF bytes');
  input.source.attachmentFileURL = async item => pathToFileURL(join(directory, String(item.data.filename))).href;
  const api = writeAPI(input.records, 'item-test');
  return { ...input, ...api, directory, writer: new AttachmentWriter(api.client, input.source) };
}

it('renames file and title after authorization, retaining bytes and extension', async () => {
  const input = await setup();
  const review = await input.writer.review([input.attachments[0]!], { kind: 'set-attachment-title', title: 'New title', renameFile: true });
  await expect(readFile(join(input.directory, 'New title.pdf'))).rejects.toThrow();
  const outcomes = await input.writer.apply(review, () => {});
  expect(outcomes[0]?.status).toBe('changed');
  expect(JSON.parse(input.calls.find(isWriteCall)!.options!.body!)).toEqual([{ key: 'ATTACH01', version: 1, title: 'New title', filename: 'New title.pdf' }]);
  expect(await readFile(join(input.directory, 'New title.pdf'), 'utf8')).toBe('original PDF bytes');
  await expect(readFile(join(input.directory, 'paper.pdf'))).rejects.toThrow();
});

it('leaves the actual file unchanged when renaming is unchecked', async () => {
  const input = await setup(), review = await input.writer.review([input.attachments[0]!], { kind: 'set-attachment-title', title: 'New title', renameFile: false });
  expect((await input.writer.apply(review, () => {}))[0]).toMatchObject({ status: 'changed', detail: 'Attachment title updated.' });
  expect(await readFile(join(input.directory, 'paper.pdf'), 'utf8')).toBe('original PDF bytes');
  expect(input.records.find(record => record.key === 'ATTACH01')!.data.filename).toBe('paper.pdf');
});

it('refuses filename collisions without changing Zotero or replacing the existing file', async () => {
  const input = await setup(); await writeFile(join(input.directory, 'Existing.pdf'), 'keep me');
  const review = await input.writer.review([input.attachments[0]!], { kind: 'set-attachment-title', title: 'Existing', renameFile: true });
  expect((await input.writer.apply(review, () => {}))[0]?.status).toBe('failed');
  expect(input.calls.filter(isWriteCall)).toHaveLength(0);
  expect(await readFile(join(input.directory, 'Existing.pdf'), 'utf8')).toBe('keep me');
});

it('cleans up a rejected rename but retains both filenames after an unconfirmed write', async () => {
  for (const failure of ['rejected', 'unknown'] as const) {
    const input = await setup(); input.fail(failure);
    const review = await input.writer.review([input.attachments[0]!], { kind: 'set-attachment-title', title: 'Renamed', renameFile: true });
    expect((await input.writer.apply(review, () => {}))[0]?.status).toBe(failure === 'unknown' ? 'unknown' : 'failed');
    expect(await readFile(join(input.directory, 'paper.pdf'), 'utf8')).toBe('original PDF bytes');
    if (failure === 'unknown') expect(await readFile(join(input.directory, 'Renamed.pdf'), 'utf8')).toBe('original PDF bytes');
    else await expect(readFile(join(input.directory, 'Renamed.pdf'))).rejects.toThrow();
    expect(input.calls.filter(isWriteCall)).toHaveLength(1);
  }
});

it('supports linked-file renames with a path patch and URL title changes with no file operation', async () => {
  const input = await setup(), linked = input.attachments[1]!;
  const path = join(input.directory, 'linked.txt'); await writeFile(path, 'linked bytes');
  linked.raw.attachment.data.path = path; linked.raw.attachment.data.filename = 'linked.txt';
  const prepared = await prepareAttachmentRename(input.source, linked.raw.attachment, 'New linked title');
  expect(prepared.patch).toEqual({ path: join(input.directory, 'New linked title.txt') }); await prepared.rollback();
  const review = await input.writer.review([input.attachments[2]!], { kind: 'set-attachment-title', title: 'New website title', renameFile: true });
  expect((await input.writer.apply(review, () => {}))[0]?.status).toBe('changed');
  expect(JSON.parse(input.calls.find(isWriteCall)!.options!.body!)).toEqual([{ key: 'URLATT01', version: 1, title: 'New website title' }]);
});

it('continues copying eligible files after missing and URL attachments, without overwrites', async () => {
  const input = await setup(), destination = await mkdtemp(join(tmpdir(), 'zan-copy-')); directories.push(destination);
  const result = await copyAttachments(input.source, [input.attachments[2]!, input.attachments[1]!, input.attachments[0]!], destination);
  expect(result.copied).toEqual([join(destination, 'paper.pdf')]); expect(result.errors).toHaveLength(2);
  const repeated = await copyAttachments(input.source, [input.attachments[0]!], destination); expect(repeated.errors).toHaveLength(1);
  expect(await attachmentAvailability(input.source, input.attachments[1]!.raw.attachment)).toContain('Unavailable');
});

it('reviews tags and deletion against the Comment item rather than its owning Reference', async () => {
  const input = await setup(), writer = new CommentWriter(input.client), parent = structuredClone(input.records[0]!);
  const review = await writer.review([input.comments[0]!], { kind: 'add-tags', tags: ['new-tag'] });
  expect((await writer.apply(review, () => {}))[0]?.status).toBe('changed');
  expect(input.records[0]).toEqual(parent);
  const deletion = await writer.review([input.comments[1]!], { kind: 'delete' });
  expect((await writer.apply(deletion, () => {}))[0]?.status).toBe('changed');
  expect(input.records.some(record => record.key === 'COMMENT2')).toBe(false);
  expect(input.calls.filter(call => call.options?.method === 'DELETE')[0]!.url).toContain('/items?itemKey=COMMENT2');
});

it('refuses stale item edits before touching files', async () => {
  const input = await setup(), review = await input.writer.review([structuredClone(input.attachments[0]!)], { kind: 'set-attachment-title', title: 'Rename', renameFile: true });
  input.records.find(record => record.key === 'ATTACH01')!.data.title = 'Edited in Zotero';
  expect((await input.writer.apply(review, () => {}))[0]?.status).toBe('failed');
  await expect(readFile(join(input.directory, 'Rename.pdf'))).rejects.toThrow();
});
