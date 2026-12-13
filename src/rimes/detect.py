"""Syllables of each vers, then every rhyme between two passages: exact, assonance, consonance, multi, identity.

How it works: two passages rhyme when, read backwards from the end of a word on each side, their vowels keep
matching. The longest matching run (up to multi_max_syllabes) gives a multisyllabic rhyme; one syllable gives an
exact rhyme or an assonance; same consonants around different vowels gives a consonance. Each candidate gets a
strength 0..1 from the [score] weights. Distance between the two passages never changes the strength.
"""

from dataclasses import dataclass, field

from .phonemes import VOYELLES, to_ipa
from .syllables import ortho_spans, syllabify


@dataclass
class Syl:
    gi: int
    vers: int
    token: int
    onset: tuple
    nucleus: str
    coda: tuple
    start: int
    end: int
    word_final: bool
    back: bool
    conf: float
    norm: str
    vers_final: bool = False

    @property
    def phonemes(self):
        return list(self.onset) + [self.nucleus] + list(self.coda)


@dataclass
class Rime:
    a: tuple  # (first global syllable index, last global syllable index)
    b: tuple
    type: str  # exacte | assonance | consonance | multi | identite
    position: str  # finale | interne | mixte
    strength: float
    n: int
    richness: int
    family: str
    distance: int
    fa: bool
    fb: bool
    ipa_a: str
    ipa_b: str
    details: dict = field(default_factory=dict)


def build_syllables(vers_list, prons: dict, cfg: dict) -> list[Syl]:
    """prons: {(vers idx, token idx): Pron}. Clitics and vowel-less bits stick to the next word."""
    liaison_on = cfg["phonetique"]["liaisons"] == "obligatoires"
    liaisons = cfg["liaisons_obligatoires"]
    out: list[Syl] = []
    for v in vers_list:
        if v.kind != "lyric":
            continue
        carry: list[str] = []
        prev_norm = None
        first_of_vers = len(out)
        for t in v.tokens:
            pron = prons.get((v.idx, t.idx))
            if pron is None or pron.source in ("onomatopee", "vide"):
                carry, prev_norm = [], None
                continue
            phon = list(pron.phonemes)
            if t.clitic or not any(p in VOYELLES for p in phon):
                carry += phon
                continue
            if liaison_on and not carry and prev_norm in liaisons and phon[0] in VOYELLES:
                phon = [liaisons[prev_norm]] + phon
            phon = carry + phon
            carry = []
            sylls = syllabify(phon)
            spans = ortho_spans(t.surface, len(sylls)) or [(0, t.end - t.start)] * len(sylls)
            for k, (on, nu, co) in enumerate(sylls):
                s, e = spans[k]
                out.append(Syl(len(out), v.idx, t.idx, on, nu, co, t.start + s, t.start + e,
                               k == len(sylls) - 1, t.is_back, pron.confidence, t.norm))
            prev_norm = t.norm
        mine = [s for s in out[first_of_vers:] if not s.back]
        if mine:
            mine[-1].vers_final = True
    return out


class Detecteur:
    def __init__(self, cfg: dict, sons, lexique):
        self.cfg = cfg
        self.sons = sons
        self.lex = lexique
        d, s = cfg["detection"], cfg["score"]
        self.vmin = d["similarite_voyelle_min"]
        self.maxsyl = d["multi_max_syllabes"]
        self.mono_min = d["mono_interne_min_phonemes"]
        self.cons_min = d["consonance_min_consonnes"]
        self.cons_int_min = d["consonance_interne_min_consonnes"]
        self.fmin = d["force_min_stockee"]
        self.outils = set(d["mots_outils"])
        self.w = {k: s[k] for k in ("voyelle", "coda", "attaque", "longueur", "rarete")}
        self.wsum = sum(self.w.values()) or 1.0
        self.s = s
        self.rich = cfg["richesse"]

    # ---------- scoring ----------
    def _same_tail(self, wa: list[Syl], wb: list[Syl]) -> int:
        """Identical phonemes counted from the end (vowels of the same class count as identical)."""
        pa = [p for s in wa for p in s.phonemes][::-1]
        pb = [p for s in wb for p in s.phonemes][::-1]
        n = 0
        for x, y in zip(pa, pb):
            same = x == y or (x in VOYELLES and y in VOYELLES and self.sons.classe_voyelle(x) == self.sons.classe_voyelle(y))
            if not same:
                break
            n += 1
        return n

    def _score(self, wa: list[Syl], wb: list[Syl], consonance: bool = False) -> tuple[float, dict]:
        sim, seq = self.sons.sim, self.sons.seq_sim
        n = len(wa)
        # A consonance (rouge / rage) is the same consonants around a DIFFERENT vowel: that vowel is not a fault.
        pairs = list(zip(wa, wb))[:-1] if consonance else list(zip(wa, wb))
        V = sum(sim(a.nucleus, b.nucleus) for a, b in pairs) / len(pairs) if pairs else 1.0
        C = seq(wa[-1].coda, wb[-1].coda) ** self.s["durete_coda"]  # the rhyme proper: what follows the last vowel
        O = sum(seq(a.onset, b.onset) for a, b in zip(wa, wb)) / n
        lp = self.s["longueur_pleine"]
        Lf = min(1.0, (n - 1) / max(1, lp - 1))
        ref = self.s["rarete_reference"]
        if n == 1:
            R = (self.lex.rarete_rime(wa[0].nucleus + "".join(wa[0].coda), ref)
                 + self.lex.rarete_rime(wb[0].nucleus + "".join(wb[0].coda), ref)) / 2
        else:
            R = self.lex.rarete_voyelles([s.nucleus for s in wa], ref)
        w = self.w
        base = (w["voyelle"] * V + w["coda"] * C + w["attaque"] * O + w["longueur"] * Lf + w["rarete"] * R) / self.wsum
        if n > 1 and seq(wa[-1].coda, wb[-1].coda) < 0.5:
            base *= self.s["multi_coda_differente"]
        conf = sum(min(a.conf, b.conf) for a, b in zip(wa, wb)) / n
        base *= 1 - self.s["poids_confiance"] * (1 - conf)
        return base, {"V": round(V, 3), "C": round(C, 3), "O": round(O, 3), "L": round(Lf, 3), "R": round(R, 3),
                      "conf": round(conf, 3)}

    def _richness_label(self, k: int) -> str:
        r = self.rich
        if k >= r["riche"]:
            return "riche"
        if k >= r["suffisante"]:
            return "suffisante"
        if k >= r["pauvre"]:
            return "pauvre"
        return "aucune"

    # ---------- candidates ----------
    def _window(self, A, B, i, j, same_vers):
        sim = self.sons.sim
        run = 0
        while run < self.maxsyl and i - run >= 0 and j - run >= 0:
            if same_vers and j - run <= i:
                break
            if sim(A[i - run].nucleus, B[j - run].nucleus) < self.vmin:
                break
            run += 1
        sa, sb = A[i], B[j]
        fa, fb = sa.vers_final, sb.vers_final
        identity = sa.norm == sb.norm
        d = self.cfg["detection"]
        if not d["fin_sur_e_muet"] and (sa.nucleus == "ə" or sb.nucleus == "ə"):
            return None
        # Ending on a little word (les, est, qui…): refused, except for a long multi ("d'un nudiste / des instrus qui").
        shortest = 1
        if not d["fin_sur_mot_outil"] and (sa.norm in self.outils or sb.norm in self.outils):
            shortest = d["fin_sur_mot_outil_multi_min"]
            if not shortest or run < shortest:
                return None

        if run == 0:  # consonance: same consonants around different vowels (amar / amour)
            need = self.cons_min if (fa or fb) else self.cons_int_min
            if sa.coda and sa.onset == sb.onset and sa.coda == sb.coda and len(sa.onset) + len(sa.coda) >= need:
                ext = 1
                while (ext < self.maxsyl and i - ext >= 0 and j - ext >= 0 and not (same_vers and j - ext <= i)
                       and sim(A[i - ext].nucleus, B[j - ext].nucleus) >= self.vmin):
                    ext += 1
                wa, wb = A[i - ext + 1:i + 1], B[j - ext + 1:j + 1]
                strength, det = self._score(wa, wb, consonance=True)
                strength *= self.s["consonance_facteur"]
                kind = "consonance"
                if identity:
                    kind, strength = "identite", strength * self.s["identite_facteur"]
                return self._make(wa, wb, kind, strength, det)
            return None

        # Every length that holds, from `shortest` to the whole run. Pieces that rhyme side by side are ONE rhyme
        # (18ème bombe / tiennent bon): we keep the longest window, at least as strong as its best piece.
        strengths = []
        for n in range(shortest, run + 1):
            wa, wb = A[i - n + 1:i + 1], B[j - n + 1:j + 1]
            if n == 1 and not (fa and fb) and self._same_tail(wa, wb) < self.mono_min:
                continue
            strengths.append((n, *self._score(wa, wb)))
        if not strengths:
            return None
        n, _, det = strengths[-1]
        strength = max(s for _, s, _ in strengths)
        wa, wb = A[i - n + 1:i + 1], B[j - n + 1:j + 1]
        if identity:
            kind, strength = "identite", strength * self.s["identite_facteur"]
        elif n >= 2:
            kind = "multi"
        elif self.sons.classe_voyelle(sa.nucleus) == self.sons.classe_voyelle(sb.nucleus) and sa.coda == sb.coda:
            kind = "exacte"
        else:
            kind = "assonance"
        return self._make(wa, wb, kind, strength, det)

    def _make(self, wa, wb, kind, strength, det):
        # same-word rhymes are kept on their strength before weakening, so they can be shown (in grey)
        before = strength / self.s["identite_facteur"] if kind == "identite" and self.s["identite_facteur"] else strength
        if before < self.fmin:
            return None
        cv = self.sons.classe_voyelle
        if kind == "multi":
            family = "·".join(cv(s.nucleus) for s in wa)
        elif kind == "exacte":
            family = cv(wa[-1].nucleus) + "".join(wa[-1].coda)
        elif kind == "assonance":
            family = cv(wa[-1].nucleus)
        elif kind == "consonance":
            family = "~" + "".join(wa[-1].onset) + "_" + "".join(wa[-1].coda)
        else:
            family = "=" + wa[-1].norm
        fa, fb = wa[-1].vers_final, wb[-1].vers_final
        position = "finale" if fa and fb else ("mixte" if fa or fb else "interne")
        tail = self._same_tail(wa, wb)
        det["richesse"] = self._richness_label(tail)
        return Rime(a=(wa[0].gi, wa[-1].gi), b=(wb[0].gi, wb[-1].gi), type=kind, position=position,
                    strength=round(strength, 4), n=len(wa), richness=tail, family=family, distance=0, fa=fa, fb=fb,
                    ipa_a=" ".join(to_ipa(s.phonemes) for s in wa), ipa_b=" ".join(to_ipa(s.phonemes) for s in wb),
                    details=det)

    def _prune(self, cands: list[Rime]) -> list[Rime]:
        """A rhyme whose two sides sit inside a bigger rhyme's two sides is a piece of it and is dropped. Two pieces
        that rhyme side by side make a RICHER rhyme (18ème bombe / tiennent bon): the bigger one takes the best
        strength, plus a bonus from the second best (score.bonus_fusion)."""
        kept: list[Rime] = []
        pieces: dict[int, list[float]] = {}
        for c in sorted(cands, key=lambda r: (-(r.a[1] - r.a[0] + r.b[1] - r.b[0]), -r.strength)):
            outer = next((k for k in kept if k.a[0] <= c.a[0] and c.a[1] <= k.a[1]
                          and k.b[0] <= c.b[0] and c.b[1] <= k.b[1]), None)
            if outer is None:
                kept.append(c)
                pieces[id(c)] = [c.strength]
            elif c.type != "identite" and outer.type != "identite":
                pieces[id(outer)].append(c.strength)
        bonus = self.s["bonus_fusion"]
        for k in kept:
            best = sorted(pieces[id(k)], reverse=True)
            if len(best) > 1:
                k.strength = min(1.0, best[0] + bonus * (1 - best[0]) * best[1])
        return kept

    def detect(self, sylls: list[Syl], vers_list) -> list[Rime]:
        d = self.cfg["detection"]
        by_vers: dict[int, list[Syl]] = {}
        for s in sylls:
            if self.cfg["decoupage"]["ignorer_backs"] and s.back:
                continue
            by_vers.setdefault(s.vers, []).append(s)
        order = [v.idx for v in vers_list if v.kind == "lyric" and by_vers.get(v.idx)]
        rank = {vi: k for k, vi in enumerate(order)}
        key = {v.idx: v.copy_key for v in vers_list}
        ends = {vi: [k for k, s in enumerate(by_vers[vi]) if s.word_final] for vi in order}
        out: list[Rime] = []
        for ai, va in enumerate(order):
            for vb in order[ai:]:
                dist = rank[vb] - rank[va]
                if d["fenetre_vers"] and dist > d["fenetre_vers"]:
                    break
                if va != vb and not d["comparer_copies"] and key[va] and key[va] == key[vb]:
                    continue  # a refrain line and its own copy
                A, B = by_vers[va], by_vers[vb]
                cands = []
                for i in ends[va]:
                    for j in ends[vb]:
                        if va == vb and j <= i:
                            continue
                        r = self._window(A, B, i, j, va == vb)
                        if r:
                            r.distance = dist
                            cands.append(r)
                out += self._prune(cands)
        return out
