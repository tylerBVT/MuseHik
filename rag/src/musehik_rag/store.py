"""Reads the texts from MuseHik's lyrics archive (index.db + one JSON per song), read-only."""

import hashlib
import json
import sqlite3
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class Text:
    id: str
    artist: str
    title: str
    album: str
    language: str
    source_file: str  # relative to the archive
    lyrics: str

    @property
    def sha256(self) -> str:
        return hashlib.sha256(self.lyrics.encode("utf-8")).hexdigest()


class TextStore:
    def __init__(self, vault_dir: Path):
        self.dir = Path(vault_dir)
        index = self.dir / "index.db"
        if not index.exists():
            raise FileNotFoundError(f"No index.db in the lyrics archive {self.dir}")
        self.db = sqlite3.connect(f"file:{index.as_posix()}?mode=ro", uri=True)
        self.db.row_factory = sqlite3.Row
        cols = {r["name"] for r in self.db.execute("PRAGMA table_info(songs)")}
        self._has_journal = "journal" in cols

    def texts(self, languages: list[str] | None = None, limit: int | None = None) -> Iterator[Text]:
        """Every archived text with lyrics. The personal journal is never included."""
        sql = "SELECT id, artist, title, album, language, json_path FROM songs WHERE status = 'found' AND json_path IS NOT NULL"
        params: list = []
        if self._has_journal:
            sql += " AND journal = 0"
        if languages:
            sql += f" AND language IN ({','.join('?' * len(languages))})"
            params += languages
        sql += " ORDER BY id"
        if limit:
            sql += " LIMIT ?"
            params.append(limit)
        for row in self.db.execute(sql, params):
            try:
                song = json.loads((self.dir / row["json_path"]).read_text("utf-8"))
            except (OSError, ValueError):
                continue
            lyrics = song.get("lyrics_plain") or ""
            if lyrics.strip():
                yield Text(row["id"], row["artist"] or "?", row["title"] or "?", row["album"] or "",
                           row["language"] or "", row["json_path"], lyrics)
