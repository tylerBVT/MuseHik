import { Component, computed, inject, signal } from '@angular/core';
import { LibraryService } from '../../core/library.service';
import { NavService } from '../../core/nav.service';
import { PlaylistService } from '../musicPlayer/playlist.service';
import { LyricsProgress } from './lyrics-progress';
import { LyricsService, LyricsState } from './lyrics.service';

/** A song that can be picked: `trackId` null when it is not on this laptop (cloud-only, missing): no file, no lookup. */
type Row = { key: string; trackId: number | null; title: string; artist: string; album: string };

/** Badge text of a song's lyrics state (shared with "By artist"). */
export const STATE_LABEL: Record<LyricsState, string> = {
  synced: 'synced lyrics',
  plain: 'lyrics',
  instrumental: 'instrumental',
  not_found: 'not found',
  error: 'error',
};

/**
 * "Add lyrics" > "From my songs": pick songs from all tracks or a playlist, then the pipeline runs on the server
 * (backend/modules/lyrics/jobs.mjs): metadata (library, else the file's tags) -> clean title / artist -> LRCLIB
 * exact match, else search + score -> JSON in the lyrics archive + index.
 */
@Component({
  imports: [LyricsProgress],
  selector: 'app-lyrics-fetch',
  templateUrl: './lyrics-fetch.html',
  styleUrl: './lyrics-fetch.css',
})
export class LyricsFetch {
  protected readonly lyrics = inject(LyricsService);
  private readonly library = inject(LibraryService);
  private readonly playlistService = inject(PlaylistService);
  protected readonly nav = inject(NavService);
  protected readonly playlists = this.playlistService.playlists;

  /** 'all' or a playlist id. */
  protected readonly source = signal<'all' | number>('all');
  private readonly playlistRows = signal<Row[]>([]);
  protected readonly loadingSource = signal(false);
  protected readonly query = signal('');
  protected readonly onlyMissing = signal(true);
  protected readonly force = signal(false);
  protected readonly selected = signal<ReadonlySet<number>>(new Set());

  protected readonly rows = computed<Row[]>(() =>
    this.source() === 'all'
      ? this.library.tracks().map((t) => ({ key: `t${t.id}`, trackId: t.id, title: t.title, artist: t.artist, album: t.album }))
      : this.playlistRows(),
  );
  protected readonly visible = computed(() => {
    const q = fold(this.query());
    const states = this.lyrics.states();
    return this.rows().filter(
      (r) =>
        (!q || fold(`${r.title} ${r.artist} ${r.album}`).includes(q)) &&
        (!this.onlyMissing() || r.trackId === null || !isDone(states[r.trackId]) ),
    );
  });
  protected readonly pickable = computed(() => this.visible().filter((r) => r.trackId !== null));
  protected readonly allPicked = computed(
    () => this.pickable().length > 0 && this.pickable().every((r) => this.selected().has(r.trackId!)),
  );
  protected readonly somePicked = computed(
    () => !this.allPicked() && this.pickable().some((r) => this.selected().has(r.trackId!)),
  );
  protected readonly selectedIds = computed(() => [...this.selected()]);

  constructor() {
    if (!this.library.tracks().length) void this.library.load();
    void this.playlistService.load();
    void this.lyrics.load();
  }

  protected async chooseSource(event: Event): Promise<void> {
    const value = (event.target as HTMLSelectElement).value;
    this.selected.set(new Set());
    if (value === 'all') {
      this.source.set('all');
      return;
    }
    const id = Number(value);
    this.source.set(id);
    this.loadingSource.set(true);
    try {
      const playlist = await this.playlistService.get(id);
      // Show the library song that will really be looked up (a playlist entry is matched by identity, e.g. ISRC,
      // so it can point at a file whose title differs from the one saved in the playlist).
      const byId = new Map(this.library.tracks().map((t) => [t.id, t]));
      this.playlistRows.set(
        (playlist?.songs ?? []).map((s, i) => {
          const track = s.trackId === null ? undefined : byId.get(s.trackId);
          return {
            key: `p${i}`,
            trackId: s.trackId,
            title: track?.title ?? s.title,
            artist: track?.artist ?? s.artist,
            album: track?.album ?? s.album,
          };
        }),
      );
    } finally {
      this.loadingSource.set(false);
    }
  }

  protected toggle(row: Row): void {
    if (row.trackId === null) return;
    const id = row.trackId;
    this.selected.update((set) => {
      const next = new Set(set);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  protected toggleAll(): void {
    const all = this.allPicked();
    this.selected.update((set) => {
      const next = new Set(set);
      for (const r of this.pickable()) {
        if (all) next.delete(r.trackId!);
        else next.add(r.trackId!);
      }
      return next;
    });
  }

  protected clearSelection(): void {
    this.selected.set(new Set());
  }

  protected async start(): Promise<void> {
    const trackIds = this.selectedIds();
    if (!trackIds.length) return;
    await this.lyrics.start({ trackIds, force: this.force() });
    if (!this.lyrics.error()) this.selected.set(new Set());
  }

  protected stateLabel(row: Row): string {
    if (row.trackId === null) return 'not on this laptop';
    const state = this.lyrics.states()[row.trackId];
    return state ? STATE_LABEL[state] : '';
  }

  protected stateClass(row: Row): string {
    if (row.trackId === null) return 'off';
    const state = this.lyrics.states()[row.trackId];
    return state === 'synced' || state === 'plain' ? 'ok' : state ? 'off' : '';
  }


  protected onQuery(event: Event): void {
    this.query.set((event.target as HTMLInputElement).value);
  }
}

/** Lyrics (or "instrumental") already archived: nothing left to fetch. */
const isDone = (state: LyricsState | undefined) => state === 'synced' || state === 'plain' || state === 'instrumental';

function fold(s: string): string {
  return s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().trim();
}
