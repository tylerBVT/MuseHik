// Picks the right LRCLIB search result, or none: a wrong text is worse than no text. Pure (unit-tested).
import { cleanSong, normalize, similarity, splitArtists } from './clean.mjs';

/** Largest length difference (seconds) between our file and an LRCLIB entry for them to be the same recording. */
export const MAX_DURATION_GAP = 3;

// Words that make a different recording (other words, other timing): "Song (Live)" is not "Song".
const VERSION = /\b(?:live|remix|rmx|acoustic|acoustique|unplugged|instrumental|karaoke|cover|sped|slowed|nightcore|demo|edit|extended|reprise|session|version|mix)\b/g;
const versionWords = title => new Set(normalize(title).match(VERSION) ?? []);
const sameVersion = (a, b) => {
  const x = versionWords(a);
  const y = versionWords(b);
  return x.size === y.size && [...x].every(w => y.has(w));
};

/** 0..1: our main artist against every artist named by the candidate ("PLK, Niska", "PLK feat. Niska"). */
function artistScore(main, candidateArtist) {
  const names = [splitArtists(candidateArtist).main, ...splitArtists(candidateArtist).featuring, candidateArtist];
  const best = Math.max(...names.map(n => similarity(main, n)));
  // "Ninho" vs "Ninho & Niska": our artist is one of theirs, word for word.
  const contained = ` ${normalize(candidateArtist)} `.includes(` ${normalize(main)} `) && normalize(main).length >= 2;
  return contained ? Math.max(best, 0.95) : best;
}

/**
 * How well one LRCLIB entry fits our song. `song`: { title, artist (main artist), duration } (cleaned).
 * Returns { score 0..1, ok, title, artist, gap }: `ok` only when title, artist and length all agree.
 */
export function scoreCandidate(song, cand) {
  const theirs = cleanSong(cand.trackName ?? cand.name ?? '', cand.artistName ?? '');
  let title = similarity(song.title, theirs.title);
  if (!sameVersion(song.title, theirs.title)) title = Math.max(0, title - 0.3);
  const artist = artistScore(song.artist, cand.artistName ?? '');
  const known = song.duration > 0 && cand.duration > 0;
  const gap = known ? Math.abs(song.duration - cand.duration) : null;
  const timing = known ? Math.max(0, 1 - gap / (2 * MAX_DURATION_GAP)) : 0.5;
  const score = Math.round((0.55 * title + 0.3 * artist + 0.15 * timing) * 1000) / 1000;
  const ok = known
    ? gap <= MAX_DURATION_GAP && title >= 0.85 && artist >= 0.7
    : title >= 0.95 && artist >= 0.9; // length unknown: the names must agree almost exactly
  return { score, ok, title, artist, gap };
}

const hasText = c => Boolean(c.syncedLyrics || c.plainLyrics);

/** The best safe candidate ({ candidate, score }) or null. Synced lyrics win a tie. */
export function pickBest(song, candidates) {
  let best = null;
  for (const candidate of candidates ?? []) {
    if (!hasText(candidate) && !candidate.instrumental) continue;
    const s = scoreCandidate(song, candidate);
    if (!s.ok) continue;
    const rank = s.score + (candidate.syncedLyrics ? 0.01 : 0);
    if (!best || rank > best.rank) best = { candidate, score: s.score, rank };
  }
  return best && { candidate: best.candidate, score: best.score };
}
