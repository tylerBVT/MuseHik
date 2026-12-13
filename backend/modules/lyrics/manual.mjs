// "Add lyrics": a text typed, pasted or imported by hand, stored like an LRCLIB result (same JSON, same index):
//   - plain text the way LRCLIB gives it: "\n" line breaks, one empty line between verses, no trailing spaces,
//     no "[Refrain]" / "[Couplet 1]" section titles, no Genius leftovers ("12 Contributors...", "Embed");
//   - a text with [mm:ss.xx] timestamps (LRC) is kept as synced lyrics too, and its plain text derived from it.
import { cleanSong, normalize, songId } from './clean.mjs';
import { detectLanguage } from './language.mjs';
import { config } from '../../core/config.mjs';
import { SCHEMA_VERSION, getEntry, hasResult, saveSong } from './vault.mjs';

/** An error the API answers with its own status (400 bad input, 409 already saved). */
export class ManualError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const TIME = /^\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/;
const LRC_TAG = /^\[(?:ar|ti|al|au|by|re|ve|length|offset|la|#):[^\]]*\]\s*$/i;
const SECTION = /^\s*\[(?!\d)[^\]]*\]\s*$/; // "[Refrain]", "[Couplet 1 : PLK]" (not "(ouais)": ad-libs are lyrics)
const GENIUS_HEAD = /^\d+\s+Contributors?.*Lyrics/i;
const GENIUS_TAIL = /(?:\d*\s*Embed|You might also like)\s*$/i;

const pad = (n, size = 2) => String(n).padStart(size, '0');

/** "[1:2.5]" -> "[01:02.50]": LRCLIB's timestamp format. */
function lrcTime(line) {
  const m = line.match(TIME);
  if (!m) return null;
  const hundredths = m[3] === undefined ? 0 : Math.round(Number(`0.${m[3]}`) * 100);
  return { stamp: `[${pad(m[1])}:${pad(m[2])}.${pad(Math.min(hundredths, 99))}]`, text: line.replace(/^(?:\[[^\]]*\])+/, '').trim() };
}

/** Collapses empty lines (at most one between verses) and trims the whole text. */
const tidy = lines => lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();

/**
 * Any pasted text -> { plain, synced }, in LRCLIB's format. `synced` is null unless most lines carry a timestamp.
 */
export function normalizeLyrics(text) {
  const lines = String(text ?? '').replace(/^﻿/, '').replace(/\r\n?/g, '\n').replace(/\t/g, ' ')
    .split('\n').map(l => l.replace(/[  ]+$/, ''));
  const timed = lines.filter(l => TIME.test(l.trim()));
  const content = lines.filter(l => l.trim() && !LRC_TAG.test(l.trim()));
  if (timed.length >= 3 && timed.length >= content.length * 0.6) {
    const synced = [];
    for (const line of lines) {
      const t = lrcTime(line.trim());
      if (t) synced.push(`${t.stamp} ${t.text}`.trimEnd());
    }
    const plain = tidy(synced.map(l => l.replace(/^\[[^\]]*\]\s?/, '')).map(l => (SECTION.test(l) ? '' : l)));
    return { plain: plain || null, synced: synced.join('\n') };
  }
  const trimmed = lines.map(l => (l.trim() === '' ? '' : l.replace(/^\s+/, '')));
  const first = trimmed.findIndex(Boolean);
  if (first >= 0 && GENIUS_HEAD.test(trimmed[first])) trimmed[first] = trimmed[first].replace(/^.*?Lyrics/i, '').trim();
  const kept = trimmed.filter(l => !LRC_TAG.test(l) && !SECTION.test(l));
  if (kept.length) kept[kept.length - 1] = kept.at(-1).replace(GENIUS_TAIL, '').trimEnd();
  return { plain: tidy(kept) || null, synced: null };
}

const text = (value, max, label) => {
  const s = String(value ?? '').trim();
  if (s.length > max) throw new ManualError(400, `${label} is too long (${max} characters at most).`);
  return s;
};

/** Lines per part when a long journal text is cut (backend/config.json "journalPartLines"). The rhyme detector's time
 * grows much faster than the text: ~1 s for 120 lines, ~10 s for 500, ~5 min for 2,000. */
export function journalPartLines() {
  const n = Number(config.journalPartLines);
  return Number.isInteger(n) && n >= 20 ? n : 120;
}

/** Cuts a text at its empty lines into parts of at most `max` lines; a paragraph longer than that is cut too. */
export function splitParts(plain, max) {
  const paragraphs = plain.split(/\n[ \t]*\n/).map(p => p.split('\n')).filter(p => p.some(l => l.trim()));
  const parts = [];
  let current = [];
  let lines = 0;
  const flush = () => {
    if (current.length) parts.push(current.map(p => p.join('\n')).join('\n\n'));
    current = [];
    lines = 0;
  };
  for (let p of paragraphs) {
    while (p.length > max) {
      flush();
      parts.push(p.slice(0, max).join('\n'));
      p = p.slice(max);
    }
    if (lines + p.length > max) flush();
    current.push(p);
    lines += p.length;
  }
  flush();
  return parts;
}

const JOURNAL_MAX = 5_000_000;

/**
 * Saves a text added by hand. `input`: { title, artist (author), lyrics, genre?, album?, year?, featuring? (array or
 * "A, B"), language?, journal?, overwrite? }. `journal`: a personal text, kept out of every analysis of the archive
 * (its rhymes can still be detected by hand when reading it). A journal text longer than journalPartLines() is saved
 * as several texts, "<title> · 001", "<title> · 002"..., all with the album "<title>" unless one was given.
 * Without `overwrite`, a song already archived is refused (409).
 * Returns the saved record (the first part, with `parts`: how many, and `last_title`).
 */
export async function addManual(input = {}) {
  const title = text(input.title, 200, 'The title');
  const artist = text(input.artist, 200, 'The author');
  if (!title) throw new ManualError(400, 'A text needs a title.');
  if (!artist) throw new ManualError(400, 'A text needs an author.');
  const journal = input.journal === true || input.journal === 'true';
  const raw = String(input.lyrics ?? '');
  if (!journal && raw.length > 100000) {
    throw new ManualError(400, 'The text is too long (100,000 characters at most). A long personal text can go in your personal journal: it is then saved in parts.');
  }
  if (raw.length > JOURNAL_MAX) throw new ManualError(400, 'The text is too long (5 million characters at most).');
  const { plain, synced } = normalizeLyrics(raw);
  if (!plain && !synced) throw new ManualError(400, 'The text is empty.');

  const typed = Array.isArray(input.featuring) ? input.featuring : String(input.featuring ?? '').split(',');
  const clean = cleanSong(title, artist);
  const seen = new Set([normalize(clean.artist)]);
  const featuring = [];
  for (const name of [...clean.featuring, ...typed.map(n => String(n).trim())]) {
    if (name && !seen.has(normalize(name))) { seen.add(normalize(name)); featuring.push(name); }
  }
  const year = Number(input.year);
  const language = text(input.language, 10, 'The language').toLowerCase();
  const album = text(input.album, 200, 'The album');
  const build = (id, partTitle, partPlain, partSynced, partAlbum) => ({
    id,
    title: partTitle,
    artist: clean.artist,
    featuring,
    album: partAlbum,
    duration_sec: null,
    year: Number.isInteger(year) && year > 0 && year < 3000 ? year : null,
    genre: text(input.genre, 60, 'The genre') || null,
    original_title: title,
    original_artist: artist,
    lyrics_plain: partPlain,
    lyrics_synced: partSynced,
    instrumental: false,
    source: 'manual',
    source_id: null,
    match_method: 'manual',
    match_score: null,
    language: language || detectLanguage(partPlain ?? ''),
    fetched_at: new Date().toISOString(),
    schema_version: SCHEMA_VERSION,
    ...(journal ? { journal: true } : {}),
  });

  const max = journalPartLines();
  if (journal && plain && plain.split('\n').length > max) {
    const texts = splitParts(plain, max);
    const width = Math.max(3, String(texts.length).length);
    const names = texts.map((_, i) => `${clean.title} · ${String(i + 1).padStart(width, '0')}`);
    const ids = names.map(n => songId(clean.artist, n));
    if (!input.overwrite && ids.some(hasResult)) {
      throw new ManualError(409, `"${clean.title}" by ${clean.artist} is already in your journal (saved in parts before).`);
    }
    const records = texts.map((t, i) => build(ids[i], names[i], t, null, album || clean.title));
    for (const r of records) await saveSong(r);
    return { ...records[0], parts: records.length, last_title: records.at(-1).title };
  }

  const id = songId(clean.artist, clean.title);
  if (!input.overwrite && hasResult(id)) {
    const old = getEntry(id);
    throw new ManualError(409, `"${old.title}" by ${old.artist} is already in the archive (${old.source === 'manual' ? 'added by hand' : 'from LRCLIB'}).`);
  }
  const record = build(id, clean.title, plain, synced, album);
  await saveSong(record);
  return record;
}
