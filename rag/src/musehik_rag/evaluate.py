"""Retrieval evaluation: hit@k and MRR on a small hand-made test set (eval/queries.jsonl).

A query counts as a hit when one of its top-k passages comes from an expected text and overlaps the expected lines.
Each (embedding model, chunk size) has its own collection, so ingest it first, then compare:

    uv run rag-ingest --max-lines 4 --min-lines 2
    uv run rag-eval --max-lines 4 --min-lines 2
    uv run rag-eval                       # default: BGE-M3, 4-8 lines
"""

import argparse
import json
import time
from datetime import datetime
from pathlib import Path

from .config import settings
from .retrieval import Retriever
from .vectordb import Hit

EVAL_DIR = Path(__file__).resolve().parents[2] / "eval"


def is_match(hit: Hit, expected: dict) -> bool:
    if hit.text_id != expected["text_id"]:
        return False
    lines = expected.get("lines")
    return not lines or (hit.start_line <= lines[1] and hit.end_line >= lines[0])


def first_match_rank(hits: list[Hit], expected: list[dict]) -> int | None:
    """1-based rank of the first relevant passage, None when none is relevant."""
    for rank, h in enumerate(hits, 1):
        if any(is_match(h, e) for e in expected):
            return rank
    return None


def evaluate(queries: list[dict], retriever: Retriever, k: int = 5, log=print) -> dict:
    ranks, t0 = [], time.time()
    for q in queries:
        _, hits = retriever.search(q["query"], k, q.get("artist"), q.get("rhyme"))
        rank = first_match_rank(hits, q["expected"])
        ranks.append(rank)
        top = f"{hits[0].artist} — {hits[0].title} {hits[0].start_line}-{hits[0].end_line}" if hits else "(nothing)"
        log(f"  {'✓' if rank else '✗'} {('@' + str(rank)) if rank else '  '}  {q['id']:<4} {q['query'][:55]:<55}  top: {top}")
    n = len(queries)
    return {
        f"hit@{k}": round(sum(r is not None for r in ranks) / n, 3),
        "hit@1": round(sum(r == 1 for r in ranks) / n, 3),
        f"mrr@{k}": round(sum(1 / r for r in ranks if r) / n, 3),
        "queries": n,
        "seconds": round(time.time() - t0, 1),
    }


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--model", help="embedding model (its collection must be ingested)")
    ap.add_argument("--min-lines", type=int)
    ap.add_argument("--max-lines", type=int)
    ap.add_argument("-k", type=int, default=5)
    ap.add_argument("--queries", type=Path, default=EVAL_DIR / "queries.jsonl")
    ap.add_argument("--no-save", action="store_true", help="don't append the scores to eval/results.jsonl")
    a = ap.parse_args()

    queries = [json.loads(line) for line in a.queries.read_text("utf-8").splitlines() if line.strip()]
    retriever = Retriever(model=a.model, min_lines=a.min_lines, max_lines=a.max_lines)
    if not retriever.store.count():
        raise SystemExit(f"Collection {retriever.store.col.name} is empty: run rag-ingest with the same options first.")
    print(f"Collection {retriever.store.col.name} ({retriever.store.count()} chunks), {len(queries)} queries")
    scores = evaluate(queries, retriever, a.k)
    print(json.dumps(scores))
    if not a.no_save:
        s = settings()
        row = {"date": datetime.now().isoformat(timespec="seconds"), "collection": retriever.store.col.name,
               "embed_model": retriever.model, "chunk_lines": [a.min_lines or s.chunk_min_lines, a.max_lines or s.chunk_max_lines],
               **scores}
        with (EVAL_DIR / "results.jsonl").open("a", encoding="utf-8") as f:
            f.write(json.dumps(row) + "\n")


if __name__ == "__main__":
    main()
