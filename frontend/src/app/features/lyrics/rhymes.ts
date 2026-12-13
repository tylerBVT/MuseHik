// The rhyme detector's answer (GET /api/lyrics/songs/:id/rhymes, from entrepot-rimes) and how to paint it on the text.
// Positions are UTF-16 offsets into lyrics_plain, so they index JavaScript strings directly.

export type RhymeType = 'exacte' | 'assonance' | 'consonance' | 'multi' | 'identite';

export type Rhyme = {
  id: number;
  /** [start, end) of each side in the text. */
  a: [number, number];
  b: [number, number];
  /** Syllable indexes covered by each side (for the density measure). */
  sa: [number, number];
  sb: [number, number];
  /** Side ends its line (solid underline) or sits inside it (dotted). */
  fa: boolean;
  fb: boolean;
  t: RhymeType;
  p: 'finale' | 'interne' | 'mixte';
  /** Strength 0..1. */
  s: number;
  /** Syllables that rhyme. */
  n: number;
  /** Richness: 'aucune' | 'pauvre' | 'suffisante' | 'riche'. */
  r: string;
  /** Index into `familles`. */
  f: number;
  /** Lines apart (0 = same line). */
  d: number;
  ia: string;
  ib: string;
  x: Record<string, number>;
};

export type RhymeData = {
  id: string;
  config_hash: string;
  seuil_defaut: number;
  /** Where the distance slider starts (0 = whole text). */
  distance_defaut: number;
  syllabes: number;
  vers: { s: number; e: number; kind: string; ipa: string; review: boolean }[];
  incertains: { s: number; e: number; mot: string; ipa: string; conf: number; source: string }[];
  familles: { cle: string; label: string; couleur: string }[];
  rimes: Rhyme[];
};

export type RhymeFilter = { threshold: number; maxDistance: number; types: ReadonlySet<RhymeType>; family: number | null };

export type Segment = {
  text: string;
  /** Rhymes covering this piece, strongest first (empty = plain text). */
  rhymes: Rhyme[];
  /** Underline style of the strongest one: solid at the end of a line, dotted inside it. */
  solid: boolean;
  unsure: boolean;
};

export type Line = { segments: Segment[]; ipa: string | null; review: boolean };

export const RHYME_TYPES: { key: RhymeType; label: string }[] = [
  { key: 'exacte', label: 'Exact' },
  { key: 'assonance', label: 'Assonance' },
  { key: 'consonance', label: 'Consonance' },
  { key: 'multi', label: 'Multisyllabic' },
  { key: 'identite', label: 'Same word' },
];

export function visibleRhymes(data: RhymeData, f: RhymeFilter): Rhyme[] {
  return data.rimes.filter(
    (r) => r.s >= f.threshold && r.d <= f.maxDistance && f.types.has(r.t) && (f.family === null || r.f === f.family),
  );
}

/** The text cut into lines and pieces, each piece knowing which rhymes cover it. */
export function paint(text: string, data: RhymeData, visible: Rhyme[], showUnsure: boolean): Line[] {
  const marks = visible.flatMap((r) => [
    { s: r.a[0], e: r.a[1], r, solid: r.fa },
    { s: r.b[0], e: r.b[1], r, solid: r.fb },
  ]);
  const unsure = showUnsure ? data.incertains : [];
  const versAt = new Map(data.vers.filter((v) => v.kind === 'lyric').map((v) => [v.s, v]));
  const lines: Line[] = [];
  let ls = 0;
  for (const raw of text.split('\n')) {
    const le = ls + raw.length;
    const lm = marks.filter((m) => m.s < le && m.e > ls);
    const lu = unsure.filter((u) => u.s < le && u.e > ls);
    const cuts = new Set([ls, le]);
    for (const m of [...lm, ...lu]) {
      cuts.add(Math.max(ls, m.s));
      cuts.add(Math.min(le, m.e));
    }
    const points = [...cuts].sort((x, y) => x - y);
    const segments: Segment[] = [];
    for (let k = 0; k < points.length - 1; k++) {
      const x = points[k];
      const y = points[k + 1];
      if (x === y) continue;
      const cover = lm.filter((m) => m.s <= x && m.e >= y).sort((p, q) => q.r.s - p.r.s);
      segments.push({
        text: text.slice(x, y),
        rhymes: cover.map((m) => m.r),
        solid: cover[0]?.solid ?? false,
        unsure: lu.some((u) => u.s <= x && u.e >= y),
      });
    }
    const v = versAt.get(ls);
    lines.push({ segments, ipa: v ? v.ipa : null, review: v?.review ?? false });
    ls = le + 1;
  }
  return lines;
}

export type Measures = { count: number; density: number; meanLength: number; internalShare: number; finals: number; rich: number; sufficient: number; poor: number };

export function measure(data: RhymeData, visible: Rhyme[]): Measures {
  const covered = new Set<number>();
  for (const r of visible) {
    for (let i = r.sa[0]; i <= r.sa[1]; i++) covered.add(i);
    for (let i = r.sb[0]; i <= r.sb[1]; i++) covered.add(i);
  }
  const finals = visible.filter((r) => r.p === 'finale');
  return {
    count: visible.length,
    density: covered.size / Math.max(1, data.syllabes),
    meanLength: visible.length ? visible.reduce((n, r) => n + r.n, 0) / visible.length : 0,
    internalShare: visible.length ? visible.filter((r) => r.p !== 'finale').length / visible.length : 0,
    finals: finals.length,
    rich: finals.filter((r) => r.r === 'riche').length,
    sufficient: finals.filter((r) => r.r === 'suffisante').length,
    poor: finals.filter((r) => r.r === 'pauvre').length,
  };
}

/** Background for a rhyme: its family's colour, more opaque when the rhyme is stronger. */
export function tint(hex: string, strength: number): string {
  const n = parseInt(hex.slice(1), 16);
  const alpha = 0.14 + 0.62 * Math.max(0, Math.min(1, (strength - 0.4) / 0.6));
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha.toFixed(2)})`;
}
