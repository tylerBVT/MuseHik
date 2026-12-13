"""The rhyme detector on small hand-made texts (real Lexique + espeak, results database in a temp folder)."""

import pytest

from rimes import config
from rimes.analysis import Moteur
from rimes.phonemes import parse_ipa
from rimes.syllables import ortho_spans, syllabify


@pytest.fixture(scope="module")
def moteur(tmp_path_factory):
    mp = pytest.MonkeyPatch()
    mp.setenv("RIMES_BASE", str(tmp_path_factory.mktemp("db") / "test.db"))
    yield Moteur(config.load())
    mp.undo()


def pairs(moteur, text, **filters):
    res = moteur.compute(text)
    sy = res.sylls
    out = []
    for r in res.rimes:
        if all(getattr(r, k) == v for k, v in filters.items()):
            out.append((text[sy[r.a[0]].start:sy[r.a[1]].end], text[sy[r.b[0]].start:sy[r.b[1]].end], r))
    return out


def has(found, a, b):
    return any(a in x and b in y for x, y, _ in found)


# ---- phonetics ----
def test_syllables_and_letters():
    assert syllabify(list("depʁim")) == [((), "e", ()), (("p", "ʁ"), "i", ("m",))] or syllabify(list("depʁim"))[1][0] == ("p", "ʁ")
    assert [s for s in syllabify(["t", "ɑ̃", "b", "u", "ʁ"])] == [(("t",), "ɑ̃", ()), (("b",), "u", ("ʁ",))]
    assert ortho_spans("déprime", 2) == [(0, 2), (2, 7)]
    assert ortho_spans("toujours", 2) == [(0, 3), (3, 8)]


def test_espeak_ipa_is_cleaned():
    phon, unknown = parse_ipa("(en)wˈɛʃ(fr)")
    assert phon == ["w", "ɛ", "ʃ"] and unknown == 0
    assert parse_ipa("ɡɑ̃ɡ")[0] == ["g", "ɑ̃", "g"]


def test_numbers_and_clitics(moteur):
    res = moteur.compute("J'suis là depuis 20.000 ans")
    ipa = " ".join(s.nucleus for s in res.sylls)
    assert "ɛ̃" in ipa and "i" in ipa  # vingt mille, not "zéro"
    first = res.sylls[0]
    assert first.onset == ("ʒ", "s") or first.onset[0] == "ʒ"  # j' sticks to "suis"


# ---- the five rhyme types ----
def test_exact_end_rhyme(moteur):
    found = pairs(moteur, "Je marche seul dans la nuit sans retour\nJe pense à toi je t'attends toujours")
    assert has(found, "tour", "jours")
    r = next(r for x, y, r in found if "tour" in x and "jours" in y)
    assert r.type == "exacte" and r.position == "finale"


def test_exact_rhyme_dropping_the_silent_e(moteur):
    found = pairs(moteur, "Le soir je tombe dans la déprime\nJe regarde en bas c'est l'abîme")
    assert has(found, "prime", "bîme")


def test_consonance(moteur):
    found = pairs(moteur, "Il traîne avec son amar\nElle attend son grand amour", type="consonance")
    assert has(found, "amar", "amour")


def test_multisyllabic_across_words(moteur):
    found = pairs(moteur, "Dans la vie faut pas se plaindre\nQuand la ville va s'éteindre")
    assert any(r.n >= 2 and "la vi" in x for x, y, r in found)


def test_same_word_is_a_weak_rhyme(moteur):
    found = pairs(moteur, "Je reste ici pour toujours\nTu resteras là pour toujours", type="identite")
    # kept, but under the default threshold: grey, shown when the strength slider is lowered
    assert found and all(r.strength < moteur.cfg["affichage"]["seuil_defaut"] for _, _, r in found)


def test_a_refrain_line_does_not_rhyme_with_its_own_copy(moteur):
    text = "On tente tout au summum\nLa vie est dure\n\nOn tente tout au summum\nLa vie est dure"
    res = moteur.compute(text)
    lines = {v.idx: text[v.start:v.end] for v in res.vers}
    for r in res.rimes:
        a, b = lines[res.sylls[r.a[0]].vers], lines[res.sylls[r.b[0]].vers]
        assert not (a == b and res.sylls[r.a[0]].vers != res.sylls[r.b[0]].vers), (a, b)


def test_no_rhyme_ends_on_a_little_word(moteur):
    for x, y, r in pairs(moteur, "Le cheval est là, il regarde les\nPlaines où dorment les hommes et les"):
        assert not x.endswith("les") and not y.endswith("les")


def test_broken_line_is_joined(moteur):
    text = ("J'ai tellement d'douleurs et d'peines\nPlein d'illusions, métabolisme en fusion\n"
            "Idées obscures, devenues sombres à force de subir stupide\nvie dure entre haine et désir\n"
            "Et j'ai poussé d'violents cris dans le vide")
    res = moteur.compute(text)
    lyric = [v for v in res.vers if v.kind == "lyric"]
    assert len(lyric) == 4 and text[lyric[2].start:lyric[2].end].endswith("désir") and lyric[2].needs_review


def test_ad_libs_in_brackets_are_not_the_line_end(moteur):
    res = moteur.compute("Si un jour la chance se présente (han han)\nOn tente tout (ouais gros)")
    finals = [s for s in res.sylls if s.vers_final]
    assert all(not s.back for s in finals)


# ---- settings ----
def test_unknown_setting_is_refused():
    with pytest.raises(config.ConfigError):
        config.load(["detection.fenetre_verss=3"])


def test_payload_offsets_are_utf16(moteur):
    text = "😀 je cours toujours\nsans retour"
    pl = moteur.payload({"id": "t"}, moteur.compute(text))
    js_text = text.encode("utf-16-le")
    for r in pl["rimes"]:
        side = js_text[r["a"][0] * 2:r["a"][1] * 2].decode("utf-16-le")
        assert side.strip() and side in text


# ---- your first verdicts (2 Minutes Pour Conclure) ----
def test_internal_consonance_rouge_rage(moteur):
    found = pairs(moteur, "J'deviens tout rouge comme les fesses d'un nudiste\nQue d'la rage au sommaire sur des instrus", type="consonance")
    assert has(found, "rouge", "rage")


def test_long_multi_may_end_on_a_little_word(moteur):
    found = pairs(moteur, "Les fesses d'un nudiste qui s'endort au soleil\nSur des instrus qui paraissent obsolètes", type="multi")
    assert any("nudiste" in x and y.endswith("qui") for x, y, _ in found)


def test_side_by_side_pieces_are_one_richer_rhyme(moteur):
    text = "Ça c'était mon album, j'te lâche la 18 ème bombe\nUn peu d'air frais pour ceux qui tiennent bon"
    found = pairs(moteur, text)
    whole = [r for x, y, r in found if "ème bombe" in x and "tiennent bon" in y]
    assert whole, "the whole rhyme is found"
    assert not any(x.endswith("ème") and y.endswith("tiennent") for x, y, _ in found), "its piece is not shown apart"


# ---- the rhyme index: search by sound, stats ----
def _index(moteur, tid, artist, text):
    song = {"id": tid, "_json_path": f"{tid}.json", "_sha256": tid, "artist": artist, "title": f"Titre {tid}"}
    res = moteur.compute(text)
    moteur._save(song, res, moteur.payload(song, res))


def test_search_by_sound_mixes_artists(moteur):
    from rimes.search import chercher
    _index(moteur, "s1", "Artiste Un", "Je marche seul dans la nuit sans retour\nJe pense à toi je t'attends toujours\n"
                                       "Le béton me parle de mes amours")
    _index(moteur, "s2", "Artiste Deux", "J'ai fait le tour du quartier\nLa ville est sourde à mes discours")
    heard, found = chercher(moteur, "le jour", force_min=0.4)
    assert [s.nucleus for s in heard] == ["ə", "u"]
    ends = [t.ligne[t.debut:t.fin] for t in found]
    assert any("jours" in e for e in ends) and any("cours" in e for e in ends)
    assert found[0].artiste != found[1].artiste or found[0].force > found[1].force + 0.05  # artists take turns
    assert not any("quartier" in t.ligne for t in found)


def test_index_rows_keep_the_line_and_its_end_rhyme(moteur):
    _index(moteur, "s3", "Artiste Trois", "Je marche seul dans la nuit sans retour\nJe pense à toi je t'attends toujours")
    rows = moteur.db.execute("SELECT ligne, couplet_pos, rime_n, ipa FROM fin WHERE text_id = 's3' ORDER BY vers_idx").fetchall()
    assert rows[0][0].endswith("retour") and rows[1][1] == 2
    assert rows[1][2] and rows[1][3].endswith("ʒuʁ")


def test_stats_per_artist(moteur):
    from rimes.stats import par_artiste
    rows = par_artiste(moteur, ["Artiste"], textes_min=1)
    assert {r["artiste"] for r in rows} >= {"Artiste Un", "Artiste Deux"}
    assert all(0 <= r["riches"] <= 1 for r in rows)


def test_rhyme_finder_proposes_different_rhymes_not_the_same_word(moteur):
    from rimes.finder import trouver
    _index(moteur, "f1", "Artiste Un", "Je marche seul dans la nuit sans retour\nJe pense à toi je t'attends toujours")
    _index(moteur, "f2", "Artiste Deux", "La ville est sourde à mes discours\nJ'attends encore toujours")
    res = trouver(moteur, "je reviendrai un jour", n=5)
    rimes = [c["rime"].lower() for c in res["candidats"]]
    assert len(rimes) == len(set(rimes)), "each candidate is a different rhyme"
    toujours = next(c for c in res["candidats"] if c["rime"].lower().endswith("toujours"))
    # several lines grouped into one candidate, its examples from different artists
    assert toujours["vers"] >= 2 and toujours["artistes"] >= 2
    assert len({e["artiste"] for e in toujours["exemples"]}) == len(toujours["exemples"]) >= 2
    assert not any(r.endswith(" jour") or r == "jour" for r in rimes), "your own word is not proposed back"


def test_rhyme_finder_examples_show_their_text_and_what_they_rhymed_with(moteur):
    from rimes.finder import trouver
    _index(moteur, "c1", "Artiste Cinq", "Je marche seul jusqu'aux carrefours\nJe traîne encore dans les faubourgs\n"
                                         "Le béton me parle")
    res = trouver(moteur, "je rentre tard des labours", n=10)
    ex = next(e for c in res["candidats"] for e in c["exemples"] if e["text_id"] == "c1" and e["ligne"].endswith("faubourgs"))
    lines = ex["contexte"]
    current = next(l for l in lines if l["courant"])
    assert current["ligne"].endswith("faubourgs") and current["marque"]
    partner = next(l for l in lines if l["partenaire"])
    assert partner["ligne"].endswith("carrefours")
    assert partner["ligne"][partner["partenaire"][0]:partner["partenaire"][1]].endswith("fours")


def _vault(tmp_path, songs, journal_column=True):
    """A small lyrics archive like MuseHik's: index.db + one JSON per text."""
    import json as _json
    import sqlite3
    db = sqlite3.connect(tmp_path / "index.db")
    db.execute("CREATE TABLE songs (id TEXT PRIMARY KEY, title TEXT, artist TEXT, album TEXT, language TEXT, status TEXT,"
               " json_path TEXT" + (", journal INTEGER NOT NULL DEFAULT 0" if journal_column else "") + ")")
    for sid, artist, lyrics, journal in songs:
        (tmp_path / f"{sid}.json").write_text(_json.dumps({"id": sid, "artist": artist, "title": f"Titre {sid}",
                                                           "language": "fr", "lyrics_plain": lyrics}), "utf-8")
        cols = "id, title, artist, album, language, status, json_path" + (", journal" if journal_column else "")
        vals = [sid, f"Titre {sid}", artist, "", "fr", "found", f"{sid}.json"] + ([int(journal)] if journal_column else [])
        db.execute(f"INSERT INTO songs ({cols}) VALUES ({', '.join('?' * len(vals))})", vals)
    db.commit()
    db.close()


def test_personal_journal_is_kept_out_of_index_search_and_finder(moteur, tmp_path):
    from rimes.corpus import Corpus
    from rimes.etat import is_analysed, purger_journal
    from rimes.search import chercher
    _vault(tmp_path, [("n1", "Public", "Je traîne la nuit dans les faubourgs\nLe béton m'appelle", False),
                      ("j1", "Moi", "J'écris pour moi seul jusqu'aux carrefours\nPersonne ne lira", True)])
    corpus = Corpus(str(tmp_path))
    assert corpus.all_ids("fr") == ["n1"]
    assert corpus.journal_ids() == {"j1"}
    old = moteur._corpus
    moteur._corpus = corpus
    try:
        payload = moteur.analyse("j1")          # detecting its rhymes by hand still works...
        assert payload["rimes"] is not None
        purger_journal(moteur)
        assert is_analysed(moteur, "j1")        # ...and they come back at once when it is reopened,
        assert not moteur.db.execute("SELECT 1 FROM fin WHERE text_id = 'j1'").fetchone()
        assert not moteur.db.execute("SELECT 1 FROM indexe WHERE text_id = 'j1'").fetchone()
        _, found = chercher(moteur, "les labours", limite=200, force_min=0.3)
        assert found and all(t.text_id != "j1" for t in found)   # but it is never searched
    finally:
        moteur._corpus = old


def test_older_archive_without_journal_column(tmp_path):
    from rimes.corpus import Corpus
    _vault(tmp_path, [("n1", "Public", "Une ligne", False)], journal_column=False)
    corpus = Corpus(str(tmp_path))
    assert corpus.all_ids("fr") == ["n1"] and corpus.journal_ids() == set()
