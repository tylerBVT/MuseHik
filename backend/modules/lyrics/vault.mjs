// The lyrics archive ("textvault"), OUTSIDE the project (Settings > Lyrics archive, default ~/textvault):
//   <vault>/raw/songs/<artist>/<album>/<title>.json   one file per song: the source of truth
//   <vault>/index.db                                  SQLite index: table songs (+ status) and FTS5 table lyrics_fts
// The index can always be rebuilt from the JSON files (rebuildIndex, `npm run lyrics:reindex`). Songs looked up
// without success ("not_found", "error") exist only in the index: they are retry markers, not archive content.
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync } from 'node:fs';
import { readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, posix, relative, sep } from 'node:path';
import { lyricsVault } from '../../core/config.mjs';
import { safeSegment } from './clean.mjs';

export const SCHEMA_VERSION = 1;
const SONGS_DIR = 'raw/songs';
/** Paths in the index use "/" whatever the system, so the vault can move between machines. */
const slashes = p => p.split(sep).join('/');

let open = null; // { dir, db, q }

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS songs (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    artist TEXT NOT NULL DEFAULT '',
    featuring TEXT NOT NULL DEFAULT '[]',
    album TEXT NOT NULL DEFAULT '',
    duration_sec REAL,
    year INTEGER,
    original_title TEXT,
    original_artist TEXT,
    status TEXT NOT NULL,            -- found | instrumental | not_found | error
    has_synced INTEGER NOT NULL DEFAULT 0,
    language TEXT,
    source TEXT,
    source_id INTEGER,
    match_method TEXT,
    match_score REAL,
    json_path TEXT,                  -- relative to the vault; null when there is no JSON (not_found, error)
    fetched_at TEXT NOT NULL,
    error TEXT
  );
  CREATE INDEX IF NOT EXISTS songs_status ON songs(status);
  CREATE INDEX IF NOT EXISTS songs_artist ON songs(artist COLLATE NOCASE);
  CREATE VIRTUAL TABLE IF NOT EXISTS lyrics_fts USING fts5(
    id UNINDEXED, title, artist, lyrics, tokenize = 'unicode61 remove_diacritics 2'
  );
`;

/** The index of the current vault (re-opened when the vault folder changes in Settings). */
function index() {
  const dir = lyricsVault();
  if (open?.dir === dir) return open;
  open?.db.close();
  mkdirSync(join(dir, SONGS_DIR), { recursive: true });
  const db = new DatabaseSync(join(dir, 'index.db'));
  db.exec(SCHEMA);
  // genre: added with manual texts (Add lyrics). Older index files get the column.
  if (!db.prepare('PRAGMA table_info(songs)').all().some(c => c.name === 'genre')) db.exec("ALTER TABLE songs ADD COLUMN genre TEXT");
  // journal: a personal text (Add lyrics > "Save in my personal journal"), left out of every analysis of the archive
  // (rhyme index, sound search, rhyme finder, artist stats). The rhyme detector reads this column.
  if (!db.prepare('PRAGMA table_info(songs)').all().some(c => c.name === 'journal')) db.exec("ALTER TABLE songs ADD COLUMN journal INTEGER NOT NULL DEFAULT 0");
  const q = {
    get: db.prepare('SELECT * FROM songs WHERE id = ?'),
    upsert: db.prepare(`
      INSERT INTO songs (id, title, artist, featuring, album, duration_sec, year, original_title, original_artist, status,
        has_synced, language, source, source_id, match_method, match_score, json_path, fetched_at, error, genre, journal)
      VALUES (@id, @title, @artist, @featuring, @album, @duration_sec, @year, @original_title, @original_artist, @status,
        @has_synced, @language, @source, @source_id, @match_method, @match_score, @json_path, @fetched_at, @error, @genre, @journal)
      ON CONFLICT(id) DO UPDATE SET title=@title, artist=@artist, featuring=@featuring, album=@album,
        duration_sec=@duration_sec, year=@year, original_title=@original_title, original_artist=@original_artist,
        status=@status, has_synced=@has_synced, language=@language, source=@source, source_id=@source_id,
        match_method=@match_method, match_score=@match_score, json_path=@json_path, fetched_at=@fetched_at, error=@error, genre=@genre, journal=@journal`),
    ftsDelete: db.prepare('DELETE FROM lyrics_fts WHERE id = ?'),
    ftsInsert: db.prepare('INSERT INTO lyrics_fts (id, title, artist, lyrics) VALUES (?, ?, ?, ?)'),
    all: db.prepare('SELECT id, status, has_synced, fetched_at, source FROM songs'),
    texts: db.prepare(`SELECT id, title, artist, featuring, album, year, genre, language, has_synced, source, journal
      FROM songs WHERE status = 'found' ORDER BY title COLLATE NOCASE, artist COLLATE NOCASE`),
    counts: db.prepare('SELECT status, COUNT(*) AS n, SUM(has_synced) AS synced FROM songs GROUP BY status'),
    search: db.prepare(`
      SELECT s.id, s.title, s.artist, s.album, s.has_synced, s.json_path,
             snippet(lyrics_fts, 3, '[', ']', ' … ', 12) AS excerpt
      FROM lyrics_fts JOIN songs s ON s.id = lyrics_fts.id
      WHERE lyrics_fts MATCH ? ORDER BY rank LIMIT ?`),
  };
  open = { dir, db, q };
  return open;
}

/** Closes the index (tests, and before the vault folder changes). */
export function closeIndex() {
  open?.db.close();
  open = null;
}

/** Where a song's JSON goes, relative to the vault: raw/songs/<artist>/<album>/<title>.json */
export function relativePathFor(song) {
  return posix.join(SONGS_DIR, safeSegment(song.artist, 'Unknown artist'), safeSegment(song.album, 'Unknown album'),
    `${safeSegment(song.title, 'Untitled')}.json`);
}

/** The index row of an archive id, or undefined. */
export const getEntry = id => index().q.get.get(id);

/** Every index row as a Map id -> { status, has_synced, fetched_at } (one query, for the library's badges). */
export function entries() {
  return new Map(index().q.all.all().map(r => [r.id, r]));
}

async function writeAtomic(path, text) {
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.${process.pid}.tmp`;
  await writeFile(temp, text, 'utf8');
  await rename(temp, path);
}

/** Removes empty album / artist folders left behind when a song's file moved. */
async function pruneEmpty(dir, root) {
  for (let d = dir; d.startsWith(root + sep) && d !== root; d = dirname(d)) {
    if ((await readdir(d).catch(() => ['?'])).length) return;
    await rm(d, { recursive: true, force: true });
  }
}

const rowOf = (record, status, jsonPath, error = null) => ({
  id: record.id, title: record.title, artist: record.artist, featuring: JSON.stringify(record.featuring ?? []),
  album: record.album ?? '', duration_sec: record.duration_sec ?? null, year: record.year ?? null,
  original_title: record.original_title ?? null, original_artist: record.original_artist ?? null, status,
  has_synced: record.lyrics_synced ? 1 : 0, language: record.language ?? null, source: record.source ?? null,
  source_id: record.source_id ?? null, match_method: record.match_method ?? null, match_score: record.match_score ?? null,
  json_path: jsonPath, fetched_at: record.fetched_at ?? new Date().toISOString(), error, genre: record.genre ?? null,
  journal: record.journal ? 1 : 0,
});

function indexRecord({ q }, record, jsonPath) {
  q.upsert.run(rowOf(record, record.instrumental && !record.lyrics_plain ? 'instrumental' : 'found', jsonPath));
  q.ftsDelete.run(record.id);
  if (record.lyrics_plain) q.ftsInsert.run(record.id, record.title, [record.artist, ...(record.featuring ?? [])].join(', '), record.lyrics_plain);
}

/**
 * Writes a found song (the JSON, then the index). Keeps one file per id: when the album or title changed since
 * the last fetch, the old file is removed. Two different songs that would get the same file name are told apart
 * with their id. Returns the JSON path relative to the vault.
 */
export async function saveSong(record) {
  const ix = index();
  const old = ix.q.get.get(record.id);
  let rel = relativePathFor(record);
  const taken = async path => {
    if (!existsSync(join(ix.dir, path))) return false;
    try { return JSON.parse(await readFile(join(ix.dir, path), 'utf8')).id !== record.id; } catch { return false; }
  };
  if (await taken(rel)) rel = rel.replace(/\.json$/, ` (${record.id.slice(0, 8)}).json`);
  await writeAtomic(join(ix.dir, rel), `${JSON.stringify(record, null, 2)}\n`);
  if (old?.json_path && old.json_path !== rel) {
    await rm(join(ix.dir, old.json_path), { force: true });
    await pruneEmpty(dirname(join(ix.dir, old.json_path)), join(ix.dir, SONGS_DIR));
  }
  indexRecord(ix, record, rel);
  return rel;
}

/** Remembers a lookup without lyrics ('not_found' or 'error'); never replaces lyrics already archived. */
export function saveMiss(record, status, error = null) {
  const ix = index();
  const old = ix.q.get.get(record.id);
  if (old && (old.status === 'found' || old.status === 'instrumental') && old.json_path
    && existsSync(join(ix.dir, old.json_path))) return;
  ix.q.upsert.run(rowOf(record, status, null, error));
  ix.q.ftsDelete.run(record.id);
}

/** Every archived text (songs with lyrics), sorted by title: what the "Lyrics" page lists. */
export const listTexts = () => index().q.texts.all()
  .map(r => ({ ...r, featuring: JSON.parse(r.featuring || '[]'), has_synced: Boolean(r.has_synced), journal: Boolean(r.journal) }));

/** The archived JSON of a song, or null. */
export async function readSong(id) {
  const ix = index();
  const row = ix.q.get.get(id);
  if (!row?.json_path) return null;
  try { return JSON.parse(await readFile(join(ix.dir, row.json_path), 'utf8')); } catch { return null; }
}

/** True when the song's lyrics (or "instrumental") are archived and the JSON is still there. */
export function hasResult(id) {
  const ix = index();
  const row = ix.q.get.get(id);
  return Boolean(row && (row.status === 'found' || row.status === 'instrumental') && row.json_path
    && existsSync(join(ix.dir, row.json_path)));
}

async function* jsonFiles(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) yield* jsonFiles(full);
    else if (entry.name.endsWith('.json')) yield full;
  }
}

/**
 * Rebuilds index.db from the JSON files (they are the truth): every table is emptied, then each file is read.
 * Not-found markers are lost on purpose (they are only retry hints). Returns { songs, synced, errors: [{file, error}] }.
 */
export async function rebuildIndex() {
  const ix = index();
  const records = [];
  const errors = [];
  for await (const file of jsonFiles(join(ix.dir, SONGS_DIR))) {
    try {
      const record = JSON.parse(await readFile(file, 'utf8'));
      if (!record.id || !record.title) throw new Error('no id or title');
      if (record.schema_version !== SCHEMA_VERSION) throw new Error(`unknown schema_version ${record.schema_version}`);
      records.push([record, slashes(relative(ix.dir, file))]);
    } catch (e) {
      errors.push({ file: slashes(relative(ix.dir, file)), error: e.message });
    }
  }
  ix.db.exec('BEGIN');
  try {
    ix.db.exec('DELETE FROM songs; DELETE FROM lyrics_fts;');
    for (const [record, rel] of records) indexRecord(ix, record, rel);
    ix.db.exec('COMMIT');
  } catch (e) {
    ix.db.exec('ROLLBACK');
    throw e;
  }
  return { songs: records.length, synced: records.filter(([r]) => r.lyrics_synced).length, errors };
}

/** Full-text search in the archived lyrics (accents ignored). Each word must appear; "quoted phrases" work. */
export function searchLyrics(text, limit = 50) {
  const terms = String(text ?? '').match(/"[^"]+"|[^\s"]+/g) ?? [];
  const query = terms.map(t => `"${t.replace(/"/g, '').replace(/"/g, '""')}"`).filter(t => t !== '""').join(' ');
  if (!query) return [];
  return index().q.search.all(query, Math.min(Math.max(1, limit), 200))
    .map(r => ({ ...r, has_synced: Boolean(r.has_synced) }));
}

/** Folder + how many songs are in each state. */
export function vaultInfo() {
  const ix = index();
  const by = Object.fromEntries(ix.q.counts.all().map(r => [r.status, { n: r.n, synced: r.synced ?? 0 }]));
  return {
    dir: ix.dir,
    found: by.found?.n ?? 0,
    synced: by.found?.synced ?? 0,
    instrumental: by.instrumental?.n ?? 0,
    notFound: by.not_found?.n ?? 0,
    errors: by.error?.n ?? 0,
  };
}
