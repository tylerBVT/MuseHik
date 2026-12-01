// "Add lyrics" > "By artist": Deezer discography -> one entry per song -> the LRCLIB pipeline -> the archive.
// Runs against a fake Deezer and a fake LRCLIB (no network).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'musehik-lyrics-artist-'));
const vault = join(tmp, 'textsDataBase');
mkdirSync(join(tmp, 'music'));
process.env.MUSIC_DIR = join(tmp, 'music');
process.env.LIBRARY_DB = join(tmp, 'library.db');
process.env.MUSEHIK_DATA_DIR = join(tmp, 'data');
process.env.CLOUD_SETTINGS = join(tmp, 'cloud.json');
process.env.MUSEHIK_TEXTVAULT = vault;
process.env.LRCLIB_PAUSE_MS = '5';
process.env.DEEZER_PAUSE_MS = '1';

// ---- Fake Deezer: artist 42 "PLK" with an album (2 pages of releases), a deluxe, a single and a compilation ----
const PLK = { id: 42, name: 'PLK' };
const OTHER = { id: 7, name: 'Someone Else' };
const NISKA = { id: 50, name: 'Niska' };
const t = (title, duration, artist = PLK, title_version = '') => ({ title, duration, artist, title_version });
const releases = {
  1: { id: 1, title: 'Enna', record_type: 'album', release_date: '2019-03-01', tracks: [t('Décembre', 180), t('Pas les mêmes', 200), t('Bené (feat. Niska)', 190)] },
  2: { id: 2, title: 'Enna (Deluxe)', record_type: 'album', release_date: '2019-10-01', tracks: [t('Décembre', 180), t('Nouveau', 170), t('Décembre', 240, PLK, '(Live)')] },
  3: { id: 3, title: 'Décembre', record_type: 'single', release_date: '2018-12-01', tracks: [t('Décembre', 180), t('Décembre (Instrumental)', 180)] },
  5: { id: 5, title: 'Enna (Instrumentale)', record_type: 'album', release_date: '2019-04-01', tracks: [t('Interlude', 90)] },
  4: { id: 4, title: 'Rap FR 2019', record_type: 'compile', release_date: '2019-06-01', tracks: [t('Hit', 150, OTHER), t('Pas les mêmes', 200)] },
};
const deezerCalls = [];
const deezer = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  deezerCalls.push(url.pathname + url.search);
  const send = body => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  if (url.pathname === '/search/artist') {
    return send({ data: [{ id: 42, name: 'PLK', picture_medium: 'http://pic/plk.jpg', nb_album: 4, nb_fan: 1000 }, { id: 43, name: 'PLK Tribute', nb_album: 1, nb_fan: 3 }] });
  }
  // Artist 50 "Niska": one album of 6 songs (the download list test).
  if (url.pathname === '/artist/50') return send({ id: 50, name: 'Niska' });
  if (url.pathname === '/artist/50/albums') return send({ data: [{ id: 50, title: 'Commando', record_type: 'album', release_date: '2017-01-01' }] });
  if (url.pathname === '/album/50/tracks') return send({ data: [1, 2, 3, 4, 5, 6].map(n => t(`Commando ${n}`, 200, NISKA)) });
  // Artists 60 and 61: 4 songs each (removal and Stop).
  const other = url.pathname.match(/^\/artist\/(6[01])(\/albums)?$/);
  if (other) {
    const id = Number(other[1]);
    return send(other[2] ? { data: [{ id, title: `Album ${id}`, record_type: 'album', release_date: '2020-01-01' }] } : { id, name: `Artist ${id}` });
  }
  const otherTracks = url.pathname.match(/^\/album\/(6[01])\/tracks$/);
  if (otherTracks) {
    const id = Number(otherTracks[1]);
    return send({ data: [1, 2, 3, 4].map(n => t(`Song ${id}-${n}`, 200, { id, name: `Artist ${id}` })) });
  }
  if (url.pathname === '/artist/404') return send({ error: { type: 'DataException', message: 'no data', code: 800 } });
  if (url.pathname === '/artist/42') return send({ id: 42, name: 'PLK', picture_medium: 'http://pic/plk.jpg' });
  if (url.pathname === '/artist/42/albums') {
    // Two pages: the second one is reached through `next`.
    const index = Number(url.searchParams.get('index') || 0);
    const list = Object.values(releases).map(({ tracks, ...r }) => r);
    return index === 0 ? send({ data: list.slice(0, 2), next: 'more' }) : send({ data: list.slice(2) });
  }
  const m = url.pathname.match(/^\/album\/(\d+)\/tracks$/);
  if (m) return send({ data: releases[m[1]].tracks });
  send({ error: { type: 'DataException', message: 'no data', code: 800 } });
});

// ---- Fake LRCLIB: knows "Décembre" exactly and "Pas les mêmes" by search -------------------------------------
const lrclibCalls = [];
const lrclib = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = Object.fromEntries(url.searchParams);
  lrclibCalls.push({ path: url.pathname, ...p });
  const send = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  if (url.pathname === '/api/get' && p.track_name === 'Décembre' && p.album_name === 'Enna') {
    return send(200, { id: 1, trackName: 'Décembre', artistName: 'PLK', albumName: 'Enna', duration: 180, plainLyrics: 'Il fait froid en décembre', syncedLyrics: '[00:01.00] Il fait froid en décembre' });
  }
  if (url.pathname === '/api/search' && p.track_name === 'Pas les mêmes') {
    return send(200, [{ id: 2, trackName: 'Pas les mêmes', artistName: 'PLK', duration: 201, plainLyrics: 'On est pas les mêmes', syncedLyrics: null }]);
  }
  if (url.pathname === '/api/search') return send(200, []);
  send(404, { code: 404 });
});

let base;
let server;
before(async () => {
  await new Promise(r => deezer.listen(0, '127.0.0.1', r));
  await new Promise(r => lrclib.listen(0, '127.0.0.1', r));
  process.env.DEEZER_URL = `http://127.0.0.1:${deezer.address().port}`;
  process.env.LRCLIB_URL = `http://127.0.0.1:${lrclib.address().port}/api`;
  ({ server } = await import('../server.mjs'));
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}/api/lyrics`;
});
after(() => { server.close(); deezer.close(); lrclib.close(); });

const api = async (path, init = {}) => {
  const response = await fetch(`${base}${path}`, {
    ...init, headers: { 'Content-Type': 'application/json' },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  return { status: response.status, body: await response.json().catch(() => null) };
};
async function finish(job) {
  for (let i = 0; i < 400 && job.status === 'running'; i++) {
    await new Promise(r => setTimeout(r, 20));
    job = (await api(`/jobs/${job.id}`)).body;
  }
  return job;
}

test('artist search lists Deezer artists', async () => {
  const { status, body } = await api('/artists?q=plk');
  assert.equal(status, 200);
  assert.deepEqual(body[0], { id: 42, name: 'PLK', picture: 'http://pic/plk.jpg', albums: 4, fans: 1000 });
  assert.equal(body.length, 2);
  assert.deepEqual((await api('/artists?q=')).body, []);
});

test('the discography has each song once, variants and instrumentals flagged', async () => {
  const { status, body } = await api('/artists/42/songs');
  assert.equal(status, 200);
  assert.equal(body.artist.name, 'PLK');
  assert.equal(body.artist.albums, 5, 'both pages of releases were read');
  const byTitle = Object.fromEntries(body.songs.map(s => [s.title + (s.variant ? ' [variant]' : ''), s]));
  assert.deepEqual(Object.keys(byTitle).sort(), [
    'Bené (feat. Niska)', 'Décembre', 'Décembre (Instrumental)', 'Décembre (Live) [variant]', 'Interlude', 'Nouveau', 'Pas les mêmes',
  ]);
  const dec = byTitle['Décembre'];
  assert.equal(dec.album, 'Enna', 'albums come before singles and deluxes');
  assert.equal(dec.year, 2019);
  assert.equal(dec.releases, 3, 'album + deluxe + single, kept once');
  assert.equal(byTitle['Décembre (Live) [variant]'].duration, 240, 'the live version is another recording');
  assert.equal(byTitle['Décembre (Instrumental)'].state, 'instrumental');
  assert.equal(byTitle['Interlude'].state, 'instrumental', 'a track of an instrumental release');
  assert.equal(byTitle['Pas les mêmes'].album, 'Enna', 'not the compilation');
  assert.ok(!body.songs.some(s => s.title === 'Hit'), "another artist's track on a compilation is left out");
  assert.ok(body.songs.every(s => s.state === null || s.state === 'instrumental'), 'nothing fetched yet');
  const calls = deezerCalls.length;
  await api('/artists/42/songs');
  assert.equal(deezerCalls.length, calls, 'the discography is cached');
});

test('getting the lyrics of an artist runs the pipeline on songs that are not in the library', async () => {
  const songs = (await api('/artists/42/songs')).body.songs.filter(s => !s.variant && !s.instrumental);
  const job = await finish((await api('/jobs', { method: 'POST', body: { songs } })).body);
  assert.equal(job.status, 'done');
  assert.equal(job.total, 4);
  assert.deepEqual({ found: job.found, synced: job.synced, notFound: job.notFound, errors: job.errors }, { found: 2, synced: 1, notFound: 2, errors: 0 });
  // Exact match used the release's album and length.
  assert.ok(lrclibCalls.some(c => c.path === '/api/get' && c.track_name === 'Décembre' && c.album_name === 'Enna' && c.duration === '180'));
  // "Bené (feat. Niska)" was searched as "Bené" by PLK, the featuring kept.
  assert.ok(lrclibCalls.some(c => c.path === '/api/search' && c.track_name === 'Bené' && c.artist_name === 'PLK'));

  const dec = JSON.parse(readFileSync(join(vault, 'raw/songs/PLK/Enna/Décembre.json'), 'utf8'));
  assert.equal(dec.year, 2019);
  assert.equal(dec.match_method, 'exact');
  assert.equal(dec.original_title, 'Décembre');
  assert.ok(existsSync(join(vault, 'raw/songs/PLK/Enna/Pas les mêmes.json')));

  const after = Object.fromEntries((await api('/artists/42/songs')).body.songs.map(s => [s.title + (s.variant ? '*' : ''), s.state]));
  assert.equal(after['Décembre'], 'synced');
  assert.equal(after['Pas les mêmes'], 'plain');
  assert.equal(after['Nouveau'], 'not_found');
  assert.equal(after['Décembre (Live)*'], null, 'the live version was not asked for');
});

test('songs already archived are not asked again; bad songs are refused', async () => {
  const before = lrclibCalls.length;
  const job = await finish((await api('/jobs', { method: 'POST', body: { songs: [{ title: 'Décembre', artist: 'PLK', album: 'Enna', duration: 180 }] } })).body);
  assert.equal(job.cached, 1);
  assert.equal(lrclibCalls.length, before);
  assert.equal((await api('/jobs', { method: 'POST', body: { songs: [{ title: '', artist: 'PLK' }] } })).status, 400);
});

test('download list: several artists, one added while it runs, each counted on its own', async () => {
  process.env.LRCLIB_PAUSE_MS = '40'; // slow enough to add an artist while the first one runs
  try {
    let list = (await api('/artists/queue', { method: 'POST', body: { id: 50, name: 'Niska' } })).body;
    assert.equal(list.length, 1);
    for (let i = 0; i < 100 && list[0].status !== 'fetching'; i++) {
      await new Promise(r => setTimeout(r, 10));
      list = (await api('/artists/queue')).body;
    }
    assert.equal(list[0].status, 'fetching');
    // While Niska runs: PLK (already done above: nothing new) and an artist Deezer does not know.
    await api('/artists/queue', { method: 'POST', body: { id: 42, name: 'PLK' } });
    list = (await api('/artists/queue', { method: 'POST', body: { id: 404, name: 'Ghost' } })).body;
    assert.deepEqual(list.map(a => a.name), ['Niska', 'PLK', 'Ghost']);
    // Adding an artist already on the list does nothing.
    assert.equal((await api('/artists/queue', { method: 'POST', body: { id: 50, name: 'Niska' } })).body.length, 3);
    for (let i = 0; i < 300 && list.some(a => ['waiting', 'reading', 'fetching'].includes(a.status)); i++) {
      await new Promise(r => setTimeout(r, 20));
      list = (await api('/artists/queue')).body;
    }
    const [niska, plk, ghost] = list;
    assert.deepEqual([niska.status, niska.songs, niska.processed, niska.notFound], ['done', 6, 6, 6]);
    assert.equal(plk.status, 'done');
    assert.equal(plk.songs, 0, 'PLK songs already saved or recently not found: nothing asked again');
    assert.ok(plk.skippedSaved >= 3);
    assert.equal(ghost.status, 'error');
    assert.match(ghost.error, /Deezer/);
    // "Clear finished" empties the list.
    assert.deepEqual((await api('/artists/queue/clear', { method: 'POST' })).body, []);
  } finally {
    process.env.LRCLIB_PAUSE_MS = '5';
  }
});

test('download list: removing an artist drops its waiting songs; Stop stops every artist', async () => {
  process.env.LRCLIB_PAUSE_MS = '40';
  const waitFor = async (id, statuses) => {
    let list;
    for (let i = 0; i < 200; i++) {
      list = (await api('/artists/queue')).body;
      if (statuses.includes(list.find(a => a.id === id)?.status)) return list;
      await new Promise(r => setTimeout(r, 10));
    }
    return list;
  };
  try {
    // 20 songs keep the job busy; artists 60 and 61 queue their songs behind them.
    const filler = Array.from({ length: 20 }, (_, i) => ({ title: `Filler ${i}`, artist: 'Nobody' }));
    const job = (await api('/jobs', { method: 'POST', body: { songs: filler } })).body;
    await api('/artists/queue', { method: 'POST', body: { id: 60, name: 'Artist 60' } });
    await api('/artists/queue', { method: 'POST', body: { id: 61, name: 'Artist 61' } });
    await waitFor(61, ['fetching']);
    assert.equal((await api(`/jobs/${job.id}`)).body.total, 28, '20 + 4 + 4 songs in one job');

    let list = (await api('/artists/queue/60', { method: 'DELETE' })).body;
    assert.deepEqual(list.map(a => a.id), [61]);
    assert.equal((await api(`/jobs/${job.id}`)).body.total, 24, "artist 60's songs left the job");

    const stopped = (await api(`/jobs/${job.id}/cancel`, { method: 'POST' })).body;
    assert.equal(stopped.status, 'cancelled');
    list = (await api('/artists/queue')).body;
    assert.equal(list[0].status, 'stopped');
    assert.ok(!lrclibCalls.some(c => /^Song 60-/.test(c.track_name ?? '')), 'nothing asked for the removed artist');

    // Adding a stopped artist again resumes it.
    process.env.LRCLIB_PAUSE_MS = '5';
    await api('/artists/queue', { method: 'POST', body: { id: 61, name: 'Artist 61' } });
    list = await waitFor(61, ['done']);
    assert.deepEqual([list[0].status, list[0].songs, list[0].processed], ['done', 4, 4]);
  } finally {
    process.env.LRCLIB_PAUSE_MS = '5';
  }
});
