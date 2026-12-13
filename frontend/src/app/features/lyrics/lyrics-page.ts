import { Component, computed, effect, inject, input, signal } from '@angular/core';
import { NavService } from '../../core/nav.service';
import { PageHeader } from '../../shared/page-header';
import { LyricsService, LyricsText, RhymeSearch, TextHit, TextSummary } from './lyrics.service';
import { RhymeView } from './rhyme-view';
import { RhymeData } from './rhymes';

/** A search excerpt ("… il fait [froid] en …") as text parts, the matched words flagged. */
type Part = { text: string; hit: boolean };
const LANGUAGES: Record<string, string> = {
  fr: 'French', en: 'English', es: 'Spanish', pt: 'Portuguese', it: 'Italian', de: 'German',
  ja: 'Japanese', ko: 'Korean', zh: 'Chinese', ru: 'Russian', ar: 'Arabic', he: 'Hebrew', el: 'Greek', hi: 'Hindi',
};

/**
 * Every text in the lyrics archive, by title (A to Z, grouped by letter), and the chosen one to read. The search box
 * filters titles and authors, or (switch "In the lyrics") searches the words of every text, or (switch "Rhymes")
 * finds the lines of every text whose ending rhymes with a sound.
 */
@Component({
  imports: [PageHeader, RhymeView],
  selector: 'app-lyrics-page',
  templateUrl: './lyrics-page.html',
  styleUrl: './lyrics-page.css',
})
export class LyricsPage {
  /** Open this text at once (after "Add lyrics"). */
  readonly id = input<string | undefined>(undefined);
  /** ...scrolled to this line, marked (from the rhyme finder). */
  readonly line = input<string | undefined>(undefined);

  protected readonly nav = inject(NavService);
  private readonly lyrics = inject(LyricsService);

  protected readonly texts = signal<TextSummary[]>([]);
  protected readonly loading = signal(true);
  protected readonly error = signal('');
  protected readonly query = signal('');
  /** 'titles': filter by title / author; 'words': full-text search inside the lyrics; 'rhymes': search by sound. */
  protected readonly mode = signal<Mode>('titles');
  protected readonly hits = signal<TextHit[]>([]);
  protected readonly rhymeHits = signal<RhymeSearch | null>(null);
  protected readonly searching = signal(false);
  protected readonly searchError = signal('');
  /** The line to show when a rhyme result is opened. */
  protected readonly focusLine = signal<string | null>(null);
  protected readonly open = signal<LyricsText | null>(null);
  protected readonly openError = signal('');
  /** Show the LRC (with timestamps) instead of the plain text. */
  protected readonly showSynced = signal(false);
  protected readonly languages = LANGUAGES;
  /** "Detect rhymes": the detector's answer for the open text (null = plain text shown). */
  protected readonly rhymes = signal<RhymeData | null>(null);
  protected readonly detecting = signal(false);
  /** Opening an analysed text shows its rhymes at once, until "Hide rhymes" (remembered on this laptop). */
  private autoRhymes = readAuto();
  protected readonly rhymeError = signal('');

  /** Titles A–Z, grouped by first letter ("#" for digits and symbols). */
  protected readonly groups = computed(() => {
    const q = fold(this.query());
    const list = this.texts().filter(
      (t) => !q || fold(`${t.title} ${t.artist} ${t.featuring.join(' ')} ${t.album} ${t.genre ?? ''}`).includes(q),
    );
    const groups: { letter: string; texts: TextSummary[] }[] = [];
    for (const text of list) {
      const first = fold(text.title).charAt(0).toUpperCase();
      const letter = /[A-Z]/.test(first) ? first : '#';
      if (groups.at(-1)?.letter !== letter) groups.push({ letter, texts: [] });
      groups.at(-1)!.texts.push(text);
    }
    return groups;
  });
  protected readonly shown = computed(() => this.groups().reduce((n, g) => n + g.texts.length, 0));

  private searchTimer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    void this.load();
    effect(() => {
      const id = this.id();
      const line = this.line();
      if (id && line) void this.openLine(id, line);
      else if (id) void this.select(id);
    });
  }

  private async load(): Promise<void> {
    try {
      this.texts.set(await this.lyrics.texts());
      this.error.set('');
    } catch (e) {
      this.error.set((e as Error).message);
    } finally {
      this.loading.set(false);
    }
  }

  protected onQuery(event: Event): void {
    this.query.set((event.target as HTMLInputElement).value);
    if (this.mode() !== 'titles') this.searchSoon();
  }

  protected setMode(mode: Mode): void {
    this.mode.set(mode);
    if (mode !== 'titles') this.searchSoon();
  }

  /** Full-text or sound search, once typing pauses (longer for sounds: each one runs the detector). */
  private searchSoon(): void {
    clearTimeout(this.searchTimer);
    const mode = this.mode();
    this.searchTimer = setTimeout(async () => {
      const q = this.query().trim();
      if (mode === 'words') {
        if (!q) return this.hits.set([]);
        try {
          this.hits.set(await this.lyrics.searchTexts(q));
        } catch (e) {
          this.error.set((e as Error).message);
        }
        return;
      }
      if (!q) return this.rhymeHits.set(null);
      this.searching.set(true);
      this.searchError.set('');
      try {
        const found = await this.lyrics.searchRhymes(q);
        if (this.query().trim() === q && this.mode() === 'rhymes') this.rhymeHits.set(found);
      } catch (e) {
        this.searchError.set((e as Error).message);
      } finally {
        this.searching.set(false);
      }
    }, mode === 'words' ? 250 : 500);
  }

  /** Opens the text of a rhyme result, scrolled to that line. */
  protected async openLine(id: string, line: string): Promise<void> {
    if (this.open()?.id === id) this.rhymes.set(null);
    await this.select(id, { auto: false });
    this.focusLine.set(line);
    setTimeout(() => document.querySelector('.reader mark.focus')?.scrollIntoView({ block: 'center' }), 50);
  }

  /** The open text cut around the line chosen in the rhyme results, so it can be marked. */
  protected readonly focused = computed(() => {
    const text = this.open()?.lyrics_plain ?? '';
    const line = this.focusLine();
    const at = line ? text.indexOf(line) : -1;
    return at < 0 ? null : { before: text.slice(0, at), line: line!, after: text.slice(at + line!.length) };
  });

  /** auto: false when opened from a rhyme search result, so the chosen line is marked in the plain text. */
  protected async select(id: string, { auto = true } = {}): Promise<void> {
    if (this.open()?.id === id) return;
    this.openError.set('');
    try {
      const text = await this.lyrics.text(id);
      this.open.set(text);
      this.focusLine.set(null);
      this.showSynced.set(false);
      this.rhymes.set(null);
      this.rhymeError.set('');
      this.detecting.set(false); // a run for the previous text does not lock this one's button
      if (auto && this.autoRhymes && text.lyrics_plain) void this.showIfAnalysed(text.id);
    } catch (e) {
      this.openError.set((e as Error).message);
    }
  }

  /** The rhymes of an already analysed text, without asking; nothing for a text never analysed. */
  private async showIfAnalysed(id: string): Promise<void> {
    this.detecting.set(true);
    try {
      const data = await this.lyrics.rhymesIfAnalysed(id);
      if (data && this.open()?.id === id && !this.rhymes()) this.rhymes.set(data);
    } catch {
      // the plain text stays, and "Detect rhymes" still works (it will show the error)
    } finally {
      if (this.open()?.id === id) this.detecting.set(false);
    }
  }

  protected close(): void {
    this.open.set(null);
    this.rhymes.set(null);
  }

  /** Highlights the rhymes of the open text, or goes back to the plain text. */
  protected async toggleRhymes(): Promise<void> {
    if (this.rhymes()) {
      this.setAuto(false);
      return this.rhymes.set(null);
    }
    this.setAuto(true);
    const text = this.open();
    if (!text) return;
    this.detecting.set(true);
    this.rhymeError.set('');
    try {
      const data = await this.lyrics.rhymes(text.id);
      if (this.open()?.id !== text.id) return; // another text was opened meanwhile
      this.showSynced.set(false);
      this.rhymes.set(data);
    } catch (e) {
      if (this.open()?.id === text.id) this.rhymeError.set((e as Error).message);
    } finally {
      this.detecting.set(false);
    }
  }

  private setAuto(on: boolean): void {
    this.autoRhymes = on;
    try {
      localStorage.setItem(AUTO_KEY, on ? '1' : '0');
    } catch {
      // private window: remembered for this visit only
    }
  }

  protected parts(excerpt: string): Part[] {
    return excerpt
      .split(/(\[[^\]]*\])/)
      .filter(Boolean)
      .map((p) => (p.startsWith('[') && p.endsWith(']') ? { text: p.slice(1, -1), hit: true } : { text: p, hit: false }));
  }

  protected languageName(code: string | null): string {
    return code ? (LANGUAGES[code] ?? code) : '';
  }
}

type Mode = 'titles' | 'words' | 'rhymes';

const AUTO_KEY = 'musehik.lyrics.autoRhymes';
function readAuto(): boolean {
  try {
    return localStorage.getItem(AUTO_KEY) !== '0';
  } catch {
    return true;
  }
}

/** Lowercase, no accents: "Décembre" matches "decembre". */
function fold(s: string): string {
  return s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().trim();
}
