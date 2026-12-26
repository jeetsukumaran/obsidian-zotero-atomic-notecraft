import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { parseQuery, validateQuery, evaluateQuery, type QueryRecord, type QueryOptions } from '../packages/query-filters/src';
const fixtures = JSON.parse(readFileSync(new URL('../packages/query-filters/test/fixtures/conformance.json', import.meta.url), 'utf8')) as {
  fields: string[]; nodes: QueryRecord[]; cases: { query: string; ids: string[]; unknownIDs?: string[]; options?: QueryOptions; evidenceKinds?: string[]; evidenceQueries?: string[] }[];
};
for (const fixture of fixtures.cases) it(`shared TypeScript: ${fixture.query} ${JSON.stringify(fixture.options ?? {})}`, () => {
  const result = evaluateQuery(validateQuery(parseQuery(fixture.query), fixtures.fields), fixtures.nodes, fixture.options);
  expect(result.ids).toEqual(fixture.ids);
  expect(result.unknownIDs).toEqual(fixture.unknownIDs ?? []);
  if (fixture.evidenceKinds) expect(Object.values(result.evidence).flat().map(item => item.kind)).toEqual(fixture.evidenceKinds);
  if (fixture.evidenceQueries) expect(Object.values(result.evidence).flat().map(item => item.query)).toEqual(fixture.evidenceQueries);
});
