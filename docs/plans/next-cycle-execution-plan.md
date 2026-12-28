# Next-cycle execution plan: generate-template

A step-by-step plan for the next few working days on `@llazyemail/generate-template`. Each step is one small, self-contained draft PR with its target files, goal, acceptance criteria, local check, and what Arthur should look at. The snapshot comes from `main` at `7d2e40f` on 2026-12-29 (Europe/Kyiv).

**Two-minute review:** read [Current state](#1-current-state-snapshot), skim the [milestone table](#2-prioritized-execution-milestones-in-merge-order), and answer the [open decisions](#3-open-decisions-for-arthur). This file changes no code.

## 1. Current state snapshot

### Package

| Item                  | Value on `main`                                                                                                                                    |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Package               | `@llazyemail/generate-template`                                                                                                                    |
| Version               | `1.9.2` (`package.json`, top of `CHANGELOG.md`)                                                                                                    |
| Latest GitHub Release | `v1.9.2` (2026-12-21 09:44 Europe/Kyiv)                                                                                                            |
| GitHub Packages       | `1.9.2` is published (also `1.9.1`, `1.9.0`, `1.8.0`, `1.7.1`)                                                                                     |
| Runtime dependency    | `markup-generator` `^4.1.0`; lockfile resolves `4.2.0`; latest on npm is `4.3.1` (Renovate dashboard #5 lists it as awaiting schedule)             |
| Node                  | `engines.node` `>=22.18.0`; CI runs Node 22, 24 and 26                                                                                             |
| Bins                  | `generate-template` (`dist/cli.js`), `generate-template-assert` (`dist/assert-cli.js`)                                                             |
| Public API            | `src/index.ts`: `createGenerator`, `TemplateGenerator`, `GenerateTemplateError`, config/CLI/assert helpers, and re-exports from `markup-generator` |
| Local gate            | `npm run typecheck && npm run lint && npm run build && npm run test:coverage`; `npm run sandbox` for the live proof                                |
| Coverage              | `vitest.config.ts` gates `src/engine/**` only: 80% lines/functions/statements, 70% branches. Current: 98% statements, 95.69% branches              |

### CI and release workflows

| Workflow                              | Trigger                                   | State                                                                                                   |
| ------------------------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `.github/workflows/ci.yml`            | push/PR to `main`                         | Green on `main` (latest run 2026-12-28 21:59 Europe/Kyiv)                                               |
| `.github/workflows/sandbox.yml`       | PR to `main`                              | Renders `sandbox/` through `LLazyEmail/email-template-workflows` v3.1.1 and uploads the HTML artifact   |
| `.github/workflows/changesets.yml`    | push to `main`                            | Opens the "Version packages" PR; after it merges, runs `npx changeset publish` and creates the release  |
| `.github/workflows/npm-publish.yml`   | `release: published`, `workflow_dispatch` | Full gate, `chmod +x` bins, `npm publish` to GitHub Packages with `GITHUB_TOKEN`                        |
| `.github/workflows/add-changeset.yml` | `workflow_dispatch`                       | Opens a changeset PR from the Actions UI                                                                |
| `.github/workflows/cascade-bumps.yml` | `workflow_dispatch`, `workflow_call`      | **Unused**: see #101                                                                                    |
| Auto-rebase                           | none                                      | **Not present.** `template-runtime-display`, `markdown-regex` and `_trying_simple_tags` already have it |

### Open pull requests

None. `gh pr list --state open` is empty, so every PR below starts from a clean `main` with no file overlap.

### Open issues

| Issue | Title                                                      | State on `main`                                                                                                                                                                                                                                        |
| ----- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| #100  | README current version is stale (1.7.1 vs 1.9.1)           | **Looks fixed already.** #99 (merged 2026-11-17) replaced "Current version: **1.7.1**" with a latest-release badge and a pointer to `package.json` / `CHANGELOG.md`. `README.md` no longer contains `1.7.1`. The issue is still open with no comments. |
| #101  | Cascade workflow is unused: no CASCADE_TOKEN and no caller | **Still open.** Repo secrets contain only `NPM_TOKEN`; `cascade-bumps.yml` has no runs; neither `changesets.yml` nor `npm-publish.yml` calls it. #99 documented the gap in `README.md` and `docs/cascade-bumps.md`.                                    |
| #5    | Dependency Dashboard                                       | Renovate: `markup-generator` 4.3.1, devDependency and GitHub Actions non-major updates awaiting schedule; `typescript` 7 blocked by closed #4.                                                                                                         |

### Found while preparing this plan

- **Intermittent test failure on `main`.** `tests/publish-files.test.ts` runs `npm run build`, and `tsup.config.ts` sets `clean: true`, so `dist/` is deleted and rewritten. In parallel, the "bin entry points" tests in `tests/cli-and-catalog-edge-cases.test.ts` spawn `dist/cli.js` and `dist/assert-cli.js`. When the two overlap, a bin test fails with `Cannot find module '.../dist/assert-cli.js'`. Seen in 4 of 17 local `vitest run` passes on Node 24 (for example "assert bin exits 1 when generated files are missing"). This can turn any PR red at random.
- **Prettier drift.** `npx prettier --check .` reports 5 files: `.github/workflows/cascade-bumps.yml`, `AGENTS.md`, `docs/cascade-bumps.md`, `docs/organization-schema.md`, `tests/publish-files.test.ts`. CI does not run `format:check`, so this is cosmetic.

## 2. Prioritized execution milestones (in merge order)

| Order | PR  | Milestone                             | Target files (summary)                                                      | Risk | Needs Arthur first? |
| ----- | --- | ------------------------------------- | --------------------------------------------------------------------------- | ---- | ------------------- |
| 1     | 1a  | Hygiene: flaky bin tests              | `tests/publish-files.test.ts` or `vitest.config.ts`                         | Low  | No                  |
| 2     | 1b  | Hygiene: #100 stale README version    | none, or a small guard test                                                 | None | Yes (close #100?)   |
| 3     | 1c  | Hygiene: #101 unused cascade          | `.github/workflows/cascade-bumps.yml`, `docs/cascade-bumps.md`, `README.md` | Low  | Yes (D2)            |
| 4     | 1d  | Automation: auto-rebase               | `.github/workflows/auto-rebase-prs.yml` (new), `AGENTS.md`                  | Low  | No (confirm D3)     |
| 5     | 2a  | Pipeline: `markup-generator` contract | `tests/markup-generator-contract.test.ts` (new)                             | Low  | No                  |
| 6     | 2b  | Pipeline: runtime renderer seam       | `tests/runtime-renderer-seam.test.ts` (new), `docs/recipes.md`              | Low  | Yes (D4)            |
| 7     | 3a  | Catalog: real-world fixtures          | `sandbox/fixtures/` (new), `sandbox/sandbox.test.ts`                        | Low  | No                  |
| 8     | 3b  | Gallery: export for the flagship      | `sandbox/gallery-export.ts` (new), `docs/gallery-export.md` (new)           | Med  | Yes (D5)            |

Rules for every PR: draft, one purpose, `Co-authored-by: petroved <arthur.tkachenko.netweight@gmail.com>`, format only touched files with `npx prettier --write <file>`, and a changeset only when the published package changes (`AGENTS.md`). Docs-only and test-only PRs need no changeset.

### Milestone 1: Repo hygiene and automation

#### PR 1a: Stop the flaky bin tests

- **Target files:** `tests/publish-files.test.ts` (preferred), or `vitest.config.ts`.
- **Goal:** `tests/publish-files.test.ts` must not delete `dist/` while other test files execute the bins.
- **Approach:** build into a separate output folder for the pack check (for example `npm pack --dry-run` after a build that does not clean the shared `dist/`), or run the publish-surface check without rebuilding when `dist/` already exists and is current. Avoid disabling file parallelism globally unless the first option is not possible.
- **Acceptance criteria:**
  - The tarball assertions stay the same: `dist/`, both bins, `README.md`, `LICENSE`; no `src/`, `tests/`, `sandbox/`.
  - 20 consecutive `npm run test:coverage` passes with 0 failures.
- **Verify:** `npm run build && for i in $(seq 1 20); do npm run test:coverage >/dev/null || echo FAIL; done`
- **Risk:** low. **Review focus:** the publish-surface guarantee is unchanged.

#### PR 1b: Close out #100 (stale README version)

- **Target files:** none required. Optional: `tests/readme-version.test.ts` (new).
- **Goal:** confirm #100 is fixed and keep it fixed.
- **Acceptance criteria:**
  - Evidence comment on #100 linking the README line added by #99 and the current `package.json` version `1.9.2`.
  - Optional guard: a test that fails if `README.md` contains a literal `Current version:` line, so the version cannot go stale again.
  - Close #100 only after Arthur agrees (D1).
- **Verify:** `grep -n "Current version" README.md` prints nothing; `npx vitest run tests/readme-version.test.ts` if the guard is added.
- **Risk:** none. **Review focus:** whether a guard test is worth it.

#### PR 1c: Resolve #101 (unused `cascade-bumps.yml`)

- **Target files:** depends on D2.
  - **Archive (recommended default):** move `.github/workflows/cascade-bumps.yml` to `.github/archive/cascade-bumps.yml` (outside `workflows/`, so Actions ignores it), and annotate `docs/cascade-bumps.md` and the README section "Cascade bumps to consumers (not wired yet)" with where it went and how to restore it. Nothing is deleted, per the removal rule.
  - **Wire:** add `CASCADE_TOKEN` (Arthur only), then add a caller job to `.github/workflows/npm-publish.yml` using `workflow_call`, and update `docs/cascade-bumps.md`.
- **Goal:** the documented cascade either runs or is clearly retired, and consumers keep getting updates from their own Renovate or Dependabot.
- **Acceptance criteria:** no workflow references a missing secret; docs and README describe the chosen state; recovery steps are written down.
- **Verify:** `npm run typecheck && npm run lint && npm test`; `gh workflow list --repo LLazyEmail/generate-template` no longer lists the cascade if archived.
- **Risk:** low. **Review focus:** archive location and the restore note.

#### PR 1d: Add auto-rebase for open PRs

- **Target files:** `.github/workflows/auto-rebase-prs.yml` (new), `AGENTS.md` (one line in the workflow notes).
- **Goal:** keep open PRs current with `main` automatically, matching the other LLazyEmail repos.
- **Approach:** copy the caller from `template-runtime-display` #104 (merged 2026-12-28): `uses: LLazyEmail/pr-rebase/.github/workflows/reusable-auto-rebase.yml@d21107a8e832694916967900df1aedb041fa0e50 # v1.0.0`, with triggers on push to `main`, every 6 hours, and `workflow_dispatch` (`pr-numbers`, `rebase-conflicts`), and `delegate-bot-rebase`, `report-conflicts`, `report-failing-checks`, `fail-on-skipped-conflicts` set to `true`. `markdown-regex` uses the moving `@v1` tag instead; see D3.
- **Acceptance criteria:** workflow parses, permissions are `contents: write` and `pull-requests: write`, no change to existing workflows.
- **Verify:** `npx prettier --check .github/workflows/auto-rebase-prs.yml`; if `actionlint` is available, run it on the file. The workflow itself only runs after merge.
- **Risk:** low. **Review focus:** pinned SHA vs `@v1`.

### Milestone 2: Core pipeline alignment

#### PR 2a: `markup-generator` write contract tests

- **Target files:** `tests/markup-generator-contract.test.ts` (new).
- **Goal:** lock the contract between `src/persist/writer.ts` and `markup-generator` so a `markup-generator` 4.3.x or 5.0.0 update cannot silently change output or error mapping. `markup-generator` 4.2.0 already announces that `writeHTML` and `isFolderExists` are removed in 5.0.0; this package uses `writeGeneratedFile`, `writeGeneratedEmail`, `generateFileName`, `MarkupGeneratorError`, `pathExists`, `listTemplateFiles` and `loadData`.
- **Acceptance criteria:**
  - Asserts each `markup-generator` export that `src/` imports or `src/index.ts` re-exports is still a function.
  - Covers `Writer.writeNamed` paths: exact file `out`, directory `out`, default `outDir` through `writeGeneratedEmail`, `uniqueName` through `generateFileName`.
  - Asserts a `MarkupGeneratorError` (for example empty content) becomes `GenerateTemplateError` with code `WRITE_FAILED` and a message starting with the `markup-generator` error code.
  - Does not use deprecated `writeHTML` or `isFolderExists`.
- **Verify:** `npx vitest run tests/markup-generator-contract.test.ts tests/persist`
- **Risk:** low, tests only. **Review focus:** the asserted error-message format is part of the public behavior.

#### PR 2b: Runtime renderer seam (`render-template` / `template-runtime-display`)

- **Target files:** `tests/runtime-renderer-seam.test.ts` (new), `docs/recipes.md` (append one recipe).
- **Goal:** prove the documented integration: a catalog `render` may call `@llazyemail/template-runtime-display` (`renderEmail`, `document`) or `@llazyemail/render-template` (`renderTemplate`), and `run({ write })` still renders once and writes through `markup-generator`.
- **Approach:** default to a stand-in renderer with the same shape (async, returns an HTML string, can throw), so no new dependency is needed. Adding the real packages as devDependencies needs GitHub Packages auth in CI (D4).
- **Acceptance criteria:**
  - Async renderer result is written verbatim; a thrown renderer error propagates as today (`tests/render-and-templates-edge-cases.test.ts` documents that in-process exceptions propagate unwrapped).
  - `run({ write: true })` calls the renderer exactly once.
  - The recipe shows a `createGenerator` catalog whose `render` delegates to a runtime renderer, without adding templates to `src/`.
- **Verify:** `npx vitest run tests/runtime-renderer-seam.test.ts tests/engine`
- **Risk:** low. **Review focus:** stand-in vs real dependency.

### Milestone 3: Template catalog and flagship gallery support

#### PR 3a: Real-world catalog fixtures

- **Target files:** `sandbox/fixtures/` (new folder), `sandbox/sandbox.test.ts`, `sandbox/README.md` (append).
- **Goal:** add package-owned fixtures shaped like real consumer catalogs, next to the existing `welcome`, `invoice` and `notice` entries in `sandbox/example-catalog.ts`:
  - a HackerNoon-style newsletter entry (ids `hn`, `hn-without-ads`), modelled on `hn_email_template` `scripts/generate-template.js`, which renders with `@llazyemail/template-runtime-display`;
  - a nomoretogo-style weekly digest entry with aliases, modelled on the `nomoretogo` template that `_playing_with_lit` renders (`render:nomoretogo`);
  - a Postmark-style transactional entry with a `*Email` alias, modelled on `postmark-transactional-template-simple`.
    Fixtures are small hand-written HTML stand-ins; no third-party template HTML is copied (the gallery README notes those templates belong to their original authors).
- **Acceptance criteria:**
  - Fixtures stay in `sandbox/`, never `src/` (`AGENTS.md` contract 9), and `tests/publish-files.test.ts` still shows `sandbox/` is not packed.
  - Tests cover alias lookup, slug derivation, `writeAll` file names, and `assertGenerated` over the written slugs.
  - Existing sandbox output and the `sandbox.yml` checks (`index.html`, `rendered.txt`) keep working; if fixtures join the sandbox run, update the fixture-count assertion as `docs/recipes.md` describes.
- **Verify:** `npm run sandbox && npx vitest run sandbox && npm test`
- **Risk:** low. **Review focus:** fixture names and that no external HTML was copied.

#### PR 3b: Gallery export for `free-email-templates-to-try`

- **Target files:** `sandbox/gallery-export.ts` (new), `docs/gallery-export.md` (new).
- **Goal:** generate, from the sandbox fixtures, the files the flagship gallery could list: one HTML file per fixture plus an `index.html`. The gallery (`free-email-templates-to-try`, live at https://llazyemail.github.io/free-email-templates-to-try/) builds its catalog with `scripts/build-catalog.mjs`, which copies template folders into `static/templates/` and writes `docs/catalog/`.
- **Acceptance criteria:**
  - Output goes to the git-ignored `generated/` folder (for example `generated/gallery/`).
  - Uses `createGenerator` + `run({ write })` only; no new factory and no templates in `src/`.
  - The doc describes the output layout and the separate follow-up PR in `free-email-templates-to-try` that would consume it; that PR waits for D5.
- **Verify:** `npm run build && node sandbox/gallery-export.ts && ls generated/gallery`
- **Risk:** medium, because it defines a cross-repo layout. **Review focus:** output layout and whether the gallery should consume generated output at all.

## 3. Open decisions for Arthur

- [ ] **D1.** Close #100 as fixed by #99, with an evidence comment? (yes / no)
- [ ] **D2.** For #101: archive `cascade-bumps.yml` (like `email-template-workflows` #53), or create `CASCADE_TOKEN` and wire it into the release? (archive / wire)
- [ ] **D3.** Pin auto-rebase to the `v1.0.0` commit SHA `d21107a8e832694916967900df1aedb041fa0e50` (as `template-runtime-display` does), or use `@v1` (as `markdown-regex` does)? (SHA / @v1)
- [ ] **D4.** For PR 2b: test the runtime seam with a stand-in renderer, or add `@llazyemail/template-runtime-display` as a devDependency (needs GitHub Packages auth in CI)? (stand-in / real dependency)
- [ ] **D5.** Should `free-email-templates-to-try` list HTML generated by `generate-template`, or stay a catalog of the existing static templates? (generated output / static only)
