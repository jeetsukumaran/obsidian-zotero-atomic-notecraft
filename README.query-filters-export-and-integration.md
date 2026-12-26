# Query filters export and integration

The shared query engine is maintained in the Obsidian repository at
`packages/query-filters`. Obsidian compiles that TypeScript directly into its
plugin. Zotero keeps an exported copy at `vendor/query-filters` and loads the
compiled JavaScript from that copy.

Both repositories contain this guide. The procedure below generates the export,
copies it to the Zotero checkout, imports it, and builds both plugins.

These steps are for maintainers updating the shared engine. A Zotero user installs
the XPI; an Obsidian user installs the Obsidian plugin build. Neither installed
plugin requires the other plugin. A developer building Zotero with its existing
vendored engine needs only the Zotero checkout.

## Repository layout

The repositories can be anywhere on disk. They have no submodule, symlink,
workspace-package, or sibling-directory dependency.

```text
Obsidian repository/
  packages/query-filters/
    src/                        Authoritative TypeScript
    test/                       Grammar tests and conformance fixtures
    dist/query-filters.js       Generated classic JavaScript script
    dist/query-filters.mjs      Generated JavaScript module
    package.json
    package-lock.json
    build.mjs
    tsconfig.json
    LICENSE
    README.md
  scripts/export-query-filters.mjs
  src/workbench/                Obsidian integration
  dist/query-filters-VERSION.tgz
  dist/zotero-atomic-notecraft/

Zotero repository/
  vendor/query-filters/         Complete imported engine package
    src/
    test/
    dist/query-filters.js
    dist/query-filters.mjs
    package.json
    package-lock.json
    build.mjs
    tsconfig.json
    LICENSE
    README.md
    provenance.json
  scripts/update-query-filters.mjs
  scripts/verify-query-filters.mjs
  src/                         Zotero integration
  dist/zotero-live-query-bar-VERSION.xpi
```

`provenance.json` records the engine version, authoritative repository and package
path, a SHA-256 hash for every exported file, and an aggregate content hash.
The imported files and these hashes identify the exact engine copy used by Zotero.

## Prerequisites

Use Node.js 25.2.1 or later with npm for the documented build workflow. Exporting
also needs the `tar` command. Importing into Zotero needs `python3` with
`tarfile.extractall(..., filter="data")` support; Python 3.12 or later provides it.
The Zotero XPI packager also uses Python.

The Obsidian checkout needs its npm development dependencies. The installation
command below downloads the versions in its lockfile. Zotero's normal import,
test, and build commands use the bundled engine and need no npm dependency
installation.

The examples use a POSIX shell such as Bash or Zsh. Run the sections in order in
the same shell, and stop if a command fails.

## Set the checkout paths

Set these example paths to your local checkouts.
Each path must identify the directory containing that plugin's `package.json`,
rather than its enclosing storage directory.

```sh
query_obsidian_repo='/path/to/obsidian-zotero-atomic-notecraft'
query_zotero_repo='/path/to/zotero-live-query-bar'
```

## Generate the export in Obsidian

Edit shared behavior in `packages/query-filters/src`, and update its tests and
`packages/query-filters/test/fixtures/conformance.json` as needed. The package has no Obsidian or Zotero
imports. Changes to host records, available fields, UI, and state belong in the
respective plugin integrations.

On a fresh checkout, or after changing the Obsidian dependency lockfile, install
the dependencies:

```sh
npm --prefix "$query_obsidian_repo" ci
```

Validate the Obsidian integration and produce the export:

```sh
npm --prefix "$query_obsidian_repo" run check
npm --prefix "$query_obsidian_repo" run query-engine:export
```

`check` runs the Obsidian type check, tests, and build. That build also builds and
tests the shared package. The export command builds and tests the package again,
then writes the archive and prints its absolute path. The archive contains the
TypeScript source, both compiled JavaScript formats, tests, fixtures, build script,
package metadata, lockfile, license, README, and provenance.

The archive version comes from `packages/query-filters/package.json`, independently
of either plugin's version. It is currently `0.1.0`, producing
`dist/query-filters-0.1.0.tgz`. For a new published engine version, update the engine
package version and its lockfile together before exporting. Re-exporting the same
version replaces the archive at the same path.

Read the version from the package so the remaining commands follow any version
change:

```sh
query_engine_version=$(node -p 'require(process.argv[1]).version' "$query_obsidian_repo/packages/query-filters/package.json")
query_engine_archive="query-filters-${query_engine_version}.tgz"
```

## Copy and import the package into Zotero

Copy the generated archive into Zotero's ignored build directory:

```sh
mkdir -p "$query_zotero_repo/dist"
cp "$query_obsidian_repo/dist/$query_engine_archive" "$query_zotero_repo/dist/$query_engine_archive"
```

Import that archive:

```sh
npm --prefix "$query_zotero_repo" run query-engine:update -- "$query_zotero_repo/dist/$query_engine_archive"
```

The importer extracts the archive into a temporary directory, verifies its file
list and hashes, and runs its grammar and conformance tests. After those checks
succeed, it replaces the entire `vendor/query-filters` directory with the verified
package. This is the step that copies the source, compiled JavaScript, and tests
into Zotero. Local edits inside that directory are replaced.

For two checkouts on the same machine, copying the archive is optional. The import
command can instead receive the absolute path to the archive in Obsidian's
`dist` directory.

If the checkouts are on different machines, transfer the generated `.tgz` as an
ordinary file. On the receiving machine, run these commands from the Zotero
repository root, substituting the actual received archive path:

```sh
npm run query-engine:update -- /absolute/path/to/query-filters-0.1.0.tgz
npm run build
```

The receiving machine needs no Obsidian checkout.

## Verify and build Zotero

For the same-machine procedure above:

```sh
npm --prefix "$query_zotero_repo" run build
```

This command verifies the imported package's hashes, runs the shared grammar and
conformance tests, runs Zotero integration tests and JavaScript syntax checks,
and packages the XPI. A successful build prints the XPI path, currently
`dist/zotero-live-query-bar-0.1.0.xpi`. The XPI version comes from Zotero's
`manifest.json`.

For a standalone check of the imported package without building an XPI:

```sh
npm --prefix "$query_zotero_repo" run query-engine:verify
npm --prefix "$query_zotero_repo" run query-engine:test
```

Keep the complete `vendor/query-filters` directory, including its compiled
`dist` files and provenance, in Zotero version control. The copied archive in
the repository's top-level `dist` directory is a build artifact. Once imported,
Zotero's normal builds use only its own checkout.

## Integration points

| Responsibility | Obsidian repository | Zotero repository |
| --- | --- | --- |
| Engine entry point | `packages/query-filters/src/index.ts` | `vendor/query-filters/dist/query-filters.js` |
| Record projection and available fields | `src/workbench/query-data.ts` | `src/zotero.js` |
| Query evaluation integration | `src/workbench/query-filters.ts`, `src/workbench/search-worker.ts` | `src/view.js`, `src/worker.js` |
| Engine loading | TypeScript imports bundled into the search worker | `bootstrap.js` loads the classic script; the worker uses `importScripts` |
| Shared fixtures | `packages/query-filters/test/fixtures/conformance.json` | `vendor/query-filters/test/fixtures/conformance.json` |

The classic script exposes `QueryFilters`. The `.mjs` output exposes the same
engine as a JavaScript module. The shared tests exercise both outputs; Obsidian
also tests the shared fixtures against the TypeScript source.

Each host supplies plain records and available-field information. The engine owns
parsing, validation, matching, normalization, spelling expansion, and structured
match evidence. Host-specific data loading, Liquid rendering, UI, navigation, and
persistent state remain in the plugins.

An export updates the engine package only. When engine types or API behavior
change, update and test both host integrations before distributing their builds.

## Install the resulting builds

The Obsidian check produces `dist/zotero-atomic-notecraft`. Copy that plugin
folder into the vault's `.obsidian/plugins` directory, then reload Obsidian.

Install Zotero's generated XPI through **Tools → Plugins → Install Plugin From
File…** in the gear menu. The XPI contains the compiled engine and runtime
dependencies. End users do not run the export or import commands.

## Resolve an unsuccessful update

| Reported problem | Action |
| --- | --- |
| Missing TypeScript compiler or esbuild during export | Run `npm ci` at the Obsidian repository root, then export again. |
| Archive path does not exist | Use the absolute path printed by the export command and check the package version in its filename. |
| Python rejects the `filter` argument | Use Python 3.12 or later as `python3`. |
| Engine file list, version, or hash differs from provenance | Generate a complete export from the authoritative package and import it again. |
| Shared tests fail during import | Fix the authoritative source and tests in Obsidian, then regenerate the export. |
| Zotero integration tests fail after import | Update the Zotero integration for the exported engine contract before distributing the XPI. |

Preserve the generated provenance when copying the package. Correct engine changes
in the authoritative TypeScript and regenerate the export; hand-editing vendored
files leaves them inconsistent with their recorded hashes.

