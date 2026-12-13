import { describe, expect, it } from 'vitest';
import { linesFromItems, PdfItem } from './pdf-text';

/** A line of a PDF page at height y, maybe in several pieces. */
const line = (y: number, ...pieces: string[]): PdfItem[] =>
  pieces.map((str, i) => ({ str, hasEOL: i === pieces.length - 1, transform: [1, 0, 0, 1, 72, y] }));

describe('linesFromItems', () => {
  it('rebuilds the lines, turns a big vertical gap into an empty line, drops page numbers', () => {
    const items = [
      ...line(800, '- 12 -'),
      ...line(760, "J'écris la nuit ", 'quand tout dort'),
      ...line(745, 'Les mots tombent comme des pierres'),
      ...line(730, 'Et moi je compte'),
      // a paragraph break: twice the usual step
      ...line(700, 'Nouveau jour,  nouvelle page'),
      ...line(685, 'Le béton me parle'),
      ...line(40, 'Page 12 / 800'),
    ];
    expect(linesFromItems(items)).toEqual([
      "J'écris la nuit quand tout dort",
      'Les mots tombent comme des pierres',
      'Et moi je compte',
      '',
      'Nouveau jour, nouvelle page',
      'Le béton me parle',
    ]);
  });

  it('a page with only a number is empty', () => {
    expect(linesFromItems(line(40, '37'))).toEqual([]);
  });
});
