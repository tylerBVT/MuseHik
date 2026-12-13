"""Adapter to the existing rhyme detector (entrepot-rimes, a separate project), called through its CLI the same way the
MuseHik backend does: `python -m rimes son <sound> --json` returns every indexed line whose ending rhymes with the
sound. Each line is identified by '<text id>:<start char>', which is how chunks name their last line (Chunk.end_key).
"""

import json
import os
import subprocess
import sys
from pathlib import Path


class RhymeUnavailable(RuntimeError):
    pass


class RhymeDetector:
    def __init__(self, rimes_dir: Path, limit: int = 20000, timeout_s: float = 120):
        self.dir = Path(rimes_dir)
        self.limit = limit
        self.timeout_s = timeout_s

    @property
    def python(self) -> Path:
        venv = self.dir / ".venv"
        return venv / "Scripts" / "python.exe" if sys.platform == "win32" else venv / "bin" / "python"

    def lines_rhyming_with(self, sound: str, artist: str | None = None) -> dict[str, float]:
        """'<text id>:<start char>' -> rhyme strength (0-1) for every indexed line ending on `sound`."""
        if not self.python.exists():
            raise RhymeUnavailable(f"The rhyme detector is not installed in {self.dir} (run `uv sync` there).")
        cmd = [str(self.python), "-m", "rimes", "son", sound, "--json", "--limite", str(self.limit)]
        if artist:
            cmd += ["--artiste", artist]
        try:
            out = subprocess.run(cmd, cwd=self.dir, capture_output=True, timeout=self.timeout_s, check=True,
                                 env={**os.environ, "PYTHONIOENCODING": "utf-8", "PYTHONUTF8": "1"})
        except subprocess.CalledProcessError as e:
            err = e.stderr.decode("utf-8", "replace").strip().splitlines()
            raise RhymeUnavailable(f"The rhyme detector failed: {err[-1] if err else e.returncode}") from e
        except subprocess.TimeoutExpired as e:
            raise RhymeUnavailable("The rhyme detector took too long.") from e
        data = json.loads(out.stdout.decode("utf-8"))
        return {f"{r['text_id']}:{r['start_char']}": r["force"] for r in data.get("resultats", [])}
