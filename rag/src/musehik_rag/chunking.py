"""Cuts a text into passages of a few lines, following its stanzas.

1. Stanzas = runs of non-empty lines. Section headers such as "[Refrain]" or "[Couplet 2 : Oxmo]" separate stanzas.
2. A stanza longer than max_lines is cut into balanced pieces (17 lines, max 8 -> 6 + 6 + 5).
3. Stanzas shorter than min_lines are merged with the next ones while the result stays within max_lines; a group
   still too short (a lone line between two full stanzas) is glued to its smaller neighbour, even past max_lines.

Each chunk remembers its line range (1-based, in the text's lines) and where its last line starts (character offset in
the text): the rhyme detector reports rhyming lines with that same offset, which is how the rhyme filter matches them.
"""

import math
import re
from dataclasses import dataclass

from .store import Text

# Bump when the cutting rules change: ingestion then re-embeds every text (the stored hash includes it).
CHUNKER_VERSION = 2

HEADER = re.compile(r"^\s*[\[(][^\])]{0,80}[\])]\s*$")  # [Refrain], (Couplet 1), [Intro : X]


@dataclass(frozen=True)
class Line:
    no: int  # 1-based
    start: int  # character offset in the text
    text: str


@dataclass(frozen=True)
class Chunk:
    id: str
    text_id: str
    artist: str
    title: str
    album: str
    language: str
    source_file: str
    start_line: int
    end_line: int
    end_char: int  # where the last line starts in the text
    text: str

    @property
    def end_key(self) -> str:
        """The last line, as the rhyme detector names lines: '<text id>:<start char>'."""
        return f"{self.text_id}:{self.end_char}"


def stanzas(lyrics: str) -> list[list[Line]]:
    out: list[list[Line]] = []
    current: list[Line] = []
    pos = 0
    for no, raw in enumerate(lyrics.split("\n"), start=1):
        content = raw.strip()
        if not content or HEADER.match(content):
            if current:
                out.append(current)
                current = []
        else:
            current.append(Line(no, pos + (len(raw) - len(raw.lstrip())), content))
        pos += len(raw) + 1
    if current:
        out.append(current)
    return out


def _split_long(stanza: list[Line], max_lines: int) -> list[list[Line]]:
    if len(stanza) <= max_lines:
        return [stanza]
    parts = math.ceil(len(stanza) / max_lines)
    size, extra = divmod(len(stanza), parts)
    out, i = [], 0
    for p in range(parts):
        n = size + (1 if p < extra else 0)
        out.append(stanza[i:i + n])
        i += n
    return out


def group_lines(lyrics: str, min_lines: int = 4, max_lines: int = 8) -> list[list[Line]]:
    pieces = [piece for st in stanzas(lyrics) for piece in _split_long(st, max_lines)]
    groups: list[list[Line]] = []
    buf: list[Line] = []
    for piece in pieces:
        if buf and (len(buf) >= min_lines or len(buf) + len(piece) > max_lines):
            groups.append(buf)
            buf = []
        buf = buf + piece
    if buf:
        groups.append(buf)
    # A group still under min_lines (a lone shouted line between two full stanzas, a short tail) is glued to its
    # smaller neighbour even past max_lines: 1-3 line chunks match any query too easily.
    i = 0
    while i < len(groups) and len(groups) > 1:
        if len(groups[i]) >= min_lines:
            i += 1
            continue
        prev = len(groups[i - 1]) if i > 0 else None
        nxt = len(groups[i + 1]) if i + 1 < len(groups) else None
        if nxt is None or (prev is not None and prev <= nxt):
            groups[i - 1] = groups[i - 1] + groups.pop(i)
            i -= 1
        else:
            groups[i] = groups[i] + groups.pop(i + 1)
    return groups


def chunk_text(text: Text, min_lines: int = 4, max_lines: int = 8) -> list[Chunk]:
    chunks = []
    for group in group_lines(text.lyrics, min_lines, max_lines):
        first, last = group[0], group[-1]
        chunks.append(Chunk(
            id=f"{text.id}:{first.no}-{last.no}", text_id=text.id, artist=text.artist, title=text.title,
            album=text.album, language=text.language, source_file=text.source_file,
            start_line=first.no, end_line=last.no, end_char=last.start,
            text="\n".join(line.text for line in group),
        ))
    return chunks
