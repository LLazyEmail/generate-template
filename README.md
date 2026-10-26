# @llazyemail/generate-template

Engine for turning **your** named email templates into HTML.  
This package does not ship templates. You pass a catalog and render functions.

Requires **Node.js >= 22.18**. Disk writes go through [`markup-generator`](https://github.com/LLazyEmail/markup-generator).

Working on this repo with an AI agent? Start at [AGENTS.md](AGENTS.md).  
Want the organization-level picture? See [docs/organization-schema.md](docs/organization-schema.md).

[![Latest release](https://img.shields.io/github/v/release/LLazyEmail/generate-template)](https://github.com/LLazyEmail/generate-template/releases/latest) Published on [GitHub Packages](https://github.com/LLazyEmail/generate-template/pkgs/npm/generate-template). The current version is the one in [`package.json`](package.json) and at the top of [CHANGELOG.md](CHANGELOG.md); this README does not repeat it, so it cannot go stale.

`1.0.1` is the release Postmark depends on. `0.2.0` was an unpublished markup-generator branch, not a release.

```bash
npm install @llazyemail/generate-template
```

Installs need a `read:packages` token. See `.npmrc.example`.

## Package ecosystem

This is the **generation** layer. It owns catalog lookup, payload resolution, the `run`/`writeAll` contract, and disk writes.

```mermaid
flowchart LR
  Consumer["Your templates + render functions"] --> Gen["@llazyemail/generate-template<br/>createGenerator + run/writeAll"]
  Gen --> Markup["markup-generator"]
  Gen -.-> Runtime["optional: render-template / template-runtime-display"]
  Markup --> HTML["generated HTML"]
```

- `@llazyemail/render-template` — low-level deterministic part/compose renderer (string parts only).
- `@llazyemail/template-runtime-display` — email shell fragments + runtime that builds on `render-template`.
- Consumer projects (e.g. `postmark-transactional-template-simple`, `_playing_with_lit`) should inject their own `render` functions (Lit SSR, React, Postmark document, etc.) into `createGenerator` rather than reimplementing catalog, payload, or write logic locally.

Local `BuildPipeline`-style classes that reimplement validation + render + write are duplication. Prefer a catalog entry whose `render` calls your existing renderer, then `generate.run({ templateId, payload })`.

Full organization schema: [docs/organization-schema.md](docs/organization-schema.md).

## Public API

```ts
import {
  createGenerator,
  GenerateTemplateError,
  type GenerateRequest,
  type GenerateResult,
} from '@llazyemail/generate-template';

const generate = createGenerator({
  catalog: [{ ids: ['welcome'], render: (p) => `<p>${(p as { name: string }).name}</p>` }],
  samplePayloads: { welcome: { name: 'Alex' } },
});

const html = await generate.render('welcome');
const result = await generate.run({ templateId: 'welcome', payload: { name: 'Alex' } });
```

`run(request)` is the contract a future HTTP handler wraps. Failures are `GenerateTemplateError` with `code`:  
`UNKNOWN_TEMPLATE` | `NO_PAYLOAD` | `RENDER_FAILED` | `WRITE_FAILED` | `INVALID_CONFIG` | `CONFIG_NOT_FOUND` | `CONFIG_IMPORT_FAILED` | `CONFIG_INVALID`.

`render`, `write`, and `run` check the catalog before loading a payload, so an id that is not in the catalog fails with `UNKNOWN_TEMPLATE` even when no payload was supplied. `NO_PAYLOAD` is only reported for ids that exist in the catalog.

`render` / `loadPayload` are async. File catalog entries need `allowFileTemplates: true` (prefer injected `render`).

Date revival is off unless `reviveDates: true`.

## CLI

The bin loads a project catalog. It does not ship one.

```js
// generate-template.config.js
export { createProjectGenerator } from './scripts/create-project-generator.js';
```

Or set `package.json` `"generateTemplate": "./scripts/create-project-generator.js"`. That module must export `createProjectGenerator()`, `generator`, or a default function returning a generator. `--config=` overrides the search. A missing or invalid config throws `GenerateTemplateError` with `CONFIG_NOT_FOUND`, `CONFIG_IMPORT_FAILED`, or `CONFIG_INVALID`.

```bash
generate-template --help
generate-template --list
```

`--help` prints usage. With no flags and no config, the bin prints usage and exits 1. `--all` (also the default when a config exists and `--template` is omitted) calls `writeAll(outDir)`. A single `--template` calls `run()`, so `--data=` still loads through the same `createGenerator` factory as the library. `run({ write })` renders once. `generate-template-assert` is the assert command without the `assert` subcommand.

Passing a generator to `main(argv, generator)` still skips the config file. That is what a project script can do. The bin itself always calls `main()` — it does not compare `argv[1]` to its own file, so an npm `.bin` symlink still runs.

## Sandbox

`sandbox/` is a local proof, not part of the package. It renders three package-owned fixtures through `createGenerator` + `run()` and writes `sandbox/generated/`.

```bash
npm run sandbox
```

Open `sandbox/generated/index.html` after it succeeds. `package.json` `files` and `.npmignore` keep `sandbox/`, `src/`, and `tests/` out of the published tarball.

## Scripts

```bash
npm test
npm run test:coverage
npm run typecheck
npm run lint
npm run build
npm run sandbox
npx changeset
```

Vitest builds the package once before running the tests (and before each watch-mode rerun), so parallel tests always use a stable `dist/`. No separate build is needed before `npm test`.

Versions are bumped by Changesets. Add a changeset for user-facing changes (locally with `npx changeset`, or from **Actions → Add changeset**). Merging the Version Packages pull request updates `package.json` and `CHANGELOG.md` and creates the GitHub Release; publishing then happens automatically. Full flow: [docs/changesets.md](docs/changesets.md).

## Cascade bumps to consumers (not wired yet)

`.github/workflows/cascade-bumps.yml` can open "bump generate-template" pull requests in consumer repositories (`postmark-transactional-template-simple`, `_playing_with_lit`). It is manual (`workflow_dispatch` / `workflow_call`) and **needs a `CASCADE_TOKEN` secret, which is not configured** in this repository or the LLazyEmail organization today, so it has never run and no release workflow calls it. Without the secret the workflow now stops in its first job with a clear error. Setup and the token's permissions are in [docs/cascade-bumps.md](docs/cascade-bumps.md). Until a maintainer adds the token, consumers pick up new versions through their own Renovate or Dependabot.
