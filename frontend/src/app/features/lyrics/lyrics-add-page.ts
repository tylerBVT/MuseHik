import { Component, computed, inject, signal } from '@angular/core';
import { NavService } from '../../core/nav.service';
import { PageHeader } from '../../shared/page-header';
import { LyricsArtist } from './lyrics-artist';
import { LyricsFetch } from './lyrics-fetch';
import { LyricsError, LyricsService, LyricsText, NewText, SavedText } from './lyrics.service';
import { pdfToText } from './pdf-text';

/** Longer than this, a text is no song: only the personal journal takes it (saved in parts). Same as the backend. */
const SONG_MAX = 100_000;

type Form = Required<Omit<NewText, 'overwrite' | 'journal'>>;
const EMPTY: Form = { artist: '', title: '', genre: '', album: '', year: '', featuring: '', language: '', lyrics: '' };

/** What a text file tells about itself: LRC tags ([ar:], [ti:], [al:]) first, else "Artist - Title.txt". */
export function guessFromFile(name: string, content: string): Partial<Form> {
  const tag = (key: string) => content.match(new RegExp(`^\\[${key}:([^\\]]*)\\]`, 'im'))?.[1].trim() ?? '';
  const base = name.replace(/\.[^.]+$/, '').trim();
  const dash = base.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  return {
    artist: tag('ar') || dash?.[1].trim() || '',
    title: tag('ti') || (dash ? dash[2].trim() : base),
    album: tag('al'),
  };
}

/**
 * Add texts to the lyrics archive, three ways: fetch them from LRCLIB for songs picked in the library or a playlist,
 * write or paste one, or import a .txt / .lrc file. Texts added by hand are stored like LRCLIB results (section
 * titles removed, [mm:ss] timestamps kept as synced lyrics).
 */
@Component({
  imports: [PageHeader, LyricsFetch, LyricsArtist],
  selector: 'app-lyrics-add-page',
  templateUrl: './lyrics-add-page.html',
  styleUrl: './lyrics-add-page.css',
})
export class LyricsAddPage {
  protected readonly nav = inject(NavService);
  private readonly lyrics = inject(LyricsService);

  /** 'lrclib': from my songs; 'artist': an artist's discography; 'write': type or paste; 'file': import a text file (then the same form, filled in). */
  protected readonly option = signal<'lrclib' | 'artist' | 'write' | 'file'>('lrclib');
  protected readonly form = signal<Form>({ ...EMPTY });
  protected readonly fileName = signal('');
  /** Personal journal: kept out of every analysis. Stays ticked for the next text (several journal entries in a row). */
  protected readonly journal = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  /** The text already exists: offer to replace it. */
  protected readonly conflict = signal('');
  protected readonly saved = signal<SavedText | null>(null);
  /** Reading a PDF: "Reading page 12 / 800...". */
  protected readonly reading = signal('');
  protected readonly lineCount = computed(() => this.form().lyrics.split('\n').length);
  protected readonly tooLongForSong = computed(() => this.form().lyrics.length > SONG_MAX);
  protected readonly looksSynced = computed(
    () => (this.form().lyrics.match(/^\s*\[\d{1,3}:\d{1,2}/gm) ?? []).length >= 3,
  );
  protected readonly ready = computed(() => {
    const f = this.form();
    return Boolean(f.artist.trim() && f.title.trim() && f.lyrics.trim());
  });
  protected readonly languages = [
    { code: '', label: 'Detect automatically' },
    { code: 'fr', label: 'French' },
    { code: 'en', label: 'English' },
    { code: 'es', label: 'Spanish' },
    { code: 'pt', label: 'Portuguese' },
    { code: 'it', label: 'Italian' },
    { code: 'de', label: 'German' },
    { code: 'ar', label: 'Arabic' },
  ];

  protected set<K extends keyof Form>(key: K, event: Event): void {
    const value = (event.target as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement).value;
    this.form.update((f) => ({ ...f, [key]: value }));
    this.error.set('');
    this.conflict.set('');
  }

  protected setOption(option: 'lrclib' | 'artist' | 'write' | 'file'): void {
    this.option.set(option);
    this.error.set('');
  }

  protected async importFile(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    const pdf = /\.pdf$/i.test(file.name) || file.type === 'application/pdf';
    if (file.size > (pdf ? 300_000_000 : 12_000_000)) {
      this.error.set(pdf ? 'This PDF is too big (300 MB at most).' : 'This file is too big for a text (12 MB at most).');
      return;
    }
    this.error.set('');
    let content: string;
    try {
      if (pdf) {
        this.reading.set('Reading the PDF...');
        content = await pdfToText(file, (done, total) => this.reading.set(`Reading page ${done} / ${total}...`));
        if (!content.trim()) {
          this.error.set('No text found in this PDF: it is probably scanned pages (pictures), which can not be read as text.');
          return;
        }
      } else {
        content = await file.text();
      }
    } catch (e) {
      this.error.set(`This file could not be read: ${(e as Error).message}`);
      return;
    } finally {
      this.reading.set('');
    }
    // A whole journal is no song: only the personal journal can hold it.
    if (content.length > SONG_MAX) this.journal.set(true);
    const guess = guessFromFile(file.name, content);
    this.fileName.set(file.name);
    this.form.update((f) => ({
      ...f,
      lyrics: content,
      artist: f.artist || guess.artist || '',
      title: f.title || guess.title || '',
      album: f.album || guess.album || '',
    }));
    this.error.set('');
  }

  protected async save(overwrite = false): Promise<void> {
    if (!this.ready() || this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    this.conflict.set('');
    try {
      this.saved.set(await this.lyrics.add({ ...this.form(), journal: this.journal(), overwrite }));
    } catch (e) {
      if (e instanceof LyricsError && e.status === 409) this.conflict.set(e.message);
      else this.error.set((e as Error).message);
    } finally {
      this.busy.set(false);
    }
  }

  protected another(): void {
    this.saved.set(null);
    this.form.set({ ...EMPTY });
    this.fileName.set('');
  }

  protected read(text: LyricsText): void {
    this.nav.go({ page: 'lyrics', id: text.id }, { replace: true });
  }
}
