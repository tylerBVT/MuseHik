"""Phonemes -> syllables (onset / vowel / coda), and where each syllable sits in the written word."""

from .phonemes import LIQUIDES, OBSTRUANTES, SEMI_VOYELLES, VOYELLES


def _valid_onset(cluster: list[str]) -> bool:
    """Consonant groups French allows at the start of a syllable: single C, obstruent+liquid, C+glide, OL+glide."""
    n = len(cluster)
    if n == 1:
        return True
    if n == 2:
        a, b = cluster
        return (a in OBSTRUANTES and b in LIQUIDES) or (b in SEMI_VOYELLES and a not in SEMI_VOYELLES)
    if n == 3:
        a, b, c = cluster
        return a in OBSTRUANTES and b in LIQUIDES and c in SEMI_VOYELLES
    return False


def syllabify(phonemes: list[str]) -> list[tuple[tuple, str, tuple]]:
    """[(onset, nucleus, coda)]. A word without a vowel gives []."""
    vowels = [i for i, p in enumerate(phonemes) if p in VOYELLES]
    if not vowels:
        return []
    sylls = []
    onset_start = 0
    for k, vi in enumerate(vowels):
        onset = tuple(phonemes[onset_start:vi])
        if k + 1 < len(vowels):
            cluster = phonemes[vi + 1 : vowels[k + 1]]
            split = len(cluster)  # how many consonants go to the next onset: as many as form a valid onset
            take = 0
            for t in range(min(3, len(cluster)), 0, -1):
                if _valid_onset(cluster[len(cluster) - t :]):
                    take = t
                    break
            coda = tuple(cluster[: split - take])
            onset_start = vi + 1 + split - take
        else:
            coda = tuple(phonemes[vi + 1 :])
        sylls.append((onset, phonemes[vi], coda))
    return sylls


_VOWEL_LETTERS = set("aeiouyàâäéèêëîïôöùûüœæ")
_NEXT_ONSET_PAIRS = {"ch", "ph", "th", "gn", "qu", "gu", "bl", "br", "cl", "cr", "dr", "fl", "fr", "gl", "gr", "pl", "pr", "tr", "vr"}


def ortho_spans(surface: str, n: int):
    """Split the written word into n letter ranges, one per spoken syllable, or None when the letters don't line up.

    Vowel letters in a row form a group; a silent final e/es/ent group is dropped; between two groups one consonant
    letter goes to the next syllable, two or more are split (ch, tr… stay together).
    """
    w = surface.lower()
    if n <= 0:
        return None
    is_v = [c in _VOWEL_LETTERS for c in w]
    for i in range(1, len(w)):  # the u of qu/gu before a vowel is not a vowel
        if w[i] == "u" and w[i - 1] in "qg" and i + 1 < len(w) and is_v[i + 1]:
            is_v[i] = False
    groups = []
    i = 0
    while i < len(w):
        if is_v[i]:
            j = i
            while j < len(w) and is_v[j]:
                j += 1
            groups.append((i, j))
            i = j
        else:
            i += 1
    while len(groups) > n and groups:
        s, e = groups[-1]
        tail = w[s:]
        if w[s:e] == "e" and tail in ("e", "es", "ent", "e'", "es'"):
            groups.pop()
        else:
            break
    if len(groups) != n:
        return None
    bounds = [0]
    for k in range(1, n):
        prev_end, start = groups[k - 1][1], groups[k][0]
        cons = w[prev_end:start]
        if len(cons) <= 1:
            b = prev_end
        elif cons[-2:] in _NEXT_ONSET_PAIRS:
            b = start - 2
        else:
            b = start - 1
        bounds.append(b)
    bounds.append(len(w))
    return [(bounds[k], bounds[k + 1]) for k in range(n)]
