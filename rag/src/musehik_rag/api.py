"""HTTP API.

    POST /search  {query, k?, artist?, rhyme?}          retrieval only
    POST /ask     {query, k?, artist?, rhyme?, model?}  retrieval + answer from the local LLM
    GET  /health                                        collection size, models

Run: uv run uvicorn musehik_rag.api:app --port 8765
"""

import threading
import time
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field

from .config import settings
from .generation import LLMUnavailable, OllamaLLM
from .retrieval import Retriever
from .rhymes import RhymeUnavailable
from .vectordb import Hit

state: dict = {}


@asynccontextmanager
async def lifespan(_: FastAPI):
    state["retriever"] = Retriever()
    # Load the embedding model in the background: the API answers /health at once, the first search waits for it.
    threading.Thread(target=lambda: state["retriever"].embedder, daemon=True).start()
    yield
    state.clear()


app = FastAPI(title="MuseHik RAG", version="0.1.0", lifespan=lifespan)


class SearchRequest(BaseModel):
    query: str = Field(min_length=1, max_length=500, examples=["des extraits sur la solitude"])
    k: int = Field(5, ge=1, le=30)
    artist: str | None = Field(None, description="exact artist name, any case")
    rhyme: str | None = Field(None, description="keep passages whose last line rhymes with this sound", examples=["tambour"])


class AskRequest(SearchRequest):
    model: str | None = Field(None, description="Ollama model; default RAG_LLM_MODEL", examples=["qwen2.5:7b"])


class Passage(BaseModel):
    id: str
    text_id: str
    artist: str
    title: str
    album: str
    source_file: str
    start_line: int
    end_line: int
    text: str
    score: float
    rhyme: float | None = None


class SearchResponse(BaseModel):
    query: str
    semantic_query: str
    rhyme: str | None
    passages: list[Passage]
    took_ms: int


class AskResponse(SearchResponse):
    answer: str
    model: str


def _search(req: SearchRequest) -> SearchResponse:
    t0 = time.perf_counter()
    try:
        parsed, hits = state["retriever"].search(req.query, req.k, req.artist, req.rhyme)
    except RhymeUnavailable as e:
        raise HTTPException(503, str(e)) from e
    return SearchResponse(query=req.query, semantic_query=parsed.semantic, rhyme=parsed.rhyme,
                          passages=[Passage(**h.dict()) for h in hits], took_ms=int((time.perf_counter() - t0) * 1000))


@app.get("/health")
def health() -> dict:
    s, r = settings(), state["retriever"]
    return {"status": "ok", "collection": r.store.col.name, "chunks": r.store.count(), "embed_model": r.model,
            "llm_model": s.llm_model, "vault": str(s.vault_dir)}


@app.post("/search", response_model=SearchResponse)
async def search(req: SearchRequest) -> SearchResponse:
    return await run_in_threadpool(_search, req)


@app.post("/ask", response_model=AskResponse)
async def ask(req: AskRequest) -> AskResponse:
    t0 = time.perf_counter()
    found = await run_in_threadpool(_search, req)
    s = settings()
    llm = OllamaLLM(s.ollama_url, req.model or s.llm_model, s.llm_temperature, s.llm_num_ctx, s.llm_timeout_s)
    try:  # the LLM sees exactly the passages returned to the client
        hits = [Hit(**p.model_dump()) for p in found.passages]
        answer = await run_in_threadpool(llm.answer, found.semantic_query, hits, found.rhyme)
    except LLMUnavailable as e:
        raise HTTPException(503, str(e)) from e
    return AskResponse(**found.model_dump(exclude={"took_ms"}), answer=answer, model=llm.model,
                       took_ms=int((time.perf_counter() - t0) * 1000))
