# CLI and configuration reference

Consumer-facing reference for the `generate-template` command line, project configuration,
catalog lookup, payload sources, output paths, and exit codes. Every statement below was checked
against `src/` on `main` (package 1.9.1). For internal module flow and the error-site table see
[`docs/architecture.md`](./architecture.md); for the public API see the README.

## Binaries

| Command                    | Entry               | Purpose                                                       |
| -------------------------- | ------------------- | ------------------------------------------------------------- |
| `generate-template`        | `src/bin.ts`        | Render catalog templates to HTML, list them, or run `assert`. |
| `generate-template-assert` | `src/bin-assert.ts` | Standalone check that generated HTML files exist.             |

Both bins set `process.exitCode` on failure instead of calling `process.exit()`, and print the
error message (not a stack trace) to stderr.

## Argument syntax

`parseArgs` in `src/cli.ts` recognises exactly two shapes:

- bare flags: `--all`, `--list`, `--help`, `-h`;
- `--key=value` pairs: `--template=`, `--data=`, `--out=`, `--config=`. The value may be empty
  (`--data=` is treated as "not given") and may itself contain `=` (`--data=a=b.json`).

Anything else is ignored silently. In particular the space-separated form `--template welcome`
drops both the flag and the value, and unknown or misspelled keys (for example `--Templat=x`) are
stored but never read. Unknown keys do not cause an error.

`--help` / `-h` is checked anywhere in argv, before the `assert` subcommand and before any config
is loaded, so `generate-template assert --help` prints the usage text and exits 0.

## `generate-template` flags

| Flag             | Effect                                                                                                                                        |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `--help`, `-h`   | Print `USAGE` and exit 0.                                                                                                                     |
| `--list`         | Print the files found in `templatesDir` and every catalog entry as `id1 \| id2 <- source`. Generates nothing. Wins over `--template`/`--all`. |
| `--all`          | Render every catalog entry with `writeAll(args.out \|\| outDir)`.                                                                             |
| `--template=id`  | Render one template and write it.                                                                                                             |
| `--template=all` | Same as `--all`.                                                                                                                              |
| (no template)    | Same as `--all` when a config with a non-empty catalog is loaded.                                                                             |
| `--data=path`    | Payload file for a single `--template`. Ignored by `--all` / `--template=all`.                                                                |
| `--out=path`     | Output file or directory, see [Output paths](#output-paths).                                                                                  |
| `--config=path`  | Explicit config module, see [Config discovery](#config-discovery).                                                                            |

### No catalog

- No arguments, no config found, and an empty catalog: the usage text goes to stderr, exit 1.
- Any other arguments with an empty catalog (and not `--list`): `Error: No catalog configured. ...`,
  exit 1.
- `--list` with an empty catalog still exits 0 and prints
  `(No catalog configured — add generate-template.config.js or pass --config=)`.

### `--list` output

```text
Files in templates:
  extra.js
Generatable templates:
  welcome | WelcomeEmail  <- renderer
  invoice  <- renderer
  receipt  <- receipt.mjs (missing)
```

- "Files in" lists `templatesDir` relative to `root`, or `(no templatesDir)` when unset. The scan
  comes from `markup-generator`'s `listTemplateFiles`: only `.ts` and `.js` names, sorted,
  skipping `skipFiles` (defaults `index.js`, `index2.js`, `registry.ts`, `registry.js`) and any
  name containing `LATER.`. `.mjs`, `.cjs`, and `.tsx` files are not listed.
- The source column is `renderer` for entries with an injected `render`, otherwise the entry's
  `file`, otherwise `(no source)`. A file entry gets ` (missing)` when `templatesDir/file` does not
  exist; injected renderers are always treated as present.
- After `--all`, files in `templatesDir` that no catalog entry names are reported on stderr as
  `Warning: template files not in catalog: ...`. This is a warning only and does not change the
  exit code.

## `generate-template assert`

`generate-template assert [flags]` (handled by `runAssertCommand` in `src/cli.ts`) checks that
generated files exist and look like HTML documents.

| Flag             | Effect                                                                                    |
| ---------------- | ----------------------------------------------------------------------------------------- |
| `--slugs=a,b`    | Comma-separated output basenames without `.html`; whitespace is trimmed, empties dropped. |
| `--slugs-file=p` | JSON file containing an array of non-empty strings.                                       |
| `--out=dir`      | Directory to check. Default `generated`.                                                  |
| `--config=path`  | Config used to derive default slugs.                                                      |

Slug source order: `--slugs=` → `--slugs-file=` → the catalog slugs of the loaded project
generator (`entry.ids[0]` of every entry, converted with `slug()`). When none is available, the
command prints
`Error: pass slugs via --slugs=a,b, --slugs-file=path.json, or runAssertGenerated({ slugs }).`
and exits 1. `--slugs=` with no usable slugs (for example `--slugs=` or `--slugs=,,`) is still
"given": it checks zero files and prints `ok: 0 generated HTML files ...` with exit 0. When
`--slugs-file=` is present without `--slugs=`, the catalog is not used as a fallback.

A slug passes when `{outDir}/{slug}.html` exists and its contents contain `<html` or `<!doctype`
(case-insensitive). Missing files and empty/non-HTML files are listed separately on stderr; exit 1
if either list is non-empty, otherwise `ok: N generated HTML files in {outDir}` on stdout.

`generate-template-assert` runs the same check on raw argv but never loads a config, so it needs
`--slugs=` or `--slugs-file=`.

## Config discovery

`findConfigPath` in `src/config/find-config.ts`, relative to `process.cwd()` (no parent-directory
walk):

1. `--config=path` — resolved against cwd. It must exist, otherwise `CONFIG_NOT_FOUND`
   (`Config not found: {absolute path}`). An explicit path never falls back to the other sources.
2. `package.json` field `"generateTemplate"` — used only when it is a non-empty string; resolved
   against cwd. A missing target is `CONFIG_NOT_FOUND`.
3. The first existing file of `generate-template.config.js`, `.mjs`, `.cjs`, `.ts` in that order.
4. Nothing found → no project generator.

Notes:

- If `package.json` exists but is not valid JSON, discovery throws a plain `SyntaxError`.
- `.ts` configs rely on Node's native type stripping (Node >= 22.18, which is also the package's
  `engines` minimum).

### Config module contract

`generatorFromModule` in `src/config/module.ts` picks the first defined export of
`createProjectGenerator`, `generator`, then `default`. If that export is a function it is called
(and awaited), so factories may be async. The result must be a generator-like object: `run` and
`writeAll` functions plus a `catalog` array. Otherwise the CLI fails with `CONFIG_INVALID`
(`Invalid config {file}: Config must export createProjectGenerator(), ...`).

A module that throws while importing (syntax error, missing dependency) fails with
`CONFIG_IMPORT_FAILED`.

Typical config:

```js
// generate-template.config.mjs
import { createGenerator } from '@llazyemail/generate-template';

export function createProjectGenerator() {
  return createGenerator({
    root: new URL('.', import.meta.url).pathname,
    templatesDir: 'templates',
    dataDir: 'data',
    outDir: 'generated',
    catalog: [
      {
        ids: ['welcome', 'WelcomeEmail'],
        render: (p) => `<!doctype html><html><body>Hi \${p.name}</body></html>`,
      },
    ],
    samplePayloads: { welcome: { name: 'Sample' } },
  });
}
```

### Generator options

| Option                    | Default                                               | Meaning                                                                                  |
| ------------------------- | ----------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `catalog`                 | `[]`                                                  | Template entries (below).                                                                |
| `samplePayloads`          | `{}`                                                  | Built-in payloads keyed by the exact template id used in the request.                    |
| `root`                    | `process.cwd()`                                       | Base for `templatesDir` and `dataDir`; resolved against cwd.                             |
| `templatesDir`            | `''` (unset)                                          | Directory of file templates; resolved against `root`.                                    |
| `dataDir`                 | `''` (unset)                                          | Directory of `*.data.js` payload files; resolved against `root`.                         |
| `outDir`                  | `'generated'` (`DEFAULT_OUT_DIR`)                     | Default output directory. Not resolved against `root`; relative values resolve from cwd. |
| `skipFiles`               | `index.js`, `index2.js`, `registry.ts`, `registry.js` | Names hidden from `--list` and the uncatalogued-files warning.                           |
| `allowFileTemplates`      | `false`                                               | Enable rendering catalog `file` entries in a child Node process.                         |
| `fileRenderer`            | spawn adapter when `allowFileTemplates`               | Custom file renderer.                                                                    |
| `useDataFiles`            | `false`                                               | Look for payload files in `dataDir` when no sample payload matches.                      |
| `loadPayload`             | unset                                                 | Hook `(templateId, dataPath?) => payload` that replaces the whole payload chain.         |
| `loadFromFiles`           | file adapter                                          | Adapter used for `dataPath` and `useDataFiles`.                                          |
| `reviveDates`             | `false`                                               | Revive ISO date strings / `{ "__date": iso }` markers before rendering.                  |
| `allowMissingDirectories` | `false`                                               | Stored on the generator; not consulted by the render or write path.                      |

## Catalog, aliases, and slugs

A catalog entry is `{ ids, file?, exportName?, render?, description? }`. `ids[0]` is the primary
id; the remaining ids are aliases.

- Lookup (`findEntry`) compares the requested id with every id of every entry
  case-insensitively and returns the first match. A non-array catalog throws `INVALID_CONFIG`.
- `ids()` returns every id of every entry, in catalog order.
- `slug(id)` takes the primary id of the matched entry (or the requested id itself when nothing
  matches), removes a trailing `Email` (case-sensitive), splits camelCase boundaries with `-`, and
  lowercases: `WelcomeEmail` → `welcome`, `passwordReset` → `password-reset`,
  `UnknownThing` → `unknown-thing`. An id that is exactly `Email` becomes the empty slug, so its output file is `.html`. Requesting an alias yields the slug of the primary id, so
  `--template=WelcomeEmail` writes `welcome.html`.
- `--all` and `writeAll` iterate the catalog and render each entry by its primary id.

## Payload resolution

For `render`, `write`, and `run`, an explicit `payload` in the options/request wins when it is not
`null` or `undefined` (both fall back to loading). Otherwise `loadPayload(templateId, dataPath)`
resolves, in order:

1. `config.loadPayload` hook, if configured — it replaces steps 2–5 entirely.
2. `dataPath` given → loaded through the file adapter (JSON, or a JS module's default export,
   otherwise the module namespace). Relative paths resolve from `process.cwd()`. An unreadable file fails with
   `NO_PAYLOAD`.
3. `samplePayloads[templateId]`, if truthy. This lookup is **exact and case-sensitive**, unlike
   catalog lookup, so an alias or differently cased id does not find the primary id's sample. Give
   each alias its own key when aliases should work without `--data` (see
   `sandbox/example-catalog.ts`).
4. `useDataFiles: true` → probe `{dataDir}/{templateId}.data.js`, then
   `{dataDir}/{slug}.data.js`.
5. Otherwise `NO_PAYLOAD`, with a hint naming the expected `.data.js` path when `dataDir` is set.

On the CLI, `--data=path` becomes `dataPath` for a single `--template`; `--all` never passes a
data path, so every template uses its sample payload, data files, or hook.

The payload reaches the renderer unchanged unless date revival is on. Date revival (per call
`reviveDates`, else the generator default) converts `{ "__date": iso }` objects and strings that
start with `YYYY-MM-DDT` and parse as a valid date into `Date` instances, recursively through arrays
and plain objects. Invalid date strings are left as strings. File templates always revive
`{ "__date": iso }` markers in the child process, because the payload crosses to it as JSON.

The engine does not validate payload shape and does not escape values; escaping, defaults for
missing fields, and HTML structure are the template's responsibility.

## Rendering

1. Unknown id → `UNKNOWN_TEMPLATE`, message lists every available id. (Where this is detected
   relative to payload loading can depend on whether a payload is available; pass an explicit
   `payload` when you want the lookup result deterministically.)
2. `entry.render` → called in-process, either as a function `(payload) => html` or as an object
   with `render(payload)`; may be async. A non-string result is `RENDER_FAILED`. An exception
   thrown inside an in-process renderer propagates as-is (it is not wrapped).
3. `entry.file` → needs `allowFileTemplates: true` or an injected `fileRenderer`, otherwise
   `RENDER_FAILED`. The child process imports the module, uses `exportName` (default `default`),
   falls back to the default export, and writes the HTML to stdout. A missing file, missing export,
   thrown error, or non-string result is `RENDER_FAILED`.
4. Neither `render` nor `file` → `RENDER_FAILED` (`has no render function or file`).

If an entry has both `render` and `file`, `render` is used.

## Output paths

`run()` writes only when `write` is set (`true` or `{ out?, uniqueName? }`). `write()` always
writes. `Writer.writeNamed` decides the file name:

| `out`                               | Result                                                                           |
| ----------------------------------- | -------------------------------------------------------------------------------- |
| omitted                             | `{outDir}/{slug}.html` (unique: `{outDir}/{slug}-{uuid}.html`)                   |
| ends with an extension (`x/a.html`) | exactly that file; `uniqueName` is ignored                                       |
| no extension (`x/dir`)              | treated as a directory: `x/dir/{slug}.html` (unique: `x/dir/{slug}-{uuid}.html`) |

The extension check is `path.extname`, so a directory whose name contains a dot (for example
`--out=v1.2`) is treated as a file named `v1.2`.

- `writeAll(dir)` writes `{dir}/{slug}.html` for each entry, using `outDir` by default.
- `writeHtml(path, html)` writes to exactly that path.
- Relative output paths resolve from `process.cwd()`; parent directories are created.
- Existing files are overwritten.
- Empty HTML cannot be written, and the failure is always `WRITE_FAILED`. `writeHtml` reports
  `EMPTY_CONTENT: ...`; `write`, `run({ write })`, and `writeAll` go through `writeGeneratedEmail`,
  which returns nothing for empty content, so they report `Failed to write {slug}.html`. A renderer
  may still _return_ an empty string from `render()`.
- CLI: a single `--template` prints the written path; `--all` prints one path per entry. For
  `--all`, `--out` is always used as a directory.

## Exit codes

| Situation                                                                            | Exit |
| ------------------------------------------------------------------------------------ | ---- |
| Successful render, `--list`, `--help`, successful `assert`                           | 0    |
| No arguments and no catalog; arguments but no catalog                                | 1    |
| Config not found / invalid / failed to import                                        | 1    |
| Any `GenerateTemplateError` from rendering or writing (unknown id, no payload, ...)  | 1    |
| `assert`: missing or non-HTML files, no slug source, unreadable or invalid slug file | 1    |

Failures other than the CLI's own checks are thrown out of `main` and turned into exit 1 by
`src/bin.ts`.
