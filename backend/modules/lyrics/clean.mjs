// Pure helpers for lyrics lookup (no I/O, unit-tested in tests/lyrics-clean.test.mjs):
// clean a title / artist before asking LRCLIB, split featurings, compare strings, name archive files.
import { createHash } from 'node:crypto';

/** Lowercase, no accents, letters and digits only (any script), single spaces. */
export function normalize(s) {
  return String(s ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

// Words that only decorate an upload. A bracket made ONLY of these goes ("(Clip officiel)", "[Remastered 2017]",
// "(Remastered, 2019)", "(Original Mix)"); one with any other word stays ("(Acoustic Version)", "(Radio Edit)").
const NOISE = String.raw`official|officiel(?:le)?|music|musical|video|vid[eé]o|clip|audio|lyrics?|paroles?|visuali[sz]er|`
  + String.raw`hd|hq|4k|explicit|clean|remaster(?:ed)?|remasteris[eé]e?|version|original\s+mix|bonus\s+track|mv|m/v|\d{4}`;
const noiseOnly = new RegExp(String.raw`^(?:[\s,.\-/]*(?:${NOISE})\b)+[\s,.\-/]*$`, 'i');
// The same decorations written without brackets at the end of a title ("Song Official Video").
const bareNoiseTail = /\s+(?:official\s+(?:music\s+)?(?:video|audio|clip)|clip\s+officiel|audio\s+officiel|lyrics?\s+video|video\s+lyrics?)\s*$/i;
const FEAT = String.raw`feat\.?|ft\.?|featuring`;
const featInBrackets = new RegExp(String.raw`[(\[]\s*(?:${FEAT}|with|avec)\s+([^)\]]+)[)\]]`, 'gi');
const featTail = new RegExp(String.raw`\s+(?:${FEAT})\s+(.+)$`, 'i');
const nameList = s => String(s).split(/\s*,\s*|\s*&\s*|\s+(?:x|×|and|et)\s+/i).map(n => n.trim()).filter(Boolean);

/**
 * A title ready for the search: no "(Official Video)", "[Audio]", "Remastered", "Lyrics", track number,
 * "Artist - " prefix or "| channel" tail. Featured artists ("(feat. X)", "ft. X") are taken out and returned.
 */
export function cleanTitle(title, artist = '') {
  let t = String(title ?? '').normalize('NFC').trim();
  const featuring = [];
  t = t.replace(featInBrackets, (_, names) => { featuring.push(...nameList(names)); return ''; });
  t = t.replace(featTail, (_, names) => { featuring.push(...nameList(names)); return ''; });
  t = t.split(/\s[|｜]\s/)[0];
  t = t.replace(/[(\[]([^)\]]*)[)\]]/g, (all, inner) => (noiseOnly.test(inner) ? '' : all));
  t = t.replace(bareNoiseTail, '');
  // "Song - Remastered 2011", "Song - Official Video": noise after a dash.
  const parts = t.split(/\s+[-–—]\s+/);
  while (parts.length > 1 && noiseOnly.test(parts.at(-1))) parts.pop();
  t = parts.join(' - ');
  // "Soarito - Arrepios" by Soarito: the artist written again in the title.
  const m = t.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (m && artist && normalize(m[1]) === normalize(artist)) t = m[2];
  t = t.replace(/^\s*(?:track\s*)?\d{1,3}\s*(?:[.)_]|\s-)\s+/i, ''); // "01 - Song", "3. Song"
  t = t.replace(/\s{2,}/g, ' ').replace(/^[\s\-–—:]+|[\s\-–—:]+$/g, '').trim();
  return { title: t || String(title ?? '').trim(), featuring };
}

/**
 * "PLK feat. Niska", "Deniz Bul x Lea Naomi", "Ninho, Niska": the main artist (used for the search) and the others.
 * "&" is kept in the main artist on purpose: it is usually one act ("Simon & Garfunkel", "Ninho & Niska" albums).
 */
export function splitArtists(artist) {
  let a = String(artist ?? '').normalize('NFC').trim().replace(/\s-\sTopic$/i, '');
  const featuring = [];
  a = a.replace(featInBrackets, (_, names) => { featuring.push(...nameList(names)); return ''; });
  a = a.replace(featTail, (_, names) => { featuring.push(...nameList(names)); return ''; }).trim();
  // "A, B" and "A x B" are collaborations. "Tyler, The Creator" is one name: a comma before "The" does not split.
  const names = a.split(/\s*,(?!\s*the\b)\s*|\s+[x×]\s+|\s*;\s*/i).map(s => s.trim()).filter(Boolean);
  return { main: names[0] || a, featuring: [...names.slice(1), ...featuring] };
}

/** Title + artist cleaned for the lookup, with the featurings of both, without duplicates. */
export function cleanSong(title, artist) {
  const artists = splitArtists(artist);
  const cleaned = cleanTitle(title, artists.main);
  const seen = new Set([normalize(artists.main)]);
  const featuring = [];
  for (const name of [...artists.featuring, ...cleaned.featuring]) {
    const key = normalize(name);
    if (key && !seen.has(key)) { seen.add(key); featuring.push(name); }
  }
  return { title: cleaned.title, artist: artists.main, featuring };
}

/**
 * MuseHik's own instrumentals ("Song (Instrumental)", "(Instrumental, best quality)", "(Instrumental + backing
 * vocals)") and official instrumentals: no lyrics to look for, so LRCLIB is not asked.
 */
export const isInstrumentalTitle = title => /[(\[][^)\]]*\binstru(?:mental|mentale)?\b[^)\]]*[)\]]|\s[-–—]\s*instru(?:mental|mentale)?\s*$/i.test(String(title ?? ''));

/** Stable archive id of a song: derived from the cleaned main artist + title, so the same song always maps to it. */
export const songId = (artist, title) =>
  createHash('sha1').update(`${normalize(artist)}|${normalize(title)}`).digest('hex').slice(0, 16);

const RESERVED = /^(?:con|prn|aux|nul|com\d|lpt\d)$/i;
/** A valid Windows / macOS / Linux file or folder name (no \ / : * ? " < > |, no trailing dot, not "CON"...). */
export function safeSegment(name, fallback = '_') {
  let s = String(name ?? '').normalize('NFC').replace(/[\x00-\x1f<>:"/\\|?*]/g, '_')
    .replace(/\s+/g, ' ').trim().slice(0, 80).replace(/[ .]+$/, '').replace(/^\.+/, '');
  if (!s) s = fallback;
  if (RESERVED.test(s.split('.')[0])) s = `${s}_`;
  return s;
}

function levenshtein(a, b) {
  if (a === b) return 0;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

/** 0..1: how alike two names are (best of word overlap and spelling distance, after normalize). */
export function similarity(a, b) {
  const x = normalize(a);
  const y = normalize(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  const wx = x.split(' ');
  const wy = y.split(' ');
  const left = [...wy];
  let common = 0;
  for (const w of wx) {
    const i = left.indexOf(w);
    if (i >= 0) { common++; left.splice(i, 1); }
  }
  const dice = (2 * common) / (wx.length + wy.length);
  const spelling = 1 - levenshtein(x, y) / Math.max(x.length, y.length);
  return Math.max(dice, spelling);
}
