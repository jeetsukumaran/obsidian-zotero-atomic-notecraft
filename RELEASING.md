# Release preparation and publication

The initial release version is **0.1.0**. Publication and Community directory
submission require the maintainer's approval. The CI workflow checks
code and uploads review artifacts. Main-branch push and manual runs also attest
the packaged installation assets using GitHub Actions. Repository contents
remain read-only; the job has OIDC and attestation write permissions. Pull
requests skip attestation. The workflow does not publish a GitHub release.

## Prepare review assets

Use Node 26 LTS and npm, with `tar` and `zip` available (Linux is the packaging
baseline):

```sh
npm ci
npm ci --prefix packages/query-filters
npm run check
npm run release:package
```

The package command rebuilds production assets and writes
`dist/release/0.1.0/`: individual `main.js`, `manifest.json`, `styles.css`, license
and notices, a manual-install ZIP, a source archive, checksums, and build
provenance. A dirty working tree is explicitly recorded. Rebuild from the final
clean release commit before publication. `npm run dev` is unsuitable for release
assets because it contains inline debugging maps.

For publication, download the successful main-branch run's
`zotero-atomic-notecraft-review-assets` artifact for the release commit.
Publish its `main.js`, `manifest.json`, and `styles.css` unchanged: GitHub's
attestations identify those exact packaged bytes. A local rebuild is useful for
comparison, but does not itself generate GitHub provenance. The workflow uses
[GitHub's artifact attestation action](https://docs.github.com/en/actions/how-tos/secure-your-work/use-artifact-attestations/use-artifact-attestations).

Compare SHA-256 checksums of `main.js`, `manifest.json`, and `styles.css` from two
clean builds of that commit. ZIP/tar timestamps and provenance are not claimed
to be byte-reproducible. Install the individual assets in a fresh temporary vault
as well as testing the development installation.

Packaging fetches pinned public GitHub source archives when they are absent from
`dist/dependency-sources`; every archive must match `DEPENDENCY_SOURCES.json`.
This happens only during release preparation, never in the installed plugin.
The source bundle contains the exact installed runtime packages and upstream
authoring sources/build inputs. The source index maps all 33 runtime package
instances to 30 unique revision archives; matching source package versions were
checked during preparation. Dependency upgrades require updating and reviewing
this index, the lockfile, and the notices together.

## Application and platform gates

The manifest minimum is **1.15.1**, matching the official Linux x64 installer
verified during preparation (Electron 43.8.9, Node 24.22.1). The official 1.13.4
installer passed menus but repeatedly lost its renderer during PDF export and
reported lifecycle errors. It is not a supported baseline for this candidate.
There was no public 1.13.0 installer in the official releases. `versions.json`
records the selected minimum. Record app/installer, Electron, Node, operating
system, and architecture with future test reports.

- Retest the exact final commit on 1.15.1 and the then-current stable app. Keep
  installer SQLite capability separate from the app-version requirement.
- Verify database and local HTTP connections separately. Database access needs
  installer-provided `node:sqlite`; an app-version comparison alone is insufficient.
- Exercise all five workbenches, notes/backlinks/templates, images, document
  formats, reviewed edits/deletions, cancellation, reload, restoration, pending
  operations during unload, popouts, and light/dark/narrow layouts.
- Verify sanitization preserves supported math and tables, and imported Markdown
  and HTML images cause zero external requests in tables, previews, reviews, and
  popouts. Check an external `.katex` fixture remains visually unchanged.
- Check popout links do not open the row preview, timestamp widths remain usable,
  and title results survive a failed post-write refresh.
- The owner waived Windows and macOS testing as an initial-release requirement.
  Current application verification covers Linux only. Record those platforms as
  untested; they do not block this release.

The existing harness uses temporary vaults and fixture libraries:

```sh
OBSIDIAN_EXECUTABLE=/path/to/obsidian npm run test:obsidian
OBSIDIAN_EXECUTABLE=/path/to/obsidian OBSIDIAN_MARKDOWN_ONLY=1 node scripts/obsidian-smoke.mjs
OBSIDIAN_EXECUTABLE=/path/to/obsidian OBSIDIAN_MENUS_ONLY=1 node scripts/obsidian-smoke.mjs
OBSIDIAN_EXECUTABLE=/path/to/obsidian OBSIDIAN_LIFECYCLE_ONLY=1 node scripts/obsidian-smoke.mjs
```

Set `OBSIDIAN_PLUGIN_DIRECTORY=dist/release/0.1.0` to install the packaged
individual assets into the temporary vault. Run the full 20,000-annotation suite
and focused suites on Linux. Record 0.1.0 results under
`verification/release-0.1.0/` and attach a verification summary to the release.
Verify both the minimum app version and the current stable installer. Rebuild
the source archive and compare all three install assets. With multiple Electron
suites running concurrently, use `npm test -- --maxWorkers=2` to avoid
CPU-contention timeouts.

Keep its report and screenshots with the review artifacts. Select fixture-only
screenshots of the References and Annotations workbenches, note generation, and
write review for the listing. Inspect them for private information and readability.
Do not substitute screenshots from an older build as verification of this candidate.

## Source and repository gates

- Publish source and releases from
  [jeetsukumaran/obsidian-zotero-atomic-notecraft](https://github.com/jeetsukumaran/obsidian-zotero-atomic-notecraft).
  The repository must be accessible for directory review and installation.
- Confirm the source archive contains all entries in `DEPENDENCY_SOURCES.json`
  and `DEPENDENCY_PACKAGES.json`. Its `upstream/` directory includes pinned
  authoring-source archives for dependencies whose npm packages ship generated
  distributions. Keep the source index current and verify the final clean build.
- Supply equivalent access to matching source beside the binaries as described in
  [README.md](README.md#license). Verify all versions and notices, including the
  AGPL option used for citeproc-js and the attributed Zotero code.
- Finalize repository description, issue reporting, and listing images.
  Use package name `obsidian-zotero-atomic-notecraft`, plugin ID
  `zotero-atomic-notecraft`, and display name `Zotero Atomic Notecraft`.

## Publish only after approval

The shared `obsidian-plugin-release` command previews the release in a table.
It performs no changes without `--execute`. Commit this project's release
configuration and other preparation changes before executing it:

```sh
obsidian-plugin-release --dry-run -vvvv
obsidian-plugin-release --through 1 --execute
obsidian-plugin-release --resume --through 2 --execute
obsidian-plugin-release --resume --through 3 --execute
obsidian-plugin-release --resume --execute
```

The four cumulative stages update version files, commit and create an annotated
tag, push the branch and selected tag, and publish a GitHub release. Omit
`--through` to select all stages. The default increment is minor; use `--major`,
`--patch` (or `--micro`), or an explicit `MAJOR.MINOR.PATCH` argument. Explicit
versions that select a different increment produce warnings; backward and
skipped versions are errors. Use `--resume` to continue an unpublished candidate
without another increment, including the initial `0.1.0` candidate. Use `--draft`
to leave the GitHub release unpublished.

`.obsidian-plugin-release.json` selects `check.yml` and the existing
`zotero-atomic-notecraft-review-assets` artifact. Stage 4 waits for successful CI
at the exact release commit, downloads the artifact, verifies its manifest,
checksums, and clean-build provenance, and uploads the configured assets. It
creates a draft first and publishes only after all uploads succeed. The
repository setting must agree with the Git remote's push destination. Application
testing, source review, and the approval requirements below still apply.

1. Commit the approved candidate and pass CI/application/source gates on that exact
   commit. Update the changelog and release evidence.
2. Confirm the approved source/release repository is public. Create tag **`0.1.0`**
   without a `v`, exactly matching `manifest.json`. Attach `main.js`,
   `manifest.json`, and `styles.css` **individually**, using the attested CI
   artifact for that commit, plus source, notices,
   checksums, and the optional manual-install ZIP.
3. Sign in to [community.obsidian.md](https://community.obsidian.md), link the
   maintainer's GitHub account, and submit the repository. The default branch's
   manifest must match the release. Use the preview scanner when available,
   resolve hosted errors, and issue incremented patch releases for review fixes.
4. Verify a clean Community directory installation before announcements. Monitor
   reports and scanner results. Update the minimum-version history when needed.

Use the current [submission guide](https://docs.obsidian.md/plugins/releasing/submit-plugin),
[submission requirements](https://docs.obsidian.md/community-directory/submission-requirements-for-plugins),
and [entry-management guide](https://docs.obsidian.md/community-directory/manage-entry).
The current process uses the Community directory website rather than an
`obsidian-releases` pull request.
