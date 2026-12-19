# Examples

Small, self-contained, runnable examples for `@llazyemail/generate-template`.
Each one imports the built package from `../dist/index.js`, writes only to a
temporary directory (removed before it exits), and prints a final `<name> ok`
line when it succeeds.

Build once, then run any example with `node`:

```bash
npm run build
node examples/01-programmatic.ts
node examples/02-explicit-payload.ts
node examples/03-error-handling.ts
node examples/04-cli-usage.ts
```

| Example                  | Shows                                                                                                      |
| ------------------------ | ---------------------------------------------------------------------------------------------------------- |
| `01-programmatic.ts`     | `createGenerator` with an injected catalog and `samplePayloads`, `run()` preview, `writeAll()`             |
| `02-explicit-payload.ts` | Explicit `payload` overriding the sample, `run({ write: { out } })` writing one file                       |
| `03-error-handling.ts`   | `GenerateTemplateError` codes `UNKNOWN_TEMPLATE`, `NO_PAYLOAD`, `RENDER_FAILED`                            |
| `04-cli-usage.ts`        | The `generate-template` bin with a project `generate-template.config.mjs`: `--list`, `--template`, `--all` |

Requires Node.js >= 22.18, the same as the package, because the examples are
TypeScript files run directly by Node.

`tests/examples.test.ts` runs every example after a build and checks its output,
so `npm test` fails if an example stops working.

This directory is not published. `package.json` `files` is an allowlist
(`dist`, `README.md`, `LICENSE`), and `tests/examples.test.ts` checks that no
`examples/` file ends up in the npm tarball.

The existing `sandbox/` directory is a separate live proof that writes
`sandbox/generated/`; these examples are shorter and each covers one topic.
