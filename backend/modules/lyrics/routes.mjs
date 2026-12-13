// Lyrics API (LRCLIB -> the lyrics archive, see jobs.mjs and vault.mjs):
//   GET  /api/lyrics/status                          lyrics state of every library song + how many are missing
//   POST /api/lyrics/jobs {trackIds?, songs?, missing?, force?}  start (or extend) the "Get lyrics" job
//                                                    (songs: [{title, artist, album?, duration?, year?}], by artist)
//   GET  /api/lyrics/artists?q=...                   artists matching a name (Deezer)
//   GET  /api/lyrics/artists/:id/songs[?refresh=1]   the artist's songs, one per song, with their lyrics state
//   GET  /api/lyrics/artists/queue                   the artist download list
//   POST /api/lyrics/artists/queue {id, name, picture}  add an artist (also while it runs; again = resume)
//   DELETE /api/lyrics/artists/queue/:id             take an artist off the list (its waiting songs too)
//   POST /api/lyrics/artists/queue/clear             remove the finished artists
//   GET  /api/lyrics/jobs/current                    the running job, or null
//   GET  /api/lyrics/jobs/:id                        progress
//   POST /api/lyrics/jobs/:id/cancel                 stop
//   GET  /api/lyrics/tracks/:id                      the archived JSON of a library song (404 when none)
//   GET  /api/lyrics/search?q=...                    full-text search in the archived lyrics
//   GET  /api/lyrics/songs                           every archived text, sorted by title (the "Lyrics" page)
//   GET  /api/lyrics/songs/:id                       one archived text (JSON)
//   GET  /api/lyrics/songs/:id/rhymes[?ifAnalysed=1] its rhymes, from the rhyme detector (entrepot-rimes, see rhymes.mjs);
//                                                    ifAnalysed: null for a text never analysed (nothing computed)
//   GET  /api/lyrics/rhymes?q=hameur                 lines of every indexed text whose ending rhymes with that sound
//   GET  /api/lyrics/rhymes/find?q=...&n=5           rhyme finder: the best different rhymes for the end of a line
//   GET  /api/lyrics/analysis                        how many texts are analysed + the "Analyse every text" run
//   POST /api/lyrics/analysis/run                    analyse every text not analysed yet (one run at a time)
//   POST /api/lyrics/analysis/stop                   stop it (what is done stays done)
//   GET  /api/lyrics/analysis/stats                  per-artist numbers (rich rhymes, multisyllabics...)
//   POST /api/lyrics/songs {title, artist, lyrics, genre?, album?, year?, featuring?, language?, overwrite?}
//                                                    add a text by hand (stored like an LRCLIB result; 409 if it exists)
//   GET  /api/lyrics/vault                           archive folder + counts
//   PUT  /api/lyrics/vault {dir}                     use another archive folder (never inside a git repository)
//   POST /api/lyrics/vault/pick                      Windows folder window
//   POST /api/lyrics/vault/reindex                   rebuild index.db from the JSON files
import { saveAppSettings } from '../../core/config.mjs';
import { readJson } from '../../core/http.mjs';
import { getTrack } from '../../core/library.mjs';
import { pickFolder } from '../../core/pickFolder.mjs';
import { cancelJob, currentJob, getJob, libraryStatus, lookupOf, startJob } from './jobs.mjs';
import { ManualError, addManual } from './manual.mjs';
import { RhymeError, analysisState, artistStats, detectRhymes, findRhymes, searchRhymes, startIndexing, stopIndexing } from './rhymes.mjs';
import { addArtist, artistQueue, clearFinished, removeArtist, stopArtists } from './artist-queue.mjs';
import { discography, searchArtists } from './discography.mjs';
import { closeIndex, entries, listTexts, readSong, rebuildIndex, searchLyrics, vaultInfo } from './vault.mjs';

/** An archive row as the page's state: 'synced' | 'plain' | 'instrumental' | 'not_found' | 'error' | null. */
const stateOf = row => (!row ? null : row.status === 'found' ? (row.has_synced ? 'synced' : 'plain') : row.status);

/** Handles the request if it belongs to this module; returns true when it did. */
export async function handle(req, { json }) {
  if (!req.url.startsWith('/api/lyrics/')) return false;
  const url = new URL(req.url, 'http://local');
  const path = url.pathname;
  const { method } = req;

  if (method === 'GET' && path === '/api/lyrics/status') {
    const { tracks, missing } = libraryStatus();
    json(200, { tracks, missing: missing.length, job: currentJob() });
    return true;
  }
  if (method === 'POST' && path === '/api/lyrics/jobs') {
    const body = await readJson(req, 100000);
    const trackIds = Array.isArray(body.trackIds) ? body.trackIds : [];
    const songs = Array.isArray(body.songs) ? body.songs : [];
    json(202, startJob({ trackIds, songs, missing: Boolean(body.missing), force: Boolean(body.force) }));
    return true;
  }
  if (method === 'GET' && path === '/api/lyrics/jobs/current') { json(200, currentJob()); return true; }
  const jobMatch = path.match(/^\/api\/lyrics\/jobs\/([\w-]+)(\/cancel)?$/);
  if (jobMatch) {
    // Stop also stops the artists of the download list still waiting.
    if (jobMatch[2] && method === 'POST') stopArtists();
    const job = jobMatch[2] ? (method === 'POST' ? cancelJob(jobMatch[1]) : null) : (method === 'GET' ? getJob(jobMatch[1]) : null);
    if (job) json(200, job);
    else json(404, { error: 'Unknown job' });
    return true;
  }
  const trackMatch = method === 'GET' && path.match(/^\/api\/lyrics\/tracks\/(\d+)$/);
  if (trackMatch) {
    const track = getTrack(Number(trackMatch[1]));
    const lookup = track && lookupOf(track);
    const song = lookup && await readSong(lookup.id);
    if (song) json(200, song);
    else json(404, { error: 'No lyrics archived for this song.' });
    return true;
  }
  if (method === 'GET' && path === '/api/lyrics/search') {
    json(200, searchLyrics(url.searchParams.get('q') ?? '', Number(url.searchParams.get('limit') ?? 50)));
    return true;
  }
  if (path === '/api/lyrics/artists/queue') {
    if (method === 'GET') { json(200, artistQueue()); return true; }
    if (method === 'POST') { json(200, addArtist(await readJson(req))); return true; }
  }
  if (method === 'POST' && path === '/api/lyrics/artists/queue/clear') {
    json(200, clearFinished());
    return true;
  }
  const queuedArtist = method === 'DELETE' && path.match(/^\/api\/lyrics\/artists\/queue\/(\d+)$/);
  if (queuedArtist) {
    json(200, removeArtist(queuedArtist[1]));
    return true;
  }
  if (method === 'GET' && path === '/api/lyrics/artists') {
    json(200, await searchArtists(url.searchParams.get('q')));
    return true;
  }
  const artistMatch = method === 'GET' && path.match(/^\/api\/lyrics\/artists\/(\d+)\/songs$/);
  if (artistMatch) {
    const { artist, songs } = await discography(artistMatch[1], { refresh: url.searchParams.get('refresh') === '1' });
    const known = entries();
    json(200, { artist, songs: songs.map(song => ({ ...song, state: song.instrumental ? 'instrumental' : stateOf(known.get(song.id)) })) });
    return true;
  }
  if (method === 'GET' && path === '/api/lyrics/songs') { json(200, listTexts()); return true; }
  if (method === 'POST' && path === '/api/lyrics/songs') {
    try {
      json(201, await addManual(await readJson(req, 12_000_000))); // bytes: a whole personal journal (saved in parts)
    } catch (e) {
      if (!(e instanceof ManualError)) throw e;
      json(e.status, { error: e.message });
    }
    return true;
  }
  if (method === 'GET' && path === '/api/lyrics/rhymes/find') {
    const q = (url.searchParams.get('q') ?? '').trim();
    if (!q || q.length > 300) { json(400, { error: 'Write a line (300 characters at most).' }); return true; }
    try {
      json(200, await findRhymes(q, Math.min(30, Math.max(1, Number(url.searchParams.get('n')) || 5))));
    } catch (e) {
      if (!(e instanceof RhymeError)) throw e;
      json(e.status, { error: e.message });
    }
    return true;
  }
  if (method === 'GET' && path === '/api/lyrics/rhymes') {
    const q = (url.searchParams.get('q') ?? '').trim();
    if (!q || q.length > 200) { json(400, { error: 'Type a sound, a word or the end of a line (200 characters at most).' }); return true; }
    try {
      json(200, await searchRhymes(q, Math.min(200, Number(url.searchParams.get('limit')) || 80)));
    } catch (e) {
      if (!(e instanceof RhymeError)) throw e;
      json(e.status, { error: e.message });
    }
    return true;
  }
  if (path.startsWith('/api/lyrics/analysis')) {
    try {
      if (method === 'GET' && path === '/api/lyrics/analysis') json(200, await analysisState());
      else if (method === 'POST' && path === '/api/lyrics/analysis/run') json(202, startIndexing());
      else if (method === 'POST' && path === '/api/lyrics/analysis/stop') json(200, stopIndexing());
      else if (method === 'GET' && path === '/api/lyrics/analysis/stats') json(200, await artistStats());
      else return false;
    } catch (e) {
      if (!(e instanceof RhymeError)) throw e;
      json(e.status, { error: e.message });
    }
    return true;
  }
  const rhymeMatch = method === 'GET' && path.match(/^\/api\/lyrics\/songs\/([0-9a-f]{16})\/rhymes$/);
  if (rhymeMatch) {
    try {
      json(200, await detectRhymes(rhymeMatch[1], { onlyIfAnalysed: url.searchParams.get('ifAnalysed') === '1' }));
    } catch (e) {
      if (!(e instanceof RhymeError)) throw e;
      json(e.status, { error: e.message });
    }
    return true;
  }
  const songMatch = method === 'GET' && path.match(/^\/api\/lyrics\/songs\/([0-9a-f]{16})$/);
  if (songMatch) {
    const song = await readSong(songMatch[1]);
    if (song) json(200, song);
    else json(404, { error: 'This text is not in the archive.' });
    return true;
  }
  if (method === 'GET' && path === '/api/lyrics/vault') { json(200, vaultInfo()); return true; }
  if (method === 'PUT' && path === '/api/lyrics/vault') {
    if (currentJob()) { json(409, { error: 'Wait for the lyrics job to finish (or stop it) before changing the folder.' }); return true; }
    const { dir } = await readJson(req, 5000);
    saveAppSettings({ lyricsVault: dir }); // throws (400) for a relative path or a folder inside git
    closeIndex();
    json(200, vaultInfo());
    return true;
  }
  if (method === 'POST' && path === '/api/lyrics/vault/pick') {
    json(200, { path: await pickFolder('Choose the folder for the lyrics archive (outside any git project)') });
    return true;
  }
  if (method === 'POST' && path === '/api/lyrics/vault/reindex') {
    if (currentJob()) { json(409, { error: 'Wait for the lyrics job to finish (or stop it) before rebuilding the index.' }); return true; }
    const result = await rebuildIndex();
    json(200, { ...result, vault: vaultInfo() });
    return true;
  }
  return false;
}
