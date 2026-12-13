import { TestBed } from '@angular/core/testing';
import { NavService } from '../../core/nav.service';
import { RhymeFinder } from './rhyme-finder';

const hit = (ligne: string, rime: string, artiste: string) => ({
  text_id: 'abcdef0123456789', artiste, titre: 'Un titre', vers_idx: 3, ligne,
  debut: ligne.indexOf(rime), fin: ligne.indexOf(rime) + rime.length, start_char: 0, force: 0.9, n: 3,
  ipa: 'fɛʁ œ̃ tuʁ', couplet_pos: 1, rime_n: null, meme_mot: false,
  contexte: [
    { ligne: 'Je vais couper court', courant: false, marque: null, partenaire: [15, 20] },
    { ligne, courant: true, marque: [ligne.indexOf(rime), ligne.indexOf(rime) + rime.length], partenaire: null },
  ],
});

describe('RhymeFinder', () => {
  let asked: string[];

  beforeEach(async () => {
    asked = [];
    localStorage.removeItem('musehik.rhymeFinder.last');
    vi.stubGlobal('fetch', async (url: string) => {
      const u = new URL(url);
      if (u.pathname !== '/api/lyrics/rhymes/find') return new Response(JSON.stringify({ tracks: {}, missing: 0, job: null }));
      asked.push(`${u.searchParams.get('q')}|${u.searchParams.get('n')}`);
      return new Response(JSON.stringify({
        phrase: u.searchParams.get('q'), ipa: 'ʁvjɛ̃ dʁɛ œ̃ ʒuʁ', autres: 7,
        candidats: [{ rime: 'faire un tour', force: 0.9, n: 3, ipa: 'fɛʁ œ̃ tuʁ', vers: 2, artistes: 2,
          exemples: [hit('Viens donc faire un tour', 'faire un tour', 'Alkpote'), hit('Tu m’emmènes faire un tour', 'faire un tour', 'IAM')] }],
      }));
    });
    await TestBed.configureTestingModule({ imports: [RhymeFinder] }).compileComponents();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('finds rhymes for the last line written, shows them, and opens an example on its line', async () => {
    const fixture = TestBed.createComponent(RhymeFinder);
    fixture.detectChanges();
    const page = fixture.nativeElement as HTMLElement;
    const box = page.querySelector('textarea')!;
    box.value = 'Première ligne\nJe reviendrai un jour';
    box.dispatchEvent(new Event('input'));
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await fixture.whenStable();
    fixture.detectChanges();

    expect(asked).toEqual(['Je reviendrai un jour|5']);
    expect(page.querySelector('.rhyme')!.textContent).toBe('faire un tour');
    expect(page.querySelector('.examples mark:not(.partner)')!.textContent).toBe('faire un tour');
    expect(page.querySelector('.examples mark.partner')!.textContent).toBe('court');
    expect(page.querySelector('.excerpt')!.textContent).toContain('Je vais couper court');
    expect(page.querySelectorAll('.example').length).toBe(2);

    (page.querySelector('.more') as HTMLButtonElement).click();
    await fixture.whenStable();
    expect(asked.at(-1)).toBe('Je reviendrai un jour|10');

    const nav = TestBed.inject(NavService);
    (page.querySelector('.example') as HTMLButtonElement).click();
    expect(nav.view()).toEqual({ page: 'lyrics', id: 'abcdef0123456789', line: 'Viens donc faire un tour' });
  });
});
