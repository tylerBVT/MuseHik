"""Measures for a text or a section, at a given strength threshold."""


def measures(rimes, n_syllables: int, threshold: float, keep=lambda r: True) -> dict:
    vis = [r for r in rimes if r.strength >= threshold and keep(r)]
    covered = set()
    for r in vis:
        covered.update(range(r.a[0], r.a[1] + 1))
        covered.update(range(r.b[0], r.b[1] + 1))
    finales = [r for r in vis if r.position == "finale"]
    rich = {"aucune": 0, "pauvre": 0, "suffisante": 0, "riche": 0}
    for r in finales:
        rich[r.details.get("richesse", "aucune")] += 1
    return {
        "rimes": len(vis),
        "densite": round(len(covered) / n_syllables, 3) if n_syllables else 0.0,
        "longueur_moyenne": round(sum(r.n for r in vis) / len(vis), 2) if vis else 0.0,
        "part_interne": round(sum(1 for r in vis if r.position != "finale") / len(vis), 3) if vis else 0.0,
        "richesse_finales": rich,
    }
