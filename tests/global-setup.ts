import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TestProject } from 'vitest/node';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Build once before any test file starts. The build cleans dist/, which other
// tests execute in parallel, so individual tests must not rebuild it.
export default function setup(project: TestProject): void {
  const build = () => {
    execFileSync('npm', ['run', 'build'], { cwd: root, stdio: 'inherit' });
  };
  build();
  project.onTestsRerun(build);
}
