"""`rimes eval`: the detector against your verdicts (eval/verdicts.jsonl), with a history to compare settings.

One verdict per line, positions in the text (characters, as Python counts them):
  {"texte": "<id>", "a": [start, end], "b": [start, end], "verdict": "rime" | "rime_pas", "note": "…"}
A verdict is "found" when a detected rhyme at or above the default strength covers both passages (in any order).
Distance is not filtered here: this measures the detector, not the display.
"""

import json
import time

from .config import ROOT

VERDICTS = ROOT / "eval" / "verdicts.jsonl"
HISTORY = ROOT / "eval" / "historique.jsonl"


def _overlap(x, y) -> bool:
    return x[0] < y[1] and y[0] < x[1]


def run_eval(moteur) -> dict:
    lines = [l for l in VERDICTS.read_text("utf-8").splitlines() if l.strip()] if VERDICTS.exists() else []
    verdicts = [json.loads(l) for l in lines]
    if not verdicts:
        print("Aucun verdict encore (eval/verdicts.jsonl est vide). Ils arrivent quand tu valides ou rejettes des rimes.")
        return {}
    threshold = moteur.cfg["affichage"]["seuil_defaut"]
    cache = {}
    tp = fn = fp = tn = 0
    for v in verdicts:
        tid = v["texte"]
        if tid not in cache:
            song = moteur.corpus.get(tid)
            res = moteur.compute(song["lyrics_plain"] or "")
            sy = res.sylls
            cache[tid] = (song["lyrics_plain"], [((sy[r.a[0]].start, sy[r.a[1]].end), (sy[r.b[0]].start, sy[r.b[1]].end), r)
                                                for r in res.rimes if r.strength >= threshold])
        text, rhymes = cache[tid]
        a, b = v["a"], v["b"]
        hit = next((r for ra, rb, r in rhymes if (_overlap(ra, a) and _overlap(rb, b)) or (_overlap(ra, b) and _overlap(rb, a))), None)
        ok = (hit is not None) == (v["verdict"] == "rime")
        if v["verdict"] == "rime":
            tp, fn = tp + (hit is not None), fn + (hit is None)
        else:
            fp, tn = fp + (hit is not None), tn + (hit is None)
        mark = "✓" if ok else "✗"
        got = f"trouvée ({hit.type}, {hit.strength:.2f})" if hit else "pas trouvée"
        print(f"{mark} {v['verdict']:8s} « {text[a[0]:a[1]]} » / « {text[b[0]:b[1]]} » : {got}  {v.get('note', '')}")
    found_true = tp / (tp + fn) if tp + fn else None
    precision = tp / (tp + fp) if tp + fp else None
    summary = {"quand": time.strftime("%Y-%m-%d %H:%M"), "config": moteur.cfg["_hash"], "code": moteur.code_version,
               "verdicts": len(verdicts), "rappel": found_true, "precision": precision,
               "faux_positifs": fp, "oublis": fn}
    pct = lambda x: "–" if x is None else f"{x:.0%}"  # noqa: E731
    print(f"\nRappel (rimes que tu entends et que je trouve) : {pct(found_true)}   "
          f"Précision (mes rimes qui sont justes) : {pct(precision)}   oublis {fn} · faux positifs {fp}")
    previous = None
    if HISTORY.exists():
        hist = [json.loads(l) for l in HISTORY.read_text("utf-8").splitlines() if l.strip()]
        previous = hist[-1] if hist else None
    if previous:
        print(f"Avant ({previous['quand']}, config {previous['config']}) : rappel {pct(previous['rappel'])}, "
              f"précision {pct(previous['precision'])}")
    with HISTORY.open("a", encoding="utf-8") as f:
        f.write(json.dumps(summary, ensure_ascii=False) + "\n")
    return summary
