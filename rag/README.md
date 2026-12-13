# MuseHik RAG: ask the lyrics

You can ask questions in plain words about MuseHik's lyrics archive, about 1,700 French rap texts. For example:
*"find extracts about loneliness"* or *"a bit about depression that rhymes with 'tambour'"*. The service returns the
best matching passages with artist, title and line numbers, plus a short answer that a local LLM writes from those
passages only.

Everything runs locally and costs nothing: the embeddings run on the GPU (BGE-M3), the vectors are stored in Chroma
on disk, and the LLM is served by Ollama (Mistral 7B Instruct, 4-bit).

## Architecture

```mermaid
flowchart LR
  subgraph Ingestion["Ingestion (uv run rag-ingest), incremental"]
    A[(Lyrics archive<br/>textsDataBase<br/>index.db + JSON)] --> B[Chunking<br/>stanzas, 4-8 lines<br/>+ artist, title, file, lines]
    B --> C[Embedding<br/>BGE-M3, fp16 on GPU]
    C --> D[(Chroma<br/>persistent, cosine<br/>1 collection per model x chunk size)]
  end

  subgraph Query["Query (FastAPI :8765)"]
    Q[Question] --> P[Query parsing<br/>'rhymes with X' -> rhyme filter]
    P --> E[Embed the question<br/>BGE-M3]
    P -. rhyme sound .-> R[Rhyme detector<br/>rhymes/<br/>lines ending on that sound]
    R -. allowed chunk ends .-> F
    E --> F[Top-k search in Chroma<br/>+ artist / rhyme filters]
    D --- F
    F -->|POST /search| OUT1[Passages]
    F --> G[Prompt: answer only from<br/>the numbered passages, cite artist and title]
    G --> L[Ollama<br/>Mistral 7B Instruct Q4<br/>or Qwen 2.5 / Gemma]
    L -->|POST /ask| OUT2[Answer + passages]
  end

  UI[MuseHik app<br/>'Ask the lyrics' page] -->|/api/rag/*| N[MuseHik Node server<br/>proxy] --> Q
```

| Step | Where | What it does |
|---|---|---|
| Read | `store.py` | Reads the archive MuseHik points to (`%APPDATA%\MuseHik\app-settings.json`), read-only. Personal-journal texts are left out. |
| Chunk | `chunking.py` | Splits each text into stanzas (blank lines and `[Refrain]` headers split them). Long stanzas are cut into balanced pieces and short ones are merged, so each chunk has 4-8 lines (a lone line between two full stanzas is glued to its smaller neighbour instead of becoming a 1-line chunk). Changing the rules bumps `CHUNKER_VERSION`, and the next ingestion re-embeds everything. Each chunk keeps artist, title, album, source file, line range and the position of its last line. |
| Embed | `embeddings.py` | `sentence-transformers` with `BAAI/bge-m3`, fp16 on CUDA, normalised vectors. |
| Store | `vectordb.py` | Chroma `PersistentClient` in `%LOCALAPPDATA%\MuseHik\rag\chroma`, cosine distance. Each chunk carries `text_hash`, so a re-run only embeds texts that are new or changed and removes deleted ones. |
| Retrieve | `retrieval.py` | Embeds the question and takes the top-k. Optional filters: **artist** (Chroma metadata filter) and **rhyme**. |
| Rhyme filter | `rhymes.py` | Reuses the existing rhyme detector (`rhymes/` in this repo, `rimes son <sound> --json`). It returns every line of the corpus that ends on that sound. Chroma then searches only the chunks whose **last line** is one of them. This is a pre-filter, so it can't empty the top-k. A phrase like "...that rhymes with 'X'" or "...qui rime avec X" in the question is turned into this filter automatically. |
| Generate | `generation.py` | Calls Ollama `/api/chat` at temperature 0.2. The system prompt says: use only the numbered passages, cite them as `[n] Artiste — Titre`, and say so when nothing fits. |
| Serve | `api.py` | FastAPI: `POST /search`, `POST /ask`, `GET /health`. OpenAPI docs at `/docs`. |
| Evaluate | `evaluate.py` | Reports hit@5, hit@1 and MRR@5 on `eval/queries.jsonl` (20 hand-checked queries) and appends each run to `eval/results.jsonl`. |

Why these choices:
- **BGE-M3**: one of the best open multilingual embedding models, strong in French and slang-tolerant. It takes about 1.2 GB of VRAM in fp16.
- **Chroma**: embedded and persistent with nothing to operate, and it supports metadata filters.
- **Ollama**: one local endpoint for any quantised model. Mistral 7B Q4 (about 4.5 GB) and BGE-M3 fit together in 8 GB of VRAM.
- **Stanza chunks**: in rap, the stanza is the unit of meaning. Line ranges make every answer traceable back to the text.

## Run it

Needed once: [uv](https://docs.astral.sh/uv/), [Ollama](https://ollama.com), and the rhyme detector set up in
`rhymes/` in this repo, with its `.venv` (only for the rhyme filter).

```powershell
cd MuseHik\rag
uv sync                          # Python 3.12, torch CUDA 12.8 (RTX 50xx), chromadb, sentence-transformers, FastAPI
ollama pull mistral:7b-instruct  # or qwen2.5:7b / gemma3:4b

uv run rag-ingest                # first run ~5 min on an RTX 5060; later runs only embed what changed
uv run uvicorn musehik_rag.api:app --port 8765
```

Then open MuseHik and click the **Ask the lyrics** tile on the home page (laptop app). The Node server forwards `/api/rag/*` to
port 8765 (`RAG_URL` or `"ragUrl"` in `backend/config.json` to change it). You can also call the service directly:

```powershell
curl.exe -s localhost:8765/search -H "Content-Type: application/json" -d '{\"query\": \"des extraits sur la solitude\", \"k\": 5}'
curl.exe -s localhost:8765/ask -H "Content-Type: application/json" -d '{\"query\": \"a bit about depression that rhymes with tambour\", \"model\": \"qwen2.5:7b\"}'
```

### Settings (environment variables or `rag/.env`)

| Variable | Default |
|---|---|
| `RAG_LLM_MODEL` | `mistral:7b-instruct` (per request: `"model"` in `/ask`) |
| `RAG_EMBED_MODEL` | `BAAI/bge-m3` |
| `RAG_CHUNK_MIN_LINES` / `RAG_CHUNK_MAX_LINES` | `4` / `8` |
| `RAG_VAULT_DIR` | the archive set in MuseHik, else `~/Documents/textsDataBase` |
| `RAG_RIMES_DIR` | `<MuseHik>/rhymes` |
| `RAG_DATA_DIR` | `%LOCALAPPDATA%\MuseHik\rag` (Chroma + nothing else) |
| `RAG_OLLAMA_URL` | `http://127.0.0.1:11434` |
| `RAG_LANGUAGES` | `[]` = all; `["fr"]` = French only |

## Evaluate and compare

`eval/queries.jsonl` holds 20 queries: themes in French and English, one with an artist filter and three with a
rhyme filter. Each query lists the passages it should find, as text id + line range. A query counts as a hit when one
of the top-5 passages comes from an expected text and overlaps the expected lines, so the same test set works for
every chunk size.

```powershell
uv run rag-eval                                          # BGE-M3, 4-8 lines
uv run rag-ingest --min-lines 2 --max-lines 4; uv run rag-eval --min-lines 2 --max-lines 4
uv run rag-ingest --model intfloat/multilingual-e5-base; uv run rag-eval --model intfloat/multilingual-e5-base
```

Each (model, chunk size) pair has its own Chroma collection, so the variants live side by side. Every run is
appended to `eval/results.jsonl`.

Results on this machine (RTX 5060 laptop, 1,719 texts):

| Embedding model | Chunks | Passages | hit@5 | hit@1 | MRR@5 | Ingestion |
|---|---|---|---|---|---|---|
| BGE-M3 | **4-8 lines** (default) | 16,661 | **0.60** | **0.40** | **0.47** | 152 s |
| BGE-M3 | 2-4 lines | 29,720 | 0.50 | 0.35 | 0.40 | 163 s |

How the test set was built: queries and first labels written from the corpus. After a first run, the top-5 of every
miss was read, and passages that clearly answer the query were added (marked `"source": "pooled"`, standard pooling).
The rhyme queries use a word that is not the one in the text, because the rhyme detector doesn't count a word
rhyming with itself. Before this review the same system scored 0.30, so the labels mattered more than the model.
Where it still misses: queries in English pull the ~50 English songs of the archive (A$AP Rocky, $uicideboy$), and
broad themes ("time flies", "the rapper's pen") have dozens of valid passages beyond the ones labelled.

## Docker (API only)

```bash
docker build -t musehik-rag rag
docker run --gpus all -p 8765:8765 \
  -v "$HOME/Documents/textsDataBase:/data/vault:ro" -v musehik-rag-data:/data/rag musehik-rag
docker exec <container> rag-ingest     # once, to fill the volume
```

Ollama stays on the host (`host.docker.internal:11434`). The rhyme filter needs the rhyme detector, which is not in
the image: inside Docker, requests that use it return 503. Every other feature works.

## Tests

```powershell
uv run pytest       # chunking, query parsing, hit@k, prompt; no GPU, no model, no Ollama
```
