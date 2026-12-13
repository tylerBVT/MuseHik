"""espeak-ng command line, for words the dictionary doesn't know. Every answer is cached in rimes.db."""

import re
import sqlite3
import subprocess
from pathlib import Path

_SWITCH = re.compile(r"\([a-z]{2,3}(-[a-z]+)?\)")


class Espeak:
    def __init__(self, exe: str, db: sqlite3.Connection):
        self.exe = exe
        self.db = db
        if not Path(exe).exists():
            raise FileNotFoundError(f"espeak-ng not found at {exe} (config.toml [chemins] espeak)")

    def _run(self, words: list[str], voice: str) -> list[str]:
        out = subprocess.run(
            [self.exe, "-q", "--ipa", "-v", voice],
            input="\n".join(words) + "\n",
            capture_output=True,
            text=True,
            encoding="utf-8",
            timeout=120,
        ).stdout
        return [_SWITCH.sub("", line).strip() for line in out.splitlines()]

    def batch(self, words, voice: str = "fr") -> dict[str, str]:
        words = sorted(set(w for w in words if w))
        result = {}
        missing = []
        for w in words:
            row = self.db.execute("SELECT ipa FROM pron_cache WHERE norm = ? AND lang = ?", (w, voice)).fetchone()
            if row:
                result[w] = row[0]
            else:
                missing.append(w)
        if missing:
            lines = self._run(missing, voice)
            if len(lines) != len(missing):  # espeak merged or split lines: ask one word at a time
                lines = [" ".join(self._run([w], voice)) for w in missing]
            for w, ipa in zip(missing, lines):
                result[w] = ipa
                self.db.execute(
                    "INSERT OR REPLACE INTO pron_cache (norm, lang, ipa, source) VALUES (?, ?, ?, 'espeak')", (w, voice, ipa)
                )
            self.db.commit()
        return result
