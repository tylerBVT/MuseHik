import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { formatTime } from '../../core/api';
import { STATE_LABEL } from './lyrics-fetch';
import { LyricsProgress } from './lyrics-progress';
import { ArtistHit, ArtistSong, LyricsService, LyricsState, QueuedArtist } from './lyrics.service';

const TYPE_LABEL: Record<string, string> = { album: 'Album', ep: 'EP', single: 'Single', compile: 'Compilation' };

const ACTIVE = new Set<QueuedArtist['status']>(['waiting', 'reading', 'fetching']);

/** Lyrics (or "instrumental") already archived: nothing left to fetch. */
const isDone = (state: LyricsState | null) => state === 'synced' || state === 'plain' || state === 'instrumental';

/**
 * "Add lyrics" > "By artist": type an artist, pick the right one, and every song of their discography (Deezer) goes
 * through the same LRCLIB pipeline. Songs do not need to be in the library. Each song is listed once; other
 * recordings (live, remix...) are listed but not ticked; instrumentals and songs already saved are left out.
 * Download list: "+ Add to list" queues whole artists (also while it runs); the server goes through them one by one,
 * even with this page closed.
 */
@Component({
  imports: [LyricsProgress],
  selector: 'app-lyrics-artist',
  templateUrl: './lyrics-artist.html',
  styleUrl: './lyrics-artist.css',
})
export class LyricsArtist {
  protected readonly lyrics = inject(LyricsService);

  protected readonly query = signal('');
  protected readonly searching = signal(false);
  protected readonly artists = signal<ArtistHit[] | null>(null);
  protected readonly artist = signal<ArtistHit | null>(null);
  protected readonly songs = signal<ArtistSong[]>([]);
  protected readonly loadingSongs = signal(false);
  protected readonly error = signal('');
  protected readonly filter = signal('');
  protected readonly showVariants = signal(false);
  protected readonly force = signal(false);
  protected readonly selected = signal<ReadonlySet<string>>(new Set());
  protected readonly formatTime = formatTime;

  protected readonly visible = computed(() => {
    const q = fold(this.filter());
    return this.songs().filter(
      (s) => (this.showVariants() || !s.variant) && (!q || fold(`${s.title} ${s.album}`).includes(q)),
    );
  });
  /** Songs that can be ticked: not instrumental, and (unless re-fetch) not already saved. */
  protected readonly pickable = computed(() =>
    this.visible().filter((s) => !s.instrumental && (this.force() || !isDone(s.state))),
  );
  protected readonly allPicked = computed(
    () => this.pickable().length > 0 && this.pickable().every((s) => this.selected().has(s.id)),
  );
  protected readonly somePicked = computed(
    () => !this.allPicked() && this.pickable().some((s) => this.selected().has(s.id)),
  );
  protected readonly counts = computed(() => {
    const songs = this.songs();
    return {
      total: songs.filter((s) => !s.variant).length,
      variants: songs.filter((s) => s.variant).length,
      saved: songs.filter((s) => isDone(s.state) && !s.instrumental).length,
    };
  });

  /** The artist download list (server side). */
  protected readonly queue = signal<QueuedArtist[]>([]);
  protected readonly queueActive = computed(() => this.queue().some((a) => ACTIVE.has(a.status)));
  protected readonly queueFinished = computed(() => this.queue().some((a) => !ACTIVE.has(a.status)));
  protected readonly queuedIds = computed(() => new Set(this.queue().filter((a) => ACTIVE.has(a.status)).map((a) => a.id)));

  private searchTimer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    // The list is read on opening, then every 2 s while artists are waiting or running.
    void this.refreshQueue();
    const timer = setInterval(() => {
      if (this.queueActive()) void this.refreshQueue();
    }, 2000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));

    // When a job ends, the badges of the artist's songs are read again.
    let wasRunning = false;
    effect(() => {
      const running = this.lyrics.running();
      if (wasRunning && !running) untracked(() => void this.reloadSongs());
      wasRunning = running;
    });
  }

  private async refreshQueue(): Promise<void> {
    try {
      this.setQueue(await this.lyrics.artistQueue());
    } catch {
      /* keep the last state */
    }
  }

  private setQueue(list: QueuedArtist[]): void {
    this.queue.set(list);
    // The server starts a job for the next artist on its own: the progress panel follows it.
    if (list.some((a) => a.status === 'fetching') && !this.lyrics.running()) void this.lyrics.watchCurrent();
  }

  /** "+ Add to list" (or "Resume" / "Retry" for an artist that stopped). */
  protected async addToList(artist: { id: number; name: string; picture?: string }): Promise<void> {
    this.error.set('');
    try {
      this.setQueue(await this.lyrics.queueArtist({ id: artist.id, name: artist.name, picture: artist.picture ?? '' }));
    } catch (e) {
      this.error.set((e as Error).message);
    }
  }

  protected async removeFromList(artist: QueuedArtist): Promise<void> {
    try {
      this.setQueue(await this.lyrics.unqueueArtist(artist.id));
    } catch (e) {
      this.error.set((e as Error).message);
    }
  }

  protected async clearFinished(): Promise<void> {
    try {
      this.setQueue(await this.lyrics.clearArtists());
    } catch (e) {
      this.error.set((e as Error).message);
    }
  }

  protected queueStatus(a: QueuedArtist): string {
    const saved = a.skippedSaved ? ` · ${a.skippedSaved} already done` : '';
    switch (a.status) {
      case 'waiting':
        return 'Waiting';
      case 'reading':
        return 'Reading the discography…';
      case 'fetching':
        return `${a.processed} / ${a.songs} songs · ${a.found} found${saved}`;
      case 'done':
        return a.songs ? `Done: ${a.found} found, ${a.notFound} not on LRCLIB${saved}` : `Nothing new${saved}`;
      case 'stopped':
        return `Stopped at ${a.processed} / ${a.songs}`;
      default:
        return a.error || 'Failed';
    }
  }

  protected isActive(a: QueuedArtist): boolean {
    return ACTIVE.has(a.status);
  }

  protected onQuery(event: Event): void {
    this.query.set((event.target as HTMLInputElement).value);
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => void this.search(), 350);
  }

  protected async search(): Promise<void> {
    clearTimeout(this.searchTimer);
    const q = this.query().trim();
    if (!q) return this.artists.set(null);
    this.searching.set(true);
    this.error.set('');
    try {
      this.artists.set(await this.lyrics.searchArtists(q));
    } catch (e) {
      this.error.set((e as Error).message);
    } finally {
      this.searching.set(false);
    }
  }

  protected async choose(artist: ArtistHit): Promise<void> {
    this.artist.set(artist);
    this.songs.set([]);
    this.selected.set(new Set());
    this.filter.set('');
    this.loadingSongs.set(true);
    this.error.set('');
    try {
      const { songs } = await this.lyrics.artistSongs(artist.id);
      this.songs.set(songs);
      // Ticked by default: the songs still missing their lyrics, not the live / remix versions.
      this.selected.set(new Set(songs.filter((s) => !s.variant && !s.instrumental && !isDone(s.state)).map((s) => s.id)));
    } catch (e) {
      this.error.set((e as Error).message);
    } finally {
      this.loadingSongs.set(false);
    }
  }

  protected back(): void {
    this.artist.set(null);
    this.songs.set([]);
    this.selected.set(new Set());
  }

  private async reloadSongs(): Promise<void> {
    const artist = this.artist();
    if (!artist) return;
    try {
      const { songs } = await this.lyrics.artistSongs(artist.id);
      this.songs.set(songs);
    } catch {
      /* keep the old badges */
    }
  }

  protected toggle(song: ArtistSong): void {
    this.selected.update((set) => {
      const next = new Set(set);
      if (next.has(song.id)) next.delete(song.id);
      else next.add(song.id);
      return next;
    });
  }

  protected toggleAll(): void {
    const all = this.allPicked();
    this.selected.update((set) => {
      const next = new Set(set);
      for (const s of this.pickable()) {
        if (all) next.delete(s.id);
        else next.add(s.id);
      }
      return next;
    });
  }

  protected canPick(song: ArtistSong): boolean {
    return !song.instrumental && (this.force() || !isDone(song.state));
  }

  /** Ticked songs that can still be fetched (a ticked song hidden by the filter still counts). */
  protected readonly chosen = computed(() =>
    this.songs().filter((s) => this.selected().has(s.id) && !s.instrumental && (this.force() || !isDone(s.state))),
  );

  protected async start(): Promise<void> {
    const songs = this.chosen().map(({ title, artist, album, duration, year }) => ({ title, artist, album, duration, year }));
    if (!songs.length) return;
    await this.lyrics.start({ songs, force: this.force() });
    if (!this.lyrics.error()) this.selected.set(new Set());
  }

  protected stateLabel(song: ArtistSong): string {
    return song.state ? STATE_LABEL[song.state] : '';
  }

  protected typeLabel(type: string): string {
    return TYPE_LABEL[type] ?? type;
  }

  protected fans(n: number): string {
    return n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M fans` : n >= 1000 ? `${Math.round(n / 1000)}k fans` : `${n} fans`;
  }

  protected onFilter(event: Event): void {
    this.filter.set((event.target as HTMLInputElement).value);
  }
}

function fold(s: string): string {
  return s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().trim();
}
