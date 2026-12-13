import { Component, inject, signal } from '@angular/core';
import { NavService } from '../../core/nav.service';
import { PageHeader } from '../../shared/page-header';
import { ContextLine, LyricsService, RhymeFinderAnswer, RhymeHit } from './lyrics.service';

/** A context line cut into plain parts, the rhyme found ('found') and the passage it rhymed with ('partner'). */
type Piece = { text: string; kind: 'found' | 'partner' | null };

const LAST_KEY = 'musehik.rhymeFinder.last';
const STEP = 5;

/**
 * Rhyme finder: write a line, get the best rhymes for its ending found in the archive. Each candidate is a different
 * rhyme ("faire un tour", "d'un sourd"...), with lines that end with it; a click opens the text on that line.
 */
@Component({
  selector: 'app-rhyme-finder',
  imports: [PageHeader],
  templateUrl: './rhyme-finder.html',
  styleUrl: './rhyme-finder.css',
})
export class RhymeFinder {
  protected readonly nav = inject(NavService);
  private readonly lyrics = inject(LyricsService);

  protected readonly phrase = signal(readLast());
  protected readonly answer = signal<RhymeFinderAnswer | null>(null);
  protected readonly searching = signal(false);
  protected readonly error = signal('');
  private count = STEP;

  protected onInput(event: Event): void {
    this.phrase.set((event.target as HTMLTextAreaElement).value);
  }

  /** Enter searches; Shift+Enter is a new line (only the last one rhymes). */
  protected onKey(event: KeyboardEvent): void {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void this.find();
    }
  }

  protected async find(more = false): Promise<void> {
    const phrase = this.phrase().trim();
    if (!phrase) return;
    this.count = more ? this.count + STEP : STEP;
    this.searching.set(true);
    this.error.set('');
    try {
      localStorage.setItem(LAST_KEY, phrase);
    } catch {
      // private window: not remembered
    }
    try {
      const answer = await this.lyrics.findRhymes(lastLine(phrase), this.count);
      if (this.phrase().trim() === phrase) this.answer.set(answer);
    } catch (e) {
      this.error.set((e as Error).message);
    } finally {
      this.searching.set(false);
    }
  }

  protected pieces(line: ContextLine): Piece[] {
    const cuts: { at: [number, number]; kind: 'found' | 'partner' }[] = [];
    if (line.marque) cuts.push({ at: line.marque, kind: 'found' });
    if (line.partenaire) cuts.push({ at: line.partenaire, kind: 'partner' });
    cuts.sort((x, y) => x.at[0] - y.at[0]);
    const out: Piece[] = [];
    let i = 0;
    for (const { at, kind } of cuts) {
      const start = Math.max(at[0], i);
      if (start >= at[1]) continue; // overlapping marks: the first one wins
      if (start > i) out.push({ text: line.ligne.slice(i, start), kind: null });
      out.push({ text: line.ligne.slice(start, at[1]), kind });
      i = at[1];
    }
    if (i < line.ligne.length) out.push({ text: line.ligne.slice(i), kind: null });
    return out;
  }

  protected open(hit: RhymeHit): void {
    this.nav.go({ page: 'lyrics', id: hit.text_id, line: hit.ligne });
  }
}

/** Several lines written: the rhyme is for the last one. */
function lastLine(text: string): string {
  return text.split('\n').map((l) => l.trim()).filter(Boolean).at(-1) ?? text;
}

function readLast(): string {
  try {
    return localStorage.getItem(LAST_KEY) ?? '';
  } catch {
    return '';
  }
}
