import { Injectable, computed, signal } from '@angular/core';
import { API } from '../../core/api';
import { hasServer } from '../../core/platform';

/** A library song's lyrics: synced (LRC) or plain text archived, instrumental, not found on LRCLIB, or lookup error. */
export type LyricsState = 'synced' | 'plain' | 'instrumental' | 'not_found' | 'error';

/** The "Get lyrics" job, as sent by the server (backend/modules/lyrics/jobs.mjs). */
export type LyricsJob = {
  id: string;
  status: 'running' | 'done' | 'cancelled' | 'failed';
  total: number;
  processed: number;
  found: number;
  synced: number;
  instrumental: number;
  notFound: number;
  cached: number;
  skipped: number;
  errors: number;
  current: { trackId: number; title: string; artist: string } | null;
  /** The latest songs done, newest first: status 'found' | 'instrumental' | 'not_found' | 'cached' | 'skipped' | 'error'. */
  results: { trackId: number; title: string; artist: string; status: string; method?: string; score?: number }[];
  error: string | null;
};

/** GET /api/lyrics/vault */
export type VaultInfo = {
  dir: string;
  found: number;
  synced: number;
  instrumental: number;
  notFound: number;
  errors: number;
};

/** One archived text in the list (GET /api/lyrics/songs). */
export type TextSummary = {
  id: string;
  title: string;
  artist: string;
  featuring: string[];
  album: string;
  year: number | null;
  genre: string | null;
  language: string | null;
  has_synced: boolean;
  /** 'lrclib' (fetched) or 'manual' (added by hand). */
  source: string | null;
};

/** A full archived text: the JSON file (schema_version 1). */
export type LyricsText = TextSummary & {
  duration_sec: number | null;
  original_title: string | null;
  original_artist: string | null;
  lyrics_plain: string | null;
  lyrics_synced: string | null;
  instrumental: boolean;
  fetched_at: string;
};

/** A full-text search hit; `excerpt` marks the matched words with [ and ]. */
export type TextHit = { id: string; title: string; artist: string; album: string; has_synced: boolean; excerpt: string };

/** A Deezer artist (GET /api/lyrics/artists?q=). */
export type ArtistHit = { id: number; name: string; picture: string; albums: number; fans: number };

/** One song of an artist's discography (GET /api/lyrics/artists/:id/songs), once even if on several releases. */
export type ArtistSong = {
  id: string;
  title: string;
  artist: string;
  album: string;
  year: number | null;
  duration: number;
  releaseType: string;
  releases: number;
  /** Live, remix, acoustic...: another recording, not ticked by default. */
  variant: boolean;
  instrumental: boolean;
  state: LyricsState | null;
};

/** An artist of the download list (GET /api/lyrics/artists/queue). */
export type QueuedArtist = {
  id: number;
  name: string;
  picture: string;
  status: 'waiting' | 'reading' | 'fetching' | 'done' | 'stopped' | 'error';
  /** Songs sent to LRCLIB for this artist, and how far they went. */
  songs: number;
  processed: number;
  found: number;
  notFound: number;
  /** Songs left out because their lyrics are saved (or LRCLIB had nothing less than 30 days ago). */
  skippedSaved: number;
  error: string | null;
};

/** What "Add lyrics" sends. */
export type NewText = {
  title: string;
  artist: string;
  lyrics: string;
  genre?: string;
  album?: string;
  year?: string;
  featuring?: string;
  language?: string;
  overwrite?: boolean;
};

/** An API error that keeps its HTTP status (409: this text is already in the archive). */
export class LyricsError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API}/lyrics${path}`, { ...init, headers: { 'Content-Type': 'application/json' } });
  } catch {
    throw new Error('Cannot reach the MuseHik server.');
  }
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new LyricsError(response.status, (body as { error?: string } | null)?.error ?? `Server error ${response.status}`);
  return body as T;
}

/** Lyrics from LRCLIB into the local archive: per-song state, the running job, the archive folder. Laptop only. */
@Injectable({ providedIn: 'root' })
export class LyricsService {
  /** Library song id -> its lyrics state (songs never looked up are absent). */
  readonly states = signal<Readonly<Record<number, LyricsState>>>({});
  /** How many songs "Get all missing" would look up. */
  readonly missing = signal(0);
  readonly job = signal<LyricsJob | null>(null);
  readonly error = signal('');
  readonly running = computed(() => this.job()?.status === 'running');
  private polling = false;

  constructor() {
    if (hasServer) void this.load();
  }

  async load(): Promise<void> {
    try {
      const status = await call<{ tracks: Record<number, LyricsState>; missing: number; job: LyricsJob | null }>('/status');
      this.states.set(status.tracks);
      this.missing.set(status.missing);
      if (status.job) {
        this.job.set(status.job);
        void this.follow(status.job.id);
      }
    } catch {
      /* server not reachable: the library page already says so */
    }
  }

  /** Looks up the given songs (`force`: even those already archived), or every song still missing lyrics. */
  /** The artist download list. */
  artistQueue(): Promise<QueuedArtist[]> {
    return call<QueuedArtist[]>('/artists/queue');
  }

  /** Adds an artist to the download list (again = resume a stopped one). */
  queueArtist(artist: { id: number; name: string; picture?: string }): Promise<QueuedArtist[]> {
    return call<QueuedArtist[]>('/artists/queue', { method: 'POST', body: JSON.stringify(artist) });
  }

  unqueueArtist(id: number): Promise<QueuedArtist[]> {
    return call<QueuedArtist[]>(`/artists/queue/${id}`, { method: 'DELETE' });
  }

  clearArtists(): Promise<QueuedArtist[]> {
    return call<QueuedArtist[]>('/artists/queue/clear', { method: 'POST' });
  }

  /** Follows the job running on the server (the download list starts new ones on its own). */
  async watchCurrent(): Promise<void> {
    if (this.polling) return;
    const job = await call<LyricsJob | null>('/jobs/current').catch(() => null);
    if (job?.status === 'running') {
      this.job.set(job);
      void this.follow(job.id);
    }
  }

  /** Artists matching a name (Deezer). */
  searchArtists(query: string): Promise<ArtistHit[]> {
    return call<ArtistHit[]>(`/artists?q=${encodeURIComponent(query)}`);
  }

  /** The artist's whole discography, one entry per song, with each song's lyrics state. */
  artistSongs(id: number, refresh = false): Promise<{ artist: ArtistHit; songs: ArtistSong[] }> {
    return call(`/artists/${id}/songs${refresh ? '?refresh=1' : ''}`);
  }

  /**
   * Starts the pipeline: `trackIds` (library songs), `songs` (given by their metadata, e.g. an artist's
   * discography), or `missing` (every library song without lyrics). `force`: even songs already archived.
   */
  async start(request: {
    trackIds?: number[];
    songs?: { title: string; artist: string; album?: string; duration?: number; year?: number | null }[];
    missing?: boolean;
    force?: boolean;
  }): Promise<void> {
    this.error.set('');
    try {
      const job = await call<LyricsJob>('/jobs', { method: 'POST', body: JSON.stringify(request) });
      this.job.set(job);
      void this.follow(job.id);
    } catch (e) {
      this.error.set((e as Error).message);
    }
  }

  async stop(): Promise<void> {
    const job = this.job();
    if (!job) return;
    try {
      this.job.set(await call<LyricsJob>(`/jobs/${job.id}/cancel`, { method: 'POST' }));
    } catch (e) {
      this.error.set((e as Error).message);
    }
  }

  dismiss(): void {
    if (!this.running()) this.job.set(null);
  }

  /** Polls the job until it ends, refreshing the song badges as results come in. */
  private async follow(id: string): Promise<void> {
    if (this.polling) return;
    this.polling = true;
    let refreshedAt = 0;
    try {
      for (;;) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        const job = await call<LyricsJob>(`/jobs/${id}`).catch(() => null);
        if (!job) break;
        this.job.set(job);
        // The badges follow every 10 songs (the status call reads the whole library).
        if (job.processed - refreshedAt >= 10) {
          refreshedAt = job.processed;
          await this.loadStates();
        }
        if (job.status !== 'running') break;
      }
    } finally {
      this.polling = false;
      await this.loadStates();
    }
  }

  private async loadStates(): Promise<void> {
    try {
      const status = await call<{ tracks: Record<number, LyricsState>; missing: number }>('/status');
      this.states.set(status.tracks);
      this.missing.set(status.missing);
    } catch {
      /* next poll */
    }
  }

  vault(): Promise<VaultInfo> {
    return call<VaultInfo>('/vault');
  }

  setVault(dir: string): Promise<VaultInfo> {
    return call<VaultInfo>('/vault', { method: 'PUT', body: JSON.stringify({ dir }) });
  }

  async pickVault(): Promise<string | null> {
    return (await call<{ path: string | null }>('/vault/pick', { method: 'POST' })).path;
  }

  /** Every archived text, sorted by title. */
  texts(): Promise<TextSummary[]> {
    return call<TextSummary[]>('/songs');
  }

  text(id: string): Promise<LyricsText> {
    return call<LyricsText>(`/songs/${id}`);
  }

  /** Full-text search in the archived lyrics (accents ignored). */
  searchTexts(query: string): Promise<TextHit[]> {
    return call<TextHit[]>(`/search?q=${encodeURIComponent(query)}`);
  }

  /** "Add lyrics": saved like an LRCLIB result. Throws a LyricsError with status 409 when the text already exists. */
  async add(text: NewText): Promise<LyricsText> {
    const saved = await call<LyricsText>('/songs', { method: 'POST', body: JSON.stringify(text) });
    void this.load(); // a library song with this title and artist now shows its lyrics badge
    return saved;
  }

  reindex(): Promise<{ songs: number; errors: { file: string; error: string }[]; vault: VaultInfo }> {
    return call('/vault/reindex', { method: 'POST' });
  }
}
