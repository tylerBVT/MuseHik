import { Component, computed, input, linkedSignal, signal } from '@angular/core';
import { DecimalPipe, PercentPipe } from '@angular/common';
import { Line, RHYME_TYPES, Rhyme, RhymeData, RhymeType, measure, paint, tint, visibleRhymes } from './rhymes';

/**
 * A text with its rhymes highlighted: colour = sound family, intensity = strength, solid underline = end of line,
 * dotted = inside the line. Sliders for the strength threshold and the distance between the two sides; hover a
 * highlight to light up its partner and see the detail.
 */
type Tip = { rhymes: Rhyme[]; left: number; top: number; above: boolean };
const TIP_WIDTH = 320;
/** Space the bubble needs below the highlight; with less, it opens above. */
const TIP_ROOM = 190;

@Component({
  selector: 'app-rhyme-view',
  imports: [DecimalPipe, PercentPipe],
  templateUrl: './rhyme-view.html',
  styleUrl: './rhyme-view.css',
  // The bubble is drawn where the highlight was: scrolling would leave it behind, so it closes.
  host: { '(window:scroll)': 'tip.set(null)', '(window:resize)': 'tip.set(null)' },
})
export class RhymeView {
  readonly text = input.required<string>();
  readonly data = input.required<RhymeData>();

  protected readonly types = RHYME_TYPES;
  protected readonly maxDistance = computed(() => this.data().rimes.reduce((m, r) => Math.max(m, r.d), 1));
  // Each new text starts from the detector's default view (its config.toml [affichage]).
  protected readonly threshold = linkedSignal(() => this.data().seuil_defaut);
  /** Lines apart; above maxDistance() means "whole text". */
  protected readonly distance = linkedSignal(() => this.data().distance_defaut || this.maxDistance() + 1);
  protected readonly family = linkedSignal<RhymeData, number | null>({ source: this.data, computation: () => null });
  /** The bubble next to the hovered highlight: its rhymes and where to draw it (viewport pixels). */
  protected readonly tip = linkedSignal<RhymeData, Tip | null>({ source: this.data, computation: () => null });
  protected readonly enabled = signal<ReadonlySet<RhymeType>>(new Set(RHYME_TYPES.map((t) => t.key)));
  protected readonly phonetics = signal(false);

  private readonly filter = computed(() => ({
    threshold: this.threshold(),
    maxDistance: this.distance() > this.maxDistance() ? Infinity : this.distance(),
    types: this.enabled(),
    family: this.family(),
  }));
  protected readonly visible = computed(() => visibleRhymes(this.data(), this.filter()));
  protected readonly lines = computed<Line[]>(() => paint(this.text(), this.data(), this.visible(), this.phonetics()));
  protected readonly measures = computed(() => measure(this.data(), this.visible()));
  protected readonly legend = computed(() => {
    const count = new Map<number, number>();
    for (const r of this.visible()) count.set(r.f, (count.get(r.f) ?? 0) + 1);
    return [...count.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 24)
      .map(([f, n]) => ({ index: f, n, ...this.data().familles[f] }));
  });
  /** The rhyme whose two sides are lit (the strongest under the pointer). */
  protected readonly lit = computed(() => this.tip()?.rhymes[0]?.id ?? null);

  /** Opens the bubble under the hovered highlight (above it when there is no room below). */
  protected showTip(rhymes: Rhyme[], event: MouseEvent): void {
    if (!rhymes.length) return;
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const left = Math.max(8, Math.min(box.left, window.innerWidth - TIP_WIDTH - 8));
    const above = box.bottom + TIP_ROOM > window.innerHeight;
    this.tip.set({ rhymes: rhymes.slice(0, 3), left, top: above ? box.top - 6 : box.bottom + 6, above });
  }

  protected background(rhymes: Rhyme[]): string | null {
    const best = rhymes[0];
    return best ? tint(this.data().familles[best.f].couleur, best.s) : null;
  }

  protected underline(rhymes: Rhyme[], solid: boolean): string | null {
    const best = rhymes[0];
    return best ? `3px ${solid ? 'solid' : 'dotted'} ${this.data().familles[best.f].couleur}` : null;
  }

  protected isLit(rhymes: Rhyme[]): boolean {
    const id = this.lit();
    return id !== null && rhymes.some((r) => r.id === id);
  }

  protected colour(r: Rhyme): string {
    return this.data().familles[r.f].couleur;
  }

  protected side(r: Rhyme, which: 'a' | 'b'): string {
    return this.text().slice(...r[which]);
  }

  protected distanceLabel(): string {
    const d = this.distance();
    if (d > this.maxDistance()) return 'whole text';
    return d === 0 ? 'same line' : `≤ ${d} line${d > 1 ? 's' : ''}`;
  }

  protected onThreshold(event: Event): void {
    this.threshold.set(Number((event.target as HTMLInputElement).value));
  }

  protected onDistance(event: Event): void {
    this.distance.set(Number((event.target as HTMLInputElement).value));
  }

  protected toggleType(type: RhymeType): void {
    const next = new Set(this.enabled());
    if (next.has(type)) next.delete(type);
    else next.add(type);
    this.enabled.set(next);
  }

  protected toggleFamily(index: number): void {
    this.family.set(this.family() === index ? null : index);
  }
}
