# MuseHik RAG API. The lyrics archive and the vector DB are mounted, Ollama runs on the host.
#   docker build -t musehik-rag .
#   docker run --gpus all -p 8765:8765 \
#     -v "$HOME/Documents/textsDataBase:/data/vault:ro" -v musehik-rag-data:/data/rag \
#     musehik-rag
# Without --gpus the embeddings run on the CPU (slower, same results).
FROM python:3.12-slim

COPY --from=ghcr.io/astral-sh/uv:0.13.9 /uv /usr/local/bin/uv
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PROJECT_ENVIRONMENT=/opt/venv PATH="/opt/venv/bin:$PATH"

WORKDIR /app
# Dependencies first: this layer is reused as long as pyproject/uv.lock don't change.
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project
COPY src ./src
COPY eval ./eval
RUN uv sync --frozen --no-dev

ENV RAG_VAULT_DIR=/data/vault \
    RAG_DATA_DIR=/data/rag \
    RAG_RIMES_DIR=/data/rimes \
    RAG_OLLAMA_URL=http://host.docker.internal:11434 \
    HF_HOME=/data/rag/hf
VOLUME ["/data/rag"]
EXPOSE 8765
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8765/health')"
CMD ["uvicorn", "musehik_rag.api:app", "--host", "0.0.0.0", "--port", "8765"]
