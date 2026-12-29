import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { builtinModules, createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as source from '../src/index';

// Build a separate copy so this suite neither depends on nor disturbs the shared
// dist/, which other test files may rebuild in parallel.
const root = fileURLToPath(new URL('..', import.meta.url));
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const packageName: string = pkg.name;

const runtimeExports = [
  'DEFAULT_OUT_DIR',
  'GenerateTemplateError',
  'MarkupGeneratorError',
  'TemplateGenerator',
  'assertGenerated',
  'createGenerator',
  'findConfigPath',
  'formatAssertGenerated',
  'generateFileName',
  'generatorFromModule',
  'isGenerateTemplateError',
  'listTemplateFiles',
  'loadData',
  'loadProjectGenerator',
  'main',
  'outDirFromArgv',
  'parseArgs',
  'pathExists',
  'readSlugsFile',
  'requestsFromArgs',
  'runAssertGenerated',
  'slugsFileFromArgv',
  'slugsFromArgv',
  'slugsFromGenerator',
  'wantsAll',
  'writeGeneratedEmail',
  'writeGeneratedFile',
].sort();

const typeOnlyExports = [
  'AssertGeneratedOptions',
  'AssertGeneratedResult',
  'CliArgs',
  'GenerateRequest',
  'GenerateResult',
  'GenerateTemplateErrorCode',
  'GenerateWriteOptions',
  'GeneratorConfig',
  'PayloadLoader',
  'RenderOptions',
  'RunAssertGeneratedOptions',
  'TemplateCatalogEntry',
  'TemplateRenderer',
  'WriteOptions',
].sort();

const allExports = [...runtimeExports, ...typeOnlyExports].sort();
const normalize = (file: string): string => file.replace(/^\.\//, '');
const nodeModules = new Set(builtinModules);

function isExternalAllowed(name: string): boolean {
  return (
    Object.prototype.hasOwnProperty.call(pkg.dependencies ?? {}, name) ||
    name.startsWith('node:') ||
    nodeModules.has(name)
  );
}

interface PackResult {
  name: string;
  version: string;
  files: Array<{ path: string; size: number; mode: number }>;
}

let temp: string;
let built: string;
let consumer: string;
let esm: typeof source;
let cjs: typeof source;
let packed: PackResult;

function node(args: string[], cwd = consumer) {
  return spawnSync(process.execPath, args, { cwd, encoding: 'utf8', timeout: 20_000 });
}

function removeLink(link: string) {
  try {
    fs.unlinkSync(link);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

beforeAll(async () => {
  temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'generate-template-contract-')));
  consumer = path.join(temp, 'consumer');
  // Build outside node_modules: tsup does not bundle declarations for a package
  // located there. Link the result into the consumer as an installed dependency.
  built = path.join(temp, 'package');
  const installed = path.join(consumer, 'node_modules', ...packageName.split('/'));
  fs.mkdirSync(built, { recursive: true });
  fs.mkdirSync(path.dirname(installed), { recursive: true });
  fs.symlinkSync(built, installed, 'junction');

  // Copy the working tree, including development-only files, so the packaging
  // check sees everything that the publish allowlist must exclude.
  const ignored = new Set(['.git', 'node_modules', 'dist', 'coverage']);
  for (const name of fs.readdirSync(root)) {
    if (ignored.has(name) || name.endsWith('.tgz')) continue;
    fs.cpSync(path.join(root, name), path.join(built, name), { recursive: true });
  }
  fs.symlinkSync(path.join(root, 'node_modules'), path.join(built, 'node_modules'), 'junction');
  fs.writeFileSync(path.join(consumer, 'package.json'), JSON.stringify({ type: 'module' }));

  execFileSync('npm', ['run', 'build'], { cwd: built, encoding: 'utf8', timeout: 60_000 });

  const raw = execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], {
    cwd: built,
    encoding: 'utf8',
    timeout: 30_000,
  });
  const parsed = JSON.parse(raw);
  packed = (Array.isArray(parsed) ? parsed[0] : parsed[packageName]) as PackResult;

  esm = (await import(
    /* @vite-ignore */ pathToFileURL(path.join(built, pkg.exports['.'].import)).href
  )) as typeof source;
  cjs = createRequire(path.join(consumer, 'index.cjs'))(packageName) as typeof source;
}, 90_000);

afterAll(() => {
  if (!temp) return;
  try {
    if (built) removeLink(path.join(built, 'node_modules'));
  } finally {
    fs.rmSync(temp, { recursive: true, force: true, maxRetries: 3 });
  }
});

describe('public API export contract', () => {
  it('exposes exactly the documented runtime exports in source, ESM and CJS', () => {
    expect(Object.keys(source).sort()).toEqual(runtimeExports);
    expect(Object.keys(esm).sort()).toEqual(runtimeExports);
    expect(Object.keys(cjs).sort()).toEqual(runtimeExports);
  });

  it('keeps the same runtime value types across all builds', () => {
    for (const name of runtimeExports) {
      const key = name as keyof typeof source;
      const expected = name === 'DEFAULT_OUT_DIR' ? 'string' : 'function';
      expect(typeof source[key], name).toBe(expected);
      expect(typeof esm[key], name).toBe(expected);
      expect(typeof cjs[key], name).toBe(expected);
    }
    expect(esm.DEFAULT_OUT_DIR).toBe('generated');
    expect(cjs.DEFAULT_OUT_DIR).toBe(esm.DEFAULT_OUT_DIR);
  });

  it('re-exports the upstream persistence and file helpers directly', () => {
    const names = [
      'writeGeneratedFile',
      'writeGeneratedEmail',
      'generateFileName',
      'MarkupGeneratorError',
      'pathExists',
      'listTemplateFiles',
      'loadData',
    ] as const;
    const upstreamRequire = createRequire(path.join(built, 'package.json'));
    const upstream = upstreamRequire('markup-generator') as Record<string, unknown>;
    for (const name of names) {
      expect(cjs[name], name).toBe(upstream[name]);
    }
  });

  it('resolves the package name through public entry points for ESM and CJS consumers', () => {
    const esmResult = node([
      '--input-type=module',
      '-e',
      `const m = await import(${JSON.stringify(packageName)});
       console.log(JSON.stringify({
         resolved: import.meta.resolve(${JSON.stringify(packageName)}),
         exports: Object.keys(m).sort(),
       }));`,
    ]);
    expect(esmResult.status, esmResult.stderr).toBe(0);
    // Importing a library must not run the CLI.
    expect(esmResult.stdout.trim().split('\n')).toHaveLength(1);
    expect(JSON.parse(esmResult.stdout)).toEqual({
      resolved: pathToFileURL(path.join(built, pkg.exports['.'].import)).href,
      exports: runtimeExports,
    });

    const cjsResult = node([
      '--input-type=commonjs',
      '-e',
      'const name = process.argv[1];' +
        'console.log(JSON.stringify({ resolved: require.resolve(name), exports: Object.keys(require(name)).sort() }));',
      packageName,
    ]);
    expect(cjsResult.status, cjsResult.stderr).toBe(0);
    expect(cjsResult.stderr).toBe('');
    expect(JSON.parse(cjsResult.stdout)).toEqual({
      resolved: path.join(built, pkg.exports['.'].require),
      exports: runtimeExports,
    });
  });

  it.each(['./dist/index.js', './dist/index.cjs', './src/index.ts', './package.json'])(
    'blocks deep imports of %s',
    (subpath) => {
      const specifier = packageName + subpath.slice(1);
      for (const [type, script] of [
        ['module', 'await import(process.argv[1]);'],
        ['commonjs', 'require(process.argv[1]);'],
      ]) {
        const result = node([
          '--input-type=' + type,
          '-e',
          'try { ' + script + ' } catch (error) { console.log(error.code); }',
          specifier,
        ]);
        expect(result.status, result.stderr).toBe(0);
        expect(result.stdout.trim()).toBe('ERR_PACKAGE_PATH_NOT_EXPORTED');
      }
    },
  );

  it('keeps legacy main, module and types fields consistent with exports', () => {
    expect(Object.keys(pkg.exports)).toEqual(['.']);
    expect(Object.keys(pkg.exports['.'])[0]).toBe('types');
    expect(pkg.exports['.']).toEqual({
      types: pkg.types,
      import: pkg.module,
      require: pkg.main,
    });
    expect(pkg.type).toBe('module');
    expect(pkg.module).toMatch(/\.js$/);
    expect(pkg.main).toMatch(/\.cjs$/);
    expect(pkg.types).toMatch(/\.d\.ts$/);
  });
});

describe('type declaration contract', () => {
  function inspect(entry: string, resolution: ts.ModuleResolutionKind) {
    const file = path.resolve(built, entry);
    const program = ts.createProgram([file], {
      target: ts.ScriptTarget.ES2020,
      module:
        resolution === ts.ModuleResolutionKind.Bundler
          ? ts.ModuleKind.ESNext
          : ts.ModuleKind.NodeNext,
      moduleResolution: resolution,
      strict: true,
      skipLibCheck: true,
      noEmit: true,
      types: ['node'],
    });
    const sourceFile = program.getSourceFile(file);
    expect(sourceFile, file).toBeDefined();
    const checker = program.getTypeChecker();
    const symbol = checker.getSymbolAtLocation(sourceFile!);
    expect(symbol, file).toBeDefined();
    const exports = new Map<string, string>();
    for (const exported of checker.getExportsOfModule(symbol!)) {
      const target =
        exported.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exported) : exported;
      const declaration = target.valueDeclaration ?? target.declarations?.[0];
      if (!declaration) {
        exports.set(exported.name, 'missing declaration');
        continue;
      }
      const kind = ts.SymbolFlags[target.flags];
      const type =
        target.flags & ts.SymbolFlags.Value
          ? checker.getTypeOfSymbolAtLocation(target, declaration)
          : checker.getDeclaredTypeOfSymbol(target);
      // Declaration emit may spell out undefined on optional parameters.
      const printed = checker
        .typeToString(type)
        .replace(/(\w+\?: [^,()]+?) \| undefined(?=[,)])/g, '$1');
      exports.set(exported.name, kind + ':' + printed);
    }
    return exports;
  }

  it('declares exactly the public runtime and type-only exports in source and both builds', () => {
    const maps = [
      ['src/index.ts', ts.ModuleResolutionKind.Bundler],
      [pkg.types, ts.ModuleResolutionKind.Bundler],
      ['dist/index.d.cts', ts.ModuleResolutionKind.Bundler],
    ].map(([entry, resolution]) => inspect(entry as string, resolution as ts.ModuleResolutionKind));

    for (const map of maps) {
      expect([...map.keys()].sort()).toEqual(allExports);
    }
    expect([...maps[1].entries()].sort()).toEqual([...maps[0].entries()].sort());
    expect([...maps[2].entries()].sort()).toEqual([...maps[1].entries()].sort());
    for (const name of typeOnlyExports) {
      expect(esm, name).not.toHaveProperty(name);
      expect(cjs, name).not.toHaveProperty(name);
    }
  }, 30_000);

  it.each([
    ['bundler', '.mts', ts.ModuleKind.ESNext, ts.ModuleResolutionKind.Bundler],
    ['NodeNext ESM', '.mts', ts.ModuleKind.NodeNext, ts.ModuleResolutionKind.NodeNext],
    ['NodeNext CJS', '.cts', ts.ModuleKind.NodeNext, ts.ModuleResolutionKind.NodeNext],
  ] as const)(
    'typechecks a %s consumer and rejects misuse',
    (_label, extension, module, moduleResolution) => {
      const file = path.join(consumer, 'consumer' + extension);
      const imports =
        extension === '.cts'
          ? 'import api = require(' + JSON.stringify(packageName) + ');\n'
          : 'import * as api from ' + JSON.stringify(packageName) + ';\n';
      const valid = [
        'const renderer: api.TemplateRenderer = (payload: unknown) => String(payload);',
        'const config: api.GeneratorConfig = { catalog: [{ ids: ["welcome"], render: renderer }] };',
        'const generator = api.createGenerator(config);',
        'const result: Promise<api.GenerateResult> = generator.run({ templateId: "welcome" });',
        'const code: api.GenerateTemplateErrorCode = "UNKNOWN_TEMPLATE";',
        'const args: api.CliArgs = api.parseArgs(["--list"]);',
        'void [result, code, args];',
      ];
      const invalid = [
        '// @ts-expect-error unknown error codes are not part of the contract',
        'const badCode: api.GenerateTemplateErrorCode = "NOT_A_CODE";',
        '// @ts-expect-error a request must name its template',
        'const badRequest: api.GenerateRequest = {};',
        '// @ts-expect-error renderer must return an HTML string',
        'const badRenderer: api.TemplateRenderer = () => 42;',
        'void [badCode, badRequest, badRenderer];',
      ];
      fs.writeFileSync(file, imports + [...valid, ...invalid].join('\n') + '\n');
      const program = ts.createProgram([file], {
        target: ts.ScriptTarget.ES2020,
        module,
        moduleResolution,
        strict: true,
        skipLibCheck: true,
        noEmit: true,
        types: ['node'],
      });
      const diagnostics = ts
        .getPreEmitDiagnostics(program)
        .map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'));
      expect(diagnostics).toEqual([]);
    },
    30_000,
  );

  it('ships self-contained declarations that only reference declared dependencies or Node', () => {
    for (const entry of [pkg.types as string, 'dist/index.d.cts']) {
      const content = fs.readFileSync(path.join(built, entry), 'utf8');
      for (const imported of ts.preProcessFile(content, true, true).importedFiles) {
        const name = imported.fileName;
        expect(isExternalAllowed(name), entry + ' references unexpected module ' + name).toBe(true);
      }
      expect(content).not.toContain(root);
      expect(content).not.toContain(temp);
    }
  });
});

describe('published package contract', () => {
  it('packs only the distribution, manifest and required documentation', () => {
    expect(packed.name).toBe(pkg.name);
    expect(packed.version).toBe(pkg.version);
    expect(pkg.files).toEqual(['dist', 'README.md', 'LICENSE']);

    const distFiles = fs.readdirSync(path.join(built, 'dist')).map((name) => 'dist/' + name);
    const expected = ['LICENSE', 'README.md', 'package.json', ...distFiles].sort();
    expect(packed.files.map((file) => file.path).sort()).toEqual(expected);
    for (const file of packed.files) {
      expect(file.size, file.path).toBeGreaterThan(0);
    }
  });

  it('includes every entry point and executable CLI as a usable file', () => {
    const files = new Map(packed.files.map((file) => [file.path, file]));
    const entries: string[] = [
      pkg.main,
      pkg.module,
      pkg.types,
      'dist/index.d.cts',
      ...Object.values(pkg.exports['.'] as Record<string, string>),
      ...Object.values(pkg.bin as Record<string, string>),
    ];
    for (const entry of entries) {
      expect(files.has(normalize(entry)), entry).toBe(true);
    }
    expect(Object.keys(pkg.bin).sort()).toEqual(['generate-template', 'generate-template-assert']);
    for (const bin of Object.values(pkg.bin as Record<string, string>)) {
      expect(files.get(normalize(bin))!.mode & 0o111, bin).toBe(0o111);
      const content = fs.readFileSync(path.join(built, bin), 'utf8');
      expect(content.split('\n')[0]).toBe('#!/usr/bin/env node');
    }
  });

  it('limits runtime imports to Node and declared dependencies', () => {
    for (const entry of [
      pkg.main as string,
      pkg.module as string,
      ...Object.values(pkg.bin as Record<string, string>),
    ]) {
      const content = fs.readFileSync(path.join(built, entry), 'utf8');
      // Inspect static imports and require calls; package contents may also mention
      // consumer-provided config files in documentation strings.
      const sourceFile = ts.createSourceFile(entry, content, ts.ScriptTarget.Latest, true);
      const specifiers: string[] = [];
      const visit = (child: ts.Node) => {
        if (ts.isImportDeclaration(child) || ts.isExportDeclaration(child)) {
          if (child.moduleSpecifier && ts.isStringLiteral(child.moduleSpecifier)) {
            specifiers.push(child.moduleSpecifier.text);
          }
        } else if (
          ts.isCallExpression(child) &&
          ts.isIdentifier(child.expression) &&
          child.expression.text === 'require' &&
          child.arguments[0] &&
          ts.isStringLiteral(child.arguments[0])
        ) {
          specifiers.push(child.arguments[0].text);
        }
        ts.forEachChild(child, visit);
      };
      visit(sourceFile);
      for (const name of new Set(specifiers)) {
        expect(isExternalAllowed(name), entry + ' imports unexpected module ' + name).toBe(true);
      }
    }
  });

  it('ships source maps that reference the two published library builds', () => {
    const files = new Set(packed.files.map((file) => file.path));
    for (const entry of [pkg.main as string, pkg.module as string]) {
      const content = fs.readFileSync(path.join(built, entry), 'utf8');
      const reference = content.match(/\/\/# sourceMappingURL=(\S+)\s*$/);
      expect(reference, entry).not.toBeNull();
      const mapPath = path.posix.join(path.posix.dirname(normalize(entry)), reference![1]);
      expect(files.has(mapPath), mapPath).toBe(true);
      const map = JSON.parse(fs.readFileSync(path.join(built, mapPath), 'utf8')) as {
        version: number;
        sources: string[];
      };
      expect(map.version).toBe(3);
      expect(map.sources).toContain('../src/index.ts');
      for (const name of map.sources) {
        expect(path.isAbsolute(name), name).toBe(false);
      }
    }
  });

  it('runs the published CLIs and reports missing input without writing output', () => {
    const empty = fs.mkdtempSync(path.join(temp, 'cli-'));
    const generate = path.join(built, pkg.bin['generate-template']);
    const assert = path.join(built, pkg.bin['generate-template-assert']);

    const help = node([generate, '--help'], empty);
    expect(help.status, help.stderr).toBe(0);
    expect(help.stdout).toContain('generate-template --list');

    const missingConfig = node([generate, '--config=missing.mjs', '--list'], empty);
    expect(missingConfig.status).toBe(1);
    expect(missingConfig.stderr).toContain('Config not found');

    const noSlugs = node([assert], empty);
    expect(noSlugs.status).toBe(1);
    expect(noSlugs.stderr).toContain('slugs');

    const missingHtml = node([assert, '--slugs=welcome'], empty);
    expect(missingHtml.status).toBe(1);
    expect(missingHtml.stderr).toContain('welcome.html');
    expect(fs.readdirSync(empty)).toEqual([]);
  });
});

describe.each(['ESM', 'CJS'] as const)('%s public error and edge-case contract', (format) => {
  const api = (): typeof source => (format === 'ESM' ? esm : cjs);

  async function failure(action: () => unknown): Promise<source.GenerateTemplateError> {
    let caught: unknown;
    try {
      await action();
    } catch (error) {
      caught = error;
      const lib = api();
      expect(caught).toBeInstanceOf(lib.GenerateTemplateError);
      expect(lib.isGenerateTemplateError(caught)).toBe(true);
      expect(caught).toMatchObject({ name: 'GenerateTemplateError' });
      return caught as source.GenerateTemplateError;
    }
    throw new Error('Expected the public API call to fail');
  }

  it.each(['', 'missing', '__proto__'])(
    'rejects unknown template id %j before loading a payload',
    async (id) => {
      const lib = api();
      let loaded = false;
      const generator = lib.createGenerator({
        catalog: [{ ids: ['welcome'], render: () => '<p>ok</p>' }],
        loadPayload: () => {
          loaded = true;
          return {};
        },
      });
      const error = await failure(() => generator.render(id));
      expect(error).toMatchObject({ code: 'UNKNOWN_TEMPLATE', templateId: id });
      expect(error.message).toContain('Available: welcome');
      expect(loaded).toBe(false);
    },
  );

  it('rejects a non-array catalog', async () => {
    const lib = api();
    const generator = lib.createGenerator({
      catalog: {} as unknown as source.TemplateCatalogEntry[],
    });
    const error = await failure(() => generator.find('welcome'));
    expect(error.code).toBe('INVALID_CONFIG');
  });

  it.each([null, undefined])(
    'reports a missing payload when the explicit value is %j',
    async (payload) => {
      const lib = api();
      const generator = lib.createGenerator({
        catalog: [{ ids: ['welcome'], render: () => '<p>ok</p>' }],
      });
      const error = await failure(() => generator.run({ templateId: 'welcome', payload }));
      expect(error).toMatchObject({ code: 'NO_PAYLOAD', templateId: 'welcome' });
      expect(await lib.createGenerator().writeAll()).toEqual([]);
    },
  );

  it('preserves valid falsy payloads and empty rendered strings', async () => {
    const lib = api();
    const generator = lib.createGenerator({
      catalog: [{ ids: ['WelcomeEmail', 'welcome'], render: (payload) => JSON.stringify(payload) }],
      samplePayloads: { welcome: { sample: true } },
    });
    for (const payload of [0, false, '']) {
      await expect(generator.run({ templateId: 'WELCOME', payload })).resolves.toEqual({
        templateId: 'WELCOME',
        html: JSON.stringify(payload),
      });
    }
    const empty = lib.createGenerator({
      catalog: [{ ids: ['empty'], render: () => '' }],
    });
    await expect(empty.render('empty', { payload: {} })).resolves.toBe('');
  });

  it.each([null, undefined, 42, {}, ['html']])(
    'rejects non-string renderer output %j without creating an output file',
    async (output) => {
      const lib = api();
      const dir = fs.mkdtempSync(path.join(temp, 'render-'));
      const generator = lib.createGenerator({
        outDir: path.join(dir, 'out'),
        catalog: [
          {
            ids: ['broken'],
            render: { render: async () => output as unknown as string },
          },
        ],
      });
      const error = await failure(() =>
        generator.run({ templateId: 'broken', payload: {}, write: true }),
      );
      expect(error).toMatchObject({ code: 'RENDER_FAILED', templateId: 'broken' });
      expect(fs.readdirSync(dir)).toEqual([]);
    },
  );

  it('rejects catalog entries without an enabled renderer', async () => {
    const lib = api();
    const generator = lib.createGenerator({
      catalog: [{ ids: ['none'] }, { ids: ['file'], file: 'file.ts' }],
    });
    for (const templateId of ['none', 'file']) {
      const error = await failure(() => generator.render(templateId, { payload: {} }));
      expect(error).toMatchObject({ code: 'RENDER_FAILED', templateId });
    }
  });

  it('maps empty HTML and unwritable destinations to write errors', async () => {
    const lib = api();
    const dir = fs.mkdtempSync(path.join(temp, 'write-'));
    const blocker = path.join(dir, 'blocker');
    fs.writeFileSync(blocker, 'not a directory');
    const generator = lib.createGenerator({
      catalog: [
        { ids: ['empty'], render: () => '' },
        { ids: ['blocked'], render: () => '<p>content</p>' },
      ],
    });
    const empty = await failure(() =>
      generator.write('empty', { payload: {}, out: path.join(dir, 'empty.html') }),
    );
    expect(empty).toMatchObject({ code: 'WRITE_FAILED', templateId: 'empty' });

    const blocked = await failure(() =>
      generator.write('blocked', { payload: {}, out: path.join(blocker, 'blocked.html') }),
    );
    expect(blocked).toMatchObject({ code: 'WRITE_FAILED', templateId: 'blocked' });
    expect(fs.readdirSync(dir)).toEqual(['blocker']);
    expect(fs.readFileSync(blocker, 'utf8')).toBe('not a directory');
  });

  it('distinguishes missing, broken and invalid configuration files', async () => {
    const lib = api();
    const dir = fs.mkdtempSync(path.join(temp, 'config-'));
    await expect(lib.loadProjectGenerator({ cwd: dir })).resolves.toBeUndefined();

    fs.writeFileSync(path.join(dir, 'broken.mjs'), 'throw new Error("config exploded");\n');
    fs.writeFileSync(path.join(dir, 'invalid.mjs'), 'export default { catalog: [] };\n');

    for (const [config, code] of [
      ['missing.mjs', 'CONFIG_NOT_FOUND'],
      ['broken.mjs', 'CONFIG_IMPORT_FAILED'],
      ['invalid.mjs', 'CONFIG_INVALID'],
    ] as const) {
      const error = await failure(() => lib.loadProjectGenerator({ cwd: dir, config }));
      expect(error.code, config).toBe(code);
    }
  });

  it('rejects invalid configuration modules and unrelated thrown values', async () => {
    const lib = api();
    for (const mod of [
      {},
      { default: null },
      { generator: [] },
      { createProjectGenerator: async () => ({ catalog: [] }) },
    ]) {
      const error = await failure(() => lib.generatorFromModule(mod));
      expect(error.code).toBe('CONFIG_INVALID');
    }
    for (const value of [
      null,
      undefined,
      'UNKNOWN_TEMPLATE',
      new Error('other'),
      { name: 'GenerateTemplateError', code: 'UNKNOWN_TEMPLATE' },
    ]) {
      expect(lib.isGenerateTemplateError(value)).toBe(false);
    }
  });
});
