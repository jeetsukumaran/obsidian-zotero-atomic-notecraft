import { describe, expect, it } from 'vitest';
import { defaultSettings, loadSettings } from '../src/defaults';
import { planZoteroOpen } from '../src/workbench/zotero-open';
import { fixture } from './fixtures';

describe('Zotero opening targets', () => {
  it('deduplicates references and selects several together in one library', () => {
    const [first, second] = fixture().catalog.annotations;
    expect(planZoteroOpen([first!, second!], 'references')).toEqual({ count: 1, uris: [first!.zt.referenceURI] });
    second!.zt.referenceURI = 'zotero://select/library/items/OTHER001';
    expect(planZoteroOpen([first!, second!, first!], 'references')).toEqual({ count: 2, uris: ['zotero://select/library/items?itemKey=PARENT01,OTHER001'] });
    for (const context of [first!, second!]) context.zt.referenceURI = context.zt.referenceURI.replace('/library/', '/groups/42/');
    expect(planZoteroOpen([first!, second!], 'references').uris).toEqual(['zotero://select/groups/42/items?itemKey=PARENT01,OTHER001']);
  });
  it('rejects mixed libraries and unsupported references without opening a partial set', () => {
    const [first, second] = fixture().catalog.annotations;
    second!.zt.referenceURI = 'zotero://select/groups/42/items/PARENT01';
    expect(planZoteroOpen([first!, second!], 'references')).toMatchObject({ count: 2, uris: [], unavailableReason: expect.stringContaining('one library') });
    second!.zt.referenceURI = 'https://example.com';
    expect(planZoteroOpen([second!], 'references').uris).toEqual([]);
    second!.zt.referenceURI = '';
    expect(planZoteroOpen([second!], 'references')).toEqual({ count: 0, uris: [] });
  });
  it('permits different attachments but prevents replacing one annotation location with another', () => {
    const [first, second] = fixture().catalog.annotations;
    expect(planZoteroOpen([first!, second!], 'annotations')).toMatchObject({ count: 2, uris: [], unavailableReason: expect.stringContaining('one annotation per attachment') });
    expect(planZoteroOpen([first!, first!], 'annotations')).toEqual({ count: 1, uris: [first!.zt.annotationURI] });
    second!.zt.annotationURI = second!.zt.annotationURI.replace(`/items/${second!.zt.attachmentKey}`, '/items/OTHERPDF');
    expect(planZoteroOpen([first!, second!], 'annotations')).toEqual({ count: 2, uris: [first!.zt.annotationURI, second!.zt.annotationURI] });
  });
  it('defaults the warning threshold to 50 and accepts nonnegative integers only', () => {
    expect(defaultSettings().bulkOpenWarningThreshold).toBe(50);
    expect(loadSettings({}).bulkOpenWarningThreshold).toBe(50);
    for (const value of [0, 1, 100]) expect(loadSettings({ bulkOpenWarningThreshold: value }).bulkOpenWarningThreshold).toBe(value);
    for (const value of [-1, 1.5, Infinity, NaN]) expect(loadSettings({ bulkOpenWarningThreshold: value }).bulkOpenWarningThreshold).toBe(50);
  });
});
