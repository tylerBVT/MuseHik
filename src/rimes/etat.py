"""What is analysed already (for MuseHik: show the rhymes at once, and the "Lyrics analysis" page).

Kept out of analysis.py on purpose: only the files listed in analysis.ANALYSE_FILES make the detector's version, and
changing them means re-analysing the corpus.
"""


def is_analysed(moteur, text_id: str) -> bool:
    """Analysed with the current settings and detector: its page data is cached, or it is in the index."""
    song = moteur.corpus.get(text_id)
    key = (text_id, song["_sha256"], moteur.cfg["_hash"], moteur.code_version)
    return any(moteur.db.execute(
        f"SELECT 1 FROM {table} WHERE text_id=? AND lyrics_sha256=? AND config_hash=? AND code_version=?", key
    ).fetchone() for table in ("analysis", "indexe"))


# Every table filled by an analysis, except `analysis` (the page data, kept so a journal text reopens with its rhymes).
TABLES_INDEX = ("fin", "rhyme", "metric", "indexe", "syllable", "token", "vers", "section")


def purger_journal(moteur) -> int:
    """Removes the personal journal's texts from the index tables: analysing one by hand (`rimes json`) fills them
    like any text, and a text can be moved to the journal after it was indexed. Returns how many texts were removed."""
    journal = moteur.corpus.journal_ids()
    if not journal:
        return 0
    found = [(t,) for (t,) in moteur.db.execute("SELECT text_id FROM indexe") if t in journal]
    if not found:
        return 0
    for table in TABLES_INDEX:
        moteur.db.executemany(f"DELETE FROM {table} WHERE text_id = ?", found)
    moteur.db.commit()
    return len(found)


def etat(moteur) -> dict:
    """How much of the archive is analysed with the current settings (the "Lyrics analysis" page)."""
    ids = set(moteur.corpus.all_ids("fr"))
    current = {t for (t,) in moteur.db.execute("SELECT text_id FROM indexe WHERE config_hash=? AND code_version=?",
                                             (moteur.cfg["_hash"], moteur.code_version))} & ids
    older = {t for (t,) in moteur.db.execute("SELECT text_id FROM indexe")} & ids
    lines = moteur.db.execute("SELECT COUNT(*) FROM fin").fetchone()[0]
    return {"textes": len(ids), "analyses": len(current), "anciens": len(older - current), "vers": lines,
            "config_hash": moteur.cfg["_hash"], "code_version": moteur.code_version}

