"""Reads the texts from the lyrics archive (textsDataBase), read-only."""

import hashlib
import json
import sqlite3
from pathlib import Path


class Corpus:
    def __init__(self, vault: str):
        self.dir = Path(vault)
        index = self.dir / "index.db"
        if not index.exists():
            raise FileNotFoundError(f"No index.db in the lyrics archive {self.dir}")
        self.db = sqlite3.connect(f"file:{index.as_posix()}?mode=ro", uri=True)
        self.db.row_factory = sqlite3.Row
        # MuseHik's personal journal: texts kept out of every analysis of the archive (older archives: no column).
        self._journal = any(r["name"] == "journal" for r in self.db.execute("PRAGMA table_info(songs)"))

    def get(self, text_id: str) -> dict:
        row = self.db.execute("SELECT json_path FROM songs WHERE id = ? AND status = 'found'", (text_id,)).fetchone()
        if not row or not row["json_path"]:
            raise KeyError(f"Text {text_id} is not in the archive")
        path = self.dir / row["json_path"]
        song = json.loads(path.read_text("utf-8"))
        song["_json_path"] = row["json_path"]
        song["_sha256"] = hashlib.sha256((song.get("lyrics_plain") or "").encode("utf-8")).hexdigest()
        return song

    def search(self, words: str, limit: int = 20) -> list[sqlite3.Row]:
        like = f"%{words}%"
        return self.db.execute(
            "SELECT id, title, artist, album, language FROM songs WHERE status = 'found' AND (title LIKE ? OR artist LIKE ?)"
            " ORDER BY artist, title LIMIT ?", (like, like, limit)).fetchall()

    def all_ids(self, language: str | None = "fr") -> list[str]:
        """The texts the archive-wide analyses use: never the personal journal."""
        q = ("SELECT id FROM songs WHERE status = 'found'" + (" AND journal = 0" if self._journal else "")
             + (" AND language = ?" if language else ""))
        return [r[0] for r in self.db.execute(q, (language,) if language else ())]

    def journal_ids(self) -> set[str]:
        """Personal texts: their rhymes can be detected one by one, but they never enter the index or the stats."""
        if not self._journal:
            return set()
        return {r[0] for r in self.db.execute("SELECT id FROM songs WHERE journal = 1")}
