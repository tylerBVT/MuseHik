// "Add lyrics" (texts typed, pasted or imported by hand) and the "Lyrics" page's list.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'musehik-lyrics-manual-'));
const vault = join(tmp, 'textsDataBase');
mkdirSync(join(tmp, 'music'));
process.env.MUSIC_DIR = join(tmp, 'music');
process.env.LIBRARY_DB = join(tmp, 'library.db');
process.env.MUSEHIK_DATA_DIR = join(tmp, 'data');
process.env.CLOUD_SETTINGS = join(tmp, 'cloud.json');
process.env.MUSEHIK_TEXTVAULT = vault;
const { normalizeLyrics } = await import('../modules/lyrics/manual.mjs');
const { server } = await import('../server.mjs');

let base;
before(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}/api/lyrics`;
});
after(() => server.close());
const api = async (path, init = {}) => {
  const response = await fetch(`${base}${path}`, {
    ...init, headers: { 'Content-Type': 'application/json' },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  return { status: response.status, body: await response.json().catch(() => null) };
};

test('normalizeLyrics: plain text in LRCLIB form', () => {
  const pasted = '12 ContributorsMa chanson Lyrics[Couplet 1 : Moi]\r\nPremière ligne   \r\n\tDeuxième ligne\r\n\r\n\r\n\r\n[Refrain]\r\n(ouais, ouais)\r\nTroisième ligne5Embed';
  assert.deepEqual(normalizeLyrics(pasted), {
    plain: 'Première ligne\nDeuxième ligne\n\n(ouais, ouais)\nTroisième ligne',
    synced: null,
  });
});

test('normalizeLyrics: LRC text kept as synced lyrics, plain derived', () => {
  const lrc = '[ar:Moi]\n[ti:Ma chanson]\n[0:01.5]Première ligne\n[00:04.25] Deuxième ligne\n[00:08]\n[00:09.123] Troisième';
  const { plain, synced } = normalizeLyrics(lrc);
  assert.equal(synced, '[00:01.50] Première ligne\n[00:04.25] Deuxième ligne\n[00:08.00]\n[00:09.12] Troisième');
  assert.equal(plain, 'Première ligne\nDeuxième ligne\n\nTroisième');
});

test('a text added by hand is archived like an LRCLIB result', async () => {
  const added = await api('/songs', {
    method: 'POST',
    body: { title: 'Mon texte (feat. Seyté)', artist: 'Tyler', genre: 'Rap', album: 'Carnet', year: '2026', featuring: 'Poontje', lyrics: 'Je suis là\nDans la ville et tu es pas là\n\nRefrain ici' },
  });
  assert.equal(added.status, 201);
  const json = JSON.parse(readFileSync(join(vault, 'raw/songs/Tyler/Carnet/Mon texte.json'), 'utf8'));
  assert.equal(json.title, 'Mon texte');
  assert.deepEqual(json.featuring, ['Seyté', 'Poontje']);
  assert.equal(json.genre, 'Rap');
  assert.equal(json.year, 2026);
  assert.equal(json.source, 'manual');
  assert.equal(json.match_method, 'manual');
  assert.equal(json.lyrics_plain, 'Je suis là\nDans la ville et tu es pas là\n\nRefrain ici');
  assert.equal(json.lyrics_synced, null);
  assert.equal(json.language, 'fr');
  assert.equal(json.schema_version, 1);

  const list = await api('/songs');
  assert.equal(list.body.length, 1);
  assert.equal(list.body[0].genre, 'Rap');
  assert.equal(list.body[0].source, 'manual');
  assert.equal((await api(`/songs/${json.id}`)).body.lyrics_plain, json.lyrics_plain);
  assert.equal((await api('/search?q=ville')).body[0].id, json.id);
});

test('the same song twice: refused unless replaced', async () => {
  const again = await api('/songs', { method: 'POST', body: { title: 'Mon texte', artist: 'Tyler', lyrics: 'autre' } });
  assert.equal(again.status, 409);
  assert.match(again.body.error, /already in the archive/);
  const replaced = await api('/songs', { method: 'POST', body: { title: 'Mon texte', artist: 'Tyler', lyrics: 'autre', overwrite: true } });
  assert.equal(replaced.status, 201);
  assert.equal((await api('/songs')).body.length, 1, 'one file per song');
});

test('missing title, author or text is refused', async () => {
  assert.equal((await api('/songs', { method: 'POST', body: { artist: 'A', lyrics: 'x' } })).status, 400);
  assert.equal((await api('/songs', { method: 'POST', body: { title: 'T', lyrics: 'x' } })).status, 400);
  assert.equal((await api('/songs', { method: 'POST', body: { title: 'T', artist: 'A', lyrics: ' \n [Refrain] ' } })).status, 400);
});
