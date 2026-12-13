"""Who rhymes richest, who stacks the most multisyllabics: per-artist numbers from the indexed texts.

Everything is counted at the default view (the strength and distance a page starts with), like the page measures.
Artists with few texts are noisy: below `stats.textes_min` they are left out.
"""


# What each number means, for people (shown by `rimes stats` and the "Lyrics analysis" page).
COLONNES = {
    "riches": "End-of-line rhymes that are rich (3 or more identical sounds, from the end)",
    "suffisantes": "End-of-line rhymes that are sufficient (2 identical sounds)",
    "pauvres": "End-of-line rhymes that are poor (1 identical sound)",
    "multis_par_vers": "Multisyllabic rhymes per line (one pair of passages that rhyme = 1)",
    "longueur_multi": "Average length of a multisyllabic rhyme, in syllables",
    "multis_longues": "Share of long multisyllabics (4 syllables or more, stats.multi_longue_min)",
    "rimes_par_vers": "Rhymes of every kind, per line",
    "densite": "Density: share of the syllables that rhyme (average of the texts)",
    "internes": "Share of the rhymes inside the line (not at its end)",
}


def par_artiste(moteur, artistes: list[str] | None = None, textes_min: int | None = None) -> list[dict]:
    cfg = moteur.cfg
    aff = cfg["affichage"]
    textes_min = cfg["stats"]["textes_min"] if textes_min is None else textes_min
    dmax = aff["distance_max_defaut"] or 10**9
    db = moteur.db
    q = """
    SELECT t.artist,
      COUNT(DISTINCT t.id),
      SUM(r.position = 'finale' AND r.richness = 'riche'), SUM(r.position = 'finale' AND r.richness = 'suffisante'),
      SUM(r.position = 'finale' AND r.richness = 'pauvre'), SUM(r.position = 'finale'),
      SUM(r.type = 'multi'), AVG(CASE WHEN r.type = 'multi' THEN r.n_syll END),
      SUM(r.type = 'multi' AND r.n_syll >= ?), COUNT(r.id),
      SUM(r.position = 'interne')
    FROM text t JOIN rhyme r ON r.text_id = t.id
    WHERE r.strength >= ? AND r.distance <= ? AND r.type != 'identite'
    GROUP BY t.artist"""
    long_min = cfg["stats"]["multi_longue_min"]
    rows = {r[0]: r for r in db.execute(q, (long_min, aff["seuil_defaut"], dmax))}
    lines = dict(db.execute("SELECT t.artist, COUNT(*) FROM fin f JOIN text t ON t.id = f.text_id GROUP BY t.artist"))
    density = dict(db.execute("SELECT t.artist, AVG(m.value) FROM metric m JOIN text t ON t.id = m.text_id"
                              " WHERE m.scope = 'texte' AND m.name = 'densite' GROUP BY t.artist"))
    out = []
    for artist, (_, n_text, rich, suff, poor, finals, multi, multi_len, long_multi, total, internal) in rows.items():
        if artistes and not any(a.lower() in (artist or "").lower() for a in artistes):
            continue
        if n_text < textes_min and not artistes:
            continue
        n_lines = lines.get(artist, 0) or 1
        out.append({
            "artiste": artist, "textes": n_text, "vers": n_lines,
            "riches": rich / finals if finals else 0, "suffisantes": suff / finals if finals else 0,
            "pauvres": poor / finals if finals else 0,
            "multis_par_vers": multi / n_lines, "multis_part": multi / total if total else 0,
            "longueur_multi": multi_len or 0, "multis_longues": long_multi / multi if multi else 0,
            "internes": internal / total if total else 0, "densite": density.get(artist, 0) or 0,
            "rimes_par_vers": total / n_lines,
        })
    return out
