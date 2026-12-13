"""Phase 4 — indicateurs agrégés à partir des annotations validées.

Entrées : data/grille.geojson, data/epoques.json, data/annotations.json (ou --annotations).
Sortie  : data/indicateurs.json (ou --sortie).

Tout ce qui sort d'ici est une EXTRAPOLATION : ce sont des agrégats d'interprétations humaines
(INTERPRÉTATION), pondérés par la surface des cellules. Seules les annotations validées
(`valide: true`) comptent comme INTERPRÉTATION ; les suggestions automatiques BD TOPO sont ignorées.
Par défaut, une cellule sans annotation validée prend la lecture IA (data/suggestions_ia.json,
EXTRAPOLATION — lecture IA, faible confiance) ; la provenance est comptée (`cellules_lecture_ia`).
`--sans-lecture-ia` revient au calcul sur les seules annotations validées.

Définitions :
- part d'une classe = surface des cellules dont c'est la classe dominante / surface des cellules
  annotées (classe 0 « illisible » comprise, et rapportée à part) ;
- couverture = surface annotée / surface annotable (hors segments « pas de donnée » de l'époque) ;
- front industriel = PK de fin le plus à l'est parmi les cellules dont la classe dominante est 4 ;
- front agricole = PK de fin le plus à l'est parmi les cellules où l'agricole (2) est dominant
  ou secondaire (« subsiste »).
Tant que la couverture d'une époque n'est pas complète, ses indicateurs sont marqués `partiel`.

Passages entre époques (`transitions`) : pour chaque couple d'époques (Ei, Ej), i < j, surface et
nombre de cellules passant de la classe dominante a (en Ei) à la classe b (en Ej), sur les seules
cellules lues aux deux époques. C'est une comparaison de deux instantanés : rien n'est supposé
entre les deux dates (pas d'interpolation). Statut EXTRAPOLATION ; une transition cumule
l'incertitude des deux lectures.

Usage : uv run python -m pipeline.indicators [--annotations CHEMIN] [--sortie CHEMIN] [--sans-lecture-ia]
"""
from __future__ import annotations

import argparse
from collections import defaultdict
from pathlib import Path

from .common import DATA, read_json, today, write_json

CLASSES = [1, 2, 3, 4, 5, 6, 7, 0]
STATUT = "EXTRAPOLATION"


def _parts(surfaces: dict[int, float], total: float) -> dict[str, float]:
    return {str(c): round(surfaces.get(c, 0.0) / total, 4) if total else 0.0 for c in CLASSES}


def _groupe(cellules: list[dict], ann: dict[str, dict]) -> dict:
    """Parts de classes et couverture pour un ensemble de cellules annotables."""
    annotable = sum(c["surface_m2"] for c in cellules)
    surf: dict[int, float] = defaultdict(float)
    n = n_ia = 0
    for c in cellules:
        a = ann.get(c["id"])
        if a is None:
            continue
        surf[a["classe"]] += c["surface_m2"]
        n += 1
        n_ia += a.get("origine") == "lecture_ia"
    annotee = sum(surf.values())
    return {
        "cellules_annotables": len(cellules),
        "cellules_annotees": n,
        "cellules_lecture_ia": n_ia,
        "couverture": round(annotee / annotable, 4) if annotable else 0.0,
        "surface_annotee_m2": round(annotee),
        "parts": _parts(surf, annotee) if annotee else None,
    }


def _front(cellules: list[dict], ann: dict[str, dict], code: int, secondaire: bool) -> dict | None:
    retenues = [
        c for c in cellules
        if (a := ann.get(c["id"])) and (a["classe"] == code or (secondaire and a.get("classe2") == code))
    ]
    if not retenues:
        return None
    c = max(retenues, key=lambda c: (c["pk_fin"], c["id"]))
    return {"pk_m": c["pk_fin"], "cellule": c["id"], "commune": c["commune"], "rive": c["rive"]}


def _transitions(cellules: list[dict], ordre: list[str], lectures: dict[str, dict[str, dict]]) -> list[dict]:
    """Matrices de passage entre toutes les paires d'époques (i < j), pondérées par la surface."""
    surf = {c["id"]: c["surface_m2"] for c in cellules}
    sortie = []
    for i, a in enumerate(ordre):
        for j in range(i + 1, len(ordre)):
            b = ordre[j]
            la, lb = lectures.get(a) or {}, lectures.get(b) or {}
            communes = sorted(set(la) & set(lb))
            if not communes:
                continue
            flux: dict[tuple[int, int], dict] = {}
            for cid in communes:
                k = (la[cid]["classe"], lb[cid]["classe"])
                f = flux.setdefault(k, {"de": k[0], "a": k[1], "surface_m2": 0.0, "cellules": []})
                f["surface_m2"] += surf[cid]
                f["cellules"].append(cid)
            total = sum(surf[c] for c in communes)
            liste = sorted(flux.values(), key=lambda f: (-f["surface_m2"], f["de"], f["a"]))
            for f in liste:
                f["part"] = round(f["surface_m2"] / total, 4)
                f["surface_m2"] = round(f["surface_m2"])
            stable = sum(f["part"] for f in liste if f["de"] == f["a"])
            ia = sum(1 for c in communes if la[c].get("origine") == "lecture_ia" or lb[c].get("origine") == "lecture_ia")
            sortie.append({
                "de": a, "a": b, "consecutives": j == i + 1,
                "cellules_comparees": len(communes),
                "cellules_avec_lecture_ia": ia,
                "surface_comparee_m2": round(total),
                "part_inchangee": round(stable, 4),
                "flux": liste,
                "statut": STATUT,
            })
    return sortie


def calculer(cellules: list[dict], epoques: list[dict], annotations: dict, lectures_ia: dict | None = None) -> dict:
    """Calcule les indicateurs. `cellules` : propriétés de la grille ; `annotations` : contenu du fichier ;
    `lectures_ia` : contenu de suggestions_ia.json (facultatif) pour compléter les cellules non validées."""
    par_epoque = annotations.get("annotations", {}) or {}
    ia_par_epoque = ((lectures_ia or {}).get("epoques") or {})
    sortie = []
    lectures_par_epoque: dict[str, dict[str, dict]] = {}
    for ep in epoques:
        eid = ep["id"]
        exclus = set((ep.get("couverture") or {}).get("segments_sans_donnee") or [])
        disponible = ep.get("disponible", True)
        annotables = [c for c in cellules if c["segment"] not in exclus] if disponible else []
        ids = {c["id"] for c in annotables}
        valides = {
            cid: a for cid, a in (par_epoque.get(eid) or {}).items()
            if a.get("valide") and a.get("classe") in CLASSES and cid in ids
        }
        retenues = dict(valides)
        for cid, l in ((ia_par_epoque.get(eid) or {}).get("cellules") or {}).items():
            if cid in ids and cid not in retenues and l.get("classe") in CLASSES:
                retenues[cid] = {**l, "origine": "lecture_ia"}
        n_ia = len(retenues) - len(valides)
        valides = retenues
        lectures_par_epoque[eid] = valides
        corridor = _groupe(annotables, valides)
        communes = sorted({c["commune"] for c in annotables})
        entree = {
            "id": eid,
            "libelle": ep.get("libelle"),
            "disponible": bool(disponible) and bool(annotables),
            "segments_sans_donnee": sorted(exclus),
            "corridor": corridor,
            "par_rive": {r: _groupe([c for c in annotables if c["rive"] == r], valides) for r in ("nord", "sud")},
            "par_commune": {m: _groupe([c for c in annotables if c["commune"] == m], valides) for m in communes},
            "fronts": {
                "industrie": _front(annotables, valides, 4, secondaire=False),
                "agricole": _front(annotables, valides, 2, secondaire=True),
            },
            "partiel": corridor["couverture"] < 0.999,
            "statut": STATUT,
            "base": ("annotations validées" if n_ia == 0 else
                     "lecture IA non validée" if n_ia == len(valides) else "mixte : annotations validées + lecture IA"),
        }
        if not valides:
            entree["etat"] = "pas encore de donnée"
        sortie.append(entree)
    return {
        "genere_le": today(),
        "statut": STATUT,
        "methode": (
            "Agrégats des annotations validées (INTERPRÉTATION) et, pour les cellules non validées, de la lecture IA "
            "(EXTRAPOLATION — lecture IA, faible confiance), pondérés par la surface des cellules. "
            "Part = surface où la classe est dominante / surface annotée. Front industriel = PK de fin le plus "
            "à l'est d'une cellule à dominante industrie (4). Front agricole = PK de fin le plus à l'est d'une "
            "cellule où l'agricole (2) est dominant ou secondaire. Indicateurs marqués « partiel » tant que "
            "l'époque n'est pas entièrement annotée. Pas d'interpolation entre époques."
        ),
        "classes": CLASSES,
        "epoques": sortie,
        "transitions": _transitions(cellules, [e["id"] for e in epoques], lectures_par_epoque),
    }


def main(argv: list[str] | None = None) -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--annotations", type=Path, default=DATA / "annotations.json")
    ap.add_argument("--sortie", type=Path, default=DATA / "indicateurs.json")
    ap.add_argument("--sans-lecture-ia", action="store_true", help="ignorer data/suggestions_ia.json")
    args = ap.parse_args(argv)

    grille = read_json(DATA / "grille.geojson")
    cellules = [f["properties"] for f in grille["features"]]
    epoques = read_json(DATA / "epoques.json")["epoques"]
    annotations = read_json(args.annotations, default={"annotations": {}})
    ia = None if args.sans_lecture_ia else read_json(DATA / "suggestions_ia.json")
    res = calculer(cellules, epoques, annotations, ia)
    write_json(args.sortie, res)
    for e in res["epoques"]:
        c = e["corridor"]
        print(f"{e['id']} : {c['cellules_annotees']}/{c['cellules_annotables']} cellules annotées "
              f"dont {c['cellules_lecture_ia']} lecture IA (couverture {c['couverture']:.0%}){' — ' + e['etat'] if e.get('etat') else ''}")
    print(f"→ {args.sortie}")


if __name__ == "__main__":
    main()
