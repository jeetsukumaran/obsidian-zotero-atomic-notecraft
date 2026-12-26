import { buildCatalog } from '../src/catalog';
import { defaultSettings } from '../src/defaults';
import { projectItemContexts } from '../src/workbench/items';
import type { Settings, ZoteroSource } from '../src/types';
import { fixture } from './fixtures';

export function itemFixture(settings: Settings = defaultSettings()) {
  const { records, collections } = fixture(settings), library = records[0]!.library;
  records[1]!.data = { ...records[1]!.data, linkMode: 'imported_file', filename: 'paper.pdf', note: '<p>Attachment memo</p>' };
  records.push(
    { key: 'COMMENT1', version: 1, library, data: { itemType: 'note', parentItem: 'PARENT01', note: '<p>First <strong>research</strong> question</p>', tags: [{ tag: 'question' }], dateAdded: '2024-01-01T00:00:00Z' } },
    { key: 'COMMENT2', version: 1, library, data: { itemType: 'note', parentItem: 'PARENT01', note: '<p>Second hypothesis</p>', tags: [], dateAdded: '2024-01-02T00:00:00Z' } },
    { key: 'ATTACH02', version: 1, library, data: { itemType: 'attachment', parentItem: 'PARENT01', title: 'Supplement', filename: 'supplement.txt', linkMode: 'linked_file', path: '/tmp/supplement.txt' } },
    { key: 'URLATT01', version: 1, library, data: { itemType: 'attachment', parentItem: 'PARENT01', title: 'Website', linkMode: 'linked_url', url: 'https://example.org' } },
    { key: 'SOLONOTE', version: 1, library, data: { itemType: 'note', note: '<p>Standalone note</p>' } },
    { key: 'SOLOFILE', version: 1, library, data: { itemType: 'attachment', title: 'Standalone file', filename: 'standalone.pdf', linkMode: 'imported_file' } },
    { key: 'EMBED001', version: 1, library, data: { itemType: 'attachment', parentItem: 'COMMENT1', filename: 'image.png', linkMode: 'embedded_image' } },
  );
  const catalog = buildCatalog(records, collections, settings), items = projectItemContexts(catalog, settings);
  const source: ZoteroSource = { loadCatalog: async () => catalog, attachmentFileURL: async item => `file:///tmp/${item.data.filename}` };
  return { records, collections, catalog, settings, source, ...items };
}
