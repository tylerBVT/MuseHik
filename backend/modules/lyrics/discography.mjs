// "Add lyrics" > "By artist": an artist's whole discography from Deezer's public API (no key, no login; the
// downloader already uses it). Every album, EP and single -> every track the artist leads -> one entry per song:
//   - the same song on several releases (album, deluxe, single, compilation) is kept once, from its first release
//     in this order: albums, then EPs, then singles, then compilations, oldest first;
//   - other recordings of a song (live, remix, acoustic...) are kept but flagged `variant` (not ticked by default);
//   - "(Instrumental)" tracks are flagged `instrumental` (nothing to fetch).
// Deezer allows 50 requests per 5 s: calls go one by one with a short pause. Results are kept in memory for an hour.
import { cleanSong, isInstrumentalTitle, normalize, songId } from './clean.mjs';

const base = () => (process.env.DEEZER_URL || 'https://api.deezer.com').replace(/\/$/, '');
const pauseMs = () => Number(process.env.DEEZER_PAUSE_MS ?? 150);
const MAX_RELEASES = 400;
const CACHE_MS = 3600 * 1000;
const cache = new Map(); // artistId -> { at, artist, songs }

let last = 0;
async function deezer(path, attempt = 0) {
  const wait = last + pauseMs() - Date.now();
  if (wait > 0) await new Promise(r => setTimeout(r, wait));
  last = Date.now();
  let res;
  try {
    res = await fetch(`${base()}${path}`, { signal: AbortSignal.timeout(20000) });
  } catch (e) {
    throw new Error(`Deezer cannot be reached (${e.cause?.code || e.message}).`);
  }
  if (!res.ok) throw new Error(`Deezer answered HTTP ${res.status}.`);
  const body = await res.json();
  if (body.error) {
    // Quota exceeded (code 4): wait a little and try once more.
    if (body.error.code === 4 && attempt < 3) {
      await new Promise(r => setTimeout(r, Number(process.env.DEEZER_BACKOFF_MS ?? 5000)));
      return deezer(path, attempt + 1);
    }
    throw new Error(`Deezer: ${body.error.message || 'not found'}.`);
  }
  return body;
}

/** Every page of a Deezer list (`next` links), up to `max` items. */
async function all(path, max) {
  const items = [];
  let index = 0;
  for (;;) {
    const sep = path.includes('?') ? '&' : '?';
    const page = await deezer(`${path}${sep}limit=100&index=${index}`);
    items.push(...(page.data ?? []));
    if (!page.next || !page.data?.length || items.length >= max) return items.slice(0, max);
    index += page.data.length;
  }
}

/** Artists matching a name, most followed first: [{ id, name, picture, albums, fans }]. */
export async function searchArtists(query) {
  const q = String(query ?? '').trim();
  if (!q) return [];
  const { data = [] } = await deezer(`/search/artist?q=${encodeURIComponent(q)}&limit=12`);
  return data.map(a => ({ id: a.id, name: a.name, picture: a.picture_medium || a.picture || '', albums: a.nb_album ?? 0, fans: a.nb_fan ?? 0 }));
}

const TYPE_ORDER = { album: 0, ep: 1, single: 2, compile: 3 };
// A different recording of the same song (other words or timing): offered, not ticked by default.
const VARIANT = /\b(?:live|remix|rmx|acoustic|acoustique|unplugged|karaoke|a\s?cappella|acapella|edit|mix|version|demo|sped|slowed|nightcore|reprise|session|extended|orchestral|symphonic)\b/i;

/** Pure: Deezer releases + their tracks -> one entry per song (see the top of this file). Exported for tests. */
export function buildSongs(artistId, releases) {
  const ordered = [...releases].sort((a, b) =>
    (TYPE_ORDER[a.record_type] ?? 4) - (TYPE_ORDER[b.record_type] ?? 4)
    || String(a.release_date || '9999').localeCompare(String(b.release_date || '9999')));
  const songs = new Map();
  for (const release of ordered) {
    for (const t of release.tracks ?? []) {
      if (t.artist?.id !== undefined && t.artist.id !== artistId) continue; // compilation track by someone else
      // Deezer usually writes the version in the title ("Song (Live)"); when it only gives it apart, add it.
      const extra = String(t.title_version || '').trim();
      const title = extra && !String(t.title || '').includes(extra) ? `${t.title} ${extra}`.trim() : String(t.title || '');
      if (!title) continue;
      const artist = t.artist?.name || release.artistName || '';
      const clean = cleanSong(title, artist);
      const id = songId(clean.artist, clean.title);
      const known = songs.get(id);
      if (known) { known.releases++; continue; }
      const version = title.replace(/original\s+mix/gi, ''); // "(Original Mix)" is the normal version
      songs.set(id, {
        id,
        title,
        artist,
        album: release.title || '',
        year: Number(String(release.release_date || '').slice(0, 4)) || null,
        duration: t.duration || 0,
        releaseType: release.record_type || 'album',
        releases: 1,
        instrumental: isInstrumentalTitle(title) || isInstrumentalTitle(release.title || ''),
        variant: VARIANT.test(normalize(version)),
      });
    }
  }
  return [...songs.values()];
}

/** The artist and their songs, one entry each (see buildSongs), with the archive id the lyrics pipeline uses. */
export async function discography(artistId, { refresh = false } = {}) {
  const id = Number(artistId);
  if (!Number.isInteger(id) || id <= 0) throw new Error('Unknown artist.');
  const hit = cache.get(id);
  if (hit && !refresh && Date.now() - hit.at < CACHE_MS) return hit;
  const artist = await deezer(`/artist/${id}`);
  const albums = await all(`/artist/${id}/albums`, MAX_RELEASES);
  const releases = [];
  for (const album of albums) {
    const tracks = await all(`/album/${album.id}/tracks`, 500);
    releases.push({ ...album, artistName: artist.name, tracks });
  }
  const result = {
    at: Date.now(),
    artist: { id, name: artist.name, picture: artist.picture_medium || '', albums: albums.length },
    songs: buildSongs(id, releases),
  };
  cache.set(id, result);
  return result;
}
