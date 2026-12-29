/*
 * Node tests: protocol/validation, result building, worker headers
 * and routing, and the single-file build. Run: node --test
 * GPL-3.0-or-later.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, statSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const P = require(join(root, 'public', 'protocol.js'));
const PARENT = 'https://app9237494860.tgcloud.ai';

/* ---------------- protocol: init ---------------- */

test('init: valid parent init returns nonce and caps', () => {
  const r = P.validateInit(
    { type: 'jibi-voice:init', nonce: 'n-1', caps: { fileMaxDurationSec: 1800, fileMaxBytes: 50 * 1048576 } },
    PARENT);
  assert.equal(r.ok, true);
  assert.equal(r.nonce, 'n-1');
  assert.deepEqual(r.caps, { fileMaxDurationSec: 1800, fileMaxBytes: 50 * 1048576 });
});

test('init: wrong origin, wrong type, bad nonce are rejected', () => {
  assert.equal(P.validateInit({ type: 'jibi-voice:init', nonce: 'x' }, 'https://evil.example').ok, false);
  assert.equal(P.validateInit({ type: 'jibi-voice:ready', nonce: 'x' }, PARENT).ok, false);
  assert.equal(P.validateInit({ type: 'jibi-voice:init', nonce: '' }, PARENT).ok, false);
  assert.equal(P.validateInit({ type: 'jibi-voice:init', nonce: 42 }, PARENT).ok, false);
  assert.equal(P.validateInit(null, PARENT).ok, false);
});

test('caps: safe defaults 5min/10MiB, invalid values fall back, ceilings clamp', () => {
  assert.deepEqual(P.sanitizeCaps(undefined), { fileMaxDurationSec: 300, fileMaxBytes: 10 * 1048576 });
  assert.deepEqual(P.sanitizeCaps({ fileMaxDurationSec: -5, fileMaxBytes: 'x' }),
    { fileMaxDurationSec: 300, fileMaxBytes: 10 * 1048576 });
  assert.deepEqual(P.sanitizeCaps({ fileMaxDurationSec: 999999, fileMaxBytes: 10 ** 12 }),
    { fileMaxDurationSec: 3600, fileMaxBytes: 200 * 1048576 });
  assert.deepEqual(P.sanitizeCaps({ fileMaxDurationSec: 61.9, fileMaxBytes: 1234.7 }),
    { fileMaxDurationSec: 61, fileMaxBytes: 1234 });
});

/* ---------------- protocol: transcribe ---------------- */

const caps = { fileMaxDurationSec: 300, fileMaxBytes: 10 * 1048576 };
function job(overrides = {}) {
  return {
    type: 'jibi-voice:transcribe-bytes', nonce: 'n-1', jobId: 'job-1',
    title: 'ویس', bytes: new ArrayBuffer(1024), maxDurationSec: 120,
    ...overrides
  };
}

test('transcribe: valid job passes, duration is min(job, caps)', () => {
  const r = P.validateTranscribe(job(), PARENT, 'n-1', caps);
  assert.equal(r.ok, true);
  assert.equal(r.jobId, 'job-1');
  assert.equal(r.maxDurationSec, 120);
  assert.equal(P.validateTranscribe(job({ maxDurationSec: 9999 }), PARENT, 'n-1', caps).maxDurationSec, 300);
  assert.equal(P.validateTranscribe(job({ maxDurationSec: undefined }), PARENT, 'n-1', caps).maxDurationSec, 300);
});

test('transcribe: wrong origin / nonce / pre-init are rejected', () => {
  assert.equal(P.validateTranscribe(job(), 'https://evil.example', 'n-1', caps).ok, false);
  assert.equal(P.validateTranscribe(job(), PARENT, 'other', caps).ok, false);
  assert.equal(P.validateTranscribe(job(), PARENT, null, caps).ok, false);
});

test('transcribe: empty, oversize and non-buffer bytes get error codes', () => {
  assert.equal(P.validateTranscribe(job({ bytes: new ArrayBuffer(0) }), PARENT, 'n-1', caps).code, 'empty_audio');
  const big = P.validateTranscribe(job({ bytes: new ArrayBuffer(10 * 1048576 + 1) }), PARENT, 'n-1', caps);
  assert.equal(big.code, 'too_large');
  assert.equal(big.jobId, 'job-1');
  assert.equal(P.validateTranscribe(job({ bytes: 'not-bytes' }), PARENT, 'n-1', caps).code, 'invalid_message');
  assert.equal(P.validateTranscribe(job({ jobId: '' }), PARENT, 'n-1', caps).ok, false);
  // Typed arrays are accepted too.
  assert.equal(P.validateTranscribe(job({ bytes: new Uint8Array(8) }), PARENT, 'n-1', caps).ok, true);
});

test('message makers: exact contract shapes', () => {
  assert.deepEqual(P.makeReady('n', 'ready'),
    { type: 'jibi-voice:ready', nonce: 'n', modelState: 'ready' });
  assert.deepEqual(P.makeProgress('n', 'j', 1.7, 'transcribing'),
    { type: 'jibi-voice:progress', nonce: 'n', jobId: 'j', ratio: 1, stage: 'transcribing' });
  assert.deepEqual(P.makeProgress('n', 'j', -1, 'decoding').ratio, 0);
  assert.deepEqual(P.makeError('n', 'j', 'too_long'),
    { type: 'jibi-voice:error', nonce: 'n', jobId: 'j', code: 'too_long' });
  assert.equal(P.makeError('n', 'j', 'nonsense').code, 'transcribe_failed');
  const res = P.makeResult('n', 'j', 'عنوان', {
    source: 'voice',
    rawText: 'سلام , دنیا',
    cleanText: 'سلام، دنیا',
    text: 'ignored: text mirrors cleanText',
    segments: [
      { start: 0, end: 2, text: 'سلام ,', cleanText: 'سلام،' },
      { start: 'x', end: null, text: 'دنیا', cleanText: 'دنیا' },
      { text: '  ', cleanText: '' }
    ]
  });
  assert.deepEqual(res, {
    type: 'jibi-voice:result', nonce: 'n', jobId: 'j', title: 'عنوان',
    source: 'voice',
    rawText: 'سلام , دنیا', cleanText: 'سلام، دنیا', text: 'سلام، دنیا',
    segments: [
      { start: 0, end: 2, text: 'سلام ,', cleanText: 'سلام،' },
      { start: 0, end: 0, text: 'دنیا', cleanText: 'دنیا' }
    ]
  });
  // result-update: same payload, its own type, nonce carried.
  const upd = P.makeResultUpdate('n', 'j', 'عنوان', {
    rawText: 'سلام , دنیا', cleanText: 'سلام دنیا', segments: []
  });
  assert.deepEqual(upd, {
    type: 'jibi-voice:result-update', nonce: 'n', jobId: 'j',
    title: 'عنوان', rawText: 'سلام , دنیا',
    cleanText: 'سلام دنیا', text: 'سلام دنیا', segments: []
  });
  // Plain { segments, text } payload: raw = clean = text, no source.
  const plain = P.makeResult('n', 'j', '', {
    segments: [{ start: 0, end: 1, text: 'سلام' }], text: 'سلام'
  });
  assert.deepEqual(plain, {
    type: 'jibi-voice:result', nonce: 'n', jobId: 'j', title: '',
    rawText: 'سلام', cleanText: 'سلام', text: 'سلام',
    segments: [{ start: 0, end: 1, text: 'سلام', cleanText: 'سلام' }]
  });
  // Unknown source is dropped, never echoed.
  assert.equal('source' in P.makeResult('n', 'j', '', {
    source: 'mic', rawText: '', cleanText: '', segments: []
  }), false);
});

test('transcribe: optional source kept only when file|voice', () => {
  assert.equal(P.validateTranscribe(job({ source: 'voice' }), PARENT, 'n-1', caps).source, 'voice');
  assert.equal(P.validateTranscribe(job({ source: 'file' }), PARENT, 'n-1', caps).source, 'file');
  const bad = P.validateTranscribe(job({ source: 'mic' }), PARENT, 'n-1', caps);
  assert.equal(bad.ok, true); // ignored, not fatal
  assert.equal('source' in bad, false);
  assert.equal('source' in P.validateTranscribe(job(), PARENT, 'n-1', caps), false);
});

test('file job ids carry the file- prefix', () => {
  assert.equal(P.makeFileJobId(1, ''), 'file-1');
  assert.match(P.makeFileJobId(2, 'abc-123'), /^file-2-abc-123$/);
  assert.equal(P.makeFileJobId(3, 'a b/c'), 'file-3-abc');
});

/* ---------------- result building ---------------- */

test('wordsToResult: text, joins, breaks and segment timing', () => {
  const r = P.wordsToResult([
    { text: 'سلام', start: 0, end: 0.5 },
    { text: 'دنیا', start: 0.5, end: 1 },
    { text: '!', start: 1, end: 1.1, join: true },
    { text: '\n\n' },
    { text: 'خداحافظ', start: 2, end: 2.6 }
  ]);
  assert.equal(r.text, 'سلام دنیا!\n\nخداحافظ');
  assert.deepEqual(r.segments, [
    { start: 0, end: 1.1, text: 'سلام دنیا!' },
    { start: 2, end: 2.6, text: 'خداحافظ' }
  ]);
  assert.deepEqual(P.wordsToResult([]), { segments: [], text: '' });
  assert.deepEqual(P.wordsToResult(null), { segments: [], text: '' });
});

/* ---------------- worker: routing + headers ---------------- */

async function importWorkerModule() {
  // src/worker.js is an ES module for Cloudflare; copy to .mjs so
  // Node imports it as one regardless of package type.
  const dir = mkdtempSync(join(tmpdir(), 'jibi-voice-test-'));
  const file = join(dir, 'worker.mjs');
  copyFileSync(join(root, 'src', 'worker.js'), file);
  return import(pathToFileURL(file).href);
}

test('worker: CSP, security headers, cache rules, 404 and 405', async () => {
  const { createHandler, CSP } = await importWorkerModule();
  const assets = {
    '/index.html': { type: 'text/html; charset=utf-8', body: '<html>fa</html>' },
    '/embed.html': { type: 'text/html; charset=utf-8', body: '<html>embed</html>' },
    '/app.js': { type: 'text/javascript; charset=utf-8', body: 'x' }
  };
  const fetch = createHandler(assets);
  const base = 'https://jibi-voice-engine.mahdiasadyan.workers.dev';

  const home = await fetch(new Request(base + '/'));
  assert.equal(home.status, 200);
  assert.equal(await home.text(), '<html>fa</html>');
  assert.equal(home.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(home.headers.get('x-content-type-options'), 'nosniff');
  assert.match(home.headers.get('cache-control'), /max-age=60/);

  const embed = await fetch(new Request(base + '/embed'));
  assert.equal(embed.status, 200);
  assert.equal(await embed.text(), '<html>embed</html>');

  const versioned = await fetch(new Request(base + '/app.js?v=abc123'));
  assert.match(versioned.headers.get('cache-control'), /max-age=31536000, immutable/);
  const plain = await fetch(new Request(base + '/app.js'));
  assert.match(plain.headers.get('cache-control'), /max-age=300/);

  const head = await fetch(new Request(base + '/', { method: 'HEAD' }));
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');

  assert.equal((await fetch(new Request(base + '/nope'))).status, 404);
  assert.equal((await fetch(new Request(base + '/api/transcribe'))).status, 404);
  assert.equal((await fetch(new Request(base + '/', { method: 'POST' }))).status, 405);

  assert.match(CSP, /default-src 'none'/);
  assert.match(CSP, /frame-ancestors 'self' https:\/\/app9237494860\.tgcloud\.ai/);
  assert.match(CSP, /connect-src https:\/\/raw\.githubusercontent\.com https:\/\/huggingface\.co/);
  // HF resolve redirects model files to *.aws.cdn.hf.co (verified live
  // 2026-12-29); without it CSP blocks the download after the wasm.
  assert.match(CSP, /https:\/\/\*\.aws\.cdn\.hf\.co/);
  assert.match(CSP, /worker-src blob:/);
  assert.match(CSP, /'wasm-unsafe-eval'/);
  assert.doesNotMatch(CSP, /unsafe-inline|'unsafe-eval'/);
});

/* ---------------- build ---------------- */

test('build: single-file dist worker serves every public file', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jibi-voice-build-'));
  const out = join(dir, 'worker.js');
  const log = JSON.parse(execFileSync(
    process.execPath, [join(root, 'scripts', 'build.mjs'), '--out', out],
    { encoding: 'utf8' }));
  assert.equal(log.ok, true);
  assert.ok(log.bytes > 10000);
  assert.match(log.assetVersion, /^[0-9a-f]{12}$/);

  const built = readFileSync(out, 'utf8');
  assert.doesNotMatch(built, /__JIBI_ASSETS__|__ASSET_VERSION__/);

  const mjs = join(dir, 'worker.mjs');
  copyFileSync(out, mjs);
  const mod = await import(pathToFileURL(mjs).href);
  const base = 'https://jibi-voice-engine.mahdiasadyan.workers.dev';
  for (const path of ['/', '/embed', '/app.js', '/engine.js', '/protocol.js', '/clean.js', '/style.css']) {
    const res = await mod.default.fetch(new Request(base + path));
    assert.equal(res.status, 200, path);
    assert.ok((await res.text()).length > 100, path);
  }
  const html = await (await mod.default.fetch(new Request(base + '/embed'))).text();
  assert.match(html, /dir="rtl"/);
  assert.match(html, /data-mode="embed"/);
  assert.match(html, new RegExp('app\\.js\\?v=' + log.assetVersion));
});

/* ---------------- static invariants ---------------- */

test('engine: four pinned assets, hashes, total first download', () => {
  const src = readFileSync(join(root, 'public', 'engine.js'), 'utf8');
  const sizes = [...src.matchAll(/size: (\d+)/g)].map((m) => Number(m[1]));
  assert.deepEqual(sizes, [885977, 1936861, 714826, 35815690]);
  assert.equal(sizes.reduce((a, b) => a + b, 0), 39353354);
  const hashes = [...src.matchAll(/sha256: '([0-9a-f]{64})'/g)];
  assert.equal(hashes.length, 4);
  assert.match(src, /39021c5372df3d311c9968583c60331e03ab097b/);
  assert.match(src, /7a22af6ecb5b28aab96afb92be6b528b079a4d7d/);
  assert.doesNotMatch(src, /getUserMedia|initData/);
});

test('app: parent-origin checks, no innerHTML, no token handling', () => {
  const src = readFileSync(join(root, 'public', 'app.js'), 'utf8');
  assert.match(src, /event\.origin !== P\.PARENT_ORIGIN/);
  assert.match(src, /event\.source !== window\.parent/);
  assert.match(src, /postMessage\(message, P\.PARENT_ORIGIN\)/);
  assert.doesNotMatch(src, /\.innerHTML\s*=|localStorage\.|Telegram\.WebApp/);
  // Clean/raw view, segment edit and result-update wiring.
  assert.match(src, /makeResultUpdate/);
  assert.match(src, /applySegmentEdit/);
  assert.match(src, /copyTextFor\(resultState, kind\)/);
});

test('pages: clean/raw toggle, copy buttons, clean.js loaded before app', () => {
  for (const page of ['index.html', 'embed.html']) {
    const html = readFileSync(join(root, 'public', page), 'utf8');
    for (const id of ['view-clean-btn', 'view-raw-btn',
      'copy-clean-btn', 'copy-raw-btn', 'result-segments']) {
      assert.match(html, new RegExp('id="' + id + '"'), page + ' ' + id);
    }
    assert.match(html, /متن تمیز/);
    assert.match(html, /متن خام/);
    assert.ok(html.indexOf('clean.js') < html.indexOf('app.js'), page);
    assert.doesNotMatch(html, /initData/);
  }
  const css = readFileSync(join(root, 'public', 'style.css'), 'utf8');
  assert.match(css, /\.view-toggle button \{[^}]*min-height: 44px/);
  assert.match(css, /\.segment textarea \{[^}]*min-height: 44px/);
  // Embed: the parent page states caps once, so the module hides its
  // own caps note; standalone keeps it.
  assert.match(css, /body\[data-mode="embed"\] #caps-note \{ display: none; \}/);
});

test('engine: stage diagnostics and best-effort IndexedDB cache', () => {
  const src = readFileSync(join(root, 'public', 'engine.js'), 'utf8');
  assert.match(src, /model_network_' \+ asset\.key/);
  assert.match(src, /model_http_' \+ asset\.key/);
  assert.match(src, /model_integrity_' \+ asset\.key \+ '_hash'/);
  assert.match(src, /model_unpack_' \+ key/);
  assert.match(src, /model_wasm_load/);
  // Storage denial resolves to no-cache, never a hard failure.
  assert.match(src, /req\.onerror = function \(\) \{ resolve\(null\); \}/);
  assert.match(src, /if \(!db\) return null;/);
  const app = readFileSync(join(root, 'public', 'app.js'), 'utf8');
  assert.match(app, /modelErrorCategory/);
  assert.match(app, /\(کد: '/);
  assert.equal(P.makeError('n', 'j', 'model_network').code, 'model_network');
  assert.equal(P.makeError('n', 'j', 'model_wasm_load').code, 'model_wasm_load');
});

test('deploy script: connector pattern, only api.cloudflare.com, no secret', () => {
  const src = readFileSync(join(root, 'scripts', 'deploy.py'), 'utf8');
  assert.match(src, /dynamic_credentials/);
  assert.match(src, /custom\.cloudflare/);
  assert.match(src, /HOSTS = \["api\.cloudflare\.com"\]/);
  assert.match(src, /SCRIPT_NAME = "jibi-voice-engine"/);
  assert.doesNotMatch(src, /Bearer [A-Za-z0-9_-]{10,}|api[_-]?token\s*=\s*['"][^'"]+['"]/i);
});

test('tree: no model/wasm binaries, LICENSE is GPL-3.0', () => {
  const walk = (dir) => readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
  const files = walk(root).filter((p) => !p.includes('/dist/') && !p.includes('node_modules'));
  for (const f of files) {
    assert.doesNotMatch(f, /\.(wasm|onnx|tzf|tpar|gz|bin)$/, f);
  }
  const license = readFileSync(join(root, 'LICENSE'), 'utf8');
  assert.match(license, /GNU GENERAL PUBLIC LICENSE/);
  assert.match(license, /Version 3, 29 June 2007/);
});
