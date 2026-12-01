import { TestBed } from '@angular/core/testing';
import { LyricsArtist } from './lyrics-artist';
import { ArtistSong } from './lyrics.service';

const song = (id: string, title: string, extra: Partial<ArtistSong> = {}): ArtistSong => ({
  id, title, artist: 'PLK', album: 'Enna', year: 2019, duration: 180, releaseType: 'album', releases: 1,
  variant: false, instrumental: false, state: null, ...extra,
});

const SONGS = [
  song('a', 'Décembre'),
  song('b', 'Pas les mêmes', { state: 'synced' }),
  song('c', 'Décembre (Live)', { variant: true }),
  song('d', 'Décembre (Instrumental)', { instrumental: true, state: 'instrumental' }),
  song('e', 'Nouveau', { state: 'not_found' }),
];

describe('LyricsArtist', () => {
  let posted: unknown[];
  let queued: unknown[];

  beforeEach(async () => {
    posted = [];
    queued = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
      const path = new URL(url).pathname + new URL(url).search;
      const send = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
      if (path === '/api/lyrics/artists/queue') {
        if (init.method === 'POST') {
          const a = JSON.parse(String(init.body));
          queued.push(a);
          return send([{ ...a, status: 'waiting', songs: 0, processed: 0, found: 0, notFound: 0, skippedSaved: 0, error: null }]);
        }
        return send([]);
      }
      if (path.startsWith('/api/lyrics/artists?q=')) return send([{ id: 42, name: 'PLK', picture: '', albums: 4, fans: 1000 }]);
      if (path === '/api/lyrics/artists/42/songs') return send({ artist: { id: 42, name: 'PLK' }, songs: SONGS });
      if (path === '/api/lyrics/jobs' && init.method === 'POST') {
        posted.push(JSON.parse(String(init.body)));
        return send({ id: 'j', status: 'done', total: 2, processed: 2, found: 0, synced: 0, instrumental: 0, notFound: 0, cached: 0, skipped: 0, errors: 0, current: null, results: [], error: null }, 202);
      }
      return send({ tracks: {}, missing: 0, job: null });
    });
    await TestBed.configureTestingModule({ imports: [LyricsArtist] }).compileComponents();
  });
  afterEach(() => vi.unstubAllGlobals());

  async function openPlk() {
    const fixture = TestBed.createComponent(LyricsArtist);
    const el = fixture.nativeElement as HTMLElement;
    await fixture.whenStable();
    const input = el.querySelector('input[type="search"]') as HTMLInputElement;
    input.value = 'plk';
    input.dispatchEvent(new Event('input'));
    (el.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit'));
    await new Promise((r) => setTimeout(r, 0));
    await fixture.whenStable();
    (el.querySelector('.artist') as HTMLButtonElement).click();
    await new Promise((r) => setTimeout(r, 0));
    await fixture.whenStable();
    return { fixture, el };
  }

  it('lists the songs, ticks only those still missing lyrics, hides other versions', async () => {
    const { el } = await openPlk();
    const titles = [...el.querySelectorAll('.list li .title')].map((t) => t.textContent?.trim());
    expect(titles).toEqual(['Décembre', 'Pas les mêmes', 'Décembre (Instrumental)', 'Nouveau']);
    const boxes = [...el.querySelectorAll<HTMLInputElement>('.list li input')];
    expect(boxes.map((b) => b.checked)).toEqual([true, false, false, true]);
    expect(boxes.map((b) => b.disabled)).toEqual([false, true, true, false]);
    expect(el.querySelector('.buttons .action')?.textContent).toContain('Get lyrics for 2 songs');
  });

  it('sends the chosen songs with their metadata to the pipeline', async () => {
    const { el, fixture } = await openPlk();
    (el.querySelector('.buttons .action') as HTMLButtonElement).click();
    await new Promise((r) => setTimeout(r, 0));
    await fixture.whenStable();
    expect(posted).toEqual([
      {
        songs: [
          { title: 'Décembre', artist: 'PLK', album: 'Enna', duration: 180, year: 2019 },
          { title: 'Nouveau', artist: 'PLK', album: 'Enna', duration: 180, year: 2019 },
        ],
        force: false,
      },
    ]);
  });

  it('shows other versions on demand, not ticked', async () => {
    const { el, fixture } = await openPlk();
    const toggle = el.querySelector('.tools input[type="checkbox"]') as HTMLInputElement;
    toggle.click();
    await fixture.whenStable();
    const live = [...el.querySelectorAll('.list li')].find((li) => li.textContent?.includes('(Live)'));
    expect(live?.querySelector('input')?.checked).toBe(false);
    expect(live?.textContent).toContain('other version');
  });

  it('"+ Add to list" queues the whole artist and shows it in the download list', async () => {
    const fixture = TestBed.createComponent(LyricsArtist);
    const el = fixture.nativeElement as HTMLElement;
    await fixture.whenStable();
    const input = el.querySelector('input[type="search"]') as HTMLInputElement;
    input.value = 'plk';
    input.dispatchEvent(new Event('input'));
    (el.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit'));
    await new Promise((r) => setTimeout(r, 0));
    await fixture.whenStable();
    (el.querySelector('.artist-item .add') as HTMLButtonElement).click();
    await new Promise((r) => setTimeout(r, 0));
    await fixture.whenStable();
    expect(queued).toEqual([{ id: 42, name: 'PLK', picture: '' }]);
    expect(el.querySelector('.queue')?.textContent).toContain('PLK');
    expect(el.querySelector('.queue')?.textContent).toContain('Waiting');
    expect(el.querySelector('.artist-item .add')?.textContent).toContain('In the list');
  });
});
