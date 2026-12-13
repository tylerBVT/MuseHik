"""Text -> sections -> vers (lines) -> tokens, as character positions in the original text (never modified)."""

import re
from dataclasses import dataclass, field

TOKEN_RE = re.compile(r"\d{1,3}(?:[.\u00a0\u202f ]\d{3})+(?!\d)|[^\W_]+(?:['’\-][^\W_]+)*['’]?")
JUNK_RE = re.compile(r"\.html|class=|href=|title=\"|</?\w+>")
END_PUNCT = tuple(".!?…")


@dataclass
class Token:
    idx: int
    start: int
    end: int
    surface: str
    norm: str
    is_back: bool
    clitic: bool = False


@dataclass
class Vers:
    idx: int
    start: int
    end: int
    kind: str  # lyric | meta | junk
    section: int = 0
    tokens: list[Token] = field(default_factory=list)
    copy_key: str = ""
    merged_lines: int = 1
    needs_review: bool = False


@dataclass
class Section:
    idx: int
    start: int
    end: int
    kind: str  # couplet | refrain
    repeat_of: int | None = None


def normalize(word: str) -> str:
    return word.replace("’", "'").lower()


def _back_ranges(line: str) -> list[tuple[int, int]]:
    """(…) and […] parts of a line; an unclosed one runs to the end of the line."""
    ranges = []
    for open_c, close_c in (("(", ")"), ("[", "]")):
        i = 0
        while (s := line.find(open_c, i)) != -1:
            e = line.find(close_c, s + 1)
            e = len(line) if e == -1 else e + 1
            ranges.append((s, e))
            i = e
    return ranges


def _tokens(text: str, start: int, end: int, backs, clitics: dict) -> list[Token]:
    toks = []
    for m in TOKEN_RE.finditer(text, start, end):
        s, e = m.start(), m.end()
        surface = m.group()
        is_back = any(bs <= s < be for bs, be in backs)
        norm = normalize(surface)
        # j'suis -> j' + suis ; qu'il -> qu' + il (the clitic's consonant joins the next word)
        # several in a row too: c't'heure -> c' + t' + heure
        while (cm := re.match(r"^([a-z]+)'(?=\w)", norm)) and cm.group(1) in clitics:
            k = len(cm.group(1)) + 1
            toks.append(Token(0, s, s + k, surface[:k], norm[:k], is_back, clitic=True))
            s, surface, norm = s + k, surface[k:], norm[k:]
        toks.append(Token(0, s, e, surface, norm, is_back))
    for i, t in enumerate(toks):
        t.idx = i
    return toks


def _key(text: str, tokens: list[Token]) -> str:
    return " ".join(t.norm for t in tokens if not t.is_back)


def segment(text: str, cfg: dict) -> tuple[list[Section], list[Vers]]:
    dec = cfg["decoupage"]
    markers = [re.compile(p, re.I) for p in cfg["_listes"]["marqueurs"]]
    clitics = cfg["clitiques"]

    # 1. physical lines with their offsets
    lines = []
    pos = 0
    for raw in text.split("\n"):
        lines.append((pos, pos + len(raw), raw))
        pos += len(raw) + 1

    def kind_of(raw: str) -> str:
        if not raw.strip():
            return "blank"
        if JUNK_RE.search(raw):
            return "junk"
        if any(m.search(raw) for m in markers):
            return "meta"
        return "lyric"

    kinds = [kind_of(raw) for _, _, raw in lines]
    lyric_lines = [raw.strip() for (_, _, raw), k in zip(lines, kinds) if k == "lyric"]
    lower_share = sum(1 for l in lyric_lines if l[:1].islower()) / max(1, len(lyric_lines))
    may_merge = dec["fusion_vers_coupes"] and lower_share <= dec["fusion_max_part_minuscules"]

    # 2. vers (a vers may cover two physical lines when a line was broken in the middle)
    vers: list[Vers] = []
    blocks: list[list[int]] = [[]]  # vers indexes per blank-line block
    prev_kind = "blank"
    for (s, e, raw), k in zip(lines, kinds):
        if k == "blank":
            if blocks[-1]:
                blocks.append([])
            prev_kind = k
            continue
        stripped = raw.strip()
        if (
            may_merge and k == "lyric" and prev_kind == "lyric" and vers
            and stripped[:1].islower() and not text[vers[-1].start:vers[-1].end].rstrip().endswith(END_PUNCT)
            and vers[-1].merged_lines == 1
        ):
            v = vers[-1]
            v.end = e
            v.merged_lines += 1
            v.needs_review = True
        else:
            vers.append(Vers(len(vers), s, e, k))
            blocks[-1].append(len(vers) - 1)
        prev_kind = k

    # 3. tokens
    for v in vers:
        if v.kind != "lyric":
            continue
        backs = []
        line_start = v.start
        for seg in text[v.start:v.end].split("\n"):
            backs += [(line_start + a, line_start + b) for a, b in _back_ranges(seg)]
            line_start += len(seg) + 1
        v.tokens = _tokens(text, v.start, v.end, backs, clitics)
        v.copy_key = _key(text, v.tokens)

    # 4. sections: blank-line blocks, cut when too long; a block repeated identically is a refrain
    sections: list[Section] = []
    max_len, chunk = dec["taille_couplet_max"], dec["taille_couplet_secours"]
    for block in blocks:
        if not block:
            continue
        parts = [block] if len(block) <= max_len else [block[i:i + chunk] for i in range(0, len(block), chunk)]
        for part in parts:
            sec = Section(len(sections), vers[part[0]].start, vers[part[-1]].end, "couplet")
            for vi in part:
                vers[vi].section = sec.idx
            sections.append(sec)
    seen: dict[tuple, int] = {}
    for sec in sections:
        key = tuple(v.copy_key for v in vers if v.section == sec.idx and v.kind == "lyric")
        if not key:
            continue
        if key in seen:
            sec.kind, sec.repeat_of = "refrain", seen[key]
            sections[seen[key]].kind = "refrain"
        else:
            seen[key] = sec.idx
    return sections, vers
