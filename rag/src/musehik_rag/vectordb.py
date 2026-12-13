"""The vector store: a persistent local Chroma database, one collection per (embedding model, chunk size)."""

from dataclasses import dataclass
from pathlib import Path

import chromadb

from .chunking import Chunk


@dataclass
class Hit:
    id: str
    text_id: str
    artist: str
    title: str
    album: str
    source_file: str
    start_line: int
    end_line: int
    text: str
    score: float  # cosine similarity, 1 = identical
    rhyme: float | None = None  # with a rhyme filter: how strongly the last line rhymes (rhyme detector, 0-1)

    def dict(self) -> dict:
        return self.__dict__.copy()


class VectorStore:
    def __init__(self, path: Path, name: str, embed_model: str = ""):
        path.mkdir(parents=True, exist_ok=True)
        self.client = chromadb.PersistentClient(path=str(path))
        self.col = self.client.get_or_create_collection(
            name, metadata={"hnsw:space": "cosine", "embed_model": embed_model})

    def count(self) -> int:
        return self.col.count()

    def text_hashes(self) -> dict[str, str]:
        """text id -> hash of the lyrics it was embedded from (for incremental ingestion)."""
        out: dict[str, str] = {}
        offset, page = 0, 5000
        while True:
            got = self.col.get(include=["metadatas"], limit=page, offset=offset)
            for m in got["metadatas"]:
                out[m["text_id"]] = m["text_hash"]
            if len(got["ids"]) < page:
                return out
            offset += page

    def delete_texts(self, text_ids: list[str]) -> None:
        for i in range(0, len(text_ids), 500):
            self.col.delete(where={"text_id": {"$in": text_ids[i:i + 500]}})

    def add(self, chunks: list[Chunk], vectors: list[list[float]], text_hash: dict[str, str]) -> None:
        for i in range(0, len(chunks), 1000):
            part = chunks[i:i + 1000]
            self.col.upsert(
                ids=[c.id for c in part],
                embeddings=vectors[i:i + 1000],
                documents=[c.text for c in part],
                metadatas=[{
                    "text_id": c.text_id, "artist": c.artist, "artist_lc": c.artist.casefold(), "title": c.title,
                    "album": c.album, "language": c.language, "source_file": c.source_file,
                    "start_line": c.start_line, "end_line": c.end_line, "end_key": c.end_key,
                    "text_hash": text_hash[c.text_id],
                } for c in part],
            )

    def query(self, vector: list[float], k: int, where: dict | None = None) -> list[Hit]:
        res = self.col.query(query_embeddings=[vector], n_results=k, where=where or None,
                             include=["documents", "metadatas", "distances"])
        hits = []
        for cid, doc, m, dist in zip(res["ids"][0], res["documents"][0], res["metadatas"][0], res["distances"][0]):
            hits.append(Hit(cid, m["text_id"], m["artist"], m["title"], m["album"], m["source_file"],
                            m["start_line"], m["end_line"], doc, round(1 - dist, 4)))
        return hits
