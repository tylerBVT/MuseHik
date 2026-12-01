// Lyrics lookup, pure parts: cleaning titles / artists, matching LRCLIB results, language, file names.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanSong, cleanTitle, isInstrumentalTitle, safeSegment, similarity, songId, splitArtists,
} from '../modules/lyrics/clean.mjs';
import { pickBest, scoreCandidate } from '../modules/lyrics/match.mjs';
import { detectLanguage } from '../modules/lyrics/language.mjs';

test('cleanTitle removes upload decorations', () => {
  const cases = [
    ['Décembre (Clip officiel)', 'Décembre'],
    ['Bad Guy (Official Video)', 'Bad Guy'],
    ['Song [Audio]', 'Song'],
    ['Avalanche (2021 Remaster)', 'Avalanche'],
    ['When Shall I be Free? (Remastered, 2019)', 'When Shall I be Free?'],
    ['Nightflight (Nonstop 2 Kaos) [Remastered 2017]', 'Nightflight (Nonstop 2 Kaos)'],
    ['Free Your Mind - Remastered', 'Free Your Mind'],
    ['Yesterday - Remastered 2009', 'Yesterday'],
    ['Endlied (Original Mix)', 'Endlied'],
    ['Song (Lyrics)', 'Song'],
    ['Song (Paroles)', 'Song'],
    ['Song Official Music Video', 'Song'],
    ['Song | A COLORS SHOW', 'Song'],
    ['01 - Intro', 'Intro'],
    ['3. Hello', 'Hello'],
  ];
  for (const [raw, clean] of cases) assert.equal(cleanTitle(raw).title, clean, raw);
});

test('cleanTitle keeps real versions and numbers that are the title', () => {
  for (const t of ['Misery (Acoustic Version)', 'Up All Night (Radio Edit)', 'Lay Low (SLVR Remix)', '99 Problems', '2222 (Interlude)', '7 rings']) {
    assert.equal(cleanTitle(t).title, t);
  }
});

test('cleanTitle takes featurings out of the title', () => {
  assert.deepEqual(cleanTitle('Le temps passe (feat. Seyté)'), { title: 'Le temps passe', featuring: ['Seyté'] });
  assert.deepEqual(cleanTitle('Song ft. A & B'), { title: 'Song', featuring: ['A', 'B'] });
  assert.deepEqual(cleanTitle('Give Up the Goods (Just Step) (feat. Big Noyd)').title, 'Give Up the Goods (Just Step)');
});

test('cleanTitle drops the artist written again in the title', () => {
  assert.equal(cleanTitle('Soarito - Arrepios (Video Lyric)', 'Soarito').title, 'Arrepios');
  assert.equal(cleanTitle('Other - Arrepios', 'Soarito').title, 'Other - Arrepios');
});

test('splitArtists: main artist for the search, the others as featurings', () => {
  assert.deepEqual(splitArtists('PLK feat. Niska'), { main: 'PLK', featuring: ['Niska'] });
  assert.deepEqual(splitArtists('PLK ft. Niska, Tiakola'), { main: 'PLK', featuring: ['Niska', 'Tiakola'] });
  assert.deepEqual(splitArtists('Deniz Bul x Lea Naomi'), { main: 'Deniz Bul', featuring: ['Lea Naomi'] });
  assert.deepEqual(splitArtists('Ninho, Niska'), { main: 'Ninho', featuring: ['Niska'] });
  assert.deepEqual(splitArtists('Simon & Garfunkel'), { main: 'Simon & Garfunkel', featuring: [] });
  assert.deepEqual(splitArtists('Tyler, The Creator'), { main: 'Tyler, The Creator', featuring: [] });
  assert.deepEqual(splitArtists('Malcolm X'), { main: 'Malcolm X', featuring: [] });
});

test('cleanSong merges featurings from artist and title without duplicates', () => {
  assert.deepEqual(cleanSong('Bené (feat. Niska)', 'PLK feat. Niska'), { title: 'Bené', artist: 'PLK', featuring: ['Niska'] });
});

test('own instrumentals are recognised', () => {
  assert.ok(isInstrumentalTitle('Luna (Instrumental)'));
  assert.ok(isInstrumentalTitle('Song (Instrumental, best quality)'));
  assert.ok(isInstrumentalTitle('Song (Instrumental + backing vocals)'));
  assert.ok(!isInstrumentalTitle('Instrumental Love'));
  assert.ok(isInstrumentalTitle('Nouvelle page (Instrumentale)'), 'French spelling');
  assert.ok(isInstrumentalTitle('Bulletproof (Instru)'));
  assert.ok(isInstrumentalTitle('Bulletproof - Instrumentale'));
  assert.ok(!isInstrumentalTitle('Instrumentale'), 'a song called that is a song');
});

test('songId is stable and ignores case, accents and punctuation', () => {
  assert.equal(songId('PLK', 'Décembre'), songId('plk', 'decembre!'));
  assert.notEqual(songId('PLK', 'Décembre'), songId('PLK', 'Janvier'));
  assert.match(songId('a', 'b'), /^[0-9a-f]{16}$/);
});

test('safeSegment makes valid file names', () => {
  assert.equal(safeSegment('AC/DC'), 'AC_DC');
  assert.equal(safeSegment('What? Why: "now"'), 'What_ Why_ _now_');
  assert.equal(safeSegment('CON'), 'CON_');
  assert.equal(safeSegment('dots...'), 'dots');
  assert.equal(safeSegment('', 'Unknown album'), 'Unknown album');
  assert.ok(safeSegment('x'.repeat(300)).length <= 80);
});

test('similarity', () => {
  assert.equal(similarity('Décembre', 'decembre'), 1);
  assert.ok(similarity('Bad Guy', 'bad guys') > 0.85);
  assert.ok(similarity('Bad Guy', 'Good Girl') < 0.5);
});

const song = { title: 'Décembre', artist: 'PLK', duration: 180 };
const entry = (over = {}) => ({ id: 1, trackName: 'Décembre', artistName: 'PLK', duration: 181, plainLyrics: 'la la', syncedLyrics: null, instrumental: false, ...over });

test('scoreCandidate accepts the same song, refuses wrong length / title / version', () => {
  assert.ok(scoreCandidate(song, entry()).ok);
  assert.ok(scoreCandidate(song, entry({ artistName: 'PLK, Niska' })).ok);
  assert.ok(scoreCandidate(song, entry({ trackName: 'Décembre (feat. Niska)' })).ok);
  assert.ok(!scoreCandidate(song, entry({ duration: 185 })).ok, 'more than 3 s apart');
  assert.ok(!scoreCandidate(song, entry({ trackName: 'Janvier' })).ok);
  assert.ok(!scoreCandidate(song, entry({ artistName: 'Jul' })).ok);
  assert.ok(!scoreCandidate(song, entry({ trackName: 'Décembre (Live)' })).ok);
});

test('pickBest prefers synced lyrics and returns null when nothing is safe', () => {
  const plain = entry({ id: 1 });
  const synced = entry({ id: 2, syncedLyrics: '[00:01.00] la la' });
  assert.equal(pickBest(song, [plain, synced]).candidate.id, 2);
  assert.equal(pickBest(song, [entry({ trackName: 'Autre chose' }), entry({ duration: 200 })]), null);
  assert.equal(pickBest(song, [entry({ plainLyrics: null })]), null, 'no text and not instrumental');
  assert.equal(pickBest(song, []), null);
});

test('detectLanguage', () => {
  assert.equal(detectLanguage("Je suis dans la ville et tu n'es pas là, c'est comme ça quand on est seul"), 'fr');
  assert.equal(detectLanguage("I know you love me and I can't stop thinking about you when the night is cold"), 'en');
  assert.equal(detectLanguage('Yo sé que tú eres para mí y no puedo vivir sin ti cuando la noche'), 'es');
  assert.equal(detectLanguage('[00:01.00] 君の名前を呼んでいるよ ずっとここで待っている'), 'ja');
  assert.equal(detectLanguage('ok'), null);
});
