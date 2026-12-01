import { Component, computed, effect, inject, input, signal } from '@angular/core';
import { NavService } from '../../core/nav.service';
import { PageHeader } from '../../shared/page-header';
import { LyricsService, LyricsText, TextHit, TextSummary } from './lyrics.service';

/** A search excerpt ("… il fait [froid] en …") as text parts, the matched words flagged. */
type Part = { text: string; hit: boolean };
const LANGUAGES: Record<string, string> = {
  fr: 'French', en: 'English', es: 'Spanish', pt: 'Portuguese', it: 'Italian', de: 'German',
  ja: 'Japanese', ko: 'Korean', zh: 'Chinese', ru: 'Russian', ar: 'Arabic', he: 'Hebrew', el: 'Greek', hi: 'Hindi',
};

/**
 * Every text in the lyrics archive, by title (A to Z, grouped by letter), and the chosen one to read. The search box
 * filters titles and authors, or (switch "In the lyrics") searches the words of every text.
 */
@Component({
  imports: [PageHeader],
  selector: 'app-lyrics-page',
  templateUrl: './lyrics-page.html',
  styleUrl: './lyrics-page.css',
})
export class LyricsPage {
  /** Open this text at once (after "Add lyrics"). */
  readonly id = input<string | undefined>(undefined);

  protected readonly nav = inject(NavService);
  private readonly lyrics = inject(LyricsService);

  protected readonly texts = signal<TextSummary[]>([]);
  protected readonly loading = signal(true);
  protected readonly error = signal('');
  protected readonly query = signal('');
  /** 'titles': filter by title / author; 'words': full-text search inside the lyrics. */
  protected readonly mode = signal<'titles' | 'words'>('titles');
  protected readonly hits = signal<TextHit[]>([]);
  protected readonly open = signal<LyricsText | null>(null);
  protected readonly openError = signal('');
  /** Show the LRC (with timestamps) instead of the plain text. */
  protected readonly showSynced = signal(false);
  protected readonly languages = LANGUAGES;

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
      if (id) void this.select(id);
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
    if (this.mode() === 'words') this.searchSoon();
  }

  protected setMode(mode: 'titles' | 'words'): void {
    this.mode.set(mode);
    if (mode === 'words') this.searchSoon();
  }

  /** Full-text search, once typing pauses. */
  private searchSoon(): void {
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(async () => {
      const q = this.query().trim();
      if (!q) return this.hits.set([]);
      try {
        this.hits.set(await this.lyrics.searchTexts(q));
      } catch (e) {
        this.error.set((e as Error).message);
      }
    }, 250);
  }

  protected async select(id: string): Promise<void> {
    if (this.open()?.id === id) return;
    this.openError.set('');
    try {
      const text = await this.lyrics.text(id);
      this.open.set(text);
      this.showSynced.set(false);
    } catch (e) {
      this.openError.set((e as Error).message);
    }
  }

  protected close(): void {
    this.open.set(null);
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

/** Lowercase, no accents: "Décembre" matches "decembre". */
function fold(s: string): string {
  return s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().trim();
}
