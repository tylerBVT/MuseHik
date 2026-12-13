"""Fast tests: no model, no GPU, no Ollama."""

from musehik_rag.chunking import chunk_text, group_lines
from musehik_rag.evaluate import first_match_rank
from musehik_rag.generation import build_messages
from musehik_rag.retrieval import parse_query
from musehik_rag.store import Text
from musehik_rag.vectordb import Hit


def text(lyrics: str) -> Text:
    return Text("t1", "Artiste", "Titre", "Album", "fr", "raw/songs/a/b/c.json", lyrics)


def sizes(lyrics, lo=4, hi=8):
    return [len(g) for g in group_lines(lyrics, lo, hi)]


def test_stanzas_kept_when_in_range():
    lyrics = "\n".join(f"a{i}" for i in range(4)) + "\n\n" + "\n".join(f"b{i}" for i in range(6))
    assert sizes(lyrics) == [4, 6]


def test_long_stanza_split_evenly():
    assert sizes("\n".join(f"l{i}" for i in range(17))) == [6, 6, 5]


def test_short_stanzas_merged_and_headers_split():
    lyrics = "[Refrain]\na\nb\n\n[Couplet 1]\nc\nd\n\ne\nf\ng\nh\ni\nj\nk"
    assert sizes(lyrics) == [4, 7]


def test_short_tail_joins_previous():
    assert sizes("a\nb\nc\nd\ne\n\nf") == [6]


def test_lone_line_between_stanzas_is_glued_to_a_neighbour():
    full = "\n".join(f"a{i}" for i in range(8))
    assert sizes(full + "\n\nTITRE\n\n" + full.replace("a", "b")) == [9, 8]


def test_chunk_metadata_and_end_char():
    lyrics = "x\ny\n\n  first\nsecond\nthird\nfourth"
    chunks = chunk_text(text(lyrics), 2, 8)
    last = chunks[-1]
    assert (last.start_line, last.end_line) == (4, 7)
    assert lyrics[last.end_char:].startswith("fourth")
    assert last.end_key == f"t1:{last.end_char}"
    assert last.id == "t1:4-7" and last.artist == "Artiste" and last.source_file.endswith("c.json")


def test_parse_query_rhyme_english_and_french():
    p = parse_query("a bit about depression that rhymes with 'tambour'")
    assert (p.semantic, p.rhyme) == ("a bit about depression", "tambour")
    p = parse_query("un passage sur la solitude qui rime avec « désarroi »")
    assert (p.semantic, p.rhyme) == ("un passage sur la solitude", "désarroi")
    p = parse_query("find extracts about loneliness")
    assert (p.semantic, p.rhyme) == ("find extracts about loneliness", None)


def hit(tid, a, b):
    return Hit(f"{tid}:{a}-{b}", tid, "A", "T", "", "", a, b, "", 0.5)


def test_first_match_rank_uses_line_overlap():
    hits = [hit("x", 1, 4), hit("y", 1, 4), hit("y", 5, 9)]
    assert first_match_rank(hits, [{"text_id": "y", "lines": [7, 7]}]) == 3
    assert first_match_rank(hits, [{"text_id": "y"}]) == 2
    assert first_match_rank(hits, [{"text_id": "z"}]) is None


def test_prompt_numbers_and_cites_sources():
    msgs = build_messages("la solitude ?", [hit("x", 1, 4)])
    assert "UNIQUEMENT" in msgs[0]["content"]
    assert "[1] A — T (lignes 1-4)" in msgs[1]["content"]


def test_prompt_tells_the_llm_the_rhyme_filter_is_done():
    user = build_messages("un passage sur la dépression", [hit("x", 1, 4)], rhyme="tambour")[1]["content"]
    assert "« tambour »" in user and "Ne vérifie pas la rime" in user
