"""Generation: a local LLM served by Ollama writes a short answer from the retrieved passages only, citing them."""

import httpx

from .vectordb import Hit

SYSTEM = """Tu es un assistant qui répond à des questions sur un corpus de textes (rap français, littérature).
Règles :
- Réponds UNIQUEMENT à partir des extraits fournis. N'invente rien, n'utilise pas tes connaissances générales.
- Cite chaque extrait que tu utilises avec son numéro et sa source, au format [n] Artiste — Titre.
- Si aucun extrait ne répond à la question, dis-le en une phrase.
- Ne généralise pas sur le corpus ou sur le rap : parle seulement de ces extraits.
- Quand tu cites un vers, recopie-le exactement.
- Réponds dans la langue de la question, en 3 à 6 phrases maximum."""


class LLMUnavailable(RuntimeError):
    pass


def format_passages(hits: list[Hit]) -> str:
    return "\n\n".join(
        f"[{i}] {h.artist} — {h.title} (lignes {h.start_line}-{h.end_line})\n{h.text}" for i, h in enumerate(hits, 1))


def build_messages(question: str, hits: list[Hit], rhyme: str | None = None) -> list[dict]:
    """`question` without its rhyme part: the rhyme filter is already applied, the LLM must not judge rhymes itself."""
    note = (f"\n(Ces extraits ont déjà été filtrés : leur dernier vers rime avec « {rhyme} ». Ne vérifie pas la rime, "
            "choisis parmi eux ceux qui répondent au sujet.)") if rhyme else ""
    user = f"Extraits :\n\n{format_passages(hits)}\n\nQuestion : {question}{note}"
    return [{"role": "system", "content": SYSTEM}, {"role": "user", "content": user}]


class OllamaLLM:
    def __init__(self, url: str, model: str, temperature: float = 0.2, num_ctx: int = 4096, timeout_s: float = 180):
        self.url = url.rstrip("/")
        self.model = model
        self.options = {"temperature": temperature, "num_ctx": num_ctx}
        self.timeout_s = timeout_s

    def answer(self, question: str, hits: list[Hit], rhyme: str | None = None) -> str:
        if not hits:
            return "Aucun extrait du corpus ne correspond à cette recherche."
        body = {"model": self.model, "messages": build_messages(question, hits, rhyme), "stream": False,
                "options": self.options}
        try:
            r = httpx.post(f"{self.url}/api/chat", json=body, timeout=self.timeout_s)
        except httpx.HTTPError as e:
            raise LLMUnavailable(f"Ollama is not reachable at {self.url} ({e.__class__.__name__}). Start it with `ollama serve`.") from e
        if r.status_code == 404:
            raise LLMUnavailable(f"Model {self.model!r} is not in Ollama. Run `ollama pull {self.model}`.")
        if r.status_code != 200:
            raise LLMUnavailable(f"Ollama answered {r.status_code}: {r.text[:200]}")
        return r.json()["message"]["content"].strip()
