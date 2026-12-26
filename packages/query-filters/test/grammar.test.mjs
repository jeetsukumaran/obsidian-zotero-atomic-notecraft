import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Q from '../dist/query-filters.mjs';
const E = { search: (ast, nodes) => Q.evaluateQuery(ast, nodes).ids };
const D = { interval: Q.dateInterval, compare: Q.compareDates };

function record(id, fields, text = []) {
  return { id, kind: 'record', fields, text, relations: { annotation: [], note: [], creator: [], tag: [], related: [], attachment: [] } };
}
const shannon = record(1, { title: ['A Mathematical Theory of Communication'], itemtype: ['journalArticle'], year: ['1948'], doi: ['10.1002/example'], abstractnote: [''], volume: ['27'] }, ['A Mathematical Theory of Communication', 'Claude Shannon']);
shannon.relations.annotation = [11, 12]; shannon.relations.creator = [21]; shannon.relations.author = [21];
shannon.relations.tag = [31, 32];
const cover = record(2, { title: ['Elements of Information Theory'], itemtype: ['book'], year: ['2006'], volume: ['2'] }, ['Elements of Information Theory', 'Thomas Cover']);
cover.relations.annotation = [13]; cover.relations.author = [22]; cover.relations.related = [1];
const unknown = record(3, { title: ['Conditional entropy'], itemtype: ['book'], year: [''] }, ['Conditional entropy']);
const nodes = [shannon, cover, unknown,
  { id: 11, kind: 'annotation', fields: { text: ['entropy'], comment: ['definition'], color: ['#ffd400', 'yellow'] }, text: ['entropy', 'definition'], relations: { tag: [33], reference: [1] } },
  { id: 12, kind: 'annotation', fields: { text: ['conditional probability'] }, text: ['conditional probability'], relations: { tag: [] } },
  { id: 13, kind: 'annotation', fields: { text: ['conditional entropy'] }, text: ['conditional entropy'], relations: {} },
  { id: 21, kind: 'creator', fields: { firstname: ['Claude'], lastname: ['Shannon'] }, text: ['Claude Shannon'], relations: {} },
  { id: 22, kind: 'creator', fields: { firstname: ['Thomas'], lastname: ['Cover'] }, text: ['Thomas Cover'], relations: {} },
  ...['Entropy', 'Definition', 'Definition'].map((tag, i) => ({ id: 31 + i, kind: 'tag', fields: { name: [tag] }, text: [tag], relations: {} })),
];
const fields = Q.fieldNames(['title', 'abstractNote', 'DOI', 'volume', 'type', 'publicationTitle'], ['author']);
const search = source => E.search(Q.validateQuery(Q.parseQuery(source), fields), nodes);

for (const [source, expected] of [
  ['information theory', [2]],
  ['theory OR conditional', [1, 2, 3]],
  ['theory -communication', [2]],
  ['theory -(communication OR elements)', []],
  ['"information theory"', [2]],
  ['theory (claude OR thomas)', [1, 2]],
  ['title:theory claude', [1]],
  ['title:(theory -communication)', [2]],
  ['itemType:book year:after:2000', [2]],
  ['year:(>=1948 <=2006)', [1, 2]],
  ['year:before:1948', []],
  ['year:1948', [1]],
  ['-year:>2000', [1, 3]],
  ['[DOI]', [1]],
  ['-[DOI]', [2, 3]],
  ['[abstractNote:null]', [1]],
  ['[volume:>12]', [1]],
  ['title:/^a mathematical/i', [1]],
  ['title:/^a mathematical/', []],
  ['title:match-case:theory', []],
  ['title:ignore-case:/THEORY/', [1, 2]],
  ['annotation:(entropy conditional)', [2]],
  ['annotation:entropy annotation:conditional', [1, 2]],
  ['annotation:(text:entropy comment:definition)', [1]],
  ['annotation:(tag:Definition color:yellow)', [1]],
  ['-annotation:entropy', [3]],
  ['annotation:(-entropy)', [1]],
  ['tag:(Entropy Definition)', []],
  ['tag:Entropy tag:Definition', [1]],
  ['creator:(firstName:Claude lastName:Shannon)', [1]],
  ['author:(shannon OR cover)', [1, 2]],
  ['related:(author:shannon)', [2]],
  ['annotation:(reference:(author:shannon))', [1]],
  ['volume:>=27', [1]],
  ['', [1, 2, 3]],
]) test(source || 'empty query', () => assert.deepEqual(search(source), expected));

for (const source of ['title:', 'foo OR', '(foo', 'foo)', '"foo', '[DOI', '/foo', '/foo/g', '/[a-/', 'bogus:foo', 'before:2020', 'title:after:2020']) {
  test(`reject malformed query ${source}`, () => assert.throws(() => search(source), Q.QueryError));
}
test('quoted punctuation and escaped quotes remain literal', () => {
  const ast = Q.parseQuery('url:"https://example.org/a:b" title:"say \\"hello\\""'.replaceAll('\\\\', '\\'));
  assert.equal(ast.children[0].child.value, 'https://example.org/a:b');
  assert.equal(ast.children[1].child.value, 'say "hello"');
});
test('regex character classes may contain slashes', () => assert.equal(Q.parseQuery('/[/]/').value, '[/]'));
test('nesting is bounded', () => assert.throws(() => Q.parseQuery('('.repeat(65) + 'x' + ')'.repeat(65)), /64/));
test('AND and NOT are ordinary terms', () => assert.equal(Q.parseQuery('AND NOT').kind, 'and'));

for (const [value, operator, target, expected] of [
  ['2020', '>', '2020', false], ['2021', '>', '2020', true],
  ['2020-06', '>', '2020-06-01', false], ['2020-06-02', '>', '2020-06-01', true],
  ['2020', '<', '2020-06-01', false], ['2019', '<', '2020-06-01', true],
  ['2020-06', '=', '2020', true], ['2020', '=', '2020-06', false],
  ['2020-00-00', '>=', '2020', true], ['2020-06-00', '<=', '2020-06', true],
  ['', '<', '2020', false], ['in press', '>', '2020', false],
]) test(`date ${value} ${operator} ${target}`, () => assert.equal(D.compare(value, operator, target), expected));
for (const value of ['2020-02-30', '2021-02-29', '2020-13', '2020-00-15', '0000', 'next week']) {
  test(`reject invalid date ${value}`, () => assert.equal(D.interval(value), null));
}
test('leap day is valid', () => assert.ok(D.interval('2020-02-29')));
test('timestamps respect explicit timezones', () => assert.deepEqual(D.interval('2020-01-01T01:00:00+01:00'), D.interval('2020-01-01T00:00:00Z')));

test('host row evaluation binds native note and attachment relations to the current item', () => {
  const parent = { id: 'parent', kind: 'record', isReference: true, fields: {}, text: [], relations: { note: ['n1', 'n2'], comment: ['n1', 'n2'], attachment: ['a1', 'a2'] } };
  const item = (id, kind, text) => ({ id, kind, fields: { text: [text] }, text: [text], relations: { reference: ['parent'], [kind]: [id], ...(kind === 'note' ? { comment: [id] } : {}) } });
  const nodes = [parent, item('n1', 'note', 'question'), item('n2', 'note', 'hypothesis'), item('a1', 'attachment', 'paper'), item('a2', 'attachment', 'supplement')];
  for (const [query, yes, no] of [['reference:(note:question)', 'n1', 'n2'], ['reference:(comment:question)', 'n1', 'n2'], ['reference:(attachment:paper)', 'a1', 'a2']]) {
    const evaluate = Q.compileQuery(Q.parseQuery(query), nodes);
    assert.equal(evaluate(nodes.find(node => node.id === yes)).matched, true);
    assert.equal(evaluate(nodes.find(node => node.id === no)).matched, false);
    assert.equal(evaluate(parent).matched, true);
  }
});

test('bare comparison punctuation is literal while field comparisons stay validated', () => {
  const node = record(1, { volume: ['27'] }, ['Concept > Ecology', '>2000']);
  for (const text of ['Concept >', '"Concept >"', '>2000']) {
    assert.deepEqual(Q.evaluateQuery(Q.validateQuery(Q.parseQuery(text), fields), [node]).ids, [1]);
  }
  assert.throws(() => search('volume:>'), /Comparison requires/);
  assert.deepEqual(search('volume:>12'), [1]);
});
