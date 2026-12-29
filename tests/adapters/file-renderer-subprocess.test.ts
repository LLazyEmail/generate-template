import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderFromFile } from '../../src/adapters/file-renderer';
import { createGenerator } from '../../src/create-generator';
import { GenerateTemplateError } from '../../src/engine/errors';
import type { RenderContext, TemplateCatalogEntry } from '../../src/engine/types';

describe('file template subprocess edge cases', () => {
  let root: string;
  let templatesDir: string;
  let outDir: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'gt-file-subprocess-'));
    templatesDir = path.join(root, 'templates');
    outDir = path.join(root, 'generated');
    fs.mkdirSync(templatesDir);
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  function fixture(source: string, extra: Partial<TemplateCatalogEntry> = {}) {
    const file = extra.file ?? 'template.mjs';
    const target = path.join(templatesDir, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, source);
    const entry: TemplateCatalogEntry = { ids: ['email', 'alias'], file, ...extra };
    const gen = createGenerator({
      root,
      templatesDir: 'templates',
      outDir,
      allowFileTemplates: true,
      catalog: [entry],
    });
    return { gen, entry };
  }

  async function renderFailure(promise: Promise<unknown>, templateId = 'email') {
    const error = await promise.then(
      () => undefined,
      (reason: unknown) => reason,
    );
    expect(error).toBeInstanceOf(GenerateTemplateError);
    expect(error).toMatchObject({ code: 'RENDER_FAILED', templateId });
    return error as GenerateTemplateError;
  }

  it('rejects a direct adapter call whose entry has no file', () => {
    const ctx: RenderContext = {
      root,
      templatesDir,
      templateId: 'email',
      payload: {},
      entry: { ids: ['email'] },
    };
    expect(() => renderFromFile(ctx)).toThrow(
      expect.objectContaining({
        name: 'GenerateTemplateError',
        code: 'RENDER_FAILED',
        templateId: 'email',
        message: 'Template "email" has no file',
      }),
    );
  });

  it('loads nested templates whose paths contain spaces, Unicode, and URL characters', async () => {
    const folder = 'пошта #1 100%';
    const { gen } = fixture(
      [
        "import { readFileSync } from 'node:fs';",
        "const sibling = readFileSync(new URL('./message.txt', import.meta.url), 'utf8').trim();",
        "export default (p) => '<html>' + sibling + ' ' + p.name + '</html>';",
      ].join('\n'),
      { file: folder + "/it's.mjs" },
    );
    fs.writeFileSync(path.join(templatesDir, folder, 'message.txt'), 'Привіт');

    const written = await gen.run({
      templateId: 'alias',
      payload: { name: 'Олена 👋' },
      write: true,
    });

    expect(written.html).toBe('<html>Привіт Олена 👋</html>');
    expect(fs.readFileSync(path.join(outDir, 'email.html'), 'utf8')).toBe(written.html);
  });

  it('runs the child in the consumer root and keeps diagnostics out of the HTML', async () => {
    fs.writeFileSync(path.join(root, 'brand.txt'), 'Consumer brand');
    const { gen } = fixture(
      [
        "import { readFileSync } from 'node:fs';",
        'export default () => {',
        "  console.error('template diagnostic');",
        "  return '<html>' + readFileSync('brand.txt', 'utf8') + '</html>';",
        '};',
      ].join('\n'),
    );

    expect(await gen.render('email', { payload: {} })).toBe('<html>Consumer brand</html>');
  });

  it('prefers a requested named export and falls back to the default export', async () => {
    const source = [
      "export const selected = { render(p) { return '<html>selected ' + p.value + '</html>'; } };",
      "export default (p) => '<html>default ' + p.value + '</html>';",
    ].join('\n');

    const named = fixture(source, { exportName: 'selected' }).gen;
    expect(await named.render('email', { payload: { value: 1 } })).toBe('<html>selected 1</html>');

    const fallback = fixture(source, { exportName: 'absent' }).gen;
    expect(await fallback.render('email', { payload: { value: 2 } })).toBe(
      '<html>default 2</html>',
    );
  });

  it('renders a TypeScript file template through the child process', async () => {
    const { gen } = fixture(
      "export default function render(payload: { title: string }): string { return '<html>' + payload.title.toUpperCase() + '</html>'; }",
      { file: 'typed.ts' },
    );
    expect(await gen.render('email', { payload: { title: 'ready' } })).toBe('<html>READY</html>');
  });

  it('transfers nested dates without changing ISO strings or the caller payload', async () => {
    const { gen } = fixture(
      [
        'export default (p) => {',
        '  const item = p.items[0];',
        "  return '<html>' + JSON.stringify({",
        '    date: item.at instanceof Date,',
        '    value: item.at instanceof Date ? item.at.toISOString() : item.at,',
        '    text: p.text,',
        '    textIsDate: p.text instanceof Date,',
        '  }) + "</html>";',
        '};',
      ].join('\n'),
    );
    const at = new Date('2025-02-03T04:05:06.000Z');
    const payload = Object.freeze({
      items: Object.freeze([Object.freeze({ at })]),
      text: '2026-01-01T00:00:00.000Z',
    });

    expect(await gen.render('email', { payload })).toBe(
      '<html>' +
        JSON.stringify({
          date: true,
          value: '2025-02-03T04:05:06.000Z',
          text: '2026-01-01T00:00:00.000Z',
          textIsDate: false,
        }) +
        '</html>',
    );
    expect(payload.items[0].at).toBe(at);
  });

  it.each([
    ['a module without an export', 'export const unrelated = null;', 'Export missing'],
    [
      'a missing named export and no default',
      "export const other = () => '<html></html>';",
      'Export missing',
    ],
    ['a syntax error', 'export default ( => {', 'SyntaxError'],
    [
      'a failure during module loading',
      "throw new Error('cannot initialize template');",
      'cannot initialize template',
    ],
    [
      'a renderer that throws',
      "export default () => { throw new Error('template rendering failure'); };",
      'template rendering failure',
    ],
  ])('preserves previously exported HTML after %s', async (_label, source, diagnostic) => {
    fs.mkdirSync(outDir);
    const previous = path.join(outDir, 'email.html');
    fs.writeFileSync(previous, '<html>previous version</html>');
    const { gen } = fixture(source, { exportName: 'requested' });

    const error = await renderFailure(gen.write('alias', { payload: {} }), 'alias');

    expect(error.message).toContain(diagnostic);
    expect(fs.readFileSync(previous, 'utf8')).toBe('<html>previous version</html>');
  });

  it.each([
    [
      'stderr over partial stdout',
      "process.stdout.write('partial output'); process.stderr.write('  fatal template error  ');",
      'fatal template error',
    ],
    [
      'stdout when stderr is empty',
      "process.stdout.write('  stopped before completion  ');",
      'stopped before completion',
    ],
    ['the exit status when no output exists', '', 'node exited 9'],
  ])('failed template diagnostics: %s', async (_label, output, diagnostic) => {
    const { gen } = fixture('export default () => { ' + output + ' process.exit(9); };');

    const error = await renderFailure(gen.write('email', { payload: {} }));

    expect(error.message).toBe(diagnostic);
    expect(fs.existsSync(outDir)).toBe(false);
  });

  it.each(['circular', 'bigint', 'invalid date'])(
    'wraps a non-serializable %s payload without writing output',
    async (kind) => {
      const marker = path.join(root, 'launched.txt');
      const { gen } = fixture(
        [
          "import { writeFileSync } from 'node:fs';",
          'writeFileSync(' + JSON.stringify(marker) + ", 'yes');",
          "export default () => '<html>unexpected</html>';",
        ].join('\n'),
      );
      const circular: Record<string, unknown> = {};
      circular.self = circular;
      const cases: Record<string, { payload: unknown; diagnostic: RegExp }> = {
        circular: { payload: circular, diagnostic: /circular/i },
        bigint: { payload: { value: 1n }, diagnostic: /BigInt/ },
        'invalid date': {
          payload: { value: new Date(Number.NaN) },
          diagnostic: /Invalid time value/,
        },
      };

      const error = await renderFailure(gen.write('email', { payload: cases[kind].payload }));

      expect(error.message).toMatch(cases[kind].diagnostic);
      expect(fs.existsSync(marker)).toBe(false);
      expect(fs.existsSync(outDir)).toBe(false);
    },
  );

  it('fails the render when the consumer root does not exist', () => {
    const { entry } = fixture("export default () => '<html>unexpected</html>';");
    expect(() =>
      renderFromFile({
        root: path.join(root, 'absent'),
        templatesDir,
        templateId: 'email',
        payload: {},
        entry,
      }),
    ).toThrow(
      expect.objectContaining({
        code: 'RENDER_FAILED',
        templateId: 'email',
      }),
    );
  });

  it('stops a batch at a failing file template and can export the full batch after a fix', async () => {
    fs.writeFileSync(
      path.join(templatesDir, 'first.mjs'),
      "export default () => '<html>first</html>';",
    );
    fs.writeFileSync(
      path.join(templatesDir, 'second.mjs'),
      "throw new Error('second template failed');",
    );
    const third = vi.fn(() => '<html>third</html>');
    const gen = createGenerator({
      root,
      templatesDir,
      outDir,
      allowFileTemplates: true,
      catalog: [
        { ids: ['first'], file: 'first.mjs' },
        { ids: ['second'], file: 'second.mjs' },
        { ids: ['third'], render: third },
      ],
      samplePayloads: { first: {}, second: {}, third: {} },
    });

    const error = await renderFailure(gen.writeAll(), 'second');
    expect(error.message).toContain('second template failed');
    expect(fs.readdirSync(outDir)).toEqual(['first.html']);
    expect(third).not.toHaveBeenCalled();

    fs.writeFileSync(
      path.join(templatesDir, 'second.mjs'),
      "export default () => '<html>second</html>';",
    );
    const paths = await gen.writeAll();
    expect(paths.map((file) => fs.readFileSync(file, 'utf8'))).toEqual([
      '<html>first</html>',
      '<html>second</html>',
      '<html>third</html>',
    ]);
    expect(third).toHaveBeenCalledTimes(1);
  });
});
