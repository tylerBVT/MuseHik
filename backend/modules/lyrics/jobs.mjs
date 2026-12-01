// "Get lyrics" job: library songs -> LRCLIB -> the lyrics archive. One job at a time, songs one by one (LRCLIB
// gets one request at a time anyway, see lrclib.mjs). Starting more songs while a job runs adds them to it.
// For each song:
//   1. metadata: title, artist, album, length from the library index; missing ones and the year from the file's tags
//   2. clean title + artist ("(Clip officiel)", "feat. X"...); MuseHik's own "(Instrumental)" files are skipped
//   3. already archived -> skipped (cache), unless "re-fetch"
//   4. LRCLIB /get (exact: title, artist, album, length), else /search + pickBest (match.mjs), else "not found"
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { parseFile } from 'music-metadata';
import { getTrack, listTracks } from '../../core/library.mjs';
import { cleanSong, isInstrumentalTitle, songId } from './clean.mjs';
import { detectLanguage } from './language.mjs';
import { getExact, search } from './lrclib.mjs';
import { pickBest, scoreCandidate } from './match.mjs';
import { SCHEMA_VERSION, entries, getEntry, hasResult, saveMiss, saveSong } from './vault.mjs';

/** A song LRCLIB did not know is asked again after this long (LRCLIB keeps growing). */
const RETRY_NOT_FOUND_MS = 30 * 24 * 3600 * 1000;

/** An archive row that needs no new lookup: lyrics or instrumental saved, or "not found" less than 30 days ago. */
export const settled = row => Boolean(row) && (row.status === 'found' || row.status === 'instrumental'
  || (row.status === 'not_found' && Date.now() - Date.parse(row.fetched_at) <= RETRY_NOT_FOUND_MS));
const KEEP_RESULTS = 200;

const jobs = new Map();
let current = null; // the running job
const controllers = new Map(); // job id -> AbortController (Stop)

/** What a library song is, for the lookup: cleaned names + its archive id. Null for instrumentals. */
export function lookupOf(track) {
  if (isInstrumentalTitle(track.title)) return null;
  const clean = cleanSong(track.title, track.artist);
  return { ...clean, id: songId(clean.artist, clean.title) };
}

/**
 * The lyrics state of every library song: { [trackId]: 'synced' | 'plain' | 'instrumental' | 'not_found' | 'error' }
 * (songs never looked up are absent; "(Instrumental)" files are 'instrumental' without any lookup), and `missing`:
 * the ids "Get all missing lyrics" would look up.
 */
export function libraryStatus() {
  const known = entries();
  const tracks = {};
  const missing = [];
  for (const track of listTracks()) {
    const lookup = lookupOf(track);
    if (!lookup) { tracks[track.id] = 'instrumental'; continue; }
    const row = known.get(lookup.id);
    if (row?.status === 'found') tracks[track.id] = row.has_synced ? 'synced' : 'plain';
    else if (row) tracks[track.id] = row.status;
    if (!row || row.status === 'error'
      || (row.status === 'not_found' && Date.now() - Date.parse(row.fetched_at) > RETRY_NOT_FOUND_MS)) missing.push(track.id);
  }
  return { tracks, missing };
}

/** Tags the library index does not keep (year), and those it lacks (album, length) for this file. */
async function fileTags(path) {
  try {
    const { common, format } = await parseFile(path, { duration: true, skipCovers: true });
    return { album: common.album || '', duration: format.duration || 0, year: common.year || null, title: common.title, artist: common.artist };
  } catch {
    return {};
  }
}

/** Title, artist, album, length (s) and year of a library song: the app's values first, then the file's tags. */
export async function songMeta(track) {
  const tags = existsSync(track.path) ? await fileTags(track.path) : {};
  return {
    title: track.title || tags.title || '',
    artist: track.artist || tags.artist || '',
    album: track.album || tags.album || '',
    duration: track.duration > 0 ? track.duration : tags.duration || 0,
    year: tags.year ?? null,
  };
}

/** "[00:12.34] line" -> "line": plain lyrics when LRCLIB only has the synced ones. */
const plainFromSynced = lrc => (lrc
  ? lrc.split(/\r?\n/).map(l => l.replace(/^(?:\[[^\]]*\])+\s?/, '')).join('\n').trim() || null
  : null);

/** The archive record (schema_version 1) for a song and the LRCLIB entry that matched it. */
function recordOf(meta, lookup, entry, method, score) {
  const lyricsPlain = entry.plainLyrics || plainFromSynced(entry.syncedLyrics);
  return {
    id: lookup.id,
    title: lookup.title,
    artist: lookup.artist,
    featuring: lookup.featuring,
    album: meta.album || entry.albumName || '',
    duration_sec: meta.duration ? Math.round(meta.duration) : entry.duration ?? null,
    year: meta.year ?? null,
    original_title: meta.title,
    original_artist: meta.artist,
    lyrics_plain: lyricsPlain,
    lyrics_synced: entry.syncedLyrics || null,
    instrumental: Boolean(entry.instrumental),
    source: 'lrclib',
    source_id: entry.id ?? null,
    match_method: method,
    match_score: score,
    language: detectLanguage(lyricsPlain ?? ''),
    fetched_at: new Date().toISOString(),
    schema_version: SCHEMA_VERSION,
  };
}

/** Looks one library song up and archives the result. Returns { status, method?, score? }. */
export async function fetchOne(track, options = {}) {
  return fetchSong(await songMeta(track), options);
}

/**
 * The pipeline for one song known by its metadata ({ title, artist, album?, duration?, year? }), whether it is in
 * the library or not (a song of an artist's discography): clean, LRCLIB exact then search, archive.
 */
export async function fetchSong(meta, { force = false, signal } = {}) {
  const lookup = lookupOf(meta);
  if (!lookup) return { status: 'skipped', reason: 'instrumental' };
  if (!force && hasResult(lookup.id)) return { status: 'cached' };
  // A text added by hand is never replaced by LRCLIB, even with "Re-fetch".
  if (hasResult(lookup.id) && getEntry(lookup.id)?.source === 'manual') return { status: 'cached', reason: 'manual' };
  const song = { title: lookup.title, artist: lookup.artist, duration: meta.duration };
  const miss = {
    id: lookup.id, title: lookup.title, artist: lookup.artist, featuring: lookup.featuring, album: meta.album,
    duration_sec: meta.duration ? Math.round(meta.duration) : null, year: meta.year,
    original_title: meta.title, original_artist: meta.artist, source: 'lrclib',
  };
  try {
    if (meta.album && meta.duration > 0) {
      const exact = await getExact({ ...song, album: meta.album }, { signal });
      if (exact && (exact.plainLyrics || exact.syncedLyrics || exact.instrumental)) {
        const score = scoreCandidate(song, exact).score;
        await saveSong(recordOf(meta, lookup, exact, 'exact', score));
        const status = exact.instrumental && !exact.plainLyrics ? 'instrumental' : 'found';
        return { status, method: 'exact', score, synced: Boolean(exact.syncedLyrics) };
      }
    }
    const best = pickBest(song, await search(song, { signal }));
    if (!best) {
      saveMiss(miss, 'not_found');
      return { status: 'not_found' };
    }
    await saveSong(recordOf(meta, lookup, best.candidate, 'search', best.score));
    const instrumental = best.candidate.instrumental && !best.candidate.plainLyrics;
    return { status: instrumental ? 'instrumental' : 'found', method: 'search', score: best.score, synced: Boolean(best.candidate.syncedLyrics) };
  } catch (e) {
    if (signal?.aborted) throw e;
    saveMiss(miss, 'error', e.message);
    return { status: 'error', error: e.message };
  }
}

const publicJob = job => ({ ...job, queue: undefined, force: undefined, remaining: job.queue.length });

export const getJob = id => (jobs.has(id) ? publicJob(jobs.get(id)) : null);
export const currentJob = () => (current ? publicJob(current) : null);

const MAX_SONGS = 5000;
const str = (v, max) => String(v ?? '').trim().slice(0, max);

/** A song sent by the page (artist discography): only the fields the pipeline uses, checked. */
function songItem(song) {
  const title = str(song?.title, 300);
  const artist = str(song?.artist, 300);
  if (!title || !artist) throw new Error('Each song needs a title and an artist.');
  const duration = Number(song.duration);
  const year = Number(song.year);
  return {
    title, artist, album: str(song.album, 300),
    duration: Number.isFinite(duration) && duration > 0 ? duration : 0,
    year: Number.isInteger(year) && year > 0 ? year : null,
  };
}

/** Same song twice in a queue = one lookup. */
const itemKey = item => (item.song ? `s${lookupOf(item.song)?.id ?? item.song.title}` : `t${item.trackId}`);

/**
 * Starts (or extends) the lyrics job. `trackIds`: chosen library songs; `songs`: songs given by their metadata
 * (an artist's discography, not necessarily in the library); `missing`: every library song without lyrics yet;
 * `force`: look up again even songs already archived (re-fetch).
 */
export function startJob({ trackIds = [], songs = [], missing = false, force = false, onResult, tag } = {}) {
  const ids = missing ? libraryStatus().missing : [...new Set(trackIds.map(Number).filter(Number.isInteger))];
  const items = [...ids.map(trackId => ({ trackId, force })), ...songs.map(song => ({ song: songItem(song), force }))];
  // onResult(result): called after each of these songs (the artist download list counts its own songs with it).
  // tag: the artist id of the download list, to take its songs out again (dropQueued).
  for (const item of items) {
    if (onResult) item.onResult = onResult;
    if (tag !== undefined) item.artistId = tag;
  }
  if (items.length > MAX_SONGS) throw new Error(`Too many songs at once (${MAX_SONGS} at most).`);
  if (!items.length) throw new Error(missing ? 'Every song already has its lyrics (or was looked up recently).' : 'Choose at least one song.');
  if (current) {
    const queued = new Set(current.queue.map(itemKey));
    let added = 0;
    for (const item of items) {
      const key = itemKey(item);
      if (!queued.has(key)) { queued.add(key); current.queue.push(item); current.total++; added++; }
    }
    return { ...publicJob(current), added };
  }
  const seen = new Set();
  const queue = items.filter(item => !seen.has(itemKey(item)) && seen.add(itemKey(item)));
  const job = {
    id: randomUUID(), status: 'running', total: queue.length, processed: 0,
    found: 0, synced: 0, instrumental: 0, notFound: 0, cached: 0, skipped: 0, errors: 0,
    current: null, results: [], error: null, startedAt: new Date().toISOString(), finishedAt: null,
    queue,
  };
  jobs.set(job.id, job);
  current = job;
  const added = queue.length; // read before run() takes the first song off the queue
  void run(job);
  return { ...publicJob(job), added };
}

/** Takes the songs matching `test(item)` out of the running job (an artist removed from the download list). */
export function dropQueued(test) {
  if (!current) return 0;
  const before = current.queue.length;
  current.queue = current.queue.filter(item => !test(item));
  const dropped = before - current.queue.length;
  current.total -= dropped;
  return dropped;
}

/** Called with the job when it ends (done, stopped, failed). */
export const jobEndListeners = new Set();

export function cancelJob(id) {
  const job = jobs.get(id);
  if (!job) return null;
  if (job.status === 'running') {
    job.status = 'cancelled';
    job.queue.length = 0;
    controllers.get(id)?.abort(new Error('Stopped'));
  }
  return publicJob(job);
}

/** The app is closing. */
export function cancelAll() {
  if (current) cancelJob(current.id);
}

async function run(job) {
  const controller = new AbortController();
  controllers.set(job.id, controller);
  try {
    while (job.queue.length && job.status === 'running') {
      const item = job.queue.shift();
      const { trackId = null, song, force } = item;
      const track = song ? null : getTrack(trackId);
      if (!song && !track) { job.processed++; job.skipped++; continue; }
      const { title, artist } = song ?? track;
      job.current = { trackId, title, artist };
      let result;
      try {
        result = song
          ? await fetchSong(song, { force, signal: controller.signal })
          : await fetchOne(track, { force, signal: controller.signal });
      } catch (e) {
        if (controller.signal.aborted) break;
        result = { status: 'error', error: e.message };
      }
      job.processed++;
      if (result.status === 'found') {
        job.found++;
        if (result.synced) job.synced++;
      } else if (result.status === 'instrumental') job.instrumental++;
      else if (result.status === 'not_found') job.notFound++;
      else if (result.status === 'cached') job.cached++;
      else if (result.status === 'skipped') job.skipped++;
      else job.errors++;
      job.results.unshift({ trackId, title, artist, ...result });
      job.results.length = Math.min(job.results.length, KEEP_RESULTS);
      try { item.onResult?.(result); } catch { /* a listener never stops the job */ }
    }
    if (job.status === 'running') job.status = 'done';
  } catch (e) {
    job.status = 'failed';
    job.error = e.message;
  } finally {
    job.current = null;
    job.finishedAt = new Date().toISOString();
    controllers.delete(job.id);
    if (current === job) current = null;
    for (const listener of jobEndListeners) try { listener(job); } catch { /* ignore */ }
  }
}
