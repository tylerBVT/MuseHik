"""The whole chain for one text: segment -> phonetics -> syllables -> rhymes -> measures -> payload (+ rimes.db)."""

import hashlib
import json
from dataclasses import dataclass
from pathlib import Path

from .config import public, resolve_path
from .corpus import Corpus
from .detect import Detecteur, build_syllables
from .espeak import Espeak
from .lexique import Lexique
from .metrics import measures
from .phonemes import Sons, to_ipa
from .phonetize import Phonetiseur
from .segment import segment
from .store import connect

PACKAGE = Path(__file__).resolve().parent


# Only the files that change what is detected: editing the search, the stats or the pages must not re-analyse
# 1,700 texts.
ANALYSE_FILES = ("analysis.py", "config.py", "detect.py", "espeak.py", "lexique.py", "metrics.py", "phonemes.py",
                 "phonetize.py", "segment.py", "store.py", "syllables.py")
FIN_SYLLABES = 6  # syllables kept per line ending in the index


def code_version() -> str:
    h = hashlib.sha256()
    for name in ANALYSE_FILES:
        h.update((PACKAGE / name).read_bytes().replace(b"\r\n", b"\n"))  # same stamp whatever git does to line endings
    return h.hexdigest()[:10]


@dataclass
class Resultat:
    text: str
    sections: list
    vers: list
    prons: dict
    sylls: list
    rimes: list


class Moteur:
    def __init__(self, cfg: dict):
        self.cfg = cfg
        base = resolve_path(cfg["chemins"]["base"], cfg)
        base.parent.mkdir(parents=True, exist_ok=True)
        self.db = connect(base)
        self._corpus = None
        self._lex = None
        self.sons = Sons(cfg)
        self.espeak = Espeak(cfg["chemins"]["espeak"], self.db)
        self.code_version = code_version()
        self._run_id = None

    @property
    def corpus(self) -> Corpus:
        if self._corpus is None:
            self._corpus = Corpus(self.cfg["chemins"]["vault"])
        return self._corpus

    @property
    def lex(self) -> Lexique:
        if self._lex is None:
            self._lex = Lexique(resolve_path(self.cfg["chemins"]["lexique"], self.cfg))
        return self._lex

    @property
    def run_id(self) -> int:
        if self._run_id is None:
            cur = self.db.execute(
                "INSERT INTO run (code_version, config_hash, config_json) VALUES (?, ?, ?)",
                (self.code_version, self.cfg["_hash"], json.dumps(public(self.cfg), ensure_ascii=False)))
            self._run_id = cur.lastrowid
        return self._run_id

    def default_view(self, r) -> bool:
        """What the page shows before you touch the sliders (measures are computed on this view)."""
        aff = self.cfg["affichage"]
        dmax = aff["distance_max_defaut"]
        return r.strength >= aff["seuil_defaut"] and (not dmax or r.distance <= dmax)

    # ---------- pure computation (no database writes) ----------
    def compute(self, text: str) -> Resultat:
        cfg = self.cfg
        sections, vers = segment(text, cfg)
        ph = Phonetiseur(cfg, self.lex, self.espeak)
        prons, pending = {}, []
        for v in vers:
            for t in v.tokens:
                p = ph.word(t.norm, t.clitic)
                if p is None:
                    pending.append(((v.idx, t.idx), t.norm))
                else:
                    prons[(v.idx, t.idx)] = p
        resolved = ph.resolve()
        for key, norm in pending:
            prons[key] = resolved[norm]
        for v in vers:
            for t in v.tokens:
                if not t.clitic:
                    prons[(v.idx, t.idx)] = ph.apply_e_muet(prons[(v.idx, t.idx)], t.surface)
        sylls = build_syllables(vers, prons, cfg)
        rimes = Detecteur(cfg, self.sons, self.lex).detect(sylls, vers)
        return Resultat(text, sections, vers, prons, sylls, rimes)

    # ---------- one archived text, cached ----------
    def analyse(self, text_id: str, use_cache: bool = True, keep_payload: bool = True) -> dict:
        """keep_payload=False (the indexer): fill the tables but don't cache the page data (~1 MB a text); the
        highlighter computes it on its first click."""
        song = self.corpus.get(text_id)
        key = (text_id, song["_sha256"], self.cfg["_hash"], self.code_version)
        if use_cache:
            row = self.db.execute(
                "SELECT payload FROM analysis WHERE text_id=? AND lyrics_sha256=? AND config_hash=? AND code_version=?",
                key).fetchone()
            if row:
                return json.loads(row[0])
        res = self.compute(song.get("lyrics_plain") or "")
        payload = self.payload(song, res)
        self._save(song, res, payload, keep_payload)
        return payload

    def payload(self, song: dict, res: Resultat) -> dict:
        cfg, aff = self.cfg, self.cfg["affichage"]
        text = res.text
        u16 = [0] * (len(text) + 1)  # Python counts code points, JavaScript counts UTF-16 units
        n = 0
        for i, ch in enumerate(text):
            u16[i] = n
            n += 2 if ord(ch) > 0xFFFF else 1
        u16[len(text)] = n
        sy = res.sylls
        span = lambda a, b: [u16[sy[a].start], u16[sy[b].end]]  # noqa: E731

        threshold = aff["seuil_defaut"]
        in_view = self.default_view
        weight: dict[str, float] = {}
        for r in res.rimes:
            if in_view(r):
                weight[r.family] = weight.get(r.family, 0) + r.strength
        families = sorted({r.family for r in res.rimes}, key=lambda f: (-weight.get(f, 0), f))
        palette = aff["palette"]
        fam_out, fam_index = [], {}
        for k, f in enumerate(families):
            fam_index[f] = k
            if f.startswith("="):
                color = aff["couleur_identite"]
            else:
                color = palette[k % len(palette)] if k < len(palette) else _hsl_hex((k * 137.5) % 360)
            fam_out.append({"cle": f, "label": _family_label(f), "couleur": color})

        vers_ipa = {}
        for s in sy:
            vers_ipa.setdefault(s.vers, []).append(s)
        n_syl = sum(1 for s in sy if not s.back)
        uncertain = []
        for v in res.vers:
            for t in v.tokens:
                p = res.prons.get((v.idx, t.idx))
                if p and not t.clitic and not t.is_back and p.source not in ("onomatopee",) and p.confidence < 0.75:
                    uncertain.append({"s": u16[t.start], "e": u16[t.end], "mot": t.surface, "ipa": to_ipa(p.phonemes),
                                      "conf": round(p.confidence, 2), "source": p.source})
        rimes_out = []
        for k, r in enumerate(sorted(res.rimes, key=lambda r: -r.strength)):
            rimes_out.append({
                "id": k, "a": span(*r.a), "b": span(*r.b), "sa": list(r.a), "sb": list(r.b), "fa": r.fa, "fb": r.fb,
                "t": r.type, "p": r.position, "s": r.strength, "n": r.n, "r": r.details.get("richesse"),
                "f": fam_index[r.family], "d": r.distance, "ia": r.ipa_a, "ib": r.ipa_b,
                "x": {k2: v2 for k2, v2 in r.details.items() if k2 != "richesse"},
            })
        return {
            "id": song.get("id"), "titre": song.get("title"), "artiste": song.get("artist"),
            "album": song.get("album"), "annee": song.get("year"),
            "config_hash": cfg["_hash"], "code_version": self.code_version, "unites": "utf16",
            "seuil_defaut": threshold, "distance_defaut": aff["distance_max_defaut"], "syllabes": n_syl,
            "vers": [{"s": u16[v.start], "e": u16[v.end], "kind": v.kind, "section": v.section,
                      "review": v.needs_review,
                      "ipa": " ".join(to_ipa(s.phonemes) for s in vers_ipa.get(v.idx, []) if not s.back)}
                     for v in res.vers],
            "sections": [{"s": u16[s.start], "e": u16[s.end], "kind": s.kind} for s in res.sections],
            "incertains": uncertain,
            "familles": fam_out,
            "rimes": rimes_out,
            "mesures": measures(res.rimes, n_syl, threshold, keep=in_view),
            "reglages": {k: cfg[k] for k in ("phonetique", "detection", "score")},
        }

    def _save(self, song: dict, res: Resultat, payload: dict, keep_payload: bool = True) -> None:
        db, tid, run = self.db, song["id"], self.run_id
        db.execute("INSERT OR REPLACE INTO text VALUES (?, ?, ?, ?, ?, ?, ?, 'rap')",
                   (tid, song["_json_path"], song["_sha256"], song.get("language"), song.get("artist"),
                    song.get("title"), song.get("year")))
        # The database holds the latest analysis of each text (older ones stay in `analysis`, as payloads).
        for table in ("section", "vers", "token", "syllable", "rhyme", "metric", "fin"):
            db.execute(f"DELETE FROM {table} WHERE text_id = ?", (tid,))
        db.executemany("INSERT INTO section VALUES (?, ?, ?, ?, ?, ?)",
                       [(tid, s.idx, s.kind, s.start, s.end, s.repeat_of) for s in res.sections])
        db.executemany("INSERT INTO vers VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                       [(tid, v.idx, v.section, v.start, v.end, v.kind, v.merged_lines, int(v.needs_review),
                         v.copy_key, payload["vers"][v.idx]["ipa"]) for v in res.vers])
        db.executemany("INSERT INTO token VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                       [(tid, v.idx, t.idx, t.start, t.end, t.surface, t.norm, int(t.is_back),
                         to_ipa(res.prons[(v.idx, t.idx)].phonemes), res.prons[(v.idx, t.idx)].source,
                         res.prons[(v.idx, t.idx)].confidence) for v in res.vers for t in v.tokens])
        db.executemany("INSERT INTO syllable VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                       [(tid, s.gi, s.vers, s.token, s.start, s.end, "".join(s.onset), s.nucleus, "".join(s.coda),
                         int(s.word_final), int(s.vers_final), int(s.back), s.conf) for s in res.sylls])
        sy = res.sylls
        # Far-apart rhymes are detected and shown, but not written here: at any distance they are mostly chance and
        # would make the database ~2 GB (base.distance_max_stockee, 0 = keep all).
        dstore = self.cfg["base"]["distance_max_stockee"]
        stored = [r for r in res.rimes if not dstore or r.distance <= dstore]
        db.executemany(
            "INSERT INTO rhyme (run_id, text_id, a_syl_start, a_syl_end, b_syl_start, b_syl_end, a_start_char, a_end_char,"
            " b_start_char, b_end_char, type, position, n_syll, strength, richness, family_key, distance, ipa_a, ipa_b,"
            " features_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            [(run, tid, r.a[0], r.a[1], r.b[0], r.b[1], sy[r.a[0]].start, sy[r.a[1]].end, sy[r.b[0]].start,
              sy[r.b[1]].end, r.type, r.position, r.n, r.strength, r.details.get("richesse"), r.family, r.distance,
              r.ipa_a, r.ipa_b, json.dumps(r.details)) for r in stored])
        m = payload["mesures"]
        rows = [(run, tid, "texte", None, k, v) for k, v in m.items() if not isinstance(v, dict)]
        rows += [(run, tid, "texte", None, f"richesse_{k}", v) for k, v in m["richesse_finales"].items()]
        threshold = self.cfg["affichage"]["seuil_defaut"]
        for sec in res.sections:
            ids = {s.gi for s in sy if res.vers[s.vers].section == sec.idx and not s.back}
            if not ids:
                continue
            ms = measures(res.rimes, len(ids), threshold,
                          keep=lambda r, ids=ids: r.a[0] in ids and r.b[0] in ids and self.default_view(r))
            rows += [(run, tid, "section", sec.idx, k, v) for k, v in ms.items() if not isinstance(v, dict)]
        db.executemany("INSERT INTO metric VALUES (?, ?, ?, ?, ?, ?)", rows)
        db.executemany("INSERT INTO fin VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", self._fins(tid, res))
        db.execute("INSERT OR REPLACE INTO indexe (text_id, lyrics_sha256, config_hash, code_version) VALUES (?, ?, ?, ?)",
                   (tid, song["_sha256"], self.cfg["_hash"], self.code_version))
        if keep_payload:  # only the latest page data of each text is kept
            db.execute("DELETE FROM analysis WHERE text_id = ?", (tid,))
            db.execute("INSERT INTO analysis (text_id, lyrics_sha256, config_hash, code_version, run_id, payload)"
                       " VALUES (?, ?, ?, ?, ?, ?)",
                       (tid, song["_sha256"], self.cfg["_hash"], self.code_version, run,
                        json.dumps(payload, ensure_ascii=False)))
        db.commit()


    def _fins(self, tid: str, res: Resultat) -> list[tuple]:
        """The rhyme index rows: each lyric line's ending, and the longest end rhyme shown on it."""
        sy, text = res.sylls, res.text
        best = {}
        for r in res.rimes:
            if not self.default_view(r) or r.type == "identite":
                continue
            for side, final in ((r.a, r.fa), (r.b, r.fb)):
                if final:
                    v = sy[side[1]].vers
                    if v not in best or (r.n, r.strength) > (best[v].n, best[v].strength):
                        best[v] = r
        by_vers: dict[int, list] = {}
        for s in sy:
            if not s.back:
                by_vers.setdefault(s.vers, []).append(s)
        pos_in_section: dict[int, int] = {}
        rows = []
        for v in res.vers:
            syl = by_vers.get(v.idx)
            if v.kind != "lyric" or not syl:
                continue
            pos_in_section[v.section] = pos_in_section.get(v.section, 0) + 1
            last = syl[-FIN_SYLLABES:]
            packed = [["".join(s.onset), s.nucleus, "".join(s.coda), round(s.conf, 2), s.norm,
                       s.start - v.start, s.end - v.start] for s in last]
            r = best.get(v.idx)
            rows.append((tid, v.idx, v.section, pos_in_section[v.section], v.start, v.end, text[v.start:v.end],
                         v.copy_key, json.dumps(packed, ensure_ascii=False), self.sons.classe_voyelle(last[-1].nucleus),
                         " ".join(to_ipa(s.phonemes) for s in last), r.n if r else None, r.type if r else None,
                         r.details.get("richesse") if r else None, round(r.strength, 3) if r else None))
        return rows


def _family_label(f: str) -> str:
    if f.startswith("="):
        return f"{f[1:]} (répété)"
    if f.startswith("~"):
        on, co = f[1:].split("_", 1)
        return f"{on or '∅'}…{co} (consonance)"
    if "·" in f:
        return "-".join(f.split("·"))
    return f"-{f}"


def _hsl_hex(h: float, s: float = 0.6, l: float = 0.5) -> str:
    import colorsys
    r, g, b = colorsys.hls_to_rgb(h / 360, l, s)
    return f"#{int(r * 255):02x}{int(g * 255):02x}{int(b * 255):02x}"
