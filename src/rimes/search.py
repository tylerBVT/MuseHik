"""Search by sound: type « hameur », get every indexed line whose ending rhymes with it, mixed across artists.

The query is read like a line of lyrics (same phonetics, same e muets), then compared from the end with each line
ending of the index (table `fin`), with the detector's own score: the longer the run of matching vowels, the closer
the consonants after the last vowel, the stronger. Only the lines whose last vowel sounds the same are compared.
"""

import json
from dataclasses import dataclass

from .detect import Detecteur, Syl


@dataclass
class Trouve:
    text_id: str
    artiste: str
    titre: str
    vers_idx: int
    ligne: str
    debut: int  # matched part, characters from the start of the line
    fin: int
    start_char: int  # the line in the original text
    force: float
    n: int  # syllables that rhyme with the query
    ipa: str
    couplet_pos: int
    rime_n: int | None  # longest end rhyme the detector found on this line in its own text
    meme_mot: bool

    def dict(self) -> dict:
        """For JavaScript: debut/fin in UTF-16 units (what JS string indexes count)."""
        d = self.__dict__.copy()
        u16 = lambda i: len(self.ligne[:i].encode("utf-16-le")) // 2  # noqa: E731
        d["debut"], d["fin"] = u16(self.debut), u16(self.fin)
        return d


def _split(ipa: str) -> list[str]:
    from .phonemes import parse_ipa
    return parse_ipa(ipa)[0] if ipa else []


def query_syllables(moteur, requete: str) -> list[Syl]:
    res = moteur.compute(requete)
    return [s for s in res.sylls if not s.back]


def chercher(moteur, requete: str, limite: int = 60, force_min: float | None = None,
             artistes: list[str] | None = None) -> tuple[list[Syl], list[Trouve]]:
    cfg = moteur.cfg
    q = query_syllables(moteur, requete)
    if not q:
        return q, []
    det = Detecteur(cfg, moteur.sons, moteur.lex)
    sim, vmin = moteur.sons.sim, det.vmin
    force_min = cfg["recherche"]["force_min"] if force_min is None else force_min
    cle = moteur.sons.classe_voyelle(q[-1].nucleus)
    sql = ("SELECT f.text_id, t.artist, t.title, f.vers_idx, f.ligne, f.start_char, f.copy_key, f.syllabes, f.couplet_pos,"
           " f.rime_n FROM fin f JOIN text t ON t.id = f.text_id WHERE f.cle = ?")
    params: list = [cle]
    if artistes:
        sql += " AND (" + " OR ".join("t.artist LIKE ?" for _ in artistes) + ")"
        params += [f"%{a}%" for a in artistes]
    split_cache: dict[str, tuple] = {}

    def parts(ipa: str) -> tuple:
        if ipa not in split_cache:
            split_cache[ipa] = tuple(_split(ipa))
        return split_cache[ipa]

    best: dict[tuple, Trouve] = {}
    qlen = len(q)
    for tid, artist, title, vidx, ligne, start, copy_key, packed, cpos, rime_n in moteur.db.execute(sql, params):
        raw = json.loads(packed)
        run = 0
        while run < min(qlen, len(raw)) and sim(q[-1 - run].nucleus, raw[-1 - run][1]) >= vmin:
            run += 1
        if run == 0:
            continue
        cand = [Syl(gi=0, vers=0, token=0, onset=parts(o), nucleus=nu, coda=parts(co), start=s, end=e,
                    word_final=True, back=False, conf=c, norm=w) for o, nu, co, c, w, s, e in raw[-run:]]
        force, _ = det._score(q[-run:], cand)
        same = cand[-1].norm == q[-1].norm
        if same:
            force *= cfg["score"]["identite_facteur"]
        if force < force_min:
            continue
        key = (tid, copy_key or vidx)  # a refrain line counts once per text
        if key in best and best[key].force >= force:
            continue
        best[key] = Trouve(tid, artist or "?", title or "?", vidx, ligne, cand[0].start, cand[-1].end, start,
                           round(force, 3), run, " ".join("".join((*s.onset, s.nucleus, *s.coda)) for s in cand),
                           cpos, rime_n, same)
    return q, _melanger(list(best.values()), cfg["recherche"]["palier"])[:limite]


def _melanger(found: list[Trouve], palier: float) -> list[Trouve]:
    """Strongest first, but within a strength step (0.05) the artists take turns, so one prolific artist doesn't
    fill the first page."""
    found.sort(key=lambda t: -t.force)
    seen: dict[str, int] = {}
    turn = {}
    for t in found:
        turn[id(t)] = seen.get(t.artiste, 0)
        seen[t.artiste] = turn[id(t)] + 1
    return sorted(found, key=lambda t: (-int(t.force / palier), turn[id(t)], -t.force))
