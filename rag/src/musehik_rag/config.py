"""Every setting in one place. Each one can be overridden with an environment variable RAG_<NAME> (or a rag/.env file)."""

import json
import os
from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict


def _default_vault() -> Path:
    """The lyrics archive MuseHik points to (Settings > Lyrics archive), else ~/Documents/textsDataBase."""
    appdata = os.environ.get("APPDATA")
    if appdata:
        settings = Path(appdata) / "MuseHik" / "app-settings.json"
        try:
            vault = json.loads(settings.read_text("utf-8")).get("lyricsVault")
            if vault:
                return Path(vault)
        except (OSError, ValueError):
            pass
    return Path.home() / "Documents" / "textsDataBase"


def _default_data_dir() -> Path:
    """Outside the git repository, next to MuseHik's other runtime files."""
    local = os.environ.get("LOCALAPPDATA")
    return (Path(local) / "MuseHik" / "rag") if local else (Path.home() / ".musehik-rag")


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="RAG_", env_file=".env", extra="ignore")

    # Sources (read-only)
    vault_dir: Path = _default_vault()
    rimes_dir: Path = Path(__file__).resolve().parents[3] / "rhymes"  # the rhyme detector, in this repo
    languages: list[str] = []  # empty = every language; e.g. RAG_LANGUAGES='["fr"]'

    # Chunking: stanzas, merged or split to stay within [chunk_min_lines, chunk_max_lines]
    chunk_min_lines: int = 4
    chunk_max_lines: int = 8

    # Embeddings + vector store
    embed_model: str = "BAAI/bge-m3"
    embed_batch_size: int = 32
    device: str | None = None  # None = cuda when available, else cpu
    data_dir: Path = _default_data_dir()

    # Generation (Ollama)
    ollama_url: str = "http://127.0.0.1:11434"
    llm_model: str = "mistral:7b-instruct"  # or qwen2.5:7b, gemma3:4b...
    llm_temperature: float = 0.2
    llm_num_ctx: int = 4096
    llm_timeout_s: float = 180.0

    @property
    def chroma_dir(self) -> Path:
        return self.data_dir / "chroma"

    def collection_name(self, model: str | None = None, min_lines: int | None = None, max_lines: int | None = None) -> str:
        """One collection per (embedding model, chunk size): several can live side by side and be compared."""
        model = (model or self.embed_model).split("/")[-1].lower()
        safe = "".join(c if c.isalnum() else "-" for c in model)
        return f"lyrics_{safe}_{min_lines or self.chunk_min_lines}-{max_lines or self.chunk_max_lines}"


@lru_cache
def settings() -> Settings:
    return Settings()
