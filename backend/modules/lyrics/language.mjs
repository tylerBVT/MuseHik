// Simple language detection for lyrics: the writing system first, then the most frequent common words.
// Good enough to sort an archive; not a linguistic tool. Pure (unit-tested).

const SCRIPTS = [
  ['ja', /[぀-ヿ]/g], // kana: Japanese (checked before Han, which Japanese also uses)
  ['ko', /[가-힯]/g],
  ['zh', /[一-鿿]/g],
  ['ru', /[Ѐ-ӿ]/g],
  ['ar', /[؀-ۿ]/g],
  ['he', /[֐-׿]/g],
  ['el', /[Ͱ-Ͽ]/g],
  ['hi', /[ऀ-ॿ]/g],
];

const STOPWORDS = {
  fr: 'je tu il elle on nous vous ils elles le la les un une des du de et est pas que qui dans pour sur avec mais ma mon mes ta ton tes ce cette ça suis sont plus tout comme quand moi toi rien jamais',
  en: 'i you he she we they the a an and is are not that what in on for with but my your me it this be was all when no so do just like know can love',
  es: 'yo tú el ella nosotros los las un una y es no que en por para con pero mi tu me te lo se como más todo cuando eres soy esta',
  pt: 'eu você ele ela nós os as um uma e é não que em por para com mas meu minha seu sua me te se como mais tudo quando sou está',
  it: 'io tu lui lei noi il lo la gli le un una e è non che in per con ma mio mia tuo tua mi ti si come più tutto quando sono',
  de: 'ich du er sie wir ihr der die das ein eine und ist nicht dass in auf für mit aber mein dein mich dich es so wie wenn auch noch nur',
};
const sets = Object.fromEntries(Object.entries(STOPWORDS).map(([lang, words]) => [lang, new Set(words.split(' '))]));

/** ISO 639-1 code ("fr", "en"...) of a text, or null when it is too short or unclear. */
export function detectLanguage(text) {
  const t = String(text ?? '').replace(/\[\d+:\d+(?:\.\d+)?\]/g, ' '); // LRC timestamps
  const letters = (t.match(/\p{L}/gu) ?? []).length;
  if (letters < 20) return null;
  for (const [lang, re] of SCRIPTS) {
    if ((t.match(re) ?? []).length / letters > 0.3) return lang;
  }
  const words = t.toLowerCase().replace(/[’']/g, ' ').match(/\p{L}+/gu) ?? [];
  const counts = Object.fromEntries(Object.keys(sets).map(l => [l, 0]));
  for (const w of words) for (const [lang, set] of Object.entries(sets)) if (set.has(w)) counts[lang]++;
  const [best, second] = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  if (best[1] < 3 || best[1] < second[1] * 1.3) return null;
  return best[0];
}
