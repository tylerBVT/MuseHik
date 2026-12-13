import { Component, inject, signal } from '@angular/core';
import { API } from '../../core/api';
import { NavService } from '../../core/nav.service';
import { PageHeader } from '../../shared/page-header';

export type Passage = {
  id: string;
  text_id: string;
  artist: string;
  title: string;
  album: string;
  start_line: number;
  end_line: number;
  text: string;
  score: number;
  rhyme: number | null;
};

export type AskAnswer = {
  query: string;
  semantic_query: string;
  rhyme: string | null;
  passages: Passage[];
  took_ms: number;
  answer?: string;
  model?: string;
};

const LAST_KEY = 'musehik.lyricsAsk.last';

/** POST to the RAG proxy (backend/modules/rag). */
export async function askRag(kind: 'search' | 'ask', body: object): Promise<AskAnswer> {
  let response: Response;
  try {
    response = await fetch(`${API}/rag/${kind}`, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
  } catch {
    throw new Error('Cannot reach the MuseHik server.');
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error((data as { error?: string } | null)?.error ?? `Server error ${response.status}`);
  return data as AskAnswer;
}

/**
 * Ask the lyrics: a question in plain words ("des extraits sur la solitude", "... that rhymes with 'tambour'"), the
 * closest passages of the archive (semantic search), and optionally a short answer written by the local LLM from them.
 */
@Component({
  selector: 'app-lyrics-ask',
  imports: [PageHeader],
  templateUrl: './lyrics-ask.html',
  styleUrl: './lyrics-ask.css',
})
export class LyricsAsk {
  protected readonly nav = inject(NavService);

  protected readonly query = signal(readLast());
  protected readonly artist = signal('');
  protected readonly rhyme = signal('');
  protected readonly withAnswer = signal(true);
  protected readonly result = signal<AskAnswer | null>(null);
  protected readonly busy = signal<'' | 'search' | 'ask'>('');
  protected readonly error = signal('');

  protected value(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  protected onKey(event: KeyboardEvent): void {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void this.run();
    }
  }

  protected async run(): Promise<void> {
    const query = this.query().trim();
    if (!query || this.busy()) return;
    const kind = this.withAnswer() ? 'ask' : 'search';
    this.busy.set(kind);
    this.error.set('');
    try {
      localStorage.setItem(LAST_KEY, query);
    } catch {
      // private window: not remembered
    }
    try {
      this.result.set(await askRag(kind, {
        query,
        k: 5,
        artist: this.artist().trim() || null,
        rhyme: this.rhyme().trim() || null,
      }));
    } catch (e) {
      this.error.set((e as Error).message);
    } finally {
      this.busy.set('');
    }
  }

  protected lines(p: Passage): string[] {
    return p.text.split('\n');
  }

  /** Opens the song on the passage's first line. */
  protected open(p: Passage): void {
    this.nav.go({ page: 'lyrics', id: p.text_id, line: p.text.split('\n')[0] });
  }
}

function readLast(): string {
  try {
    return localStorage.getItem(LAST_KEY) ?? '';
  } catch {
    return '';
  }
}
