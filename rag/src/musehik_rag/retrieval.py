"""Retrieval: query -> embedding -> top-k chunks from Chroma, with optional filters.

- artist: exact name, case-insensitive (a Chroma metadata filter).
- rhyme: keep only chunks whose LAST line rhymes with a sound. The rhyme detector lists the matching lines first,
  then Chroma searches only among the chunks ending on one of them (a pre-filter, so top-k is never emptied by it).
  "... that rhymes with 'tambour'" / "... qui rime avec tambour" inside the question is understood as the same filter.
"""

import re
from dataclasses import dataclass

from .config import Settings, settings
from .embeddings import get_embedder
from .rhymes import RhymeDetector
from .vectordb import Hit, VectorStore

_RHYME_IN_QUERY = re.compile(
    r"""[\s,;-]*(?:\b(?:that|which|qui|et\s+qui)\s+)?\b(?:rhym(?:e|es|ing)|rim(?:e|ent|ant))\s+(?:with|on|in|avec|en)\s+"""
    r"""["'«“‘]?\s*(?P<sound>[^"'»”’,;.?!]+?)\s*["'»”’]?\s*(?=$|[,;.?!])""",
    re.IGNORECASE,
)


@dataclass
class ParsedQuery:
    semantic: str
    rhyme: str | None


def parse_query(query: str) -> ParsedQuery:
    """Pulls a rhyme constraint out of a natural-language question; the rest is what gets embedded."""
    m = _RHYME_IN_QUERY.search(query)
    if not m:
        return ParsedQuery(query.strip(), None)
    rest = (query[:m.start()] + query[m.end():]).strip(" ,;-")
    return ParsedQuery(rest or query.strip(), m.group("sound").strip())


class Retriever:
    def __init__(self, cfg: Settings | None = None, model: str | None = None,
                 min_lines: int | None = None, max_lines: int | None = None):
        self.cfg = cfg or settings()
        self.model = model or self.cfg.embed_model
        self.store = VectorStore(self.cfg.chroma_dir, self.cfg.collection_name(self.model, min_lines, max_lines), self.model)
        self.rhymes = RhymeDetector(self.cfg.rimes_dir)

    @property
    def embedder(self):
        return get_embedder(self.model, self.cfg.device, self.cfg.embed_batch_size)

    def search(self, query: str, k: int = 5, artist: str | None = None, rhyme: str | None = None) -> tuple[ParsedQuery, list[Hit]]:
        parsed = parse_query(query)
        rhyme = (rhyme or parsed.rhyme or "").strip() or None
        parsed.rhyme = rhyme
        filters: list[dict] = []
        if artist:
            filters.append({"artist_lc": artist.strip().casefold()})
        strengths: dict[str, float] = {}
        if rhyme:
            strengths = self.rhymes.lines_rhyming_with(rhyme, artist)
            if not strengths:
                return parsed, []
            filters.append({"end_key": {"$in": list(strengths)}})
        where = filters[0] if len(filters) == 1 else ({"$and": filters} if filters else None)
        hits = self.store.query(self.embedder.embed_query(parsed.semantic), k, where)
        if rhyme:
            ends = self.store.col.get(ids=[h.id for h in hits], include=["metadatas"])
            end_key = {i: m["end_key"] for i, m in zip(ends["ids"], ends["metadatas"])}
            for h in hits:
                h.rhyme = strengths.get(end_key.get(h.id, ""))
        return parsed, hits
