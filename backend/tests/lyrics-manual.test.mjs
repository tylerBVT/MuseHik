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

test('a text saved in the personal journal is marked so in its file and in the list', async () => {
  const added = await api('/songs', { method: 'POST', body: { title: 'Carnet du soir', artist: 'Tyler', lyrics: 'Rien que pour moi', journal: true } });
  assert.equal(added.status, 201);
  assert.equal(added.body.journal, true);
  const list = (await api('/songs')).body;
  assert.equal(list.find(t => t.title === 'Carnet du soir').journal, true);
  assert.equal(list.find(t => t.title === 'Mon texte').journal, false);
});

test('missing title, author or text is refused', async () => {
  assert.equal((await api('/songs', { method: 'POST', body: { artist: 'A', lyrics: 'x' } })).status, 400);
  assert.equal((await api('/songs', { method: 'POST', body: { title: 'T', lyrics: 'x' } })).status, 400);
  assert.equal((await api('/songs', { method: 'POST', body: { title: 'T', artist: 'A', lyrics: ' \n [Refrain] ' } })).status, 400);
});

test('a long journal text is saved in parts cut at empty lines, accents intact', async () => {
  const { journalPartLines, splitParts } = await import('../modules/lyrics/manual.mjs');
  const max = journalPartLines();
  // 3 x (max/2 + 5) lines in paragraphs of 5: never cut inside a paragraph
  const para = k => Array.from({ length: 5 }, (_, i) => `Été ${k}.${i} — à l'œuvre, déjà`).join('\n');
  const paragraphs = Array.from({ length: Math.ceil((max * 1.6) / 5) }, (_, k) => para(k));
  const parts = splitParts(paragraphs.join('\n\n'), max);
  assert.ok(parts.length >= 2);
  for (const p of parts) assert.ok(p.split('\n').filter(Boolean).length <= max);
  assert.ok(parts.every(p => p.split('\n\n').every(q => q.split('\n').length === 5)), 'no paragraph cut');
  assert.equal(splitParts(Array.from({ length: max * 2 + 3 }, (_, i) => `l${i}`).join('\n'), max).length, 3, 'a huge paragraph is cut too');

  const big = Array.from({ length: 800 }, (_, k) => para(k)).join('\n\n'); // > 100,000 characters, many chunks
  assert.ok(big.length > 100000);
  const refused = await api('/songs', { method: 'POST', body: { title: 'Gros carnet', artist: 'Moi', lyrics: big } });
  assert.equal(refused.status, 400, 'too long for a song');
  assert.match(refused.body.error, /personal journal/);

  const saved = await api('/songs', { method: 'POST', body: { title: 'Gros carnet', artist: 'Moi', lyrics: big, journal: true } });
  assert.equal(saved.status, 201);
  assert.equal(saved.body.parts, Math.ceil(800 / Math.floor(max / 5)));
  assert.equal(saved.body.title, 'Gros carnet · 001');
  const list = (await api('/songs')).body.filter(t => t.album === 'Gros carnet');
  assert.equal(list.length, saved.body.parts);
  assert.ok(list.every(t => t.journal));
  const first = (await api(`/songs/${saved.body.id}`)).body;
  assert.ok(first.lyrics_plain.startsWith("Été 0.0 — à l'œuvre, déjà"));
  assert.ok(!first.lyrics_plain.includes('�'), 'no garbled accent');

  const again = await api('/songs', { method: 'POST', body: { title: 'Gros carnet', artist: 'Moi', lyrics: big, journal: true } });
  assert.equal(again.status, 409);
});
