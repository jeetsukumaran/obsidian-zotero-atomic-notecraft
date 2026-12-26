# Query Filters

Authoritative TypeScript source: `packages/query-filters/src` in the Obsidian
Zotero Atomic Notecraft repository. This package has no host imports and no
runtime dependencies. Obsidian imports `src/index.ts` into its normal worker build.
Zotero keeps an explicit exported version under `vendor/query-filters`, including
source, compiled JavaScript, tests, fixtures, license, build tools, and lockfile.
Neither installed plugin needs the other plugin or a development toolchain.

`parseQuery(text)` returns an expression tree. `validateQuery(tree, schema)` checks
it against host-supplied available fields. `compileQuery(tree, records, options,
schema)` evaluates individual records; `evaluateQuery` selects References or
annotations. A record contains fields, relations to unique IDs, bare-search text,
and an optional list of unavailable fields. A result is true, false, or unknown.
Negating an unknown predicate remains unknown. Individual-record evaluation binds
`annotation:(...)`, `attachment:(...)`, or `note:(...)`/`comment:(...)` to the current
item of that kind, even through `reference:(...)`. Reference-result evaluation
searches all related children.

Literals ignore case and accents by default. `match-case:` and `match-accent:`
change those controls within their expression. Regular expressions inspect the
original text; their flags control matching. Keys and enumerations match complete
values. Optional spelling expansion compares whole unquoted words, using one edit
for 5–7 characters and two for longer words. It never broadens negative clauses,
quoted phrases, identifiers, dates, comparisons, or regexes. Evidence reports only
successful clauses, including the actual record, field, relation path, and expanded
word. Hosts retain their display ordering.

Maintainers: `npm ci`, `npm run build`, `npm test`. The two outputs are ESM
(`dist/query-filters.mjs`) and a classic script defining `QueryFilters`
(`dist/query-filters.js`). Both execute the same conformance fixtures. From the
Obsidian repository, `npm run query-engine:export` creates a complete `.tgz` with
SHA-256 provenance. A Zotero maintainer imports it with
`npm run query-engine:update -- /absolute/path/to/query-filters-0.1.0.tgz`.
This is a development command; neither installed plugin downloads engine code.

License: AGPL-3.0-or-later. Copyright (c) 2026 Jeet Sukumaran.

Bare `<`, `>`, and `=` punctuation is literal text. Numeric and date comparisons
require a field, for example `volume:>12` or `year:>=2020`.
