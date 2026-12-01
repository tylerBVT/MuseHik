// LRCLIB client (https://lrclib.net/api, free, no key). Polite by design:
//   - one request at a time for the whole server (calls are chained, never parallel),
//   - a pause between two calls (LRCLIB_PAUSE_MS, default 1 s),
//   - a User-Agent naming the app,
//   - 429 "too many requests": waits (Retry-After, else 5 s, 10 s, 20 s...) and tries again; same for 5xx and
//     network errors, a few times, before giving up with an error (the song stays "to do", it is not "not found").
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { backendRoot } from '../../core/config.mjs';

const base = () => (process.env.LRCLIB_URL || 'https://lrclib.net/api').replace(/\/$/, '');
const pauseMs = () => Number(process.env.LRCLIB_PAUSE_MS ?? 1000);
const backoffMs = () => Number(process.env.LRCLIB_BACKOFF_MS ?? 5000);
const MAX_RATE_LIMITED = 6;
const MAX_FAILURES = 3;

function appVersion() {
  if (process.env.MUSEHIK_VERSION) return process.env.MUSEHIK_VERSION;
  const pkg = join(backendRoot, '..', 'desktop', 'package.json');
  try { return existsSync(pkg) ? JSON.parse(readFileSync(pkg, 'utf8')).version : 'dev'; } catch { return 'dev'; }
}
export const USER_AGENT = `MuseHik/${appVersion()} (personal music library; lyrics archive)`;

let chain = Promise.resolve();
let lastCallEnd = 0;

/** Resolves after `ms`, or rejects at once when `signal` aborts (Stop button). */
function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason ?? new Error('Stopped'));
    const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
    const onAbort = () => { clearTimeout(timer); reject(signal.reason ?? new Error('Stopped')); };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** Queues `task` behind every call already waiting: LRCLIB never sees two requests from us at once. */
function serial(task) {
  const run = chain.then(task, task);
  chain = run.catch(() => {});
  return run;
}

/** GET <base><path>?<params> → { status, body }, with the pause, retries and back-off described above. */
export function call(path, params, { signal } = {}) {
  return serial(async () => {
    const url = `${base()}${path}?${new URLSearchParams(params)}`;
    let rateLimited = 0;
    let failures = 0;
    for (;;) {
      const wait = lastCallEnd + pauseMs() - Date.now();
      if (wait > 0) await sleep(wait, signal);
      let response;
      try {
        response = await fetch(url, {
          headers: { 'User-Agent': USER_AGENT, 'Lrclib-Client': USER_AGENT, Accept: 'application/json' },
          signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30000)]) : AbortSignal.timeout(30000),
        });
      } catch (e) {
        lastCallEnd = Date.now();
        if (signal?.aborted) throw e;
        if (++failures >= MAX_FAILURES) throw new Error(`LRCLIB cannot be reached (${e.cause?.code || e.message}).`);
        await sleep(backoffMs() * 2 ** (failures - 1), signal);
        continue;
      }
      const text = await response.text();
      lastCallEnd = Date.now();
      if (response.status === 429) {
        if (++rateLimited > MAX_RATE_LIMITED) throw new Error('LRCLIB keeps answering "too many requests"; try again later.');
        const after = Number(response.headers.get('retry-after'));
        await sleep(Number.isFinite(after) && after > 0 ? after * 1000 : backoffMs() * 2 ** (rateLimited - 1), signal);
        continue;
      }
      if (response.status >= 500) {
        if (++failures >= MAX_FAILURES) throw new Error(`LRCLIB error ${response.status}.`);
        await sleep(backoffMs() * 2 ** (failures - 1), signal);
        continue;
      }
      let body = null;
      try { body = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
      return { status: response.status, body };
    }
  });
}

/** Exact match: GET /get (title, artist, album and length must all be known). The entry, or null (404). */
export async function getExact({ title, artist, album, duration }, options) {
  const { status, body } = await call('/get', {
    track_name: title, artist_name: artist, album_name: album, duration: String(Math.round(duration)),
  }, options);
  if (status === 404) return null;
  if (status !== 200 || !body) throw new Error(`LRCLIB /get answered ${status}.`);
  return body;
}

/** GET /search by title + artist: a list of entries (possibly empty). */
export async function search({ title, artist }, options) {
  const { status, body } = await call('/search', { track_name: title, artist_name: artist }, options);
  if (status === 404) return [];
  if (status !== 200 || !Array.isArray(body)) throw new Error(`LRCLIB /search answered ${status}.`);
  return body;
}
