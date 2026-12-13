import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { NavService } from '../../core/nav.service';
import { PageHeader } from '../../shared/page-header';
import { AnalysisState, ArtistStats, ArtistStatsAnswer, LyricsService } from './lyrics.service';

type Key = keyof ArtistStats;
type Metric = { key: Key; label: string; pct: boolean };

/** The numbers compared, in reading order. The long explanation of each comes from the detector (`colonnes`). */
export const METRICS: Metric[] = [
  { key: 'riches', label: 'Rich end rhymes', pct: true },
  { key: 'suffisantes', label: 'Sufficient end rhymes', pct: true },
  { key: 'pauvres', label: 'Poor end rhymes', pct: true },
  { key: 'multis_par_vers', label: 'Multisyllabics per line', pct: false },
  { key: 'longueur_multi', label: 'Multisyllabic length', pct: false },
  { key: 'multis_longues', label: 'Long multisyllabics (4+)', pct: true },
  { key: 'densite', label: 'Density', pct: true },
  { key: 'internes', label: 'Internal rhymes', pct: true },
  { key: 'rimes_par_vers', label: 'Rhymes per line', pct: false },
];

const PICK_KEY = 'musehik.analysis.pair';

/**
 * "Lyrics analysis": how much of the archive the rhyme detector has analysed (and the button to analyse the rest),
 * two artists compared side by side, and every artist in a sortable table.
 */
@Component({
  selector: 'app-lyrics-analysis',
  imports: [PageHeader, DecimalPipe],
  templateUrl: './lyrics-analysis.html',
  styleUrl: './lyrics-analysis.css',
})
export class LyricsAnalysis {
  protected readonly nav = inject(NavService);
  private readonly lyrics = inject(LyricsService);

  protected readonly metrics = METRICS;
  protected readonly state = signal<AnalysisState | null>(null);
  protected readonly stats = signal<ArtistStatsAnswer | null>(null);
  protected readonly error = signal('');
  protected readonly busy = signal(false);
  protected readonly running = computed(() => this.state()?.job?.status === 'running');
  protected readonly toDo = computed(() => {
    const s = this.state();
    return s ? s.textes - s.analyses : 0;
  });

  /** The two artists compared (names). */
  protected readonly a = signal<string>('');
  protected readonly b = signal<string>('');
  /** The table also lists artists with very few texts (their numbers are mostly chance). */
  protected readonly showFew = signal(false);
  protected readonly sortKey = signal<Key>('riches');
  protected readonly sortDown = signal(true);

  /** Every artist, by name, for the two pickers. */
  protected readonly artists = computed(() =>
    [...(this.stats()?.artistes ?? [])].sort((x, y) => x.artiste.localeCompare(y.artiste, 'fr')),
  );
  /** Artists with enough texts for their numbers to mean something: the scale and averages use only them. */
  private readonly solid = computed(() => {
    const s = this.stats();
    return s ? s.artistes.filter((r) => r.textes >= s.textes_min) : [];
  });

  /** One row per number: both artists' values, where they rank, and the scale (the highest solid artist). */
  protected readonly rows = computed(() => {
    const all = this.stats()?.artistes ?? [];
    const A = all.find((r) => r.artiste === this.a());
    const B = all.find((r) => r.artiste === this.b());
    const solid = this.solid();
    return METRICS.map((m) => {
      const values = solid.map((r) => r[m.key] as number);
      const max = Math.max(...values, (A?.[m.key] as number) ?? 0, (B?.[m.key] as number) ?? 0) || 1;
      const mean = values.length ? values.reduce((s, v) => s + v, 0) / values.length : 0;
      const rank = (r?: ArtistStats) => (r ? 1 + values.filter((v) => v > (r[m.key] as number)).length : 0);
      return {
        ...m,
        help: this.stats()?.colonnes[m.key] ?? '',
        a: (A?.[m.key] as number) ?? 0,
        b: (B?.[m.key] as number) ?? 0,
        rankA: rank(A),
        rankB: rank(B),
        of: values.length,
        max,
        mean,
      };
    });
  });
  protected readonly pairA = computed(() => this.stats()?.artistes.find((r) => r.artiste === this.a()) ?? null);
  protected readonly pairB = computed(() => this.stats()?.artistes.find((r) => r.artiste === this.b()) ?? null);

  protected readonly table = computed(() => {
    const s = this.stats();
    if (!s) return [];
    const key = this.sortKey();
    const dir = this.sortDown() ? -1 : 1;
    const list = this.showFew() ? s.artistes : this.solid();
    return [...list].sort((x, y) =>
      key === 'artiste' ? dir * -x.artiste.localeCompare(y.artiste, 'fr') : dir * ((x[key] as number) - (y[key] as number)),
    );
  });

  private timer: ReturnType<typeof setInterval> | undefined;

  constructor() {
    void this.load();
    inject(DestroyRef).onDestroy(() => clearInterval(this.timer));
  }

  private async load(): Promise<void> {
    try {
      const [state, stats] = await Promise.all([this.lyrics.analysisState(), this.lyrics.artistStats()]);
      this.state.set(state);
      this.setStats(stats);
      if (state.job?.status === 'running') this.poll();
    } catch (e) {
      this.error.set((e as Error).message);
    }
  }

  private setStats(stats: ArtistStatsAnswer): void {
    this.stats.set(stats);
    const names = new Set(stats.artistes.map((r) => r.artiste));
    let [a, b] = readPair();
    if (!names.has(a) || !names.has(b) || a === b) {
      // the two artists with the most texts
      [a, b] = [...stats.artistes].sort((x, y) => y.textes - x.textes).map((r) => r.artiste);
    }
    this.a.set(a ?? '');
    this.b.set(b ?? '');
  }

  protected pick(side: 'a' | 'b', event: Event): void {
    (side === 'a' ? this.a : this.b).set((event.target as HTMLSelectElement).value);
    try {
      localStorage.setItem(PICK_KEY, JSON.stringify([this.a(), this.b()]));
    } catch {
      // private window: not remembered
    }
  }

  protected swap(): void {
    const a = this.a();
    this.a.set(this.b());
    this.b.set(a);
  }

  protected async analyseAll(): Promise<void> {
    this.busy.set(true);
    this.error.set('');
    try {
      const job = await this.lyrics.analyseAll();
      this.state.update((s) => (s ? { ...s, job } : s));
      this.poll();
    } catch (e) {
      this.error.set((e as Error).message);
    } finally {
      this.busy.set(false);
    }
  }

  protected async stop(): Promise<void> {
    try {
      await this.lyrics.stopAnalysis();
    } catch (e) {
      this.error.set((e as Error).message);
    }
  }

  /** Follows the run; when it ends, the counts and the numbers are reloaded. */
  private poll(): void {
    clearInterval(this.timer);
    this.timer = setInterval(async () => {
      try {
        const state = await this.lyrics.analysisState();
        this.state.set(state);
        if (state.job?.status !== 'running') {
          clearInterval(this.timer);
          this.setStats(await this.lyrics.artistStats());
        }
      } catch (e) {
        clearInterval(this.timer);
        this.error.set((e as Error).message);
      }
    }, 1500);
  }

  protected sortBy(key: Key): void {
    if (this.sortKey() === key) this.sortDown.update((d) => !d);
    else {
      this.sortKey.set(key);
      this.sortDown.set(key !== 'artiste');
    }
  }

  protected ariaSort(key: Key): 'ascending' | 'descending' | null {
    return this.sortKey() === key ? (this.sortDown() ? 'descending' : 'ascending') : null;
  }

  protected value(v: number, pct: boolean): string {
    return pct ? `${Math.round(v * 100)} %` : v.toFixed(2);
  }

  protected width(v: number, max: number): number {
    return Math.max(0, Math.min(100, (v / max) * 100));
  }
}

function readPair(): [string, string] {
  try {
    const pair = JSON.parse(localStorage.getItem(PICK_KEY) ?? '[]');
    return Array.isArray(pair) && pair.length === 2 ? [String(pair[0]), String(pair[1])] : ['', ''];
  } catch {
    return ['', ''];
  }
}
