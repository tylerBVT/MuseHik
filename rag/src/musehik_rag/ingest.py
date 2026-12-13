"""Ingestion: archive -> chunks -> embeddings -> Chroma. Re-runnable: only new or changed texts are embedded again,
and texts gone from the archive are removed.

    uv run rag-ingest                       # BGE-M3, chunks of 4-8 lines
    uv run rag-ingest --max-lines 4 --min-lines 2
    uv run rag-ingest --model intfloat/multilingual-e5-base
"""

import argparse
import time

from .chunking import CHUNKER_VERSION, chunk_text
from .config import settings
from .embeddings import get_embedder
from .store import TextStore
from .vectordb import VectorStore


def ingest(model: str | None = None, min_lines: int | None = None, max_lines: int | None = None,
           limit: int | None = None, rebuild: bool = False, log=print) -> dict:
    s = settings()
    model = model or s.embed_model
    min_lines, max_lines = min_lines or s.chunk_min_lines, max_lines or s.chunk_max_lines
    name = s.collection_name(model, min_lines, max_lines)
    if rebuild:
        import chromadb
        try:
            chromadb.PersistentClient(path=str(s.chroma_dir)).delete_collection(name)
        except Exception:  # noqa: BLE001 - not there yet
            pass
    db = VectorStore(s.chroma_dir, name, model)

    t0 = time.time()
    texts = {t.id: t for t in TextStore(s.vault_dir).texts(s.languages or None, limit)}
    stored = db.text_hashes()
    # What a chunk was built from: the lyrics and the chunking rules. Either changes -> the text is embedded again.
    version = lambda t: f"{t.sha256}:c{CHUNKER_VERSION}"  # noqa: E731
    changed = [t for tid, t in texts.items() if stored.get(tid) != version(t)]
    gone = [] if limit else [tid for tid in stored if tid not in texts]  # a --limit run never removes anything
    # A changed text is replaced as a whole (its line ranges may have moved).
    db.delete_texts([t.id for t in changed if t.id in stored] + gone)
    log(f"[{name}] {len(texts)} texts: {len(texts) - len(changed)} unchanged, {len(changed)} to embed, {len(gone)} removed")

    per_text = [chunk_text(t, min_lines, max_lines) for t in changed]
    chunks = [c for cs in per_text for c in cs]
    if chunks:
        embedder = get_embedder(model, s.device, s.embed_batch_size)
        log(f"Embedding {len(chunks)} chunks with {model} on {embedder.device}...")
        hashes = {t.id: version(t) for t in changed}
        # Written as we go, whole texts at a time: an interrupted run keeps what is done and resumes from there.
        done, batch = 0, []
        for i, cs in enumerate(per_text):
            batch += cs
            if len(batch) >= 2048 or i == len(per_text) - 1:
                db.add(batch, embedder.embed([c.text for c in batch]), hashes)
                done += len(batch)
                batch = []
                log(f"  {done}/{len(chunks)}")
    summary = {"collection": name, "texts": len(texts), "embedded_texts": len(changed), "removed_texts": len(gone),
               "new_chunks": len(chunks), "total_chunks": db.count(), "seconds": round(time.time() - t0, 1)}
    log(f"Done: {summary}")
    return summary


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--model", help="sentence-transformers model (default: RAG_EMBED_MODEL or BAAI/bge-m3)")
    ap.add_argument("--min-lines", type=int)
    ap.add_argument("--max-lines", type=int)
    ap.add_argument("--limit", type=int, help="only the first N texts (quick try)")
    ap.add_argument("--rebuild", action="store_true", help="drop the collection and embed everything again")
    a = ap.parse_args()
    ingest(a.model, a.min_lines, a.max_lines, a.limit, a.rebuild)


if __name__ == "__main__":
    main()
