// Writes dist/web.json after a build: every file in dist with its SHA-256 and size, a version named by their
// contents, the bridge this page speaks, and when it was built. The iPhone and Mac apps read the website's copy to
// update the page they carry without a new app build (native/SuitUp/Platform/WebUpdate.swift); the copy built into
// the app (scripts/build-web.sh) tells them what they already have.
//
//   node scripts/web-manifest.mjs [dist]
import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * The contract between the page and the app: the messages and calls in src/native/bridge.ts and useNative.ts, and
 * the app's side of them (native/SuitUp/Canvas). Raise it together with WebUpdate.bridge in the app when a page
 * change needs a new app build to work. An app with a lower number keeps the page it has.
 */
export const BRIDGE = 1;

/** Every file under `dir`, as paths relative to it with forward slashes, sorted. */
async function list(dir, prefix = '') {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const rel = prefix + entry.name;
    if (entry.isDirectory()) out.push(...(await list(join(dir, entry.name), `${rel}/`)));
    else if (entry.isFile()) out.push(rel);
  }
  return out.sort();
}

const dist = process.argv[2] ?? 'dist';
const files = [];
for (const path of await list(dist)) {
  if (path === 'web.json') continue;
  const data = await readFile(join(dist, path));
  files.push({ path, sha256: createHash('sha256').update(data).digest('hex'), size: data.length });
}
const version = createHash('sha256')
  .update(files.map((f) => `${f.path} ${f.sha256}`).join('\n'))
  .digest('hex')
  .slice(0, 16);
const manifest = { version, bridge: BRIDGE, built: new Date().toISOString(), files };
await writeFile(join(dist, 'web.json'), `${JSON.stringify(manifest)}\n`);
console.log(`web.json: version ${version}, ${files.length} files`);
