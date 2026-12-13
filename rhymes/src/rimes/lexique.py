"""Lexique 3.83 (Lexique383.tsv, in the data folder: config.toml [chemins] lexique): word -> pronunciation, plus how common each rhyme sound is in French."""

import csv
import math
import pickle
import unicodedata
from collections import defaultdict
from pathlib import Path

from .syllables import syllabify

CACHE_VERSION = 2

# Lexique's phonetic alphabet -> IPA
_MAP = {"E": "ɛ", "O": "ɔ", "2": "ø", "9": "œ", "@": "ɑ̃", "5": "ɛ̃", "§": "ɔ̃", "1": "œ̃", "°": "ə", "R": "ʁ", "S": "ʃ",
        "Z": "ʒ", "N": "ɲ", "G": "ŋ", "8": "ɥ"}


def lex_to_phonemes(phon: str) -> tuple:
    return tuple(_MAP.get(c, c) for c in phon)


def sans_accents(s: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFD", s) if not unicodedata.category(c).startswith("M"))


def _build(TSV: Path):
    by_word: dict[str, dict[tuple, float]] = defaultdict(lambda: defaultdict(float))
    for row in csv.DictReader(TSV.open(encoding="utf-8"), delimiter="\t"):
        freq = float(row["freqfilms2"] or 0) + float(row["freqlivres"] or 0) * 0.2 + 0.01
        by_word[row["ortho"]][lex_to_phonemes(row["phon"])] += freq
    words = {}
    deaccented: dict[str, tuple[str, float]] = {}
    rime_freq: dict[str, float] = defaultdict(float)
    vowel_freq: dict[str, float] = defaultdict(float)
    for w, prons in by_word.items():
        total = sum(prons.values())
        ranked = sorted(prons.items(), key=lambda kv: -kv[1])
        words[w] = [(p, f / total) for p, f in ranked]
        best = ranked[0][0]
        plain = sans_accents(w)
        if plain != w and (plain not in deaccented or deaccented[plain][1] < total):
            deaccented[plain] = (w, total)
        sylls = syllabify(list(best))
        if sylls:
            _, nuc, coda = sylls[-1]
            rime_freq[nuc + "".join(coda)] += total
            for _, v, _ in sylls:
                vowel_freq[v] += total
    tot_r = sum(rime_freq.values())
    tot_v = sum(vowel_freq.values())
    return {
        "version": CACHE_VERSION,
        "mtime": TSV.stat().st_mtime,
        "words": words,
        "deaccented": {k: v[0] for k, v in deaccented.items()},
        "rime_p": {k: v / tot_r for k, v in rime_freq.items()},
        "vowel_p": {k: v / tot_v for k, v in vowel_freq.items()},
    }


class Lexique:
    def __init__(self, tsv: Path):
        TSV = Path(tsv)
        CACHE = TSV.with_name("lexique.cache.pkl")
        if not TSV.exists():
            raise FileNotFoundError(f"Lexique is missing: {TSV} (download Lexique383.tsv from lexique.org)")
        data = None
        if CACHE.exists():
            try:
                data = pickle.loads(CACHE.read_bytes())
                if data.get("version") != CACHE_VERSION or data.get("mtime") != TSV.stat().st_mtime:
                    data = None
            except Exception:
                data = None
        if data is None:
            data = _build(TSV)
            CACHE.write_bytes(pickle.dumps(data, protocol=pickle.HIGHEST_PROTOCOL))
        self.words = data["words"]
        self.deaccented = data["deaccented"]
        self.rime_p = data["rime_p"]
        self.vowel_p = data["vowel_p"]

    def lookup(self, word: str):
        """(phonemes, confidence) for the most frequent pronunciation, or None. Tries œ/oe and missing accents."""
        for cand in (word, word.replace("œ", "oe"), word.replace("oe", "œ")):
            if cand in self.words:
                prons = self.words[cand]
                return list(prons[0][0]), (1.0 if len(prons) == 1 else max(0.6, prons[0][1]))
        fixed = self.deaccented.get(word)
        if fixed:
            prons = self.words[fixed]
            return list(prons[0][0]), 0.9
        return None

    def has(self, word: str) -> bool:
        return word in self.words

    def rarete_rime(self, key: str, ref: float) -> float:
        """0 (very common rhyme sound) .. 1 (rare): -log p scaled so that p = ref gives 1."""
        p = self.rime_p.get(key, ref)
        return max(0.0, min(1.0, math.log(p) / math.log(ref)))

    def rarete_voyelles(self, vowels, ref: float) -> float:
        p = 1.0
        for v in vowels:
            p *= self.vowel_p.get(v, 0.01)
        return max(0.0, min(1.0, math.log(p) / math.log(ref)))
