import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { GenerateTemplateError, createGenerator, type TemplateCatalogEntry } from '../src/index';
import { Catalog } from '../src/catalog/catalog';

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gt-render-'));
  tempDirs.push(dir);
  return dir;
}

async function failure(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('expected promise to reject');
}

function codeOf(error: unknown): string | undefined {
  return error instanceof GenerateTemplateError ? error.code : undefined;
}

type Welcome = { name?: string; greeting?: string };

const escapeHtml = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const welcomeEntry: TemplateCatalogEntry = {
  ids: ['welcome', 'WelcomeEmail'],
  render: (payload) => {
    const { name = 'there', greeting = 'Welcome' } = (payload ?? {}) as Welcome;
    return `<!doctype html><html><body><h1>${greeting}, ${name}</h1></body></html>`;
  },
};

const safeEntry: TemplateCatalogEntry = {
  ids: ['safe'],
  render: (payload) => {
    const { name = '' } = (payload ?? {}) as Welcome;
    return `<!doctype html><html><body>${escapeHtml(name)}</body></html>`;
  },
};

function generator(outDir = tempDir()) {
  return createGenerator({
    catalog: [
      welcomeEntry,
      safeEntry,
      { ids: ['invoice', 'InvoiceEmail'], render: () => '<html>invoice</html>' },
    ],
    samplePayloads: { welcome: { name: 'Sample' }, safe: { name: 'Safe' }, invoice: {} },
    outDir,
  });
}

describe('catalog and template contracts', () => {
  it('resolves aliases and letter case to the same entry', () => {
    const catalog = new Catalog([welcomeEntry]);
    for (const id of ['welcome', 'WELCOME', 'WelcomeEmail', 'welcomeemail']) {
      expect(catalog.find(id)).toBe(welcomeEntry);
      expect(catalog.slug(id)).toBe('welcome');
    }
  });

  it('derives slugs from the primary id', () => {
    const catalog = new Catalog([
      { ids: ['passwordResetEmail'] },
      { ids: ['order-shipped'] },
      { ids: ['Email'] },
    ]);
    expect(catalog.slug('passwordResetEmail')).toBe('password-reset');
    expect(catalog.slug('order-shipped')).toBe('order-shipped');
    expect(catalog.slug('UnknownThing')).toBe('unknown-thing');
    // A trailing "Email" is removed before lowercasing, even when it is the whole id.
    expect(catalog.slug('Email')).toBe('');
    // The empty slug makes the output file name '.html'.
  });

  it('lists every id including aliases in catalog order', () => {
    expect(generator().ids()).toEqual([
      'welcome',
      'WelcomeEmail',
      'safe',
      'invoice',
      'InvoiceEmail',
    ]);
  });

  it('rejects a non-array catalog with INVALID_CONFIG', () => {
    const gen = createGenerator({
      catalog: { welcome: welcomeEntry } as unknown as TemplateCatalogEntry[],
    });
    let caught: unknown;
    try {
      gen.find('welcome');
    } catch (error) {
      caught = error;
    }
    expect(codeOf(caught)).toBe('INVALID_CONFIG');
  });

  it('reports an unknown id as UNKNOWN_TEMPLATE when a payload is supplied', async () => {
    const error = await failure(generator().render('does-not-exist', { payload: { name: 'x' } }));
    expect(codeOf(error)).toBe('UNKNOWN_TEMPLATE');
    expect((error as GenerateTemplateError).templateId).toBe('does-not-exist');
    expect((error as Error).message).toContain(
      'welcome, WelcomeEmail, safe, invoice, InvoiceEmail',
    );
  });

  it('prefers an injected render over a file', async () => {
    const gen = createGenerator({
      catalog: [{ ids: ['both'], file: 'missing.mjs', render: () => '<html>in-process</html>' }],
      samplePayloads: { both: {} },
    });
    expect(await gen.render('both')).toBe('<html>in-process</html>');
  });

  it('fails with RENDER_FAILED when an entry has neither render nor file', async () => {
    const gen = createGenerator({ catalog: [{ ids: ['empty'] }], samplePayloads: { empty: {} } });
    const error = await failure(gen.render('empty'));
    expect(codeOf(error)).toBe('RENDER_FAILED');
    expect((error as Error).message).toContain('has no render function or file');
  });

  it('fails with RENDER_FAILED for file entries unless file templates are enabled', async () => {
    const gen = createGenerator({
      catalog: [{ ids: ['f'], file: 'f.mjs' }],
      samplePayloads: { f: {} },
    });
    const error = await failure(gen.render('f'));
    expect(codeOf(error)).toBe('RENDER_FAILED');
    expect((error as Error).message).toContain('allowFileTemplates');
  });
});

describe('template rendering and HTML output', () => {
  it('returns the renderer output verbatim', async () => {
    const html = '<!doctype html>\n<html>\n  <body>  spaced  </body>\n</html>\n';
    const gen = createGenerator({
      catalog: [{ ids: ['raw'], render: () => html }],
      samplePayloads: { raw: {} },
    });
    expect(await gen.render('raw')).toBe(html);
  });

  it('returns an empty string from a renderer, but cannot write it', async () => {
    const dir = tempDir();
    const gen = createGenerator({
      catalog: [{ ids: ['blank'], render: () => '' }],
      samplePayloads: { blank: {} },
      outDir: dir,
    });
    expect(await gen.render('blank')).toBe('');
    const error = await failure(gen.write('blank'));
    expect(codeOf(error)).toBe('WRITE_FAILED');
    expect((error as Error).message).toContain('Failed to write blank.html');
    expect(fs.existsSync(path.join(dir, 'blank.html'))).toBe(false);
  });

  it('supports object renderers with async render()', async () => {
    const gen = createGenerator({
      catalog: [
        {
          ids: ['obj'],
          render: {
            render: async (payload) => `<html>${(payload as { title: string }).title}</html>`,
          },
        },
      ],
      samplePayloads: { obj: { title: 'Async' } },
    });
    expect(await gen.render('obj')).toBe('<html>Async</html>');
  });

  it('rejects non-string renderer results with RENDER_FAILED', async () => {
    for (const bad of [42, null, undefined, { html: '<p/>' }]) {
      const gen = createGenerator({
        catalog: [{ ids: ['bad'], render: (() => bad) as unknown as () => string }],
        samplePayloads: { bad: {} },
      });
      const error = await failure(gen.render('bad'));
      expect(codeOf(error)).toBe('RENDER_FAILED');
    }
  });

  it('lets exceptions thrown by in-process renderers propagate unwrapped', async () => {
    const boom = new Error('template exploded');
    const gen = createGenerator({
      catalog: [
        {
          ids: ['boom'],
          render: () => {
            throw boom;
          },
        },
      ],
      samplePayloads: { boom: {} },
    });
    expect(await failure(gen.render('boom'))).toBe(boom);
  });

  it('renders the same HTML for the primary id and its aliases', async () => {
    const gen = generator();
    const expected = '<!doctype html><html><body><h1>Welcome, Sample</h1></body></html>';
    expect(await gen.render('welcome')).toBe(expected);
    expect(await gen.render('WelcomeEmail', { payload: { name: 'Sample' } })).toBe(expected);
    expect(await gen.render('WELCOME', { payload: { name: 'Sample' } })).toBe(expected);
  });

  it('keeps Unicode, emoji, and RTL text intact', async () => {
    const name = 'Оксана 🇺🇦 مرحبا 日本語';
    const html = await generator().render('welcome', { payload: { name } });
    expect(html).toContain(name);
  });
});

describe('custom data, escaping, and partial payloads', () => {
  it('uses a custom payload instead of the sample', async () => {
    const html = await generator().render('welcome', {
      payload: { name: 'Custom', greeting: 'Hello' },
    });
    expect(html).toBe('<!doctype html><html><body><h1>Hello, Custom</h1></body></html>');
  });

  it('falls back to the sample when the payload is null or undefined', async () => {
    const gen = generator();
    const expected = '<!doctype html><html><body><h1>Welcome, Sample</h1></body></html>';
    expect(await gen.render('welcome', { payload: null })).toBe(expected);
    expect(await gen.render('welcome', { payload: undefined })).toBe(expected);
    expect((await gen.run({ templateId: 'welcome', payload: null })).html).toBe(expected);
  });

  it('passes an empty object through so the template can apply defaults', async () => {
    expect(await generator().render('welcome', { payload: {} })).toBe(
      '<!doctype html><html><body><h1>Welcome, there</h1></body></html>',
    );
  });

  it('passes partial payloads through and keeps unknown fields', async () => {
    const seen: unknown[] = [];
    const gen = createGenerator({
      catalog: [
        {
          ids: ['spy'],
          render: (payload) => {
            seen.push(payload);
            return '<html/>';
          },
        },
      ],
    });
    const partial = { name: 'Only name', extra: { nested: [1, 2] } };
    await gen.render('spy', { payload: partial });
    expect(seen[0]).toBe(partial);
  });

  it('does not escape payload values itself', async () => {
    const html = await generator().render('welcome', {
      payload: { name: '<b>Bold</b> & "quoted"' },
    });
    expect(html).toContain('<b>Bold</b> & "quoted"');
  });

  it('preserves escaping done by the template', async () => {
    const html = await generator().render('safe', {
      payload: { name: `<img src=x onerror="alert(1)"> & 'q'` },
    });
    expect(html).toBe(
      "<!doctype html><html><body>&lt;img src=x onerror=&quot;alert(1)&quot;&gt; &amp; 'q'</body></html>",
    );
    expect(html).not.toContain('<img');
  });

  it('looks up sample payloads by the exact requested id', async () => {
    // Catalog lookup is case-insensitive, but samplePayloads keys are exact.
    const error = await failure(generator().render('WelcomeEmail'));
    expect(codeOf(error)).toBe('NO_PAYLOAD');

    const aliased = createGenerator({
      catalog: [welcomeEntry],
      samplePayloads: { welcome: { name: 'A' }, WelcomeEmail: { name: 'A' } },
    });
    expect(await aliased.render('WelcomeEmail')).toContain('Welcome, A');
  });

  it('lets a loadPayload hook replace the payload chain', async () => {
    const calls: Array<[string, string | undefined]> = [];
    const gen = createGenerator({
      catalog: [welcomeEntry],
      samplePayloads: { welcome: { name: 'Sample' } },
      loadPayload: (templateId, dataPath) => {
        calls.push([templateId, dataPath]);
        return { name: 'Hook' };
      },
    });
    expect(await gen.render('welcome')).toContain('Welcome, Hook');
    expect(await gen.render('welcome', { dataPath: 'ignored.json' })).toContain('Welcome, Hook');
    expect(calls).toEqual([
      ['welcome', undefined],
      ['welcome', 'ignored.json'],
    ]);
  });

  it('reports NO_PAYLOAD when no payload source is configured', async () => {
    const gen = createGenerator({ catalog: [welcomeEntry] });
    const error = await failure(gen.render('welcome'));
    expect(codeOf(error)).toBe('NO_PAYLOAD');
    expect((error as GenerateTemplateError).templateId).toBe('welcome');
  });
});

describe('date revival', () => {
  function dateSpy() {
    const seen: unknown[] = [];
    const gen = createGenerator({
      catalog: [
        {
          ids: ['dates'],
          render: (payload) => {
            seen.push(payload);
            return '<html/>';
          },
        },
      ],
    });
    return { gen, seen };
  }

  it('leaves ISO strings alone by default', async () => {
    const { gen, seen } = dateSpy();
    await gen.render('dates', { payload: { at: '2024-01-02T03:04:05.000Z' } });
    expect((seen[0] as { at: unknown }).at).toBe('2024-01-02T03:04:05.000Z');
  });

  it('revives ISO strings, markers, and nested values per request', async () => {
    const { gen, seen } = dateSpy();
    await gen.render('dates', {
      reviveDates: true,
      payload: {
        at: '2024-01-02T03:04:05.000Z',
        marker: { __date: '2020-06-07T08:09:10.000Z' },
        list: ['2021-01-01T00:00:00Z'],
        day: '2024-01-02',
        invalid: '2024-99-99T00:00:00Z',
      },
    });
    const p = seen[0] as Record<string, unknown>;
    expect(p.at).toBeInstanceOf(Date);
    expect((p.at as Date).toISOString()).toBe('2024-01-02T03:04:05.000Z');
    expect(p.marker).toBeInstanceOf(Date);
    expect((p.list as unknown[])[0]).toBeInstanceOf(Date);
    expect(p.day).toBe('2024-01-02');
    expect(p.invalid).toBe('2024-99-99T00:00:00Z');
  });

  it('honours the generator-level reviveDates default', async () => {
    const seen: unknown[] = [];
    const gen = createGenerator({
      reviveDates: true,
      catalog: [
        {
          ids: ['dates'],
          render: (payload) => {
            seen.push(payload);
            return '<html/>';
          },
        },
      ],
      samplePayloads: { dates: { at: '2024-01-02T03:04:05.000Z' } },
    });
    await gen.render('dates');
    expect((seen[0] as { at: unknown }).at).toBeInstanceOf(Date);
    await gen.render('dates', { reviveDates: false });
    expect((seen[1] as { at: unknown }).at).toBe('2024-01-02T03:04:05.000Z');
  });
});

describe('file templates', () => {
  function fileProject() {
    const root = tempDir();
    fs.mkdirSync(path.join(root, 'templates'));
    fs.writeFileSync(
      path.join(root, 'templates', 'dates.mjs'),
      `export default (p) => '<html>' + (p.when instanceof Date ? p.when.toISOString() : String(p.when)) + '|' + (p.nested.d instanceof Date ? 'nested-date' : 'nested-plain') + '</html>';\n`,
    );
    fs.writeFileSync(
      path.join(root, 'templates', 'named.mjs'),
      `export const card = { render: (p) => '<html>card ' + p.name + '</html>' };\n`,
    );
    fs.writeFileSync(path.join(root, 'templates', 'number.mjs'), 'export default () => 42;\n');
    return root;
  }

  it('revives Date values that cross to the child process as JSON', async () => {
    const root = fileProject();
    const gen = createGenerator({
      root,
      templatesDir: 'templates',
      allowFileTemplates: true,
      catalog: [{ ids: ['dates'], file: 'dates.mjs' }],
      samplePayloads: {
        dates: {
          when: new Date('2024-05-06T07:08:09.000Z'),
          nested: { d: new Date('2020-01-01T00:00:00.000Z') },
        },
      },
    });
    expect(await gen.render('dates')).toBe('<html>2024-05-06T07:08:09.000Z|nested-date</html>');
  });

  it('uses exportName and accepts object exports with render()', async () => {
    const root = fileProject();
    const gen = createGenerator({
      root,
      templatesDir: 'templates',
      allowFileTemplates: true,
      catalog: [{ ids: ['card'], file: 'named.mjs', exportName: 'card' }],
      samplePayloads: { card: { name: 'Nia' } },
    });
    expect(await gen.render('card')).toBe('<html>card Nia</html>');
  });

  it('wraps a non-string result from a file template as RENDER_FAILED', async () => {
    const root = fileProject();
    const gen = createGenerator({
      root,
      templatesDir: 'templates',
      allowFileTemplates: true,
      catalog: [{ ids: ['number'], file: 'number.mjs' }],
      samplePayloads: { number: {} },
    });
    expect(codeOf(await failure(gen.render('number')))).toBe('RENDER_FAILED');
  });
});

describe('output paths and HTML files', () => {
  it('writes the alias under the primary slug', async () => {
    const dir = tempDir();
    const written = await generator(dir).write('WelcomeEmail', { payload: { name: 'Alias' } });
    expect(written).toBe(path.join(dir, 'welcome.html'));
    expect(fs.readFileSync(written, 'utf8')).toContain('Welcome, Alias');
  });

  it('treats an out value with an extension as a file and one without as a directory', async () => {
    const dir = tempDir();
    const gen = generator(dir);
    expect(await gen.write('welcome', { out: path.join(dir, 'custom', 'named.html') })).toBe(
      path.join(dir, 'custom', 'named.html'),
    );
    expect(await gen.write('welcome', { out: path.join(dir, 'folder') })).toBe(
      path.join(dir, 'folder', 'welcome.html'),
    );
    // path.extname('v1.2') is '.2', so a dotted directory name is treated as a file.
    expect(await gen.write('welcome', { out: path.join(dir, 'v1.2') })).toBe(
      path.join(dir, 'v1.2'),
    );
    expect(fs.statSync(path.join(dir, 'v1.2')).isFile()).toBe(true);
  });

  it('adds a uuid for uniqueName unless out names an exact file', async () => {
    const dir = tempDir();
    const gen = generator(dir);
    const unique = await gen.write('welcome', { uniqueName: true });
    expect(path.basename(unique)).toMatch(/^welcome-[0-9a-f-]{36}\.html$/);
    const fixed = await gen.write('welcome', {
      out: path.join(dir, 'fixed.html'),
      uniqueName: true,
    });
    expect(fixed).toBe(path.join(dir, 'fixed.html'));
  });

  it('overwrites an existing output file', async () => {
    const dir = tempDir();
    const gen = generator(dir);
    await gen.write('welcome', { payload: { name: 'First' } });
    await gen.write('welcome', { payload: { name: 'Second' } });
    expect(fs.readFileSync(path.join(dir, 'welcome.html'), 'utf8')).toContain('Second');
  });

  it('run() writes only when asked and echoes the requested templateId', async () => {
    const dir = tempDir();
    const gen = generator(dir);
    const preview = await gen.run({ templateId: 'WelcomeEmail', payload: {}, write: false });
    expect(preview).toEqual({
      templateId: 'WelcomeEmail',
      html: '<!doctype html><html><body><h1>Welcome, there</h1></body></html>',
    });
    expect(fs.existsSync(path.join(dir, 'welcome.html'))).toBe(false);

    const saved = await gen.run({ templateId: 'WelcomeEmail', payload: {}, write: true });
    expect(saved.path).toBe(path.join(dir, 'welcome.html'));
    expect(fs.readFileSync(saved.path as string, 'utf8')).toBe(saved.html);
  });

  it('writeAll writes every entry in catalog order using primary ids', async () => {
    const dir = tempDir();
    const paths = await generator(dir).writeAll();
    expect(paths.map((p) => path.basename(p))).toEqual([
      'welcome.html',
      'safe.html',
      'invoice.html',
    ]);
    for (const p of paths) {
      expect(fs.readFileSync(p, 'utf8')).toMatch(/<html[\s>]/i);
    }
  });

  it('writeAll stops at the first entry without a payload and keeps earlier files', async () => {
    const dir = tempDir();
    const gen = createGenerator({
      catalog: [
        { ids: ['ok'], render: () => '<html>ok</html>' },
        { ids: ['missing'], render: () => '<html>missing</html>' },
      ],
      samplePayloads: { ok: {} },
      outDir: dir,
    });
    expect(codeOf(await failure(gen.writeAll()))).toBe('NO_PAYLOAD');
    expect(fs.readdirSync(dir)).toEqual(['ok.html']);
  });

  it('writeHtml writes to the exact path and creates parent directories', async () => {
    const dir = tempDir();
    const target = path.join(dir, 'deep', 'nested', 'page.html');
    expect(await generator(dir).writeHtml(target, '<html>manual</html>', 'manual')).toBe(target);
    expect(fs.readFileSync(target, 'utf8')).toBe('<html>manual</html>');
  });
});
