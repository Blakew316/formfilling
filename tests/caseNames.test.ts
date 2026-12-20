/**
 * Module names that differ only in letter case (src/ui/Guide.tsx beside src/ui/guide.ts) build on Linux
 * but break the Mac build: its disk ignores case, so an import of './Guide' finds guide.ts first.
 */
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Every directory under `dir`, itself included, skipping dependencies and build output. */
function dirs(dir: string): string[] {
  const subs = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && !['node_modules', 'dist', 'out', '.claude'].includes(e.name));
  return [dir, ...subs.flatMap((e) => dirs(join(dir, e.name)))];
}

describe('file names', () => {
  it('has no two modules in one folder that differ only in case', () => {
    const clashes: string[] = [];
    for (const dir of [...dirs('src'), ...dirs('tests')]) {
      const seen = new Map<string, string>();
      for (const name of readdirSync(dir)) {
        const stem = name.replace(/\.(test\.)?(tsx?|css)$/, '').toLowerCase();
        const was = seen.get(stem);
        if (was && was !== name) clashes.push(`${dir}: ${was} / ${name}`);
        else seen.set(stem, name);
      }
    }
    expect(clashes).toEqual([]);
  });
});
