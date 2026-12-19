/**
 * Programmatic template generation: a catalog of injected render functions,
 * sample payloads, and writeAll() to write every template to disk.
 *
 * Run: npm run build && node examples/01-programmatic.ts
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createGenerator, type TemplateCatalogEntry } from '../dist/index.js';

type Named = { name: string };

const catalog: TemplateCatalogEntry[] = [
  {
    ids: ['welcome', 'WelcomeEmail'],
    render: (payload) => '<h1>Welcome, ' + (payload as Named).name + '</h1>',
    description: 'Greeting for new subscribers',
  },
  {
    ids: ['receipt'],
    render: (payload) => {
      const { name, total } = payload as Named & { total: string };
      return '<h1>Receipt for ' + name + '</h1><p>Total: ' + total + '</p>';
    },
  },
];

const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gt-example-programmatic-'));

const generate = createGenerator({
  catalog,
  samplePayloads: {
    welcome: { name: 'Alex' },
    receipt: { name: 'Alex', total: '$10.00' },
  },
  outDir,
});

console.log('templates:', generate.catalog.map((entry) => entry.ids.join('|')).join(', '));

// Sample payloads are keyed by the id you request, so use the primary id here.
const preview = await generate.run({ templateId: 'welcome' });
console.log('preview:', preview.html);

const written = await generate.writeAll(outDir);
for (const file of written) {
  console.log('wrote', path.basename(file), JSON.stringify(fs.readFileSync(file, 'utf8')));
}

fs.rmSync(outDir, { recursive: true, force: true });
console.log('01-programmatic ok');
