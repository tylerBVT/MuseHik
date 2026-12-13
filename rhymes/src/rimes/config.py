"""Loads config/ (config.toml + the editable lists) into one dict, with --set overrides and a fingerprint."""

import hashlib
import json
import os
import tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CONFIG_DIR = ROOT / "config"


class ConfigError(ValueError):
    pass


def _tsv(path: Path) -> dict[str, str]:
    out = {}
    if not path.exists():
        return out
    for line in path.read_text("utf-8").splitlines():
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        parts = line.split("\t")
        if len(parts) < 2:
            raise ConfigError(f"{path.name}: line without a tab: {line!r}")
        out[parts[0].strip().lower()] = parts[1].strip()
    return out


def _lines(path: Path) -> list[str]:
    if not path.exists():
        return []
    return [l.strip() for l in path.read_text("utf-8").splitlines() if l.strip() and not l.lstrip().startswith("#")]


def _parse_value(raw: str):
    try:
        return tomllib.loads(f"v = {raw}")["v"]
    except tomllib.TOMLDecodeError:
        return raw  # a bare word: keep it as a string


def apply_override(cfg: dict, assignment: str) -> None:
    """`section.key=value`. Unknown keys are an error (a typo must not be silently ignored)."""
    if "=" not in assignment:
        raise ConfigError(f"--set expects section.key=value, got {assignment!r}")
    key, raw = assignment.split("=", 1)
    *path, last = key.strip().split(".")
    node = cfg
    for part in path:
        if part not in node or not isinstance(node[part], dict):
            raise ConfigError(f"Unknown config section: {key}")
        node = node[part]
    if last not in node:
        raise ConfigError(f"Unknown config key: {key}")
    node[last] = _parse_value(raw.strip())


def load(overrides=(), config_dir: Path = CONFIG_DIR) -> dict:
    cfg = tomllib.loads((config_dir / "config.toml").read_text("utf-8"))
    if os.environ.get("RIMES_BASE"):  # tests point the results database elsewhere
        cfg["chemins"]["base"] = os.environ["RIMES_BASE"]
    if os.environ.get("RIMES_DONNEES"):
        cfg["chemins"]["donnees"] = os.environ["RIMES_DONNEES"]
    cfg["chemins"]["vault"] = str(Path(cfg["chemins"]["vault"]).expanduser())
    for o in overrides:
        apply_override(cfg, o)
    cfg["_listes"] = {
        "prononciations": _tsv(config_dir / "prononciations.tsv"),
        "anglicismes": _tsv(config_dir / "anglicismes.tsv"),
        "onomatopees": set(w.lower() for w in _lines(config_dir / "onomatopees.txt")),
        "marqueurs": _lines(config_dir / "marqueurs.txt"),
    }
    cfg["_traits_csv"] = (config_dir / "traits.csv").read_text("utf-8")
    cfg["_hash"] = fingerprint(cfg)
    return cfg


# Sections that don't change what is detected: tuning them must not re-analyse the corpus.
HORS_EMPREINTE = {"_hash", "chemins", "recherche", "stats"}


def fingerprint(cfg: dict) -> str:
    def plain(v):
        if isinstance(v, set):
            return sorted(v)
        if isinstance(v, dict):
            return {k: plain(x) for k, x in v.items()}
        return v

    kept = {k: v for k, v in cfg.items() if k not in HORS_EMPREINTE}
    return hashlib.sha256(json.dumps(plain(kept), sort_keys=True, ensure_ascii=False).encode()).hexdigest()[:12]


def public(cfg: dict) -> dict:
    """The settings as shown to people (without the big lists)."""
    return {k: v for k, v in cfg.items() if not k.startswith("_")}


def data_dir(cfg: dict) -> Path:
    """Where the generated / downloaded data lives (rimes.db, Lexique, HTML pages): outside the app, next to the texts."""
    return Path(cfg["chemins"]["donnees"]).expanduser()


def resolve_path(p: str, cfg: dict) -> Path:
    """A [chemins] path: absolute (or ~), else relative to the data folder."""
    path = Path(p).expanduser()
    return path if path.is_absolute() else data_dir(cfg) / path
