import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadPayloadFromFiles } from '../../src/adapters/payload-files';
import { createGenerator } from '../../src/create-generator';
import { GenerateTemplateError, isGenerateTemplateError } from '../../src/engine/errors';

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function dataDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gt-payload-files-'));
  tempDirs.push(dir);
  return dir;
}

const catalog = [{ ids: ['welcomeEmail'] }];

describe('payload files adapter', () => {
  it('loads an explicit dataPath relative to the cwd (JSON and module)', async () => {
    const dir = dataDir();
    fs.writeFileSync(path.join(dir, 'custom.json'), JSON.stringify({ name: 'Pat' }));
    fs.writeFileSync(path.join(dir, 'custom.data.js'), 'export default { name: "Dee" };\n');
    fs.writeFileSync(path.join(dir, 'named.data.js'), 'export const name = "Ned";\n');

    expect(
      await loadPayloadFromFiles({
        templateId: 'welcomeEmail',
        dataPath: path.join(dir, 'custom.json'),
        catalog,
        dataDir: dir,
      }),
    ).toEqual({ name: 'Pat' });
    expect(
      await loadPayloadFromFiles({
        templateId: 'welcomeEmail',
        dataPath: path.join(dir, 'custom.data.js'),
        catalog,
        dataDir: dir,
      }),
    ).toEqual({ name: 'Dee' });
    // A module without a default export resolves to the module namespace.
    expect(
      await loadPayloadFromFiles({
        templateId: 'welcomeEmail',
        dataPath: path.join(dir, 'named.data.js'),
        catalog,
        dataDir: dir,
      }),
    ).toMatchObject({ name: 'Ned' });
  });

  it('wraps unreadable or invalid dataPath files as NO_PAYLOAD', async () => {
    const dir = dataDir();
    fs.writeFileSync(path.join(dir, 'bad.json'), '{bad json');

    await expect(
      loadPayloadFromFiles({
        templateId: 'welcomeEmail',
        dataPath: path.join(dir, 'missing.json'),
        catalog,
        dataDir: dir,
      }),
    ).rejects.toMatchObject({ code: 'NO_PAYLOAD', templateId: 'welcomeEmail' });
    await expect(
      loadPayloadFromFiles({
        templateId: 'welcomeEmail',
        dataPath: path.join(dir, 'bad.json'),
        catalog,
        dataDir: dir,
      }),
    ).rejects.toThrow(/Failed to parse JSON file/);
  });

  it('probes {templateId}.data.js before {slug}.data.js in dataDir', async () => {
    const dir = dataDir();
    fs.writeFileSync(path.join(dir, 'welcome.data.js'), 'export default { src: "slug" };\n');
    expect(
      await loadPayloadFromFiles({ templateId: 'WELCOMEEMAIL', catalog, dataDir: dir }),
    ).toEqual({ src: 'slug' });

    fs.writeFileSync(path.join(dir, 'welcomeEmail.data.js'), 'export default { src: "id" };\n');
    expect(
      await loadPayloadFromFiles({ templateId: 'welcomeEmail', catalog, dataDir: dir }),
    ).toEqual({ src: 'id' });
  });

  it('throws NO_PAYLOAD naming the expected .data.js path when no file exists', async () => {
    const dir = dataDir();
    try {
      await loadPayloadFromFiles({ templateId: 'welcomeEmail', catalog, dataDir: dir });
      throw new Error('expected throw');
    } catch (error) {
      expect(error).toBeInstanceOf(GenerateTemplateError);
      expect((error as GenerateTemplateError).code).toBe('NO_PAYLOAD');
      expect((error as GenerateTemplateError).message).toContain(path.join(dir, 'welcome.data.js'));
    }
  });

  it('wraps a broken {slug}.data.js as NO_PAYLOAD instead of leaking MarkupGeneratorError', async () => {
    const dir = dataDir();
    fs.writeFileSync(path.join(dir, 'welcome.data.js'), 'throw new Error("boom");\n');

    try {
      await loadPayloadFromFiles({ templateId: 'welcomeEmail', catalog, dataDir: dir });
      throw new Error('expected throw');
    } catch (error) {
      expect(isGenerateTemplateError(error)).toBe(true);
      expect((error as GenerateTemplateError).code).toBe('NO_PAYLOAD');
      expect((error as GenerateTemplateError).templateId).toBe('welcomeEmail');
      expect((error as GenerateTemplateError).message).toMatch(/boom/);
    }
  });

  it('wraps a broken {templateId}.data.js found through createGenerator render/run', async () => {
    const dir = dataDir();
    fs.writeFileSync(path.join(dir, 'welcomeEmail.data.js'), 'export default {\n');
    const gen = createGenerator({
      catalog: [{ ids: ['welcomeEmail'], render: (p) => JSON.stringify(p) }],
      dataDir: dir,
      useDataFiles: true,
    });

    await expect(gen.render('welcomeEmail')).rejects.toMatchObject({ code: 'NO_PAYLOAD' });
    await expect(gen.run({ templateId: 'welcomeEmail' })).rejects.toBeInstanceOf(
      GenerateTemplateError,
    );
    await expect(gen.writeAll(path.join(dir, 'out'))).rejects.toMatchObject({
      code: 'NO_PAYLOAD',
    });
  });

  it('keeps samplePayloads ahead of data files', async () => {
    const dir = dataDir();
    fs.writeFileSync(path.join(dir, 'welcome.data.js'), 'throw new Error("never loaded");\n');
    const gen = createGenerator({
      catalog: [{ ids: ['welcomeEmail'], render: (p) => JSON.stringify(p) }],
      samplePayloads: { welcomeEmail: { src: 'sample' } },
      dataDir: dir,
      useDataFiles: true,
    });
    expect(await gen.render('welcomeEmail')).toBe('{"src":"sample"}');
  });
});
