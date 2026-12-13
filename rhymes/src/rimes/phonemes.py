"""The French phoneme inventory, IPA parsing, and how close two sounds are (articulatory features)."""

import csv
import io
import re
import unicodedata
from functools import lru_cache

VOYELLES = {"a", "e", "ɛ", "i", "o", "ɔ", "u", "y", "ø", "œ", "ə", "ɑ̃", "ɛ̃", "ɔ̃", "œ̃"}
SEMI_VOYELLES = {"j", "w", "ɥ"}
LIQUIDES = {"l", "ʁ"}
OBSTRUANTES = {"p", "b", "t", "d", "k", "g", "f", "v"}
CONSONNES = {"p", "b", "t", "d", "k", "g", "f", "v", "s", "z", "ʃ", "ʒ", "m", "n", "ɲ", "ŋ", "l", "ʁ", "x"} | SEMI_VOYELLES
INVENTAIRE = VOYELLES | CONSONNES

# Symbols espeak (or a hand-typed table) may produce, brought back to the French inventory.
_RAMENER = {
    "ɡ": "g", "r": "ʁ", "ɹ": "ʁ", "ɾ": "ʁ", "R": "ʁ", "ɪ": "i", "ʊ": "u", "ʌ": "œ", "æ": "a", "ɐ": "a", "ɜ": "œ",
    "ɑ": "a", "ɒ": "ɔ", "θ": "s", "ð": "z", "ç": "ʃ", "ɬ": "l", "ɫ": "l", "ᵻ": "i", "ɨ": "i", "ɵ": "ø", "ɘ": "ə",
    "ɚ": "œʁ", "ɝ": "œʁ", "ɲ": "ɲ", "ʎ": "j", "ɟ": "g", "c": "k", "β": "v", "ɣ": "g", "χ": "ʁ", "ʀ": "ʁ",
}
_NASALE = {"a": "ɑ̃", "ɑ": "ɑ̃", "o": "ɔ̃", "ɔ": "ɔ̃", "e": "ɛ̃", "ɛ": "ɛ̃", "œ": "œ̃", "ø": "œ̃", "i": "ɛ̃", "u": "ɔ̃", "y": "œ̃"}
_IGNORER = set("ˈˌːˑ.‿-_ ʰʲʷ'ʔh|‖") | {"̩", "̚"}


def parse_ipa(s: str) -> tuple[list[str], int]:
    """IPA text -> phoneme list (nasal vowels kept as one item). Returns (phonemes, number of unknown symbols)."""
    s = unicodedata.normalize("NFD", re.sub(r"\([a-z]{2,3}(-[a-z]+)?\)", "", s))  # espeak's (en)…(fr) language switches
    out: list[str] = []
    unknown = 0
    for ch in s:
        if ch == "̃":  # combining tilde: nasalises the previous vowel
            if out and out[-1] + ch in VOYELLES:
                out[-1] = out[-1] + ch
            elif out and out[-1] in _NASALE:
                out[-1] = _NASALE[out[-1]]
            continue
        if ch in _IGNORER or unicodedata.category(ch).startswith("M"):
            continue
        mapped = _RAMENER.get(ch, ch)
        for m in mapped:
            if m in INVENTAIRE:
                out.append(m)
            else:
                unknown += 1
    return [unicodedata.normalize("NFC", p) for p in out], unknown


def to_ipa(phonemes) -> str:
    return "".join(phonemes)


class Sons:
    """Similarity (0..1) between two phonemes or two consonant sequences, from the frozen feature table."""

    def __init__(self, cfg: dict):
        rows = list(csv.reader(io.StringIO(cfg["_traits_csv"])))
        names = rows[0][1:]
        self.vecs = {unicodedata.normalize("NFC", r[0]): dict(zip(names, map(int, r[1:]))) for r in rows[1:]}
        t = cfg["traits"]
        self.f_v, self.f_c = t["voyelles"], t["consonnes"]
        s = cfg["score"]
        self.hard_v, self.hard_c = s["durete_voyelles"], s["durete_consonnes"]
        self.empty_vs_full = s["coda_vide_contre_pleine"]
        p = cfg["phonetique"]
        self.equiv_sim = p["similarite_equivalentes"]
        self.classe = {}
        for group in p["voyelles_equivalentes"]:
            for v in group:
                self.classe[unicodedata.normalize("NFC", v)] = unicodedata.normalize("NFC", group[0])
        self.sim = lru_cache(maxsize=None)(self._sim)
        self.seq_sim = lru_cache(maxsize=None)(self._seq_sim)

    def classe_voyelle(self, v: str) -> str:
        return self.classe.get(v, v)

    def _feat_sim(self, a: str, b: str, feats, hardness) -> float:
        va, vb = self.vecs.get(a), self.vecs.get(b)
        if va is None or vb is None:
            return 0.0
        d = sum(abs(va[f] - vb[f]) for f in feats) / (2 * len(feats))
        return (1 - d) ** hardness

    def _sim(self, a: str, b: str) -> float:
        if a == b:
            return 1.0
        av, bv = a in VOYELLES, b in VOYELLES
        if av != bv:
            return 0.0
        if av:
            if self.classe_voyelle(a) == self.classe_voyelle(b):
                return self.equiv_sim
            return self._feat_sim(a, b, self.f_v, self.hard_v)
        return self._feat_sim(a, b, self.f_c, self.hard_c)

    def _seq_sim(self, a: tuple, b: tuple) -> float:
        """Consonant clusters: edit distance where a substitution costs (1 - similarity)."""
        if a == b:
            return 1.0
        if not a or not b:
            return self.empty_vs_full
        n, m = len(a), len(b)
        dp = [[0.0] * (m + 1) for _ in range(n + 1)]
        for i in range(1, n + 1):
            dp[i][0] = i
        for j in range(1, m + 1):
            dp[0][j] = j
        for i in range(1, n + 1):
            for j in range(1, m + 1):
                dp[i][j] = min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + 1 - self.sim(a[i - 1], b[j - 1]))
        return max(0.0, 1 - dp[n][m] / max(n, m))
