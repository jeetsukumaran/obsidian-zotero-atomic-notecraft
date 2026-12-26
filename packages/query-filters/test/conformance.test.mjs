import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as moduleEngine from '../dist/query-filters.mjs';
const scope = vm.createContext({});
vm.runInContext(readFileSync(new URL('../dist/query-filters.js', import.meta.url), 'utf8'), scope);
const fixtures = JSON.parse(readFileSync(new URL('./fixtures/conformance.json', import.meta.url), 'utf8'));
for (const [format, engine] of [['ESM', moduleEngine], ['Zotero script', scope.QueryFilters]]) {
  for (const fixture of fixtures.cases) test(`${format}: ${fixture.query} ${JSON.stringify(fixture.options ?? {})}`, () => {
    const ast = engine.validateQuery(engine.parseQuery(fixture.query), fixtures.fields);
    const result = JSON.parse(JSON.stringify(engine.evaluateQuery(ast, fixtures.nodes, fixture.options)));
    assert.deepEqual(result.ids, fixture.ids);
    assert.deepEqual(result.unknownIDs, fixture.unknownIDs ?? []);
    if (fixture.evidenceKinds) assert.deepEqual(Object.values(result.evidence).flat().map(item => item.kind), fixture.evidenceKinds);
    if (fixture.evidenceQueries) assert.deepEqual(Object.values(result.evidence).flat().map(item => item.query), fixture.evidenceQueries);
  });
}
