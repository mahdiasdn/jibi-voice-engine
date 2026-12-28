#!/usr/bin/env node
/*
 * Build dist/worker.js: a single-file Cloudflare Worker with the
 * public/ files inlined. GPL-3.0-or-later.
 * Usage: node scripts/build.mjs [--out path]
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outArg = process.argv.indexOf('--out');
const outPath = outArg >= 0 && process.argv[outArg + 1]
  ? process.argv[outArg + 1]
  : join(root, 'dist', 'worker.js');

const FILES = {
  '/index.html': 'text/html; charset=utf-8',
  '/embed.html': 'text/html; charset=utf-8',
  '/app.js': 'text/javascript; charset=utf-8',
  '/engine.js': 'text/javascript; charset=utf-8',
  '/protocol.js': 'text/javascript; charset=utf-8',
  '/clean.js': 'text/javascript; charset=utf-8',
  '/style.css': 'text/css; charset=utf-8'
};

const bodies = {};
for (const path of Object.keys(FILES)) {
  bodies[path] = readFileSync(join(root, 'public', path.slice(1)), 'utf8');
}

// Version stamp for asset URLs (?v=...): short hash of every asset
// body, so any change busts the long immutable cache exactly once.
const version = createHash('sha256')
  .update(Object.keys(FILES).sort().map((p) => bodies[p]).join('\0'))
  .digest('hex')
  .slice(0, 12);

const assets = {};
for (const [path, type] of Object.entries(FILES)) {
  assets[path] = { type, body: bodies[path].split('__ASSET_VERSION__').join(version) };
}

const src = readFileSync(join(root, 'src', 'worker.js'), 'utf8');
const placeholder = '/*__JIBI_ASSETS__*/ {}';
if (!src.includes(placeholder)) {
  console.error('build: placeholder not found in src/worker.js');
  process.exit(1);
}
const banner = `/* jibi-voice-engine dist/worker.js — built by scripts/build.mjs, ` +
  `asset version ${version}. GPL-3.0-or-later; source: public/ + src/worker.js. */\n`;
// Function replacer: asset bodies contain '$1'-style regex
// replacement strings (clean.js) that String.replace would
// otherwise interpret and corrupt the bundle.
const out = banner + src.replace(placeholder, () => JSON.stringify(assets));

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, out);
console.log(JSON.stringify({
  ok: true,
  out: outPath,
  bytes: Buffer.byteLength(out),
  assetVersion: version,
  files: Object.keys(FILES)
}));
