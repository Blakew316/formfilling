// scripts/web-manifest.mjs writes the web.json the iPhone and Mac apps update their page from
// (native/SuitUp/Platform/WebUpdate.swift). These pin what the app relies on.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const SCRIPT = join(__dirname, '..', 'scripts', 'web-manifest.mjs');
const SWIFT = join(__dirname, '..', 'native', 'SuitUp', 'Platform', 'WebUpdate.swift');

interface Manifest {
  version: string;
  bridge: number;
  built: string;
  files: { path: string; sha256: string; size: number }[];
}

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A dist-like folder with the given files, run through the script. */
function build(files: Record<string, string>): Manifest {
  const dir = mkdtempSync(join(tmpdir(), 'web-manifest-'));
  dirs.push(dir);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(dir, path, '..'), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  execFileSync('node', [SCRIPT, dir], { stdio: 'pipe' });
  return JSON.parse(readFileSync(join(dir, 'web.json'), 'utf8')) as Manifest;
}

/** WebUpdate.isSafePath: letters, digits, ".", "_" and "-" between slashes, no empty part, no part starting with a dot. */
const SAFE_PATH = /^[A-Za-z0-9_-][A-Za-z0-9._-]*(?:\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*$/;

describe('web.json', () => {
  it('lists every file once, sorted, with its size and SHA-256, and leaves out an older web.json', () => {
    const m = build({ 'index.html': '<p>hi</p>', 'assets/a.js': 'a', 'assets/b/c.css': 'cc', 'web.json': '{}' });
    expect(m.files.map((f) => f.path)).toEqual(['assets/a.js', 'assets/b/c.css', 'index.html']);
    expect(m.files[0]).toEqual({
      path: 'assets/a.js',
      size: 1,
      sha256: 'ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb',
    });
    expect(m.version).toMatch(/^[0-9a-f]{16}$/);
    expect(m.built).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  });

  it('names the version by the contents alone', () => {
    const a = build({ 'index.html': 'x', 'assets/a.js': 'a' });
    const same = build({ 'index.html': 'x', 'assets/a.js': 'a' });
    const changed = build({ 'index.html': 'x', 'assets/a.js': 'b' });
    expect(same.version).toBe(a.version);
    expect(changed.version).not.toBe(a.version);
  });

  it('speaks the bridge the app speaks', () => {
    const script = readFileSync(SCRIPT, 'utf8').match(/export const BRIDGE = (\d+);/)?.[1];
    const swift = readFileSync(SWIFT, 'utf8').match(/static let bridge = (\d+)/)?.[1];
    expect(script).toBeDefined();
    expect(swift).toBe(script);
    expect(build({ 'index.html': '' }).bridge).toBe(Number(script));
  });

  it.skipIf(!existsSync(join(__dirname, '..', 'dist', 'web.json')))('describes a real build the app accepts', () => {
    const m = JSON.parse(readFileSync(join(__dirname, '..', 'dist', 'web.json'), 'utf8')) as Manifest;
    expect(m.files.some((f) => f.path === 'index.html')).toBe(true);
    expect(m.files.length).toBeLessThanOrEqual(5000);
    expect(m.files.reduce((sum, f) => sum + f.size, 0)).toBeLessThanOrEqual(256 << 20);
    for (const f of m.files) {
      expect(f.path.length <= 200 && SAFE_PATH.test(f.path), f.path).toBe(true);
      expect(f.size).toBeLessThanOrEqual(64 << 20);
    }
  });
});
