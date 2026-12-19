/**
 * CLI usage: the generate-template bin loads a project config
 * (generate-template.config.mjs) from the current directory. This example
 * creates a throwaway project, then runs --list, --template, and --all.
 *
 * Run: npm run build && node examples/04-cli-usage.ts
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cli = path.join(repoRoot, 'dist', 'cli.js');
const project = fs.mkdtempSync(path.join(os.tmpdir(), 'gt-example-cli-'));

const packageUrl = pathToFileURL(path.join(repoRoot, 'dist', 'index.js')).href;
fs.writeFileSync(
  path.join(project, 'generate-template.config.mjs'),
  [
    'import { createGenerator } from ' + JSON.stringify(packageUrl) + ';',
    '',
    'export function createProjectGenerator() {',
    '  return createGenerator({',
    '    root: ' + JSON.stringify(project) + ',',
    '    catalog: [',
    "      { ids: ['welcome'], render: (p) => '<h1>Welcome, ' + p.name + '</h1>' },",
    "      { ids: ['notice'], render: (p) => '<h1>Notice</h1><p>' + p.message + '</p>' },",
    '    ],',
    '    samplePayloads: {',
    "      welcome: { name: 'Alex' },",
    "      notice: { message: 'Your export is ready.' },",
    '    },',
    '    outDir: ' + JSON.stringify(path.join(project, 'generated')) + ',',
    '  });',
    '}',
    '',
  ].join('\n'),
);

function run(args: string[]): string {
  const output = execFileSync(process.execPath, [cli, ...args], {
    cwd: project,
    encoding: 'utf8',
  });
  console.log('$ generate-template ' + args.join(' ') + '\n' + output.trimEnd());
  return output;
}

run(['--list']);
run(['--template=welcome', '--out=generated/welcome-single.html']);
run(['--all']);

console.log('generated:', fs.readdirSync(path.join(project, 'generated')).sort().join(', '));

fs.rmSync(project, { recursive: true, force: true });
console.log('04-cli-usage ok');
