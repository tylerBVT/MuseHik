// "Detect rhymes": GET /api/lyrics/songs/:id/rhymes runs the rhyme detector (rhymes/) on an archived text.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const realDetector = process.env.RIMES_DIR || fileURLToPath(new URL('../../rhymes', import.meta.url));
const installed = existsSync(join(realDetector, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python'));

const tmp = mkdtempSync(join(tmpdir(), 'musehik-lyrics-rhymes-'));
mkdirSync(join(tmp, 'music'));
process.env.MUSIC_DIR = join(tmp, 'music');
process.env.LIBRARY_DB = join(tmp, 'library.db');
process.env.MUSEHIK_DATA_DIR = join(tmp, 'data');
process.env.CLOUD_SETTINGS = join(tmp, 'cloud.json');
process.env.MUSEHIK_TEXTVAULT = join(tmp, 'textsDataBase');
process.env.RIMES_BASE = join(tmp, 'rimes-test.db'); // keep test runs out of the real results database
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

test('rhymes: a clear message when the detector is not installed', async () => {
  process.env.RIMES_DIR = join(tmp, 'nowhere');
  try {
    const { status, body } = await api('/songs/0123456789abcdef/rhymes');
    assert.equal(status, 503);
    assert.match(body.error, /not installed/);
  } finally {
    delete process.env.RIMES_DIR;
  }
});

test('rhymes: finds the end rhymes of a text added by hand', { skip: !installed && 'rhyme detector not installed' }, async () => {
  process.env.RIMES_DIR = realDetector;
  try {
    const lyrics = "Je marche seul dans la nuit sans retour\nJe pense à toi, je t'attends toujours\n\nUn café noir, un rêve sur l'oreiller\nLe soleil revient, je suis réveillé";
    const added = await api('/songs', { method: 'POST', body: { title: 'Test rimes', artist: 'Personne', lyrics, language: 'fr' } });
    assert.equal(added.status, 201);
    const { status, body } = await api(`/songs/${added.body.id}/rhymes`);
    assert.equal(status, 200, JSON.stringify(body));
    assert.equal(body.unites, 'utf16');
    const pair = r => [lyrics.slice(...r.a), lyrics.slice(...r.b)].join(' / ');
    const finales = body.rimes.filter(r => r.p === 'finale').map(pair);
    assert.ok(finales.some(p => /tour.*jours/.test(p)), `retour / toujours missing in ${finales.join(', ')}`);
    assert.ok(finales.some(p => /ller.*llé/.test(p)), `oreiller / réveillé missing in ${finales.join(', ')}`);

    const unknown = await api('/songs/0123456789abcdef/rhymes');
    assert.equal(unknown.status, 404);
  } finally {
    delete process.env.RIMES_DIR;
  }
});

test('rhymes: search by sound finds the lines of the analysed texts', { skip: !installed && 'rhyme detector not installed' }, async () => {
  process.env.RIMES_DIR = realDetector;
  try {
    // The previous test analysed "Test rimes", which put its lines in the (test) rhyme index.
    const { status, body } = await api(`/rhymes?q=${encodeURIComponent('le jour')}`);
    assert.equal(status, 200, JSON.stringify(body));
    assert.equal(body.ipa, 'lə ʒuʁ');
    const lines = body.resultats.map(h => h.ligne.slice(h.debut, h.fin));
    assert.ok(lines.some(l => /jours/.test(l)) && lines.some(l => /tour/.test(l)), `retour / toujours missing in ${lines}`);

    const empty = await api('/rhymes?q=');
    assert.equal(empty.status, 400);
    const dash = await api(`/rhymes?q=${encodeURIComponent('-eur')}`); // not read as an option
    assert.equal(dash.status, 200, JSON.stringify(dash.body));
  } finally {
    delete process.env.RIMES_DIR;
  }
});

test('rhymes: opening a text shows its rhymes only once it was analysed', { skip: !installed && 'rhyme detector not installed' }, async () => {
  process.env.RIMES_DIR = realDetector;
  try {
    const lyrics = "Le soleil se lève sur la ville endormie\nJ'écris ces mots pour toi, ma douce amie";
    const added = await api('/songs', { method: 'POST', body: { title: 'Pas encore', artist: 'Quelqu’un', lyrics, language: 'fr' } });
    assert.equal(added.status, 201);
    const before = await api(`/songs/${added.body.id}/rhymes?ifAnalysed=1`);
    assert.equal(before.status, 200);
    assert.equal(before.body, null, 'never analysed: nothing is computed');
    assert.equal((await api(`/songs/${added.body.id}/rhymes`)).status, 200); // "Detect rhymes"
    const after = await api(`/songs/${added.body.id}/rhymes?ifAnalysed=1`);
    assert.ok(after.body?.rimes?.length, 'analysed: the rhymes come at once');
  } finally {
    delete process.env.RIMES_DIR;
  }
});

test('rhymes: "Analyse every text", its state and the artist stats', { skip: !installed && 'rhyme detector not installed' }, async () => {
  process.env.RIMES_DIR = realDetector;
  try {
    await api('/songs', { method: 'POST', body: { title: 'Jamais ouvert', artist: 'Personne', language: 'fr',
      lyrics: "J'ai marché toute la nuit sans voir le jour\nJ'ai cherché la lumière au fond des carrefours" } });
    const state = await api('/analysis');
    assert.equal(state.status, 200, JSON.stringify(state.body));
    assert.ok(state.body.analyses < state.body.textes, 'the new text is not analysed yet');

    const run = await api('/analysis/run', { method: 'POST' });
    assert.equal(run.status, 202);
    assert.equal((await api('/analysis/run', { method: 'POST' })).status, 409, 'one run at a time');
    let job;
    for (let i = 0; i < 300; i++) {
      job = (await api('/analysis')).body.job;
      if (job.status !== 'running') break;
      await new Promise(r => setTimeout(r, 200));
    }
    assert.equal(job.status, 'done', JSON.stringify(job));
    const done = (await api('/analysis')).body;
    assert.equal(done.analyses, done.textes);

    const stats = await api('/analysis/stats');
    assert.equal(stats.status, 200);
    assert.ok(stats.body.artistes.some(a => a.artiste === 'Personne' && a.textes >= 1));
    assert.ok(stats.body.colonnes.riches);
  } finally {
    delete process.env.RIMES_DIR;
  }
});

test('rhymes: the rhyme finder proposes the best different rhymes for a line', { skip: !installed && 'rhyme detector not installed' }, async () => {
  process.env.RIMES_DIR = realDetector;
  try {
    const { status, body } = await api(`/rhymes/find?q=${encodeURIComponent('je reviendrai un jour')}&n=3`);
    assert.equal(status, 200, JSON.stringify(body));
    assert.ok(body.candidats.length >= 1 && body.candidats.length <= 3);
    assert.ok(body.candidats.some(c => /jours|tour|fours/.test(c.rime)), JSON.stringify(body.candidats.map(c => c.rime)));
    assert.ok(body.candidats[0].exemples[0].ligne);
    assert.equal((await api('/rhymes/find?q=')).status, 400);
  } finally {
    delete process.env.RIMES_DIR;
  }
});
