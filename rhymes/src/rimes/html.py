"""Writes one self-contained highlighter page per text (out/*.html) and an index page."""

import html
import json
import re
from pathlib import Path

from .config import resolve_path

WEB = Path(__file__).resolve().parent / "web"

PAGE = """<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title}</title>
<style>{css}</style>
</head>
<body>
<header>
  <p><a href="index.html">← Tous les textes</a></p>
  <h1>{titre}</h1>
  <p>{artiste}{album}</p>
</header>
<div class="barre"><div class="in">
  <label>Seuil de force <input id="seuil" type="range" min="0.2" max="1" step="0.01"><output id="seuil-v"></output></label>
  <label>Distance <input id="dist" type="range" min="0" step="1"><output id="dist-v"></output></label>
  <span class="types">
    <label><input type="checkbox" id="t-exacte"> exacte</label>
    <label><input type="checkbox" id="t-assonance"> assonance</label>
    <label><input type="checkbox" id="t-consonance"> consonance</label>
    <label><input type="checkbox" id="t-multi"> multisyllabique</label>
    <label><input type="checkbox" id="t-identite"> même mot</label>
  </span>
  <label><input type="checkbox" id="phon"> phonétique <small>(P)</small></label>
</div></div>
<main>
  <div id="texte"></div>
  <aside>
    <section><h2>Détail</h2><div id="detail"></div></section>
    <section><h2>Mesures</h2><dl id="mesures"></dl></section>
    <section><h2>Familles de sons</h2><div id="legende"></div></section>
  </aside>
</main>
<footer>
  Trait plein = fin de vers · pointillé = rime interne · couleur = famille de sons · intensité = force.
  Mots soulignés en rouge (avec la phonétique) = prononciation devinée.<br>
  config {config_hash} · code {code_version}
  <details><summary>Réglages utilisés</summary><pre>{reglages}</pre></details>
</footer>
<script type="application/json" id="rimes-data">{data}</script>
<script>{js}</script>
</body>
</html>
"""

INDEX = """<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Surligneur de rimes</title>
<style>{css}
table {{ border-collapse: collapse; width: 100%; background: var(--surface); border: 1px solid var(--border); border-radius: 10px; }}
th, td {{ text-align: left; padding: 8px 12px; border-bottom: 1px solid var(--border); font-variant-numeric: tabular-nums; }}
th {{ font-size: 0.8rem; color: var(--muted); text-transform: uppercase; letter-spacing: 0.05em; }}
td a {{ color: var(--accent); }}
.wrap {{ max-width: 1180px; margin: 0 auto; padding: 0 16px 40px; overflow-x: auto; }}
</style>
</head>
<body>
<header><h1>Surligneur de rimes</h1><p>{n} textes · config {config_hash}</p></header>
<div class="wrap"><table>
<tr><th>Texte</th><th>Rimes affichées</th><th>Densité</th><th>Longueur moy.</th><th>Internes</th></tr>
{rows}
</table></div>
</body>
</html>
"""


def _slug(s: str) -> str:
    s = re.sub(r"[^\w\- ]+", "", s, flags=re.UNICODE).strip()
    return re.sub(r"\s+", "-", s)[:80] or "texte"


def write_pages(payloads: list[dict], texts: dict[str, str], cfg: dict) -> Path:
    out = resolve_path(cfg["chemins"]["sortie_html"], cfg)
    out.mkdir(parents=True, exist_ok=True)
    css = (WEB / "surligneur.css").read_text("utf-8")
    js = (WEB / "surligneur.js").read_text("utf-8")
    rows = []
    for pl in payloads:
        data = dict(pl, texte=texts[pl["id"]])
        name = f"{_slug(pl['artiste'] or '')}--{_slug(pl['titre'] or pl['id'])}.html"
        page = PAGE.format(
            title=html.escape(f"{pl['titre']} — rimes"),
            css=css,
            js=js,
            titre=html.escape(pl["titre"] or ""),
            artiste=html.escape(pl["artiste"] or ""),
            album=html.escape(f" · {pl['album']}" if pl.get("album") else "") + (f" · {pl['annee']}" if pl.get("annee") else ""),
            config_hash=pl["config_hash"],
            code_version=pl["code_version"],
            reglages=html.escape(json.dumps(pl["reglages"], ensure_ascii=False, indent=2)),
            data=json.dumps(data, ensure_ascii=False).replace("</", "<\\/"),
        )
        (out / name).write_text(page, "utf-8")
        m = pl["mesures"]
        rows.append(f"<tr><td><a href=\"{html.escape(name)}\">{html.escape(pl['artiste'] or '')} — "
                    f"{html.escape(pl['titre'] or '')}</a></td><td>{m['rimes']}</td><td>{round(m['densite'] * 100)} %</td>"
                    f"<td>{m['longueur_moyenne']}</td><td>{round(m['part_interne'] * 100)} %</td></tr>")
    index = out / "index.html"
    index.write_text(INDEX.format(css=css, n=len(payloads), config_hash=cfg["_hash"], rows="\n".join(rows)), "utf-8")
    return index
