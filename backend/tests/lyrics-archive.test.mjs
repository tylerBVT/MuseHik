// "Get lyrics" end to end, against a fake LRCLIB: exact match, search fallback, not found, instrumentals skipped,
// cache / re-fetch, 429 back-off, one request at a time, the JSON archive and its rebuildable SQLite index.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeMp3 } from './mp3-fixture.mjs';

const tmp = mkdtempSync(join(tmpdir(), 'musehik-lyrics-'));
const music = join(tmp, 'music');
const vault = join(tmp, 'textvault');
mkdirSync(music);
process.env.MUSIC_DIR = music;
process.env.LIBRARY_DB = join(tmp, 'library.db');
process.env.MUSEHIK_DATA_DIR = join(tmp, 'data');
process.env.CLOUD_SETTINGS = join(tmp, 'cloud.json');
process.env.MUSEHIK_TEXTVAULT = vault;
process.env.LRCLIB_PAUSE_MS = '30';
process.env.LRCLIB_BACKOFF_MS = '10';

// ---- Fake LRCLIB -------------------------------------------------------------------------------------------
const calls = [];
let inFlight = 0;
let maxInFlight = 0;
let rateLimitNext = 0;
const SYNCED = '[00:01.00] Il fait froid en décembre\n[00:02.00] Je suis seul dans la ville';
const lrclib = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = Object.fromEntries(url.searchParams);
  calls.push({ path: url.pathname, params: p, ua: req.headers['user-agent'] });
  inFlight++;
  maxInFlight = Math.max(maxInFlight, inFlight);
  setTimeout(() => {
    inFlight--;
    const send = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (rateLimitNext > 0) { rateLimitNext--; res.writeHead(429, { 'Retry-After': '0' }); return res.end('{}'); }
    if (url.pathname === '/api/get') {
      if (p.track_name === 'Décembre' && p.artist_name === 'PLK' && p.album_name === 'Enna' && p.duration === '3') {
        return send(200, { id: 101, trackName: 'Décembre', artistName: 'PLK', albumName: 'Enna', duration: 3, instrumental: false,
          plainLyrics: 'Il fait froid en décembre\nJe suis seul dans la ville', syncedLyrics: SYNCED });
      }
      return send(404, { code: 404, name: 'TrackNotFound' });
    }
    if (url.pathname === '/api/search') {
      if (p.track_name === 'Bad Guy') {
        return send(200, [
          { id: 201, trackName: 'Bad Guy', artistName: 'Billie Eilish', duration: 60, plainLyrics: 'wrong length', syncedLyrics: null },
          { id: 202, trackName: 'Bad Guy (Live)', artistName: 'Billie Eilish', duration: 3, plainLyrics: 'live', syncedLyrics: null },
          { id: 203, trackName: 'bad guy', artistName: 'Billie Eilish', albumName: 'WWAFAWDWG', duration: 4,
            plainLyrics: "White shirt now red, my bloody nose\nSleeping, you're on your tippy toes", syncedLyrics: '[00:01.00] White shirt' },
        ]);
      }
      if (p.track_name === 'Interlude') return send(200, [{ id: 301, trackName: 'Interlude', artistName: 'Jul', duration: 3, instrumental: true, plainLyrics: null, syncedLyrics: null }]);
      return send(200, []);
    }
    send(404, {});
  }, 15);
});

let base;
let library;
let server;
before(async () => {
  await new Promise(resolve => lrclib.listen(0, '127.0.0.1', resolve));
  process.env.LRCLIB_URL = `http://127.0.0.1:${lrclib.address().port}/api`;
  const songs = [
    ['PLK - Décembre', { title: 'Décembre (Clip officiel)', artist: 'PLK feat. Niska', album: 'Enna', year: 2019 }],
    ['Billie Eilish - Bad Guy', { title: 'Bad Guy [Official Video]', artist: 'Billie Eilish' }],
    ['Nobody - Unknown', { title: 'Unknown Song', artist: 'Nobody' }],
    ['Jul - Interlude', { title: 'Interlude', artist: 'Jul' }],
    ['PLK - Décembre (Instrumental)', { title: 'Décembre (Instrumental)', artist: 'PLK' }],
  ];
  for (const [name, tags] of songs) writeFileSync(join(music, `${name}.mp3`), makeMp3({ ...tags, seconds: 3 }));
  library = await import('../core/library.mjs');
  await library.scanLibrary();
  ({ server } = await import('../server.mjs'));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}/api/lyrics`;
});
after(() => { server.close(); lrclib.close(); });

const api = async (path, init = {}) => {
  const response = await fetch(`${base}${path}`, {
    ...init, headers: { 'Content-Type': 'application/json' },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  return { status: response.status, body: await response.json().catch(() => null) };
};
const idOf = title => library.listTracks().find(t => t.title === title).id;
async function finish(job) {
  for (let i = 0; i < 400 && job.status === 'running'; i++) {
    await new Promise(r => setTimeout(r, 25));
    job = (await api(`/jobs/${job.id}`)).body;
  }
  return job;
}
const readJson = rel => JSON.parse(readFileSync(join(vault, rel), 'utf8'));

test('"get all missing" looks every song up, one request at a time, and archives the results', async () => {
  const before = await api('/status');
  assert.equal(before.body.missing, 4, 'the instrumental is never looked up');
  const job = await finish((await api('/jobs', { method: 'POST', body: { missing: true } })).body);
  assert.equal(job.status, 'done');
  assert.deepEqual(
    { found: job.found, synced: job.synced, instrumental: job.instrumental, notFound: job.notFound, errors: job.errors },
    { found: 2, synced: 2, instrumental: 1, notFound: 1, errors: 0 },
  );
  assert.equal(maxInFlight, 1, 'never two LRCLIB requests at once');
  assert.ok(calls.every(c => /^MuseHik\//.test(c.ua)), 'User-Agent names the app');
  assert.ok(!calls.some(c => c.params.track_name?.includes('Instrumental')));
  // Exact match: cleaned title, main artist, album and length were sent to /get.
  assert.deepEqual(calls.find(c => c.path === '/api/get' && c.params.track_name === 'Décembre').params,
    { track_name: 'Décembre', artist_name: 'PLK', album_name: 'Enna', duration: '3' });
  // No album: straight to /search.
  assert.ok(!calls.some(c => c.path === '/api/get' && c.params.track_name === 'Bad Guy'));
});

test('the JSON archive has one complete file per song', () => {
  const dec = readJson('raw/songs/PLK/Enna/Décembre.json');
  assert.equal(dec.title, 'Décembre');
  assert.equal(dec.artist, 'PLK');
  assert.deepEqual(dec.featuring, ['Niska']);
  assert.equal(dec.album, 'Enna');
  assert.equal(dec.duration_sec, 3);
  assert.equal(dec.year, 2019);
  assert.equal(dec.original_title, 'Décembre (Clip officiel)');
  assert.equal(dec.original_artist, 'PLK feat. Niska');
  assert.equal(dec.lyrics_synced, SYNCED);
  assert.equal(dec.instrumental, false);
  assert.equal(dec.source, 'lrclib');
  assert.equal(dec.source_id, 101);
  assert.equal(dec.match_method, 'exact');
  assert.equal(dec.language, 'fr');
  assert.equal(dec.schema_version, 1);
  assert.match(dec.id, /^[0-9a-f]{16}$/);
  assert.ok(!Number.isNaN(Date.parse(dec.fetched_at)));

  // No album in the file: LRCLIB's album name is used.
  const bad = readJson('raw/songs/Billie Eilish/WWAFAWDWG/Bad Guy.json');
  assert.equal(bad.source_id, 203, 'the right length, not the live version nor the 60 s one');
  assert.equal(bad.match_method, 'search');
  assert.ok(bad.match_score > 0.8 && bad.match_score <= 1);

  const inter = readJson('raw/songs/Jul/Unknown album/Interlude.json');
  assert.equal(inter.instrumental, true);
  assert.equal(inter.lyrics_plain, null);
  assert.ok(!existsSync(join(vault, 'raw/songs/Nobody')), 'not found: no file, only an index marker');
});

test('status per library song', async () => {
  const { body } = await api('/status');
  assert.equal(body.tracks[idOf('Décembre (Clip officiel)')], 'synced');
  assert.equal(body.tracks[idOf('Interlude')], 'instrumental');
  assert.equal(body.tracks[idOf('Unknown Song')], 'not_found');
  assert.equal(body.tracks[idOf('Décembre (Instrumental)')], 'instrumental', 'shown as instrumental, never looked up');
  assert.equal(body.missing, 0, 'not found is retried only after 30 days');
  const lyrics = await api(`/tracks/${idOf('Bad Guy [Official Video]')}`);
  assert.equal(lyrics.body.source_id, 203);
});

test('songs already archived are not asked again, unless re-fetch', async () => {
  const id = idOf('Décembre (Clip officiel)');
  const before = calls.length;
  let job = await finish((await api('/jobs', { method: 'POST', body: { trackIds: [id] } })).body);
  assert.equal(job.cached, 1);
  assert.equal(calls.length, before, 'cache: no request');
  job = await finish((await api('/jobs', { method: 'POST', body: { trackIds: [id], force: true } })).body);
  assert.equal(job.found, 1);
  assert.equal(calls.length, before + 1);
});

test('429: waits and tries again', async () => {
  rateLimitNext = 2;
  const before = calls.length;
  const job = await finish((await api('/jobs', { method: 'POST', body: { trackIds: [idOf('Bad Guy [Official Video]')], force: true } })).body);
  assert.equal(job.found, 1);
  assert.equal(job.errors, 0);
  assert.equal(calls.length - before, 3, '2 refused + 1 answered');
});

test('full-text search and index rebuild from the JSON files', async () => {
  const hit = await api(`/search?q=${encodeURIComponent('decembre ville')}`);
  assert.equal(hit.body.length, 1);
  assert.equal(hit.body[0].title, 'Décembre');
  // index.db is lost: close it (Windows keeps open files locked), delete it, rebuild it from the JSON files.
  const { closeIndex } = await import('../modules/lyrics/vault.mjs');
  closeIndex();
  rmSync(join(vault, 'index.db'), { force: true });
  const rebuilt = await api('/vault/reindex', { method: 'POST' });
  assert.equal(rebuilt.status, 200);
  assert.equal(rebuilt.body.songs, 3);
  assert.deepEqual(rebuilt.body.errors, []);
  assert.equal(rebuilt.body.vault.found, 2);
  assert.equal(rebuilt.body.vault.instrumental, 1);
  assert.equal((await api(`/search?q=tippy`)).body[0].artist, 'Billie Eilish');
});

test('the archive folder cannot be inside a git repository', async () => {
  const repo = join(tmp, 'repo');
  mkdirSync(join(repo, '.git'), { recursive: true });
  const refused = await api('/vault', { method: 'PUT', body: { dir: join(repo, 'textvault') } });
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /out of git/);
  assert.equal((await api('/vault', { method: 'PUT', body: { dir: 'relative' } })).status, 400);
});
