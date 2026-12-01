import { describe, expect, it } from 'vitest';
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
