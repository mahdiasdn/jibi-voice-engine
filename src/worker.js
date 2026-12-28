/*
 * jibi-voice-engine — Cloudflare Worker serving the static module.
 * GPL-3.0-or-later. See LICENSE and NOTICE.
 *
 * scripts/build.mjs inlines public/ into ASSETS below and writes a
 * single-file dist/worker.js. The worker only serves those files:
 * no API, no storage, no logging of user data, no upstream fetch.
 * Audio and text never reach this worker; transcription happens in
 * the visitor's browser.
 */

// Replaced by scripts/build.mjs with the inlined public/ files.
const ASSETS = /*__JIBI_ASSETS__*/ {};

const PARENT_ORIGIN = 'https://app9237494860.tgcloud.ai';

// connect-src: the four pinned engine/model files only — GitHub raw
// for the wasm, Hugging Face (and its LFS/Xet CDN hosts, which the
// resolve URL redirects to, currently *.aws.cdn.hf.co) for the
// model files. Every download is
// size- and SHA-256-checked in engine.js before use, so the CDN host
// cannot substitute content. blob: is the recognition worker.
// 'wasm-unsafe-eval' lets the worker compile the TinyASR wasm.
const CSP = [
  "default-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval' blob:",
  "worker-src blob:",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "media-src blob:",
  "connect-src https://raw.githubusercontent.com https://huggingface.co https://*.huggingface.co https://cas-bridge.xethub.hf.co https://*.aws.cdn.hf.co",
  `frame-ancestors 'self' ${PARENT_ORIGIN}`,
  "base-uri 'none'",
  "form-action 'none'",
  "object-src 'none'"
].join('; ');

const SECURITY_HEADERS = {
  'Content-Security-Policy': CSP,
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  // No COOP/CORP: this page is meant to be iframed by the parent
  // origin above and to talk to it with postMessage.
  'Permissions-Policy': 'microphone=(), camera=(), geolocation=()'
};

const ROUTES = {
  '/': '/index.html',
  '/index.html': '/index.html',
  '/embed': '/embed.html',
  '/embed.html': '/embed.html',
  '/app.js': '/app.js',
  '/engine.js': '/engine.js',
  '/protocol.js': '/protocol.js',
  '/clean.js': '/clean.js',
  '/style.css': '/style.css'
};

function cacheControl(pathname, searchParams) {
  if (pathname.endsWith('.html')) {
    // HTML points at versioned assets; keep it short so updates land.
    return 'public, max-age=60, must-revalidate';
  }
  if (searchParams.has('v')) {
    return 'public, max-age=31536000, immutable';
  }
  return 'public, max-age=300, must-revalidate';
}

function createHandler(assets) {
  return async function fetch(request) {
    const url = new URL(request.url);
    const headers = { ...SECURITY_HEADERS };

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method Not Allowed', {
        status: 405,
        headers: { ...headers, 'Content-Type': 'text/plain; charset=utf-8', Allow: 'GET, HEAD' }
      });
    }

    const assetPath = ROUTES[url.pathname];
    const asset = assetPath ? assets[assetPath] : null;
    if (!asset) {
      return new Response('Not Found', {
        status: 404,
        headers: {
          ...headers,
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store'
        }
      });
    }

    headers['Content-Type'] = asset.type;
    headers['Cache-Control'] = cacheControl(assetPath, url.searchParams);
    return new Response(request.method === 'HEAD' ? null : asset.body, {
      status: 200,
      headers
    });
  };
}

const handler = { fetch: createHandler(ASSETS) };

export default handler;
export { createHandler, SECURITY_HEADERS, CSP, PARENT_ORIGIN, ROUTES, cacheControl };
