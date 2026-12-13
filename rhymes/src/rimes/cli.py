"""`rimes` command line. Run `uv run rimes --help`."""

import argparse
import io
import json
import sys
from collections import Counter

from . import config as config_mod
from .config import ROOT

EVAL_LIST = ROOT / "eval" / "textes.txt"


def _eval_ids() -> list[str]:
    if not EVAL_LIST.exists():
        return []
    return [l.split("#")[0].strip() for l in EVAL_LIST.read_text("utf-8").splitlines() if l.split("#")[0].strip()]


def _ids(args) -> list[str]:
    ids = list(args.ids or [])
    if getattr(args, "eval", False):
        ids += _eval_ids()
    if not ids:
        sys.exit("Give text ids, or --eval for the texts listed in eval/textes.txt")
    return ids


def _utf8_stdout():
    if isinstance(sys.stdout, io.TextIOWrapper):
        sys.stdout.reconfigure(encoding="utf-8")


def main(argv=None) -> None:
    _utf8_stdout()
    ap = argparse.ArgumentParser(prog="rimes", description="Détecteur de rimes (entrepôt de rimes)")
    ap.add_argument("--set", action="append", default=[], metavar="section.cle=valeur",
                    help="change a setting for this run only (repeatable)")
    sub = ap.add_subparsers(dest="cmd", required=True)

    for name, help_ in (("analyse", "analyse texts and store the results in rimes.db"),
                        ("html", "analyse texts and write the highlighter pages in out/"),
                        ("incertains", "words whose pronunciation is a guess, most frequent first")):
        p = sub.add_parser(name, help=help_)
        p.add_argument("ids", nargs="*")
        p.add_argument("--eval", action="store_true", help="the texts of eval/textes.txt")
        p.add_argument("--no-cache", action="store_true")
    p = sub.add_parser("json", help="analyse one text and print the result as JSON (used by MuseHik)")
    p.add_argument("id")
    p.add_argument("--vault", help="lyrics archive folder (overrides config)")
    p.add_argument("--no-cache", action="store_true")
    p.add_argument("--si-analyse", action="store_true",
                   help="only if already analysed with the current settings, else exit code 3 (MuseHik opening a text)")
    p = sub.add_parser("cherche", help="find text ids by title or artist")
    p.add_argument("mots")
    sub.add_parser("eval", help="compare the detection with your verdicts (eval/verdicts.jsonl)")
    p = sub.add_parser("indexer", help="analyse every French text of the archive and fill the rhyme index")
    p.add_argument("--limite", type=int, help="stop after this many texts (to try)")
    p.add_argument("--json", action="store_true", help="progress as JSON lines (used by MuseHik)")
    p.add_argument("--vault", help="lyrics archive folder (overrides config)")
    p = sub.add_parser("etat", help="how many texts are analysed with the current settings")
    p.add_argument("--json", action="store_true")
    p.add_argument("--vault", help="lyrics archive folder (overrides config)")
    p = sub.add_parser("son", help="every indexed line whose ending rhymes with a sound: rimes son \"hameur\"")
    p.add_argument("requete")
    p.add_argument("--limite", type=int)
    p.add_argument("--force-min", type=float)
    p.add_argument("--artiste", action="append", help="only these artists (repeatable, part of the name is enough)")
    p.add_argument("--json", action="store_true", help="machine output (used by MuseHik)")
    p = sub.add_parser("trouve", help="rhyme finder: the best different rhymes for the end of a line")
    p.add_argument("phrase")
    p.add_argument("-n", type=int, default=5, help="how many candidates")
    p.add_argument("--json", action="store_true", help="machine output (used by MuseHik)")
    p = sub.add_parser("stats", help="per-artist numbers: rich rhymes, multisyllabics, density")
    p.add_argument("artistes", nargs="*", help="compare only these (part of the name is enough)")
    p.add_argument("--tri", default="riches", help="column to sort by (riches, multis_par_vers, longueur_multi…)")
    p.add_argument("--textes-min", type=int, help="leave out artists with fewer texts (default: stats.textes_min)")
    p.add_argument("--json", action="store_true")

    args = ap.parse_args(argv)
    try:
        cfg = config_mod.load(args.set)
    except config_mod.ConfigError as e:
        sys.exit(str(e))
    if getattr(args, "vault", None):
        cfg["chemins"]["vault"] = args.vault

    from .analysis import Moteur

    moteur = Moteur(cfg)
    # MuseHik may read while "Analyse every text" writes: wait for the other one instead of failing at once.
    moteur.db.execute("PRAGMA busy_timeout = 60000")
    # The personal journal never takes part in the index, the searches or the stats.
    from .etat import purger_journal
    purger_journal(moteur)

    if args.cmd == "cherche":
        for r in moteur.corpus.search(args.mots):
            print(f"{r['id']}  {r['artist']} — {r['title']}  ({r['album']})")
        return

    if args.cmd == "json":
        from .etat import is_analysed
        try:
            if args.si_analyse and not is_analysed(moteur, args.id):
                sys.exit(3)
            payload = moteur.analyse(args.id, use_cache=not args.no_cache)
            purger_journal(moteur)  # a journal text: its rhymes are shown, but it stays out of the index
        except KeyError as e:
            print(json.dumps({"error": str(e)}), file=sys.stderr)
            sys.exit(2)
        sys.stdout.write(json.dumps(payload, ensure_ascii=False))
        return

    if args.cmd == "eval":
        from .evaluate import run_eval
        run_eval(moteur)
        return

    if args.cmd == "indexer":
        from .indexer import indexer
        indexer(moteur, args.limite, machine=args.json)
        return

    if args.cmd == "etat":
        from .etat import etat
        e = etat(moteur)
        if args.json:
            sys.stdout.write(json.dumps(e))
        else:
            print(f"{e['analyses']} textes analysés sur {e['textes']} ({e['anciens']} avec d'anciens réglages), "
                  f"{e['vers']} vers dans l'index.")
        return

    if args.cmd == "son":
        from .search import chercher
        q, found = chercher(moteur, args.requete, args.limite or cfg["recherche"]["limite"], args.force_min,
                            args.artiste)
        heard = " ".join("".join((*s.onset, s.nucleus, *s.coda)) for s in q)
        if args.json:
            sys.stdout.write(json.dumps({"requete": args.requete, "ipa": heard, "resultats": [t.dict() for t in found]},
                                        ensure_ascii=False))
            return
        n_index = moteur.db.execute("SELECT COUNT(*) FROM fin").fetchone()[0]
        print(f"« {args.requete} » se lit /{heard}/ · {len(found)} vers (index : {n_index} vers)\n")
        for t in found:
            line = t.ligne[:t.debut] + "[" + t.ligne[t.debut:t.fin] + "]" + t.ligne[t.fin:]
            print(f"{t.force:.2f}  {t.n} syl  {t.artiste} — {t.titre}\n      {line.strip()}")
        return

    if args.cmd == "trouve":
        from .finder import trouver
        res = trouver(moteur, args.phrase, args.n)
        if args.json:
            sys.stdout.write(json.dumps(res, ensure_ascii=False))
            return
        print(f"« {args.phrase} » se lit /{res['ipa']}/\n")
        for k, c in enumerate(res["candidats"], 1):
            print(f"{k}. {c['rime']}   force {c['force']:.2f} · {c['n']} syl · /{c['ipa']}/ · "
                  f"{c['vers']} vers, {c['artistes']} artiste(s)")
            for e in c["exemples"]:
                print(f"     ({e['artiste']} — {e['titre']})")
                for l in e["contexte"]:
                    mark = "→" if l["courant"] else ("~" if l["partenaire"] else " ")
                    print(f"       {mark} {l['ligne'].strip()}")
        return

    if args.cmd == "stats":
        from .stats import par_artiste
        from .stats import COLONNES
        rows = par_artiste(moteur, args.artistes or None, args.textes_min)
        rows.sort(key=lambda r: -r.get(args.tri, 0))
        if args.json:
            sys.stdout.write(json.dumps({"artistes": rows, "colonnes": COLONNES,
                                         "textes_min": cfg["stats"]["textes_min"]}, ensure_ascii=False))
            return
        print(f"{'artiste':24s} textes   riches  suff.  pauvres  multis/vers  long. multi  multis 4+  densité  internes")
        for r in rows:
            print(f"{r['artiste'][:24]:24s} {r['textes']:6d}  {r['riches']:6.0%} {r['suffisantes']:6.0%} "
                  f"{r['pauvres']:7.0%}  {r['multis_par_vers']:11.2f}  {r['longueur_multi']:11.2f}  "
                  f"{r['multis_longues']:9.0%}  {r['densite']:7.0%}  {r['internes']:8.0%}")
        print("\nRiches / suff. / pauvres : part des rimes de fin de vers. Comptées au seuil et à la distance par défaut.")
        return

    ids = _ids(args)
    if args.cmd == "incertains":
        counts: Counter = Counter()
        sample = {}
        for tid in ids:
            for u in moteur.analyse(tid, use_cache=not args.no_cache)["incertains"]:
                k = u["mot"].lower()
                counts[k] += 1
                sample[k] = u
        print("mot\tfois\tipa devinée\tsource\tconfiance   (corrige dans config/prononciations.tsv)")
        for w, c in counts.most_common(80):
            u = sample[w]
            print(f"{w}\t{c}\t{u['ipa']}\t{u['source']}\t{u['conf']}")
        return

    payloads = []
    for tid in ids:
        pl = moteur.analyse(tid, use_cache=not args.no_cache)
        payloads.append(pl)
        m = pl["mesures"]
        print(f"{pl['artiste']} — {pl['titre']}: {len(pl['rimes'])} rimes stockées, {m['rimes']} au seuil "
              f"{pl['seuil_defaut']}, densité {m['densite']}, longueur moy. {m['longueur_moyenne']}, "
              f"internes {m['part_interne']}")
    if args.cmd == "html":
        from .html import write_pages

        song_texts = {tid: moteur.corpus.get(tid)["lyrics_plain"] for tid in ids}
        index = write_pages(payloads, song_texts, cfg)
        print(f"\nOuvre : {index}")


if __name__ == "__main__":
    main()
