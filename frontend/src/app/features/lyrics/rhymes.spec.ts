import { Rhyme, RhymeData, measure, paint, tint, visibleRhymes } from './rhymes';

const TEXT = "Je marche seul sans retour\nJe t'attends toujours";
const BREAK = TEXT.indexOf('\n');
const at = (word: string, from = 0): [number, number] => {
  const s = TEXT.indexOf(word, from);
  return [s, s + word.length];
};
const rhyme = (extra: Partial<Rhyme>): Rhyme => ({
  id: 0, a: at('tour'), b: at('jours'), sa: [5, 5], sb: [10, 10], fa: true, fb: true, t: 'exacte', p: 'finale',
  s: 0.7, n: 1, r: 'suffisante', f: 0, d: 1, ia: 'tuʁ', ib: 'ʒuʁ', x: {}, ...extra,
});
const DATA: RhymeData = {
  id: 'x', config_hash: 'c', seuil_defaut: 0.6, distance_defaut: 4, syllabes: 12,
  vers: [
    { s: 0, e: BREAK, kind: 'lyric', ipa: 'ʒə maʁʃ sœl sɑ̃ ʁtuʁ', review: false },
    { s: BREAK + 1, e: TEXT.length, kind: 'lyric', ipa: 'ʒə ta tɑ̃ tu ʒuʁ', review: false },
  ],
  incertains: [{ s: 3, e: 9, mot: 'marche', ipa: 'maʁʃ', conf: 0.5, source: 'espeak' }],
  familles: [{ cle: 'uʁ', label: '-uʁ', couleur: '#e6194b' }, { cle: 'e', label: '-e', couleur: '#3cb44b' }],
  rimes: [
    rhyme({}),
    rhyme({ id: 1, a: at('seul'), b: at('attends'), t: 'assonance', p: 'interne', fa: false, fb: false, s: 0.5, f: 1, d: 1 }),
    rhyme({ id: 2, d: 30 }),
  ],
};
const ALL = new Set(['exacte', 'assonance', 'consonance', 'multi', 'identite'] as const);

describe('rhymes', () => {
  it('filters by strength, distance, type and family', () => {
    expect(visibleRhymes(DATA, { threshold: 0.6, maxDistance: 4, types: ALL, family: null }).map((r) => r.id)).toEqual([0]);
    expect(visibleRhymes(DATA, { threshold: 0.4, maxDistance: Infinity, types: ALL, family: null }).length).toBe(3);
    expect(visibleRhymes(DATA, { threshold: 0.4, maxDistance: 4, types: new Set(['assonance']), family: null }).map((r) => r.id)).toEqual([1]);
    expect(visibleRhymes(DATA, { threshold: 0.4, maxDistance: 4, types: ALL, family: 1 }).map((r) => r.id)).toEqual([1]);
  });

  it('cuts each line into pieces without losing a character', () => {
    const vis = visibleRhymes(DATA, { threshold: 0.4, maxDistance: 4, types: ALL, family: null });
    const lines = paint(TEXT, DATA, vis, true);
    expect(lines.map((l) => l.segments.map((s) => s.text).join('')).join('\n')).toBe(TEXT);
    const tour = lines[0].segments.find((s) => s.text === 'tour')!;
    expect(tour.rhymes.map((r) => r.id)).toEqual([0]);
    expect(tour.solid).toBe(true);
    expect(lines[0].segments.find((s) => s.text === 'seul')!.solid).toBe(false);
    expect(lines[0].segments.find((s) => s.text === 'marche')!.unsure).toBe(true);
    expect(lines[1].ipa).toBe('ʒə ta tɑ̃ tu ʒuʁ');
  });

  it('measures what is shown', () => {
    const m = measure(DATA, [DATA.rimes[0]]);
    expect(m).toEqual(expect.objectContaining({ count: 1, finals: 1, sufficient: 1, internalShare: 0 }));
    expect(m.density).toBeCloseTo(2 / 12);
  });

  it('makes stronger rhymes more opaque', () => {
    expect(tint('#ff0000', 0.4)).toBe('rgba(255, 0, 0, 0.14)');
    expect(tint('#ff0000', 1)).toBe('rgba(255, 0, 0, 0.76)');
  });
});
