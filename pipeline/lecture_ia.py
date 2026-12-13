"""Pré-annotation par lecture IA des planches de vignettes (option A).

Les lectures sont faites à l'œil par l'assistant IA sur les planches produites par
pipeline/vignettes.py, puis notées à la main dans data/raw/lecture_ia/{E}.txt
(une ligne par cellule : segment rive classe classe2 confiance note).

Ce module les contrôle et les assemble dans data/suggestions_ia.json. Statut :
« EXTRAPOLATION — lecture IA, faible confiance ». Ces lectures ne comptent jamais
dans le diagramme ni dans les indicateurs : seule une validation humaine les rend
INTERPRÉTATION. La confiance « sûr » est interdite.

Usage : uv run python -m pipeline.lecture_ia
"""
from __future__ import annotations

from collections import Counter

from .common import DATA, RAW, read_json, today, write_json

DOSSIER = RAW / "lecture_ia"
SORTIE = DATA / "suggestions_ia.json"
STATUT = "EXTRAPOLATION — lecture IA, faible confiance"
CONFIANCES_PERMISES = {"probable", "incertain"}
CLASSES = set(range(8))

METHODE = (
    "Lecture visuelle par un assistant IA de vignettes centrées sur chaque segment de 250 m "
    "(cellule nord en rouge, sud en jaune), tirées des mêmes services que la carte. "
    "Classe dominante, classe secondaire éventuelle, confiance limitée à « probable » ou « incertain ». "
    "Lectures non vérifiées sur le terrain ni par un humain ; les décalages de calage des cartes anciennes "
    "(≈ 80 m pour l'état-major, ≈ 200–250 m pour l'atlas de 1895, estimations visuelles) peuvent fausser "
    "l'attribution à une cellule. À valider ou corriger dans le mode annotation."
)


def lire(fichier) -> dict[str, dict]:
    """Lit un fichier de lectures ; lève ValueError sur toute ligne mal formée."""
    cellules: dict[str, dict] = {}
    for n, ligne in enumerate(fichier.read_text(encoding="utf-8").splitlines(), 1):
        if not ligne.strip() or ligne.startswith("#"):
            continue
        champs = ligne.split(maxsplit=5)
        if len(champs) < 5:
            raise ValueError(f"{fichier.name}:{n} : ligne incomplète")
        seg, rive, cl, cl2, conf = champs[:5]
        note = champs[5].strip() if len(champs) > 5 else ""
        if rive not in ("N", "S") or not seg.isdigit():
            raise ValueError(f"{fichier.name}:{n} : segment ou rive invalide")
        classe = int(cl)
        classe2 = None if cl2 == "-" else int(cl2)
        if classe not in CLASSES or (classe2 is not None and (classe2 not in CLASSES or classe2 == classe)):
            raise ValueError(f"{fichier.name}:{n} : classe invalide")
        if conf not in CONFIANCES_PERMISES:
            raise ValueError(f"{fichier.name}:{n} : confiance « {conf} » interdite pour une lecture IA")
        cid = f"S{int(seg):03d}-{rive}"
        if cid in cellules:
            raise ValueError(f"{fichier.name}:{n} : cellule {cid} en double")
        cellules[cid] = {"classe": classe, "classe2": classe2, "confiance": conf, "note": note, "statut": STATUT}
    return cellules


def comparer_e5(ia: dict[str, dict], vecteurs: dict[str, dict]) -> dict:
    """Accord entre la lecture IA de l'orthophoto actuelle et la suggestion vectorielle (BD TOPO/APUR).

    Ce n'est pas une mesure de justesse (les deux peuvent se tromper), seulement un ordre de grandeur.
    """
    communes = [c for c in ia if c in vecteurs]
    exact = sum(ia[c]["classe"] == vecteurs[c]["classe"] for c in communes)
    souple = sum(
        ia[c]["classe"] in (vecteurs[c]["classe"], vecteurs[c].get("classe2"))
        or vecteurs[c]["classe"] in (ia[c]["classe"], ia[c].get("classe2"))
        for c in communes
    )
    desaccords = Counter((ia[c]["classe"], vecteurs[c]["classe"]) for c in communes if ia[c]["classe"] != vecteurs[c]["classe"])
    return {
        "statut": "EXTRAPOLATION",
        "cellules_comparees": len(communes),
        "accord_classe_dominante": round(exact / len(communes), 3) if communes else None,
        "accord_souple": round(souple / len(communes), 3) if communes else None,
        "definition_souple": "la dominante de l'une est la dominante ou la secondaire de l'autre",
        "desaccords_frequents": [
            {"ia": a, "vecteurs": b, "n": n} for (a, b), n in desaccords.most_common(6)
        ],
    }


def construire() -> dict:
    grille = read_json(DATA / "grille.geojson")
    ids = {f["properties"]["id"]: f["properties"]["segment"] for f in grille["features"]}
    epoques = {e["id"]: e for e in read_json(DATA / "epoques.json")["epoques"]}
    sortie: dict = {"genere_le": today(), "statut": STATUT, "methode": METHODE, "epoques": {}, "controle": {}}
    for f in sorted(DOSSIER.glob("E*.txt")):
        eid = f.stem
        if eid not in epoques:
            raise ValueError(f"Époque inconnue : {eid}")
        cellules = lire(f)
        inconnues = set(cellules) - set(ids)
        if inconnues:
            raise ValueError(f"{eid} : cellules hors grille {sorted(inconnues)}")
        sans = set(epoques[eid]["couverture"]["segments_sans_donnee"])
        cellules = {c: v for c, v in cellules.items() if ids[c] not in sans}
        attendues = {c for c, s in ids.items() if s not in sans}
        manquantes = sorted(attendues - set(cellules))
        sortie["epoques"][eid] = {"n": len(cellules), "manquantes": manquantes, "cellules": dict(sorted(cellules.items()))}
    vecteurs = read_json(DATA / "suggestions_e5.json", {"cellules": {}})["cellules"]
    if "E5" in sortie["epoques"] and vecteurs:
        sortie["controle"]["E5_ia_vs_vecteurs"] = comparer_e5(sortie["epoques"]["E5"]["cellules"], vecteurs)
    return sortie


def main() -> None:
    s = construire()
    write_json(SORTIE, s)
    for eid, v in s["epoques"].items():
        print(f"{eid} : {v['n']} cellules lues, {len(v['manquantes'])} manquantes")
    if s["controle"]:
        print("Contrôle E5 :", s["controle"]["E5_ia_vs_vecteurs"])


if __name__ == "__main__":
    main()
