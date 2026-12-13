import { describe, expect, it, vi } from 'vitest';
import { guessFromFile } from './lyrics-add-page';

describe('guessFromFile', () => {
  it('reads LRC tags first', () => {
    expect(guessFromFile('whatever.lrc', '[ar:PLK]\n[ti:Décembre]\n[al:Enna]\n[00:01.00] la')).toEqual({
      artist: 'PLK',
      title: 'Décembre',
      album: 'Enna',
    });
  });

  it('else reads "Artist - Title" from the file name', () => {
    expect(guessFromFile('Seyté - Luna.txt', 'la la')).toEqual({ artist: 'Seyté', title: 'Luna', album: '' });
  });

  it('a bare file name is the title', () => {
    expect(guessFromFile('mon texte.txt', 'la la')).toEqual({ artist: '', title: 'mon texte', album: '' });
  });
});

describe('LyricsAddPage, personal journal', () => {
  it('sends the journal choice with the text and says where it went', async () => {
    const { TestBed } = await import('@angular/core/testing');
    const { LyricsAddPage } = await import('./lyrics-add-page');
    const posted: Record<string, unknown>[] = [];
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST' && new URL(url).pathname === '/api/lyrics/songs') {
        const body = JSON.parse(String(init.body));
        posted.push(body);
        return new Response(JSON.stringify({ id: 'x', title: body.title, artist: body.artist, journal: body.journal, featuring: [], lyrics_synced: null }), { status: 201 });
      }
      return new Response(JSON.stringify({ tracks: {}, missing: 0, job: null }));
    });
    await TestBed.configureTestingModule({ imports: [LyricsAddPage] }).compileComponents();
    const fixture = TestBed.createComponent(LyricsAddPage);
    fixture.detectChanges();
    const page = fixture.nativeElement as HTMLElement;
    (page.querySelectorAll('.option')[2] as HTMLButtonElement).click(); // "Write or paste"
    fixture.detectChanges();
    const type = (sel: string, value: string) => {
      const el = page.querySelector(sel) as HTMLInputElement | HTMLTextAreaElement;
      el.value = value;
      el.dispatchEvent(new Event('input'));
    };
    const inputs = page.querySelectorAll('form input[type="text"]');
    (inputs[0] as HTMLInputElement).value = 'Moi';
    inputs[0].dispatchEvent(new Event('input'));
    (inputs[1] as HTMLInputElement).value = 'Carnet du soir';
    inputs[1].dispatchEvent(new Event('input'));
    type('form textarea', 'Rien que pour moi');
    (page.querySelector('.journal input') as HTMLInputElement).click();
    fixture.detectChanges();
    expect(page.querySelector('button[type="submit"]')!.textContent).toContain('Save to my journal');
    (page.querySelector('button[type="submit"]') as HTMLButtonElement).click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(posted).toHaveLength(1);
    expect(posted[0]['journal']).toBe(true);
    expect(page.querySelector('.done')!.textContent).toContain('your personal journal');
    vi.unstubAllGlobals();
  });
});
