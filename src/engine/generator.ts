import path from 'node:path';
import { Catalog } from '../catalog';
import { Writer } from '../persist';
import { PayloadSource } from './payload';
import { GenerateTemplateError } from './errors';
import { renderEntry } from './render';
import type {
  FileRenderer,
  GenerateRequest,
  GenerateResult,
  GenerateWriteOptions,
  GeneratorConfig,
  RenderOptions,
  TemplateCatalogEntry,
  WriteOptions,
} from './types';

const DEFAULT_SKIP = new Set(['index.js', 'index2.js', 'registry.ts', 'registry.js']);

export const DEFAULT_OUT_DIR = 'generated';

export class TemplateGenerator {
  readonly catalog: TemplateCatalogEntry[];
  readonly samplePayloads: Record<string, unknown>;
  readonly root: string;
  readonly templatesDir: string;
  readonly dataDir: string;
  readonly outDir: string;
  readonly skipFiles: Set<string>;
  readonly allowMissingDirectories: boolean;
  readonly allowFileTemplates: boolean;
  readonly reviveDates: boolean;
  readonly useDataFiles: boolean;
  readonly catalogPort: Catalog;
  readonly writer: Writer;
  readonly payloads: PayloadSource;
  readonly fileRenderer?: FileRenderer;

  constructor(config: GeneratorConfig = {}) {
    this.catalog = config.catalog ?? [];
    this.samplePayloads = config.samplePayloads ?? {};
    this.root = config.root ? path.resolve(config.root) : process.cwd();
    this.templatesDir = config.templatesDir ? path.resolve(this.root, config.templatesDir) : '';
    this.dataDir = config.dataDir ? path.resolve(this.root, config.dataDir) : '';
    this.outDir = config.outDir ?? DEFAULT_OUT_DIR;
    this.skipFiles = new Set(config.skipFiles ?? [...DEFAULT_SKIP]);
    this.allowMissingDirectories = config.allowMissingDirectories ?? false;
    this.allowFileTemplates = config.allowFileTemplates ?? false;
    this.reviveDates = config.reviveDates ?? false;
    this.useDataFiles = config.useDataFiles ?? false;
    this.fileRenderer = config.fileRenderer;
    this.catalogPort = new Catalog(this.catalog);
    this.writer = new Writer(this.outDir);
    this.payloads = new PayloadSource({
      catalog: this.catalog,
      samplePayloads: this.samplePayloads,
      dataDir: this.dataDir,
      useDataFiles: this.useDataFiles,
      loadPayload: config.loadPayload,
      loadFromFiles: config.loadFromFiles,
    });
  }

  find(templateId: string): TemplateCatalogEntry | undefined {
    return this.catalogPort.find(templateId);
  }

  slug(templateId: string): string {
    return this.catalogPort.slug(templateId);
  }

  ids(): string[] {
    return this.catalogPort.ids();
  }

  loadPayload(templateId: string, dataPath?: string): Promise<unknown> {
    return this.payloads.load(templateId, dataPath);
  }

  async render(templateId: string, options: RenderOptions = {}): Promise<string> {
    // Resolve the catalog entry before loading a payload, so an unknown id is reported as
    // UNKNOWN_TEMPLATE even when no payload was supplied (previously it surfaced as NO_PAYLOAD).
    if (!this.find(templateId)) {
      throw new GenerateTemplateError(
        'UNKNOWN_TEMPLATE',
        `Unknown template id: "${templateId}". Available: ${this.ids().join(', ')}`,
        templateId,
      );
    }
    const payload = options.payload ?? (await this.loadPayload(templateId, options.dataPath));
    return renderEntry({
      templateId,
      payload,
      catalog: this.catalog,
      templatesDir: this.templatesDir,
      root: this.root,
      reviveDates: options.reviveDates ?? this.reviveDates,
      fileRenderer: this.fileRenderer,
    });
  }

  writeHtml(outPath: string, html: string, templateId?: string): Promise<string> {
    return this.writer.writeFile(outPath, html, templateId);
  }

  private persist(
    templateId: string,
    html: string,
    options: GenerateWriteOptions,
  ): Promise<string> {
    return this.writer.writeNamed({
      templateId,
      html,
      slug: this.slug(templateId),
      out: options.out,
      uniqueName: options.uniqueName,
    });
  }

  async write(templateId: string, options: WriteOptions = {}): Promise<string> {
    const html = await this.render(templateId, options);
    return this.persist(templateId, html, options);
  }

  async writeAll(outDir = this.outDir): Promise<string[]> {
    const paths: string[] = [];
    for (const entry of this.catalog) {
      paths.push(
        await this.write(entry.ids[0], {
          out: path.join(outDir, `${this.slug(entry.ids[0])}.html`),
        }),
      );
    }
    return paths;
  }

  async run(request: GenerateRequest): Promise<GenerateResult> {
    const html = await this.render(request.templateId, {
      payload: request.payload,
      dataPath: request.dataPath,
      reviveDates: request.reviveDates,
    });
    const result: GenerateResult = {
      templateId: request.templateId,
      html,
    };
    if (request.write) {
      result.path = await this.persist(
        request.templateId,
        html,
        request.write === true ? {} : request.write,
      );
    }
    return result;
  }
}

export function createEngine(config: GeneratorConfig = {}): TemplateGenerator {
  return new TemplateGenerator(config);
}
