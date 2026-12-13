"""Rhyme finder: you write a line, it proposes the best DIFFERENT rhymes for its ending, found in the corpus.

Same engine as the search by sound (search.chercher), then grouped: twenty lines ending in « ailleurs » are one
candidate (with its best lines as examples), not twenty. Your own last word is not proposed back.
Each example comes with a bit of its text around it, and the passage it rhymed with there (the detector's own end
rhyme for that line, from the `rhyme` table) is marked.
"""

import re
import unicodedata

from .search import chercher


def _key(fragment: str) -> str:
    """« Pas d'heure, » and « pas d’heure » are the same rhyme."""
    s = unicodedata.normalize("NFC", fragment).lower().replace("’", "'")
    s = re.sub(r"[^\w' -]", " ", s)
    return re.sub(r"\s+", " ", s).strip(" '-")


def _word_start(line: str, i: int) -> int:
    """The rhyme starts mid-word (« tou[jours] »): show the whole word."""
    while i > 0 and (line[i - 1].isalnum() or (line[i - 1] in "-" and i > 1 and line[i - 2].isalnum())):
        i -= 1
    return i


def _u16(line: str, i: int) -> int:
    """JavaScript counts UTF-16 units."""
    return len(line[:i].encode("utf-16-le")) // 2


def _contexte(moteur, ex: dict) -> list[dict]:
    """The lines around an example, the example's own line marked `courant`, and the passage it rhymes with in its
    text marked `partenaire` (its strongest rhyme at the default view that ends where the line ends)."""
    cfg = moteur.cfg
    db, tid, vidx = moteur.db, ex["text_id"], ex["vers_idx"]
    avant, apres, largeur = cfg["recherche"]["contexte_avant"], cfg["recherche"]["contexte_apres"], cfg["recherche"]["contexte_max"]
    lines = db.execute("SELECT vers_idx, start_char, end_char, ligne FROM fin WHERE text_id = ? AND vers_idx BETWEEN ? AND ?"
                       " ORDER BY vers_idx", (tid, vidx - largeur, vidx + largeur)).fetchall()
    here = next((l for l in lines if l[0] == vidx), None)
    if here is None:
        return []
    start, end = here[1], here[2]
    dmax = cfg["affichage"]["distance_max_defaut"] or 10**6
    # The rhyme whose one side ends in this line's rhyming part, and the other side elsewhere.
    row = db.execute(
        """SELECT CASE WHEN a_end_char BETWEEN ? AND ? THEN b_start_char ELSE a_start_char END,
                  CASE WHEN a_end_char BETWEEN ? AND ? THEN b_end_char ELSE a_end_char END
           FROM rhyme WHERE text_id = ? AND type != 'identite' AND strength >= ? AND distance BETWEEN 1 AND ?
             AND ((a_end_char BETWEEN ? AND ? AND NOT b_end_char BETWEEN ? AND ?)
               OR (b_end_char BETWEEN ? AND ? AND NOT a_end_char BETWEEN ? AND ?))
           ORDER BY position = 'finale' DESC, strength DESC, n_syll DESC LIMIT 1""",
        (start, end, start, end, tid, cfg["affichage"]["seuil_defaut"], dmax,
         start + ex["_debut_py"], end, start, end, start + ex["_debut_py"], end, start, end)).fetchone()
    partner = None
    if row:
        partner = next((l for l in lines if l[1] <= row[0] < l[2] + 1), None)
    lo, hi = vidx - avant, vidx + apres
    if partner:
        lo, hi = min(lo, partner[0]), max(hi, partner[0])
    out = []
    for v, s, e, ligne in lines:
        if not lo <= v <= hi:
            continue
        item = {"ligne": ligne, "courant": v == vidx, "marque": None, "partenaire": None}
        if v == vidx:
            item["marque"] = [ex["debut"], ex["fin"]]
        if partner and v == partner[0]:
            a, b = max(0, row[0] - s), min(len(ligne), row[1] - s)
            item["partenaire"] = [_u16(ligne, a), _u16(ligne, b)]
        out.append(item)
    return out


def trouver(moteur, phrase: str, n: int = 5, exemples: int = 3) -> dict:
    r = moteur.cfg["recherche"]
    heard, found = chercher(moteur, phrase, limite=r["finder_lignes"], force_min=r["finder_force_min"])
    groups: dict[str, dict] = {}
    for t in found:
        if t.meme_mot:
            continue
        t.debut = _word_start(t.ligne, t.debut)
        frag = t.ligne[t.debut:t.fin]
        key = _key(frag)
        if not key:
            continue
        g = groups.get(key)
        if g is None:
            g = groups[key] = {"rime": frag.strip(" ,;.!?"), "force": t.force, "n": t.n, "ipa": t.ipa, "vers": 0,
                               "artistes": set(), "exemples": []}
        g["vers"] += 1
        g["artistes"].add(t.artiste)
        if t.force > g["force"]:
            g.update(force=t.force, n=t.n, ipa=t.ipa)
        # examples: the strongest lines, one per artist first
        if len(g["exemples"]) < exemples and all(e["artiste"] != t.artiste for e in g["exemples"]):
            ex = t.dict()
            ex["_debut_py"] = t.debut
            g["exemples"].append(ex)
    ranked = sorted(groups.values(), key=lambda g: (-g["force"], -g["n"], -len(g["artistes"])))
    out = []
    for g in ranked[:n]:
        g["artistes"] = len(g["artistes"])
        for ex in g["exemples"]:
            ex["contexte"] = _contexte(moteur, ex)
            del ex["_debut_py"]
        out.append(g)
    return {"phrase": phrase, "ipa": " ".join("".join((*s.onset, s.nucleus, *s.coda)) for s in heard),
            "candidats": out, "autres": max(0, len(ranked) - n)}
