import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const examplesDir = path.join(root, 'examples');

const examples = fs
  .readdirSync(examplesDir)
  .filter((name) => name.endsWith('.ts'))
  .sort();

function runExample(name: string): string {
  return execFileSync(process.execPath, [path.join(examplesDir, name)], {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

describe('examples', () => {
  beforeAll(() => {
    execFileSync('npm', ['run', 'build'], { cwd: root, stdio: 'inherit' });
  });

  it('ships the four documented examples and a README', () => {
    expect(examples).toEqual([
      '01-programmatic.ts',
      '02-explicit-payload.ts',
      '03-error-handling.ts',
      '04-cli-usage.ts',
    ]);
    const readme = fs.readFileSync(path.join(examplesDir, 'README.md'), 'utf8');
    for (const name of examples) {
      expect(readme).toContain('node examples/' + name);
    }
  });

  it('01-programmatic renders the catalog and writes every template', () => {
    const output = runExample('01-programmatic.ts');
    expect(output).toContain('templates: welcome|WelcomeEmail, receipt');
    expect(output).toContain('preview: <h1>Welcome, Alex</h1>');
    expect(output).toContain('wrote welcome.html "<h1>Welcome, Alex</h1>"');
    expect(output).toContain('wrote receipt.html "<h1>Receipt for Alex</h1><p>Total: $10.00</p>"');
    expect(output.trimEnd().endsWith('01-programmatic ok')).toBe(true);
  });

  it('02-explicit-payload lets an explicit payload override the sample', () => {
    const output = runExample('02-explicit-payload.ts');
    expect(output).toContain('sample: <h1>Invoice INV-0</h1><p>Sample: $0.00</p>');
    expect(output).toContain(
      'custom: <h1>Invoice INV-42</h1><p>Pat: $99.00</p> (path: undefined )',
    );
    expect(output).toContain(
      'saved: invoice-INV-42.html <h1>Invoice INV-42</h1><p>Pat: $99.00</p>',
    );
    expect(output.trimEnd().endsWith('02-explicit-payload ok')).toBe(true);
  });

  it('03-error-handling surfaces the documented error codes', () => {
    const output = runExample('03-error-handling.ts');
    expect(output).toContain('unknown id: UNKNOWN_TEMPLATE (templateId: does-not-exist)');
    expect(output).toContain('missing payload: NO_PAYLOAD (templateId: broken)');
    expect(output).toContain('non-string renderer: RENDER_FAILED (templateId: broken)');
    expect(output.trimEnd().endsWith('03-error-handling ok')).toBe(true);
  });

  it('04-cli-usage drives the bin through a project config', () => {
    const output = runExample('04-cli-usage.ts');
    expect(output).toContain('$ generate-template --list');
    expect(output).toContain('welcome  <- renderer');
    expect(output).toContain('notice  <- renderer');
    expect(output).toContain('generated: notice.html, welcome-single.html, welcome.html');
    expect(output.trimEnd().endsWith('04-cli-usage ok')).toBe(true);
  });

  it('keeps examples/ out of the published tarball', () => {
    const raw = execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], {
      cwd: root,
      encoding: 'utf8',
    });
    const packed = JSON.parse(raw.slice(raw.indexOf('['))) as Array<{
      files?: Array<{ path: string }>;
    }>;
    const paths = (packed[0]?.files ?? []).map((file) => file.path);
    expect(paths.length).toBeGreaterThan(0);
    expect(
      paths.some((file) => file.startsWith('examples/')),
      'examples leaked into the tarball:\n' + paths.join('\n'),
    ).toBe(false);
  });
});
