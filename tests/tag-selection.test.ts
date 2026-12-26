import { describe, expect, it } from 'vitest';
import { TagSelection } from '../src/workbench/tag-selection';

const names = ['a', 'b', 'c', 'd', '__proto__', '<b>literal</b>'];

describe('sidebar tag selection', () => {
  it('selects one, toggles exact names, and keeps display order for bulk operations', () => {
    const selection = new TagSelection();
    selection.select('d', names);
    selection.select('b', names, true);
    expect(selection.names(names)).toEqual(['b', 'd']);
    selection.select('d', names, true);
    expect(selection.names(names)).toEqual(['b']);
    selection.select('__proto__', names);
    selection.select('<b>literal</b>', names, true);
    expect(selection.names(names)).toEqual(['__proto__', '<b>literal</b>']);
    selection.select('missing', names);
    expect(selection.size).toBe(2);
  });

  it('extends and contracts a range in either direction from a stable anchor', () => {
    const selection = new TagSelection();
    selection.select('c', names);
    selection.select('__proto__', names, false, true);
    expect(selection.names(names)).toEqual(['c', 'd', '__proto__']);
    selection.select('d', names, false, true);
    expect(selection.names(names)).toEqual(['c', 'd']);
    selection.select('a', names, false, true);
    expect(selection.names(names)).toEqual(['a', 'b', 'c']);
  });

  it('adds ranges with Ctrl/Cmd+Shift and treats Shift without an anchor as one selection', () => {
    const selection = new TagSelection();
    selection.select('a', names, false, true);
    selection.select('c', names, true);
    selection.select('__proto__', names, true, true);
    expect(selection.names(names)).toEqual(['a', 'c', 'd', '__proto__']);
  });

  it('preserves a right-clicked selection and replaces it when targeting an unselected tag', () => {
    const selection = new TagSelection();
    selection.select('a', names);
    selection.select('c', names, true);
    expect(selection.context('a', names)).toEqual(['a', 'c']);
    expect(selection.context('d', names)).toEqual(['d']);
  });

  it('drops hidden tags and anchors when the displayed search or scope changes', () => {
    const selection = new TagSelection();
    selection.select('a', names);
    selection.select('d', names, true);
    selection.retain(['a', 'b', 'c']);
    expect(selection.names(names)).toEqual(['a']);
    selection.select('c', names, false, true);
    expect(selection.names(names)).toEqual(['c']);
    selection.all(['a', 'b']);
    expect(selection.context('a', ['a'])).toEqual(['a']);
  });

  it('selects only displayed tags and clears both selection and range anchor', () => {
    const selection = new TagSelection();
    selection.all(names.slice(0, 3));
    expect(selection.names(names)).toEqual(['a', 'b', 'c']);
    selection.clear();
    expect(selection.size).toBe(0);
    selection.select('d', names, false, true);
    expect(selection.names(names)).toEqual(['d']);
  });
});
