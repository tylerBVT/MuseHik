"""Text -> vector, with a sentence-transformers model (BGE-M3 by default: multilingual, good in French)."""

import os
import threading

# BGE-M3 only ships pytorch_model.bin: without this, transformers starts a non-daemon background thread that asks the
# Hub for a safetensors conversion, which can hang and keep the process from ever exiting.
os.environ.setdefault("DISABLE_SAFETENSORS_CONVERSION", "1")


class Embedder:
    def __init__(self, model_name: str, device: str | None = None, batch_size: int = 32):
        import torch
        from sentence_transformers import SentenceTransformer

        self.device = device or ("cuda" if torch.cuda.is_available() else "cpu")
        kwargs = {"torch_dtype": torch.float16} if self.device == "cuda" else {}
        self.model = SentenceTransformer(model_name, device=self.device, model_kwargs=kwargs)
        self.model.max_seq_length = 512  # passages are a few lines; BGE-M3 accepts 8192 but we never need it
        self.name = model_name
        self.batch_size = batch_size

    def embed(self, texts: list[str], show_progress: bool = False) -> list[list[float]]:
        # Normalised vectors: cosine similarity = dot product, which is what the Chroma collection uses.
        vectors = self.model.encode(texts, batch_size=self.batch_size, normalize_embeddings=True,
                                    convert_to_numpy=True, show_progress_bar=show_progress)
        return vectors.astype("float32").tolist()

    def embed_query(self, query: str) -> list[float]:
        return self.embed([query])[0]


_loaded: dict[tuple, Embedder] = {}
_lock = threading.Lock()


def get_embedder(model_name: str, device: str | None = None, batch_size: int = 32) -> Embedder:
    """Loaded once per process (a few seconds, ~1.2 GB of VRAM in fp16). The lock matters: the API warms the model up
    in a thread at startup, and a request arriving meanwhile must wait for it, not load a second half-ready copy."""
    key = (model_name, device, batch_size)
    with _lock:
        if key not in _loaded:
            _loaded[key] = Embedder(model_name, device, batch_size)
        return _loaded[key]
