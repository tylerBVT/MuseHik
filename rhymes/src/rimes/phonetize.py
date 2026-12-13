"""Word -> phonemes, with where it came from and how sure we are.

Order: your corrections (prononciations.tsv) > onomatopoeia list > anglicisms > numbers > Lexique (also with
missing accents restored) > hyphenated parts > espeak-ng. The e-muet and liaison settings are applied afterwards.
"""

import re
from dataclasses import dataclass

from num2words import num2words

from .phonemes import VOYELLES, parse_ipa

_ORDINAL = re.compile(r"^(\d+)(er|ère|ere|e|ème|eme|nd|nde)$")


@dataclass
class Pron:
    phonemes: list[str]
    source: str  # override | anglicisme | chiffres | lexique | espeak | clitique | onomatopee | vide
    confidence: float


class Phonetiseur:
    def __init__(self, cfg: dict, lexique, espeak):
        self.cfg = cfg
        self.lex = lexique
        self.espeak = espeak
        self.p = cfg["phonetique"]
        self.overrides = cfg["_listes"]["prononciations"]
        self.anglicismes = cfg["_listes"]["anglicismes"]
        self.onomatopees = cfg["_listes"]["onomatopees"]
        self.clitics = cfg["clitiques"]
        self._pending: dict[str, str] = {}

    # --- per-word, without espeak (espeak runs in one batch afterwards) ---
    def _direct(self, w: str):
        p = self.p
        bare = w.strip("'")
        for key in (w, bare):
            if key in self.overrides:
                return Pron(parse_ipa(self.overrides[key])[0], "override", 1.0)
        if bare in self.onomatopees or re.fullmatch(r"(.)\1{2,}", bare):
            return Pron([], "onomatopee", 1.0)
        if bare in self.anglicismes:
            return Pron(parse_ipa(self.anglicismes[bare])[0], "anglicisme", p["confiance_anglicisme"])
        if any(c.isdigit() for c in bare):
            return self._number(re.sub(r"[.\u00a0\u202f ]", "", bare))
        found = self.lex.lookup(bare)
        if found:
            return Pron(found[0], "lexique", found[1] * p["confiance_lexique"])
        if "-" in bare:
            parts = [self._direct(x) for x in bare.split("-") if x]
            if parts and all(x is not None for x in parts):
                return Pron([ph for x in parts for ph in x.phonemes], "lexique", min(x.confidence for x in parts))
        if "'" in bare:
            joined = bare.replace("'", "")
            found = self.lex.lookup(joined)
            if found:
                return Pron(found[0], "lexique", found[1] * 0.9)
        return None

    def _number(self, w: str):
        m = _ORDINAL.match(w)
        try:
            words = num2words(int(m.group(1)), lang="fr", to="ordinal") if m else (
                num2words(int(w), lang="fr") if w.isdigit() else None)
        except (ValueError, OverflowError):
            words = None
        if not words:
            return None
        phon = []
        for part in re.split(r"[\s-]+", words):
            found = self.lex.lookup(part)
            if not found:
                return None
            phon += found[0]
        return Pron(phon, "chiffres", self.p["confiance_chiffres"])

    def word(self, norm: str, clitic: bool = False) -> Pron | None:
        """None means: ask espeak (call resolve() after queuing every word)."""
        if clitic:
            return Pron(parse_ipa(self.clitics.get(norm.rstrip("'"), ""))[0], "clitique", 1.0)
        pron = self._direct(norm)
        if pron is None:
            self._pending[norm] = norm.strip("'").replace("'", "").replace("-", " ")
        return pron

    def resolve(self) -> dict[str, Pron]:
        """Runs espeak once for all unknown words."""
        if not self._pending:
            return {}
        ipa = self.espeak.batch(self._pending.values())
        out = {}
        for norm, query in self._pending.items():
            phon, unknown = parse_ipa(ipa.get(query, ""))
            conf = self.p["confiance_espeak"] * (0.5 if unknown else 1.0)
            out[norm] = Pron(phon, "espeak", conf) if phon else Pron([], "vide", 0.0)
        self._pending.clear()
        return out

    # --- settings applied after lookup ---
    def apply_e_muet(self, pron: Pron, surface: str) -> Pron:
        p = self.p
        phon = list(pron.phonemes)
        n_vowels = sum(1 for x in phon if x in VOYELLES)
        if p["e_muet_interne"] == "muet" and n_vowels > 1:
            kept = [x for x in phon if x != "ə"]
            if any(x in VOYELLES for x in kept):
                phon = kept
        if p["e_muet_final"] == "prononce":
            s = surface.lower().rstrip("'’")
            if re.search(r"[^aeiouyéèêàâîôû]es?$", s) and phon and phon[-1] not in VOYELLES:
                phon.append("ə")
        return Pron(phon, pron.source, pron.confidence)
