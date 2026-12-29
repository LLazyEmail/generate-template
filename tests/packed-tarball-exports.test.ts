import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('..', import.meta.url));
const sourceManifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const packageName: string = sourceManifest.name;

interface Manifest {
  name: string;
  version: string;
  type: string;
  main: string;
  module: string;
  types: string;
  bin: Record<string, string>;
  exports: Record<string, Record<string, string>>;
}

interface PackResult {
  filename: string;
  integrity: string;
  files: { path: string }[];
}

let temp: string | undefined;
let consumer: string;
let installed: string;
let manifest: Manifest;
let entries: string[];
let tarball: string;
let packed: PackResult;

function entry(file: string): string {
  return file.replace(/^\.\//, '');
}

function runConsumer(extension: 'mjs' | 'cjs', name: string, code: string) {
  const file = path.join(consumer, name + '.' + extension);
  fs.writeFileSync(file, code);
  const result = spawnSync(process.execPath, [file], {
    cwd: consumer,
    encoding: 'utf8',
    timeout: 20_000,
  });
  if (result.error) throw result.error;
  expect(result.status, result.stderr || result.stdout).toBe(0);
  return JSON.parse(result.stdout);
}

function filesIn(directory: string, prefix = ''): string[] {
  return fs
    .readdirSync(directory, { withFileTypes: true })
    .flatMap((item) => {
      const relative = prefix ? prefix + '/' + item.name : item.name;
      return item.isDirectory() ? filesIn(path.join(directory, item.name), relative) : [relative];
    })
    .sort();
}

beforeAll(() => {
  temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'generate-template-tarball-')));
  const staging = path.join(temp, 'staging');
  consumer = path.join(temp, 'consumer');
  installed = path.join(consumer, 'node_modules', ...packageName.split('/'));
  fs.mkdirSync(staging);
  fs.mkdirSync(installed, { recursive: true });

  // Build and pack an isolated copy. Other test files may read or rebuild the
  // repository's dist/ in parallel, so never touch that directory here.
  const ignored = new Set(['.git', 'node_modules', 'dist', 'coverage']);
  for (const name of fs.readdirSync(root)) {
    if (ignored.has(name) || name.endsWith('.tgz')) continue;
    fs.cpSync(path.join(root, name), path.join(staging, name), { recursive: true });
  }
  fs.symlinkSync(path.join(root, 'node_modules'), path.join(staging, 'node_modules'), 'junction');

  execFileSync('npm', ['run', 'build'], { cwd: staging, encoding: 'utf8', timeout: 60_000 });
  const raw = execFileSync(
    'npm',
    ['pack', '--json', '--offline', '--ignore-scripts', '--pack-destination', temp],
    { cwd: staging, encoding: 'utf8', timeout: 30_000 },
  );
  const parsed = JSON.parse(raw);
  packed = (Array.isArray(parsed) ? parsed[0] : parsed[packageName]) as PackResult;
  tarball = path.join(temp, packed.filename);

  execFileSync('tar', ['-xzf', tarball, '-C', installed, '--strip-components=1'], {
    encoding: 'utf8',
    timeout: 20_000,
  });
  entries = execFileSync('tar', ['-tzf', tarball], { encoding: 'utf8', timeout: 20_000 })
    .trim()
    .split('\n')
    .sort();
  manifest = JSON.parse(fs.readFileSync(path.join(installed, 'package.json'), 'utf8'));
  fs.writeFileSync(
    path.join(consumer, 'package.json'),
    JSON.stringify({ name: 'consumer', private: true, type: 'module' }),
  );

  // Give the consumer only runtime dependencies, never the repository's dev tools.
  for (const dependency of Object.keys(sourceManifest.dependencies ?? {})) {
    const destination = path.join(consumer, 'node_modules', ...dependency.split('/'));
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.symlinkSync(
      path.join(root, 'node_modules', ...dependency.split('/')),
      destination,
      'junction',
    );
  }
}, 120_000);

afterAll(() => {
  if (!temp) return;
  const links = [
    path.join(temp, 'staging', 'node_modules'),
    ...Object.keys(sourceManifest.dependencies ?? {}).map((dependency) =>
      path.join(temp!, 'consumer', 'node_modules', ...dependency.split('/')),
    ),
  ];
  for (const link of links) {
    try {
      fs.unlinkSync(link);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  fs.rmSync(temp, { recursive: true, force: true, maxRetries: 3 });
});

describe('packed npm tarball', () => {
  it('contains exactly the published files reported by npm pack', () => {
    expect(entries.every((file) => file.startsWith('package/'))).toBe(true);
    const extracted = filesIn(installed);
    expect(entries).toEqual(extracted.map((file) => 'package/' + file).sort());
    expect(extracted).toEqual(packed.files.map((file) => file.path).sort());

    const unexpected = extracted.filter(
      (file) =>
        !['package.json', 'README.md', 'LICENSE'].includes(file) &&
        !/^dist\/[^/]+\.(?:js|cjs|js\.map|cjs\.map|d\.ts|d\.cts)$/.test(file),
    );
    expect(unexpected).toEqual([]);
    expect(extracted).toEqual(
      expect.arrayContaining([
        'package.json',
        'README.md',
        'LICENSE',
        'dist/index.js',
        'dist/index.cjs',
        'dist/index.d.ts',
        'dist/index.d.cts',
        'dist/cli.js',
        'dist/assert-cli.js',
      ]),
    );
  });

  it('matches the reported integrity hash and preserves the package manifest', () => {
    const integrity =
      'sha512-' + createHash('sha512').update(fs.readFileSync(tarball)).digest('base64');
    expect(integrity).toBe(packed.integrity);
    expect(manifest).toEqual(sourceManifest);
  });

  it('includes every public entry point, declaration and command binary', () => {
    expect(Object.keys(manifest.exports)).toEqual(['.']);
    const targets = [
      manifest.main,
      manifest.module,
      manifest.types,
      ...Object.values(manifest.exports['.'] ?? {}),
      ...Object.values(manifest.bin),
    ];
    for (const target of targets) {
      expect(entries, target).toContain('package/' + entry(target));
    }
    expect(Object.keys(manifest.exports['.'] ?? {})).toEqual(['types', 'import', 'require']);
  });

  it('ships executable command binaries through symlinks', () => {
    const listing = execFileSync('tar', ['-tvzf', tarball], { encoding: 'utf8' });
    for (const [command, target] of Object.entries(manifest.bin)) {
      const line = listing.split('\n').find((item) => item.endsWith(' package/' + entry(target)));
      expect(line, command).toMatch(/^-rwxr-xr-x\s/);

      const binary = path.join(installed, entry(target));
      expect(fs.readFileSync(binary, 'utf8').startsWith('#!/usr/bin/env node\n')).toBe(true);
      const link = path.join(consumer, command);
      fs.symlinkSync(binary, link);
      fs.writeFileSync(path.join(consumer, 'welcome.html'), '<!doctype html><html></html>');
      const args =
        command === 'generate-template-assert'
          ? ['--slugs=welcome', '--out=' + consumer]
          : ['--help'];
      const result = spawnSync(process.execPath, [link, ...args], {
        cwd: consumer,
        encoding: 'utf8',
        timeout: 20_000,
      });
      expect(result.status, command + ': ' + result.stderr).toBe(0);
      expect(result.stdout.trim().length, command).toBeGreaterThan(0);
    }
  });

  it('includes source maps that describe the bundled source files', () => {
    for (const file of ['dist/index.js', 'dist/index.cjs']) {
      const absolute = path.join(installed, file);
      const code = fs.readFileSync(absolute, 'utf8');
      const mapName = path.basename(file) + '.map';
      expect(code.trimEnd().split('\n').pop()).toBe('//# sourceMappingURL=' + mapName);
      expect(entries).toContain('package/' + file + '.map');
      const map = JSON.parse(fs.readFileSync(absolute + '.map', 'utf8'));
      expect(map.version).toBe(3);
      expect(map.sources).toContain('../src/index.ts');
      expect(map.sourcesContent).toHaveLength(map.sources.length);
      expect(map.sourcesContent.every((source: unknown) => typeof source === 'string')).toBe(true);
      expect(map.mappings.length).toBeGreaterThan(0);
    }
  });
});

const smokeBody = [
  '  const generator = api.createGenerator({',
  "    catalog: [{ ids: ['welcomeEmail'], render: (payload) => '<p>Hello ' + payload.name + '</p>' }],",
  '  });',
  "  const result = await generator.run({ templateId: 'WELCOMEEMAIL', payload: { name: 'Reader' } });",
  '  let error;',
  "  try { await generator.run({ templateId: 'missing', payload: {} }); }",
  '  catch (caught) { error = { code: caught.code, recognized: api.isGenerateTemplateError(caught), instance: caught instanceof api.GenerateTemplateError }; }',
  '  console.log(JSON.stringify({ result, error, file: urls.fileURLToPath(resolved) }));',
];

describe('installed consumer module resolution', () => {
  it('loads the ESM entry by package name and renders a template', () => {
    const output = runConsumer(
      'mjs',
      'esm-consumer',
      [
        "import * as urls from 'node:url';",
        'import * as api from ' + JSON.stringify(packageName) + ';',
        'const resolved = import.meta.resolve(' + JSON.stringify(packageName) + ');',
        ...smokeBody,
      ].join('\n'),
    );
    expect(output).toEqual({
      result: { templateId: 'WELCOMEEMAIL', html: '<p>Hello Reader</p>' },
      error: { code: 'UNKNOWN_TEMPLATE', recognized: true, instance: true },
      file: path.join(installed, entry(manifest.exports['.']!.import!)),
    });
  });

  it('loads the CommonJS entry by package name and renders a template', () => {
    const output = runConsumer(
      'cjs',
      'cjs-consumer',
      [
        "const urls = require('node:url');",
        'const api = require(' + JSON.stringify(packageName) + ');',
        'const resolved = urls.pathToFileURL(require.resolve(' +
          JSON.stringify(packageName) +
          '));',
        '(async () => {',
        ...smokeBody,
        '})().catch((error) => { console.error(error); process.exitCode = 1; });',
      ].join('\n'),
    );
    expect(output).toEqual({
      result: { templateId: 'WELCOMEEMAIL', html: '<p>Hello Reader</p>' },
      error: { code: 'UNKNOWN_TEMPLATE', recognized: true, instance: true },
      file: path.join(installed, entry(manifest.exports['.']!.require!)),
    });
  });

  it.each([
    'dist/index.d.ts',
    'dist/index.d.cts',
    'dist/index.js.map',
    'dist/cli.js',
    'dist/assert-cli.js',
    'dist/%69ndex.js',
    'package.json',
    'README.md',
  ])('blocks consumer access to the internal path %s', (subpath) => {
    const specifier = JSON.stringify(packageName + '/' + subpath);
    const name = subpath.replace(/[^a-zA-Z0-9]/g, '-');
    const esm = runConsumer(
      'mjs',
      'blocked-' + name,
      [
        'const codes = [];',
        'for (const action of [() => import.meta.resolve(' +
          specifier +
          '), () => import(' +
          specifier +
          ')]) {',
        "  try { await action(); codes.push('allowed'); } catch (error) { codes.push(error.code); }",
        '}',
        'console.log(JSON.stringify(codes));',
      ].join('\n'),
    );
    const cjs = runConsumer(
      'cjs',
      'blocked-' + name,
      [
        'const codes = [];',
        'for (const action of [() => require.resolve(' +
          specifier +
          '), () => require(' +
          specifier +
          ')]) {',
        "  try { action(); codes.push('allowed'); } catch (error) { codes.push(error.code); }",
        '}',
        'console.log(JSON.stringify(codes));',
      ].join('\n'),
    );
    expect(esm).toEqual(['ERR_PACKAGE_PATH_NOT_EXPORTED', 'ERR_PACKAGE_PATH_NOT_EXPORTED']);
    expect(cjs).toEqual(['ERR_PACKAGE_PATH_NOT_EXPORTED', 'ERR_PACKAGE_PATH_NOT_EXPORTED']);
  });
});

describe('installed consumer TypeScript declarations', () => {
  it('compiles strict ESM and CommonJS consumers against the extracted declarations', () => {
    const body = [
      'export const generator: TemplateGenerator = createGenerator({',
      "  catalog: [{ ids: ['welcomeEmail'], render: (payload: unknown) => String(payload) }],",
      '});',
      "export const rendered: Promise<string> = generator.render('welcomeEmail', { payload: {} });",
      '// @ts-expect-error a template id must be a string',
      'export const invalid: Promise<string> = generator.render(42, { payload: {} });',
    ];
    const esmFile = path.join(consumer, 'types-consumer.mts');
    const cjsFile = path.join(consumer, 'types-consumer.cts');
    fs.writeFileSync(
      esmFile,
      [
        'import { createGenerator, type TemplateGenerator } from ' +
          JSON.stringify(packageName) +
          ';',
        ...body,
        '',
      ].join('\n'),
    );
    fs.writeFileSync(
      cjsFile,
      [
        'import api = require(' + JSON.stringify(packageName) + ');',
        'const { createGenerator } = api;',
        'type TemplateGenerator = api.TemplateGenerator;',
        ...body,
        '',
      ].join('\n'),
    );

    for (const file of [esmFile, cjsFile]) {
      const isCjs = file === cjsFile;
      const options: ts.CompilerOptions = {
        target: ts.ScriptTarget.ES2020,
        module: ts.ModuleKind.NodeNext,
        moduleResolution: ts.ModuleResolutionKind.NodeNext,
        strict: true,
        noEmit: true,
        skipLibCheck: false,
        types: [],
      };
      const resolved = ts.resolveModuleName(packageName, file, options, ts.sys).resolvedModule;
      expect(resolved, file).toBeDefined();
      expect(path.dirname(fs.realpathSync(resolved!.resolvedFileName))).toBe(
        path.join(installed, 'dist'),
      );

      const program = ts.createProgram([file], options);
      const diagnostics = ts.getPreEmitDiagnostics(program);
      expect(
        diagnostics.map((diagnostic) =>
          ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'),
        ),
        isCjs ? 'CommonJS consumer' : 'ESM consumer',
      ).toEqual([]);
    }
  }, 30_000);

  it('rejects internal declaration imports during TypeScript resolution', () => {
    const options: ts.CompilerOptions = {
      module: ts.ModuleKind.NodeNext,
      moduleResolution: ts.ModuleResolutionKind.NodeNext,
    };
    for (const subpath of ['dist/index.js', 'dist/index.cjs', 'dist/index']) {
      const resolved = ts.resolveModuleName(
        packageName + '/' + subpath,
        path.join(consumer, 'types-consumer.mts'),
        options,
        ts.sys,
      );
      expect(resolved.resolvedModule, subpath).toBeUndefined();
    }
  });

  it('exposes every runtime value as an exported declaration', () => {
    const declaration = path.join(installed, entry(manifest.types));
    const program = ts.createProgram([declaration], {
      module: ts.ModuleKind.NodeNext,
      moduleResolution: ts.ModuleResolutionKind.NodeNext,
      skipLibCheck: true,
      types: [],
    });
    const checker = program.getTypeChecker();
    const file = program.getSourceFile(declaration);
    expect(file).toBeDefined();
    const moduleSymbol = checker.getSymbolAtLocation(file!);
    expect(moduleSymbol).toBeDefined();
    const values = checker
      .getExportsOfModule(moduleSymbol!)
      .filter((symbol) => {
        const target =
          symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
        return (target.flags & ts.SymbolFlags.Value) !== 0;
      })
      .map((symbol) => symbol.name)
      .sort();
    const consumerRequire = createRequire(path.join(consumer, 'index.cjs'));
    expect(Object.keys(consumerRequire(packageName)).sort()).toEqual(values);
    expect(consumerRequire.resolve(packageName)).toBe(path.join(installed, entry(manifest.main)));
  }, 30_000);
});
