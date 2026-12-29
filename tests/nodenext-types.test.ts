import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Run with: npx vitest run tests/nodenext-types.test.ts
// Builds a separate copy of the package, so parallel tests cannot race with this
// suite through the shared dist/ directory.
const root = fileURLToPath(new URL('..', import.meta.url));
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const packageName: string = manifest.name;
const tsc = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc');

let temp: string | undefined;
let consumer: string;
let installed: string;

const consumerSource = [
  'import {',
  '  GenerateTemplateError,',
  '  MarkupGeneratorError,',
  '  TemplateGenerator,',
  '  assertGenerated,',
  '  createGenerator,',
  '  formatAssertGenerated,',
  '  isGenerateTemplateError,',
  '  loadProjectGenerator,',
  '  parseArgs,',
  '  pathExists,',
  '  requestsFromArgs,',
  '  type AssertGeneratedResult,',
  '  type CliArgs,',
  '  type GenerateRequest,',
  '  type GenerateResult,',
  '  type GenerateTemplateErrorCode,',
  '  type GeneratorConfig,',
  '  type PayloadLoader,',
  '  type TemplateCatalogEntry,',
  '  type TemplateRenderer,',
  '} from ' + JSON.stringify(packageName) + ';',
  '',
  'const syncRenderer: TemplateRenderer = (payload: unknown) => String(payload);',
  'const asyncRenderer: TemplateRenderer = {',
  '  render: async (payload: unknown) => "<p>" + String(payload) + "</p>",',
  '};',
  'const catalog: TemplateCatalogEntry[] = [',
  '  { ids: ["welcome"], render: syncRenderer },',
  '  { ids: ["receipt"], render: asyncRenderer },',
  '];',
  'const loader: PayloadLoader = async (templateId, dataPath) => ({ templateId, dataPath });',
  'const config: GeneratorConfig = { catalog, loadPayload: loader, reviveDates: true };',
  'export const generator: TemplateGenerator = createGenerator(config);',
  'const code: GenerateTemplateErrorCode = "UNKNOWN_TEMPLATE";',
  'export const knownError: Error = new GenerateTemplateError(code, "missing", "welcome");',
  '',
  'export async function consume(): Promise<string> {',
  '  const request: GenerateRequest = {',
  '    templateId: "welcome",',
  '    payload: { name: "Alex" },',
  '    write: { out: "welcome.html" },',
  '  };',
  '  const result: GenerateResult = await generator.run(request);',
  '  const html: string = await generator.render("receipt", { dataPath: "receipt.json" });',
  '  const output: string[] = await generator.writeAll("output");',
  '  const project: TemplateGenerator | undefined = await loadProjectGenerator({ cwd: "." });',
  '  const args: CliArgs = parseArgs(["--list"]);',
  '  const requests: GenerateRequest[] = requestsFromArgs(args, project ?? generator);',
  '  const checked: AssertGeneratedResult = assertGenerated({ slugs: ["welcome"] as const });',
  '  const exists: boolean = pathExists("output");',
  '  return [result.html, html, output.join(","), String(requests.length),',
  '    formatAssertGenerated(checked), String(exists)].join("\\n");',
  '}',
  '',
  'export function errorMessage(error: unknown): string {',
  '  if (isGenerateTemplateError(error)) return error.code + ": " + error.message;',
  '  if (error instanceof MarkupGeneratorError) return error.message;',
  '  return String(error);',
  '}',
  '',
  '// @ts-expect-error an unknown configuration option must be rejected',
  'export const invalidConfig: GeneratorConfig = { unknownOption: true };',
  '// @ts-expect-error template ids are strings',
  'export const invalidId: TemplateCatalogEntry = { ids: [1] };',
  '// @ts-expect-error rendering resolves to a string, not a number',
  'export const invalidResult: Promise<number> = generator.render("welcome");',
  '// @ts-expect-error error codes are a closed union',
  'export const invalidCode: GenerateTemplateErrorCode = "UNKNOWN_CODE";',
  '// @ts-expect-error assertion options require the list of output slugs',
  'assertGenerated({ outDir: "output" });',
  '',
].join('\n');

type Resolution = 'nodenext' | 'bundler' | 'node16';

const modes: { resolution: Resolution; file: string }[] = [
  { resolution: 'nodenext', file: 'consumer.mts' },
  { resolution: 'bundler', file: 'consumer.ts' },
  { resolution: 'node16', file: 'consumer.mts' },
];

function compile(resolution: Resolution, files: string[]) {
  const configPath = path.join(consumer, 'tsconfig.' + resolution + '.json');
  fs.writeFileSync(
    configPath,
    JSON.stringify({
      compilerOptions: {
        target: 'ES2022',
        module: resolution === 'bundler' ? 'ESNext' : resolution,
        moduleResolution: resolution,
        strict: true,
        noEmit: true,
        skipLibCheck: false,
        esModuleInterop: true,
        verbatimModuleSyntax: true,
        forceConsistentCasingInFileNames: true,
        types: ['node'],
        typeRoots: [path.join(consumer, 'node_modules', '@types')],
      },
      files,
    }),
  );
  const checked = spawnSync(
    process.execPath,
    [tsc, '--project', configPath, '--pretty', 'false', '--listFiles'],
    { cwd: consumer, encoding: 'utf8', timeout: 30_000 },
  );
  if (checked.error) throw checked.error;
  const lines = (checked.stdout ?? '').split(/\r?\n/).filter(Boolean);
  const listed = lines.filter((line) => path.isAbsolute(line) && fs.existsSync(line));
  const diagnostics = lines.filter((line) => !listed.includes(line));
  return {
    status: checked.status,
    output: [...diagnostics, checked.stderr ?? ''].filter(Boolean).join('\n'),
    files: listed,
  };
}

function declarations(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return declarations(file);
    return /\.d\.(ts|cts|mts)$/.test(entry.name) ? [file] : [];
  });
}

beforeAll(() => {
  temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'generate-template-nodenext-')));
  const staging = path.join(temp, 'build');
  fs.mkdirSync(staging);
  for (const name of ['src', 'package.json', 'tsconfig.json', 'tsup.config.ts']) {
    fs.cpSync(path.join(root, name), path.join(staging, name), { recursive: true });
  }
  fs.symlinkSync(path.join(root, 'node_modules'), path.join(staging, 'node_modules'), 'junction');
  execFileSync('npm', ['run', 'build'], {
    cwd: staging,
    encoding: 'utf8',
    stdio: 'pipe',
    timeout: 60_000,
  });

  consumer = path.join(temp, 'consumer');
  const modules = path.join(consumer, 'node_modules');
  installed = path.join(modules, ...packageName.split('/'));
  fs.mkdirSync(installed, { recursive: true });
  fs.copyFileSync(path.join(staging, 'package.json'), path.join(installed, 'package.json'));
  fs.cpSync(path.join(staging, 'dist'), path.join(installed, 'dist'), { recursive: true });
  for (const name of [...Object.keys(manifest.dependencies ?? {}), '@types']) {
    const target = path.join(modules, ...name.split('/'));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.symlinkSync(path.join(root, 'node_modules', ...name.split('/')), target, 'junction');
  }
  fs.writeFileSync(
    path.join(consumer, 'package.json'),
    JSON.stringify({ name: 'declaration-consumer', private: true, type: 'module' }),
  );
}, 90_000);

afterAll(() => {
  if (temp) fs.rmSync(temp, { recursive: true, force: true, maxRetries: 3 });
});

describe('published declarations for TypeScript consumers', () => {
  describe.each(modes)('$resolution', ({ resolution, file }) => {
    it('checks every generated declaration and a strict consumer without skipping libraries', () => {
      const published = declarations(path.join(installed, 'dist'));
      expect(published).toEqual(
        expect.arrayContaining([
          path.join(installed, 'dist', 'index.d.ts'),
          path.join(installed, 'dist', 'index.d.cts'),
        ]),
      );
      fs.writeFileSync(path.join(consumer, file), consumerSource);
      const result = compile(resolution, [file, ...published]);
      expect(result.status, result.output).toBe(0);
      expect(result.output).toBe('');
      expect(result.files).toEqual(expect.arrayContaining(published));
    }, 60_000);

    if (resolution === 'bundler') {
      it('reports an invalid declaration even when the consumer imports successfully', () => {
        const declaration = path.join(installed, 'dist', 'index.d.ts');
        const original = fs.readFileSync(declaration, 'utf8');
        try {
          fs.writeFileSync(path.join(consumer, file), consumerSource);
          fs.writeFileSync(
            declaration,
            original + '\nexport declare const brokenDeclaration: MissingDeclarationType;\n',
          );
          const result = compile(resolution, [file]);
          expect(result.status).not.toBe(0);
          expect(result.output).toContain('index.d.ts');
          expect(result.output).toContain('TS2304');
          expect(result.output).toContain('MissingDeclarationType');
        } finally {
          fs.writeFileSync(declaration, original);
        }
      }, 60_000);
    }

    if (resolution === 'nodenext') {
      it('rejects an extensionless relative import in the generated declarations', () => {
        const declarationDir = path.join(installed, 'dist');
        const declaration = path.join(declarationDir, 'index.d.ts');
        const extra = path.join(declarationDir, 'extra.d.ts');
        const original = fs.readFileSync(declaration, 'utf8');
        try {
          fs.writeFileSync(path.join(consumer, file), consumerSource);
          fs.writeFileSync(extra, 'export declare const extraValue: string;\n');
          fs.writeFileSync(declaration, original + "\nexport { extraValue } from './extra';\n");
          const invalid = compile(resolution, [file]);
          expect(invalid.status).not.toBe(0);
          expect(invalid.output).toContain('TS2834');

          fs.writeFileSync(declaration, original + "\nexport { extraValue } from './extra.js';\n");
          const valid = compile(resolution, [file]);
          expect(valid.status, valid.output).toBe(0);
          expect(valid.output).toBe('');
        } finally {
          fs.writeFileSync(declaration, original);
          fs.rmSync(extra, { force: true });
        }
      }, 60_000);
    }
  });
});
