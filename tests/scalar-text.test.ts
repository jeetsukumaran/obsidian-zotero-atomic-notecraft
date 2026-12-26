import { describe, expect, it } from 'vitest';
import { scalarText } from '../src/scalar-text';
import { liquidText } from '../src/template-value';
import { parseReferenceDate } from '../src/reference-date';

describe('metadata and template text boundaries', () => {
  it('displays scalar metadata and excludes malformed nested records', () => {
    expect([0, false, 12n, 'Title', null, undefined, { title: 'Nested' }, ['Nested']].map(scalarText))
      .toEqual(['0', 'false', '12', 'Title', '', '', '', '']);
  });
  it('retains Liquid array composition and custom date stringification', () => {
    expect(liquidText(['A', ['B', 2], null])).toBe('AB2');
    expect(liquidText(parseReferenceDate('2024-05-01'))).toBe('2024-05-01');
  });
});
