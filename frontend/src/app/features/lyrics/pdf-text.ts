/**
 * The text of a PDF, read in the browser with pdf.js (loaded only when a PDF is imported). Lines come back as in the
 * page; a bigger vertical gap than usual becomes an empty line (a new paragraph or verse), and bare page numbers
 * ("12", "- 12 -", "Page 12", "12 / 800") are dropped.
 */

/** What pdf.js gives for each piece of text on a page. */
export type PdfItem = { str: string; hasEOL?: boolean; transform?: number[] };

const PAGE_NUMBER = /^\s*(?:page\s*)?[-–—]?\s*\d{1,4}\s*[-–—]?\s*(?:(?:\/|sur|of)\s*\d{1,4})?\s*$/i;
/** A line step this much bigger than the page's usual one is a paragraph break. */
const GAP = 1.6;

/** One page's items -> its lines (with '' for paragraph breaks). */
export function linesFromItems(items: PdfItem[]): string[] {
  const lines: { text: string; y: number | null }[] = [];
  let text = '';
  let y: number | null = null;
  const end = () => {
    lines.push({ text: text.replace(/\s+/g, ' ').trim(), y });
    text = '';
    y = null;
  };
  for (const item of items) {
    if (y === null && item.str.trim() && item.transform) y = item.transform[5];
    text += item.str;
    if (item.hasEOL) end();
  }
  if (text.trim()) end();
  const kept = lines.filter((l) => l.text);
  while (kept.length && PAGE_NUMBER.test(kept[0].text)) kept.shift();
  while (kept.length && PAGE_NUMBER.test(kept.at(-1)!.text)) kept.pop();

  const steps: number[] = [];
  for (let i = 1; i < kept.length; i++) {
    const a = kept[i - 1].y;
    const b = kept[i].y;
    if (a !== null && b !== null && a > b) steps.push(a - b);
  }
  const usual = steps.length ? [...steps].sort((p, q) => p - q)[Math.floor(steps.length / 2)] : 0;
  const out: string[] = [];
  kept.forEach((line, i) => {
    const prev = kept[i - 1];
    if (prev && usual && prev.y !== null && line.y !== null && prev.y - line.y > usual * GAP) out.push('');
    out.push(line.text);
  });
  return out;
}

/** The whole PDF as text. `onPage(done, total)` follows the reading (an 800-page PDF takes a few seconds). */
export async function pdfToText(file: File, onPage?: (done: number, total: number) => void): Promise<string> {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdf.worker.min.mjs', document.baseURI).href;
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  const doc = await task.promise;
  const pages: string[] = [];
  try {
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      pages.push(linesFromItems(content.items as PdfItem[]).join('\n'));
      page.cleanup();
      onPage?.(n, doc.numPages);
    }
  } finally {
    await task.destroy(); // frees the worker and the file's memory
  }
  return pages.filter(Boolean).join('\n');
}
