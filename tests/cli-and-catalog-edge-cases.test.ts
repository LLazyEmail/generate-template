import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Catalog } from '../src/catalog/catalog';
import { findEntry, slugFromId } from '../src/catalog/resolve';
import { main, parseArgs, requestsFromArgs, wantsAll } from '../src/cli';
import { findConfigPath, loadProjectGenerator } from '../src/config';
import type { TemplateGenerator } from '../src/engine';
import { GenerateTemplateError } from '../src/engine/errors';
import { createGenerator } from '../src/index';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tempDirs: string[] = [];
let previousCwd: string;
let previousExitCode: typeof process.exitCode;

beforeEach(() => {
  previousCwd = process.cwd();
  previousExitCode = process.exitCode;
});

afterEach(() => {
  process.chdir(previousCwd);
  process.exitCode = previousExitCode;
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gt-edge-'));
  tempDirs.push(dir);
  return dir;
}

interface Captured {
  logs: string[];
  errors: string[];
  warns: string[];
}

async function capture(fn: () => Promise<unknown> | unknown): Promise<Captured> {
  const captured: Captured = { logs: [], errors: [], warns: [] };
  const { log, error, warn } = console;
  console.log = (...args: unknown[]) => captured.logs.push(args.map(String).join(' '));
  console.error = (...args: unknown[]) => captured.errors.push(args.map(String).join(' '));
  console.warn = (...args: unknown[]) => captured.warns.push(args.map(String).join(' '));
  try {
    await fn();
  } finally {
    console.log = log;
    console.error = error;
    console.warn = warn;
  }
  return captured;
}

async function errorOf(promise: Promise<unknown>): Promise<GenerateTemplateError> {
  try {
    await promise;
  } catch (error) {
    return error as GenerateTemplateError;
  }
  throw new Error('expected promise to reject');
}

function aliasGenerator(root: string, extra: Record<string, unknown> = {}): TemplateGenerator {
  return createGenerator({
    catalog: [
      {
        ids: ['welcome', 'WelcomeEmail'],
        render: (payload) => `<html>${(payload as { name?: string }).name ?? 'none'}</html>`,
      },
      { ids: ['passwordResetEmail'], render: () => '<html>reset</html>' },
    ],
    samplePayloads: { welcome: { name: 'Sample' } },
    root,
    outDir: path.join(root, 'out'),
    ...extra,
  });
}

describe('parseArgs edge cases', () => {
  it('only understands --key=value, so space-separated values are dropped', () => {
    expect(parseArgs(['--template', 'welcome'])).toEqual({});
    expect(parseArgs(['welcome', '-x', '--out'])).toEqual({});
  });

  it('keeps "=" inside values and accepts empty values', () => {
    expect(parseArgs(['--data=a=b.json', '--out=', '--template='])).toEqual({
      data: 'a=b.json',
      out: '',
      template: '',
    });
  });

  it('stores unknown --key=value flags without failing', () => {
    expect(parseArgs(['--templat=welcome', '--verbose=1'])).toEqual({
      templat: 'welcome',
      verbose: '1',
    });
  });

  it('treats -h as help', () => {
    expect(parseArgs(['-h'])).toEqual({ help: true });
  });

  it('lets the last occurrence of a repeated flag win', () => {
    expect(parseArgs(['--template=a', '--template=b']).template).toBe('b');
  });
});

describe('wantsAll / requestsFromArgs edge cases', () => {
  it('wants all when no template, an empty template, or template "all" is given', () => {
    expect(wantsAll({})).toBe(true);
    expect(wantsAll({ template: '' })).toBe(true);
    expect(wantsAll({ template: 'all' })).toBe(true);
    expect(wantsAll({ template: 'welcome', all: true })).toBe(true);
    expect(wantsAll({ template: 'welcome' })).toBe(false);
  });

  it('uses the primary id slug for an alias and falls back to the generator outDir', () => {
    const dir = tempDir();
    const gen = aliasGenerator(dir);
    const [request] = requestsFromArgs({ template: 'WelcomeEmail' }, gen);
    expect(request).toEqual({
      templateId: 'WelcomeEmail',
      dataPath: undefined,
      write: { out: path.join(gen.outDir, 'welcome.html') },
    });
  });

  it('passes --data through for a single template and honours an explicit --out file', () => {
    const dir = tempDir();
    const gen = aliasGenerator(dir);
    const [request] = requestsFromArgs(
      { template: 'welcome', data: 'payloads/w.json', out: 'custom/w.html' },
      gen,
    );
    expect(request.dataPath).toBe('payloads/w.json');
    expect(request.write).toEqual({ out: 'custom/w.html' });
  });

  it('builds one request per catalog entry for --all, treating --out as a directory and ignoring --data', () => {
    const dir = tempDir();
    const gen = aliasGenerator(dir);
    const requests = requestsFromArgs({ all: true, out: 'bulk', data: 'ignored.json' }, gen);
    expect(requests.map((request) => request.templateId)).toEqual([
      'welcome',
      'passwordResetEmail',
    ]);
    expect(requests.map((request) => request.write)).toEqual([
      { out: path.join('bulk', 'welcome.html') },
      { out: path.join('bulk', 'password-reset.html') },
    ]);
    expect(requests.every((request) => request.dataPath === undefined)).toBe(true);
  });
});

describe('catalog alias resolution', () => {
  it('resolves aliases case-insensitively and slugifies from the primary id', () => {
    const entries = [{ ids: ['passwordResetEmail', 'reset'] }];
    expect(findEntry(entries, 'RESET')?.ids[0]).toBe('passwordResetEmail');
    expect(slugFromId(entries, 'reset')).toBe('password-reset');
    expect(slugFromId(entries, 'ResetEmail')).toBe('reset');
  });

  it('returns the first matching entry when aliases overlap', () => {
    const catalog = new Catalog([{ ids: ['a', 'shared'] }, { ids: ['b', 'shared'] }]);
    expect(catalog.find('shared')?.ids[0]).toBe('a');
  });

  it('does not match ids that differ by surrounding whitespace', () => {
    expect(findEntry([{ ids: ['welcome'] }], ' welcome')).toBeUndefined();
  });

  it('stringifies non-string ids instead of throwing', () => {
    expect(findEntry([{ ids: ['42'] }], 42 as unknown as string)?.ids[0]).toBe('42');
  });

  it('uses samplePayloads keys exactly, so an alias needs its own key (documented)', async () => {
    const dir = tempDir();
    const gen = aliasGenerator(dir);
    expect(await gen.render('welcome')).toBe('<html>Sample</html>');
    const error = await errorOf(gen.render('WelcomeEmail'));
    expect(error.code).toBe('NO_PAYLOAD');

    const aliased = aliasGenerator(dir, {
      samplePayloads: { welcome: { name: 'Sample' }, WelcomeEmail: { name: 'Alias' } },
    });
    expect(await aliased.render('WelcomeEmail')).toBe('<html>Alias</html>');
  });

  it('resolves aliases to the slug-named data file when useDataFiles is on', async () => {
    const dir = tempDir();
    fs.writeFileSync(path.join(dir, 'welcome.data.js'), 'export default { name: "FromFile" };\n');
    const gen = aliasGenerator(dir, { samplePayloads: {}, useDataFiles: true, dataDir: dir });
    expect(await gen.render('WelcomeEmail')).toBe('<html>FromFile</html>');
    expect(await gen.render('WELCOME')).toBe('<html>FromFile</html>');
  });

  it('writes alias renders under the primary slug', async () => {
    const dir = tempDir();
    const gen = aliasGenerator(dir, {
      samplePayloads: { welcome: { name: 'Sample' }, WelcomeEmail: { name: 'Alias' } },
    });
    const written = await gen.write('WelcomeEmail');
    expect(path.basename(written)).toBe('welcome.html');
  });
});

describe('unknown template ids', () => {
  it('reports UNKNOWN_TEMPLATE when no payload is supplied (regression)', async () => {
    const dir = tempDir();
    const gen = aliasGenerator(dir);
    for (const id of ['nope', 'welcom', '']) {
      const error = await errorOf(gen.render(id));
      expect(error).toBeInstanceOf(GenerateTemplateError);
      expect(error.code).toBe('UNKNOWN_TEMPLATE');
      expect(error.templateId).toBe(id);
    }
    const error = await errorOf(gen.render('nope'));
    expect(error.message).toContain('Available: welcome, WelcomeEmail, passwordResetEmail');
  });

  it('reports UNKNOWN_TEMPLATE from write(), run(), and a missing --data file', async () => {
    const dir = tempDir();
    const gen = aliasGenerator(dir);
    expect((await errorOf(gen.write('nope'))).code).toBe('UNKNOWN_TEMPLATE');
    expect((await errorOf(gen.run({ templateId: 'nope' }))).code).toBe('UNKNOWN_TEMPLATE');
    expect(
      (await errorOf(gen.render('nope', { dataPath: path.join(dir, 'missing.json') }))).code,
    ).toBe('UNKNOWN_TEMPLATE');
  });

  it('still reports UNKNOWN_TEMPLATE when an explicit payload is given', async () => {
    const dir = tempDir();
    const gen = aliasGenerator(dir);
    expect((await errorOf(gen.render('nope', { payload: {} }))).code).toBe('UNKNOWN_TEMPLATE');
  });

  it('keeps NO_PAYLOAD for a known template without any payload source', async () => {
    const dir = tempDir();
    const gen = aliasGenerator(dir);
    expect((await errorOf(gen.render('passwordResetEmail'))).code).toBe('NO_PAYLOAD');
  });

  it('treats falsy sample payloads as missing (documented "truthy" rule)', async () => {
    const dir = tempDir();
    const gen = aliasGenerator(dir, { samplePayloads: { passwordResetEmail: 0 } });
    expect((await errorOf(gen.render('passwordResetEmail'))).code).toBe('NO_PAYLOAD');
  });
});

describe('CLI main edge cases', () => {
  it('prints usage and fails with no flags and no catalog', async () => {
    const dir = tempDir();
    process.chdir(dir);
    const out = await capture(() => main([]));
    expect(out.errors.join('\n')).toContain('generate-template — render a project catalog');
    expect(process.exitCode).toBe(1);
  });

  it('prints usage for -h after other flags without generating', async () => {
    const dir = tempDir();
    const gen = aliasGenerator(dir);
    const out = await capture(() => main(['--all', '-h'], gen));
    expect(out.logs.join('\n')).toContain('--help prints this message');
    expect(fs.existsSync(path.join(dir, 'out'))).toBe(false);
  });

  it('fails with a config hint when flags are given but the catalog is empty', async () => {
    const gen = createGenerator();
    const out = await capture(() => main(['--all'], gen));
    expect(out.errors.join('\n')).toContain('No catalog configured');
    expect(process.exitCode).toBe(1);
  });

  it('lists an empty catalog hint and "(no templatesDir)" without failing', async () => {
    const out = await capture(() => main(['--list'], createGenerator()));
    expect(out.logs[0]).toBe('Files in (no templatesDir):');
    expect(out.logs.join('\n')).toContain('(No catalog configured');
    expect(process.exitCode).toBe(previousExitCode);
  });

  it('lists renderer, existing file, missing file, and sourceless entries', async () => {
    const dir = tempDir();
    const templatesDir = path.join(dir, 'templates');
    fs.mkdirSync(templatesDir);
    fs.writeFileSync(path.join(templatesDir, 'present.js'), '<html></html>');
    fs.writeFileSync(path.join(templatesDir, 'extra.js'), '<html></html>');
    const gen = createGenerator({
      root: dir,
      templatesDir: 'templates',
      catalog: [
        { ids: ['inline'], render: () => '<html></html>' },
        { ids: ['present', 'PresentEmail'], file: 'present.js' },
        { ids: ['gone'], file: 'gone.js' },
        { ids: ['orphan'] },
      ],
    });
    const out = await capture(() => main(['--list'], gen));
    expect(out.logs).toEqual([
      'Files in templates:',
      '  extra.js',
      '  present.js',
      'Generatable templates:',
      '  inline  <- renderer',
      '  present | PresentEmail  <- present.js',
      '  gone  <- gone.js (missing)',
      '  orphan  <- (no source) (missing)',
    ]);
  });

  it('renders a single template by alias into the default outDir', async () => {
    const dir = tempDir();
    const gen = aliasGenerator(dir, {
      samplePayloads: { welcome: { name: 'Sample' }, WelcomeEmail: { name: 'Alias' } },
    });
    const out = await capture(() => main(['--template=WelcomeEmail'], gen));
    const written = path.join(dir, 'out', 'welcome.html');
    expect(out.logs).toEqual([written]);
    expect(fs.readFileSync(written, 'utf8')).toBe('<html>Alias</html>');
  });

  it('writes --all into --out and warns about template files missing from the catalog', async () => {
    const dir = tempDir();
    const templatesDir = path.join(dir, 'templates');
    fs.mkdirSync(templatesDir);
    fs.writeFileSync(path.join(templatesDir, 'extra.js'), '<html></html>');
    const gen = aliasGenerator(dir, {
      templatesDir: 'templates',
      samplePayloads: { welcome: {}, passwordResetEmail: {} },
    });
    const bulk = path.join(dir, 'bulk');
    const out = await capture(() => main(['--all', `--out=${bulk}`], gen));
    expect(out.logs).toEqual([
      path.join(bulk, 'welcome.html'),
      path.join(bulk, 'password-reset.html'),
    ]);
    expect(out.warns).toEqual(['Warning: template files not in catalog: extra.js']);
  });

  it('rejects an unknown --template with UNKNOWN_TEMPLATE (regression)', async () => {
    const dir = tempDir();
    const gen = aliasGenerator(dir);
    const error = await errorOf(capture(() => main(['--template=does-not-exist'], gen)));
    expect(error.code).toBe('UNKNOWN_TEMPLATE');
  });

  it('surfaces WRITE_FAILED when --out points at an existing directory', async () => {
    const dir = tempDir();
    const gen = aliasGenerator(dir);
    const asDir = path.join(dir, 'welcome.html');
    fs.mkdirSync(asDir);
    const error = await errorOf(capture(() => main(['--template=welcome', `--out=${asDir}`], gen)));
    expect(error.code).toBe('WRITE_FAILED');
  });

  it('surfaces WRITE_FAILED when a renderer returns empty HTML', async () => {
    const dir = tempDir();
    const gen = createGenerator({
      catalog: [{ ids: ['empty'], render: () => '' }],
      samplePayloads: { empty: {} },
      root: dir,
      outDir: path.join(dir, 'out'),
    });
    const error = await errorOf(capture(() => main(['--template=empty'], gen)));
    expect(error.code).toBe('WRITE_FAILED');
  });
});

describe('config discovery and loading edge cases', () => {
  it('prefers an explicit path over package.json and config files', () => {
    const dir = tempDir();
    fs.writeFileSync(path.join(dir, 'generate-template.config.mjs'), 'export default {};');
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ generateTemplate: 'p.mjs' }));
    expect(findConfigPath(dir, 'explicit.mjs')).toBe(path.join(dir, 'explicit.mjs'));
  });

  it('ignores non-string or empty package.json generateTemplate values', () => {
    const dir = tempDir();
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ generateTemplate: 5 }));
    expect(findConfigPath(dir)).toBeUndefined();
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ generateTemplate: '' }));
    expect(findConfigPath(dir)).toBeUndefined();
  });

  it('returns undefined when there is no package.json and no config file', async () => {
    const dir = tempDir();
    expect(findConfigPath(dir)).toBeUndefined();
    expect(await loadProjectGenerator({ cwd: dir })).toBeUndefined();
  });

  it('picks config candidates in .js, .mjs, .cjs, .ts order', () => {
    const dir = tempDir();
    fs.writeFileSync(path.join(dir, 'generate-template.config.ts'), '');
    fs.writeFileSync(path.join(dir, 'generate-template.config.cjs'), '');
    expect(findConfigPath(dir)).toBe(path.join(dir, 'generate-template.config.cjs'));
    fs.writeFileSync(path.join(dir, 'generate-template.config.mjs'), '');
    expect(findConfigPath(dir)).toBe(path.join(dir, 'generate-template.config.mjs'));
    fs.writeFileSync(path.join(dir, 'generate-template.config.js'), '');
    expect(findConfigPath(dir)).toBe(path.join(dir, 'generate-template.config.js'));
  });

  it('reports CONFIG_NOT_FOUND for a missing explicit config', async () => {
    const dir = tempDir();
    const error = await errorOf(loadProjectGenerator({ cwd: dir, config: 'missing.mjs' }));
    expect(error.code).toBe('CONFIG_NOT_FOUND');
  });

  it('loads a default export function and an async createProjectGenerator', async () => {
    const dir = tempDir();
    fs.writeFileSync(
      path.join(dir, 'def.mjs'),
      "export default () => ({ catalog: [{ ids: ['d'] }], run() {}, writeAll() { return []; } });\n",
    );
    fs.writeFileSync(
      path.join(dir, 'async.mjs'),
      "export async function createProjectGenerator() { return { catalog: [{ ids: ['a'] }], run() {}, writeAll() { return []; } }; }\n",
    );
    expect((await loadProjectGenerator({ cwd: dir, config: 'def.mjs' }))?.catalog[0].ids).toEqual([
      'd',
    ]);
    expect((await loadProjectGenerator({ cwd: dir, config: 'async.mjs' }))?.catalog[0].ids).toEqual(
      ['a'],
    );
  });

  it('wraps a throwing factory in CONFIG_INVALID and a syntax error in CONFIG_IMPORT_FAILED', async () => {
    const dir = tempDir();
    fs.writeFileSync(
      path.join(dir, 'throws.mjs'),
      "export function createProjectGenerator() { throw new Error('factory failed'); }\n",
    );
    fs.writeFileSync(path.join(dir, 'syntax.mjs'), 'export const = ;\n');
    const invalid = await errorOf(loadProjectGenerator({ cwd: dir, config: 'throws.mjs' }));
    expect(invalid.code).toBe('CONFIG_INVALID');
    expect(invalid.message).toContain('factory failed');
    const broken = await errorOf(loadProjectGenerator({ cwd: dir, config: 'syntax.mjs' }));
    expect(broken.code).toBe('CONFIG_IMPORT_FAILED');
  });

  it('rejects generators missing writeAll or with a non-array catalog', async () => {
    const dir = tempDir();
    fs.writeFileSync(
      path.join(dir, 'partial.mjs'),
      'export const generator = { catalog: [], run() {} };\n',
    );
    fs.writeFileSync(
      path.join(dir, 'badcatalog.mjs'),
      'export const generator = { catalog: {}, run() {}, writeAll() {} };\n',
    );
    expect((await errorOf(loadProjectGenerator({ cwd: dir, config: 'partial.mjs' }))).code).toBe(
      'CONFIG_INVALID',
    );
    expect((await errorOf(loadProjectGenerator({ cwd: dir, config: 'badcatalog.mjs' }))).code).toBe(
      'CONFIG_INVALID',
    );
  });

  it('main loads the generator from --config relative to the cwd', async () => {
    const dir = tempDir();
    fs.writeFileSync(
      path.join(dir, 'gen.mjs'),
      `import { createGenerator } from ${JSON.stringify(path.join(repoRoot, 'src/index.ts'))};
export function createProjectGenerator() {
  return createGenerator({ catalog: [{ ids: ['welcome'], render: () => '<html>cfg</html>' }], samplePayloads: { welcome: {} }, outDir: 'cfg-out' });
}
`,
    );
    process.chdir(dir);
    const out = await capture(() => main(['--config=gen.mjs', '--template=welcome']));
    expect(out.logs).toEqual([path.join(dir, 'cfg-out', 'welcome.html')]);
    await expect(main(['--config=missing.mjs', '--list'])).rejects.toMatchObject({
      code: 'CONFIG_NOT_FOUND',
    });
  });
});

describe('assert subcommand edge cases', () => {
  it('derives slugs from the generator catalog when none are passed', async () => {
    const dir = tempDir();
    const gen = aliasGenerator(dir);
    const outDir = path.join(dir, 'out');
    fs.mkdirSync(outDir);
    fs.writeFileSync(path.join(outDir, 'welcome.html'), '<html></html>');
    const missing = await capture(() => main(['assert', `--out=${outDir}`], gen));
    expect(missing.errors.join('\n')).toContain('password-reset.html');
    expect(process.exitCode).toBe(1);

    fs.writeFileSync(path.join(outDir, 'password-reset.html'), '<!DOCTYPE html>');
    process.exitCode = previousExitCode;
    const ok = await capture(() => main(['assert', `--out=${outDir}`], gen));
    expect(ok.logs.at(-1)).toContain('ok: 2 generated HTML files');
  });

  it('reads slugs from --slugs-file instead of the generator catalog', async () => {
    const dir = tempDir();
    const gen = aliasGenerator(dir);
    fs.writeFileSync(path.join(dir, 'slugs.json'), JSON.stringify(['welcome']));
    const outDir = path.join(dir, 'out');
    fs.mkdirSync(outDir);
    fs.writeFileSync(path.join(outDir, 'welcome.html'), '<html></html>');
    const out = await capture(() =>
      main(['assert', `--slugs-file=${path.join(dir, 'slugs.json')}`, `--out=${outDir}`], gen),
    );
    expect(out.logs.at(-1)).toContain('ok: 1 generated HTML files');
  });

  it('fails with guidance when no slugs and no generator are available', async () => {
    const dir = tempDir();
    process.chdir(dir);
    const out = await capture(() => main(['assert']));
    expect(out.errors.join('\n')).toContain('pass slugs via --slugs=');
    expect(process.exitCode).toBe(1);
  });
});

describe('bin entry points', () => {
  const built = fs.existsSync(path.join(repoRoot, 'dist', 'cli.js'));

  it.runIf(built)('cli bin prints the error message and exits 1 on failure', () => {
    const result = spawnSync(
      process.execPath,
      [path.join(repoRoot, 'dist', 'cli.js'), '--config=missing.mjs', '--list'],
      { cwd: tempDir(), encoding: 'utf8' },
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Config not found');
  });

  it.runIf(built)('cli bin prints usage and exits 0 for --help', () => {
    const result = spawnSync(process.execPath, [path.join(repoRoot, 'dist', 'cli.js'), '--help'], {
      cwd: tempDir(),
      encoding: 'utf8',
    });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('generate-template — render a project catalog');
  });

  it.runIf(built)('assert bin exits 1 when generated files are missing', () => {
    const dir = tempDir();
    const result = spawnSync(
      process.execPath,
      [path.join(repoRoot, 'dist', 'assert-cli.js'), '--slugs=welcome', `--out=${dir}`],
      { cwd: dir, encoding: 'utf8' },
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Missing generated files');
  });

  it.runIf(built)('assert bin reports an invalid slugs file and exits 1', () => {
    const dir = tempDir();
    fs.writeFileSync(path.join(dir, 'slugs.json'), '{"not":"an array"}');
    const result = spawnSync(
      process.execPath,
      [
        path.join(repoRoot, 'dist', 'assert-cli.js'),
        `--slugs-file=${path.join(dir, 'slugs.json')}`,
      ],
      { cwd: dir, encoding: 'utf8' },
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Slug file must be a JSON array');
  });
});
