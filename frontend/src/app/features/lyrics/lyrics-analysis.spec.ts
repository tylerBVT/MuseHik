import { TestBed } from '@angular/core/testing';
import { LyricsAnalysis } from './lyrics-analysis';
import { ArtistStats } from './lyrics.service';

const artist = (name: string, textes: number, riches: number, multis: number): ArtistStats => ({
  artiste: name, textes, vers: textes * 60, riches, suffisantes: 0.3, pauvres: 0.3, multis_par_vers: multis,
  multis_part: 0.2, longueur_multi: 2.5, multis_longues: 0.2, internes: 0.5, densite: 0.5, rimes_par_vers: 3,
});
const STATS = {
  artistes: [artist('Swift Guad', 118, 0.13, 2.43), artist('Hugo TSR', 78, 0.15, 2.06), artist('Petit', 2, 0.9, 9)],
  colonnes: { riches: 'Rich end rhymes' },
  textes_min: 5,
};

describe('LyricsAnalysis', () => {
  let started: number;

  beforeEach(async () => {
    started = 0;
    localStorage.removeItem('musehik.analysis.pair');
    vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
      const path = new URL(url).pathname;
      const send = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
      if (path === '/api/lyrics/analysis/stats') return send(STATS);
      if (path === '/api/lyrics/analysis/run' && init.method === 'POST') {
        started++;
        return send({ status: 'running', done: 0, total: 3, already: 0, errors: 0, error: null, startedAt: '', finishedAt: null }, 202);
      }
      if (path === '/api/lyrics/analysis') return send({ textes: 10, analyses: 7, anciens: 0, vers: 500, job: null });
      return send({ tracks: {}, missing: 0, job: null });
    });
    await TestBed.configureTestingModule({ imports: [LyricsAnalysis] }).compileComponents();
  });
  afterEach(() => vi.unstubAllGlobals());

  async function render() {
    const fixture = TestBed.createComponent(LyricsAnalysis);
    await fixture.whenStable();
    await new Promise((r) => setTimeout(r));
    fixture.detectChanges();
    return fixture;
  }

  it('compares the two artists with the most texts, ranked among artists with enough texts', async () => {
    const page = (await render()).nativeElement as HTMLElement;
    const metric = page.querySelector('.metric')!.textContent!;
    expect(metric).toContain('Rich end rhymes');
    expect(metric).toContain('13 %');
    expect(metric).toContain('15 %');
    expect(metric).toContain('#2'); // Swift Guad is 2nd of 2: "Petit" (2 texts) is not ranked
    expect(page.textContent).toContain('3 to do');
  });

  it('hides artists with few texts from the table until asked, and sorts by a column', async () => {
    const fixture = await render();
    const page = fixture.nativeElement as HTMLElement;
    const names = () => [...page.querySelectorAll('tbody th')].map((th) => th.textContent!.trim());
    expect(names()).toEqual(['Hugo TSR', 'Swift Guad']); // rich end rhymes, highest first
    (page.querySelector('.few input') as HTMLInputElement).click();
    fixture.detectChanges();
    expect(names()[0]).toBe('Petit');
    const multis = [...page.querySelectorAll('thead button')].find((b) => b.textContent!.includes('Multisyllabics per line'))!;
    (multis as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(names()).toEqual(['Petit', 'Swift Guad', 'Hugo TSR']);
  });

  it('starts the analysis of every text', async () => {
    const fixture = await render();
    const button = [...(fixture.nativeElement as HTMLElement).querySelectorAll('button')].find((b) =>
      b.textContent!.includes('Analyse every text'),
    )!;
    button.click();
    await fixture.whenStable();
    expect(started).toBe(1);
  });
});
