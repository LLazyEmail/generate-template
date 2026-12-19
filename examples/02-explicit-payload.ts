/**
 * Rendering with an explicit payload. An explicit payload wins over sample
 * payloads, and run({ write }) renders once and writes the result.
 *
 * Run: npm run build && node examples/02-explicit-payload.ts
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createGenerator } from '../dist/index.js';

type Invoice = { name: string; invoice_id: string; total: string };

const generate = createGenerator({
  catalog: [
    {
      ids: ['invoice'],
      render: (payload) => {
        const { name, invoice_id, total } = payload as Invoice;
        return '<h1>Invoice ' + invoice_id + '</h1><p>' + name + ': ' + total + '</p>';
      },
    },
  ],
  samplePayloads: { invoice: { name: 'Sample', invoice_id: 'INV-0', total: '$0.00' } },
});

// Sample payload.
const sample = await generate.run({ templateId: 'invoice' });
console.log('sample:', sample.html);

// Explicit payload, no write: html is returned, path stays undefined.
const custom = await generate.run({
  templateId: 'invoice',
  payload: { name: 'Pat', invoice_id: 'INV-42', total: '$99.00' },
});
console.log('custom:', custom.html, '(path:', custom.path, ')');

// Explicit payload plus write to a chosen file.
const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gt-example-payload-'));
const out = path.join(outDir, 'invoice-INV-42.html');
const saved = await generate.run({
  templateId: 'invoice',
  payload: { name: 'Pat', invoice_id: 'INV-42', total: '$99.00' },
  write: { out },
});
console.log('saved:', path.basename(saved.path ?? ''), fs.readFileSync(out, 'utf8'));

fs.rmSync(outDir, { recursive: true, force: true });
console.log('02-explicit-payload ok');
