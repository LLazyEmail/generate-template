import path from 'node:path';
import { loadData, pathExists } from 'markup-generator';
import { GenerateTemplateError, errorMessage } from '../engine/errors';
import type { TemplateCatalogEntry } from '../engine/types';
import { slugFromId } from '../catalog';

export async function loadPayloadFromFiles(options: {
  templateId: string;
  dataPath?: string;
  catalog: TemplateCatalogEntry[];
  dataDir: string;
}): Promise<unknown> {
  const { templateId, dataPath, catalog, dataDir } = options;

  if (dataPath) {
    try {
      return await loadData(path.resolve(process.cwd(), dataPath));
    } catch (error) {
      throw new GenerateTemplateError('NO_PAYLOAD', errorMessage(error), templateId);
    }
  }

  const slugs = [templateId, slugFromId(catalog, templateId)];
  for (const slug of slugs) {
    const candidate = path.join(dataDir, `${slug}.data.js`);
    if (pathExists(candidate)) {
      try {
        return await loadData(candidate);
      } catch (error) {
        // Same contract as an explicit dataPath: file failures are NO_PAYLOAD.
        throw new GenerateTemplateError('NO_PAYLOAD', errorMessage(error), templateId);
      }
    }
  }

  throw new GenerateTemplateError(
    'NO_PAYLOAD',
    `No payload for "${templateId}". Pass payload, dataPath, or enable useDataFiles with ${path.join(dataDir, `${slugFromId(catalog, templateId)}.data.js`)}`,
    templateId,
  );
}
