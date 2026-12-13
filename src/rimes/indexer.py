"""`rimes indexer`: analyse every French text of the archive once, so the rhyme index (table `fin`) covers them all.

A text already analysed with the same lyrics, settings and detector code is skipped, so you can stop it (Ctrl+C)
and start it again, or rerun it after adding texts: only what changed is redone.
"""

import json
import time


def indexer(moteur, limite: int | None = None, machine: bool = False) -> None:
    """machine=True (MuseHik): one JSON line per step instead of sentences."""
    say = (lambda **kv: print(json.dumps(kv, ensure_ascii=False), flush=True)) if machine else None
    ids = moteur.corpus.all_ids("fr")
    db = moteur.db
    done = {r[0] for r in db.execute("SELECT text_id FROM indexe WHERE config_hash = ? AND code_version = ?",
                                     (moteur.cfg["_hash"], moteur.code_version))}
    todo = [t for t in ids if t not in done]
    if limite:
        todo = todo[:limite]
    if say:
        say(etape="debut", total=len(todo), deja=len(done & set(ids)), textes=len(ids))
    else:
        print(f"{len(ids)} textes en français, {len(done & set(ids))} déjà indexés, {len(todo)} à faire.", flush=True)
    t0, errors = time.time(), []
    for k, tid in enumerate(todo, 1):
        try:
            moteur.analyse(tid, use_cache=False, keep_payload=False)
        except Exception as e:  # one broken text must not stop the night
            errors.append((tid, repr(e)))
        if say:
            if k % 5 == 0 or k == len(todo):
                say(etape="texte", fait=k, total=len(todo), erreurs=len(errors))
        elif k % 20 == 0 or k == len(todo):
            per = (time.time() - t0) / k
            print(f"  {k}/{len(todo)}  {per:.1f} s par texte, reste ~{(len(todo) - k) * per / 60:.0f} min", flush=True)
    if say:
        for tid, e in errors:
            say(etape="erreur", texte=tid, message=e)
    elif errors:
        print(f"\n{len(errors)} textes en erreur :")
        for tid, e in errors[:30]:
            print(f"  {tid}  {e}")
    # Rows of texts removed from the archive, and the space freed by replaced analyses.
    known = set(ids)
    gone = [(t,) for (t,) in db.execute("SELECT text_id FROM indexe") if t not in known]
    for table in ("fin", "rhyme", "metric", "indexe", "syllable", "token", "vers", "section"):
        db.executemany(f"DELETE FROM {table} WHERE text_id = ?", gone)
    # Page data made with older settings or code is never served again.
    db.execute("DELETE FROM analysis WHERE config_hash != ? OR code_version != ?",
               (moteur.cfg["_hash"], moteur.code_version))
    db.commit()
    if todo:
        db.execute("VACUUM")
    n = db.execute("SELECT COUNT(*), COUNT(DISTINCT text_id) FROM fin").fetchone()
    if say:
        return say(etape="fin", vers=n[0], textes=n[1], erreurs=len(errors))
    print(f"\nIndex : {n[0]} vers de {n[1]} textes.")
