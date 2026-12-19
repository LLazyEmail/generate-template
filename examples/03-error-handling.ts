/**
 * Error handling: failures are GenerateTemplateError with a stable code.
 * Pass an explicit payload when probing the template id, otherwise payload
 * resolution runs first and an unknown id surfaces as NO_PAYLOAD.
 *
 * Run: npm run build && node examples/03-error-handling.ts
 */
import {
  createGenerator,
  isGenerateTemplateError,
  type GenerateTemplateErrorCode,
} from '../dist/index.js';

const generate = createGenerator({
  catalog: [
    {
      ids: ['welcome'],
      render: (payload) => '<p>' + (payload as { name: string }).name + '</p>',
    },
    {
      ids: ['broken'],
      // Returns a non-string, which the engine rejects with RENDER_FAILED.
      render: () => 42 as unknown as string,
    },
  ],
  samplePayloads: { welcome: { name: 'Alex' } },
});

async function expectCode(
  label: string,
  code: GenerateTemplateErrorCode,
  fn: () => Promise<unknown>,
): Promise<void> {
  try {
    await fn();
  } catch (error) {
    if (isGenerateTemplateError(error) && error.code === code) {
      console.log(label + ': ' + error.code + ' (templateId: ' + (error.templateId ?? '-') + ')');
      return;
    }
    throw error;
  }
  throw new Error(label + ': expected ' + code);
}

await expectCode('unknown id', 'UNKNOWN_TEMPLATE', () =>
  generate.run({ templateId: 'does-not-exist', payload: {} }),
);

// 'broken' has no sample payload and none is passed.
await expectCode('missing payload', 'NO_PAYLOAD', () => generate.run({ templateId: 'broken' }));

await expectCode('non-string renderer', 'RENDER_FAILED', () =>
  generate.run({ templateId: 'broken', payload: {} }),
);

console.log('03-error-handling ok');
