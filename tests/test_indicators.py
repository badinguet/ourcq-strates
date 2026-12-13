"""Tests des indicateurs (phase 4) sur des données vides et sur un jeu FICTIF (tests/fixtures)."""
import json
from pathlib import Path

import pytest

from pipeline.indicators import calculer, main

ROOT = Path(__file__).resolve().parents[1]
GRILLE = [f["properties"] for f in json.loads((ROOT / "data/grille.geojson").read_text())["features"]]
EPOQUES = json.loads((ROOT / "data/epoques.json").read_text())["epoques"]
FICTIF = json.loads((ROOT / "tests/fixtures/annotations_fictives.json").read_text())


def test_annotations_vides():
    r = calculer(GRILLE, EPOQUES, {"annotations": {}})
    assert r["statut"] == "EXTRAPOLATION"
    for e in r["epoques"]:
        assert e["etat"] == "pas encore de donnée"
        assert e["corridor"]["parts"] is None
        assert e["fronts"] == {"industrie": None, "agricole": None}
        assert e["partiel"] is True


def test_parts_somment_a_un_et_couverture():
    r = calculer(GRILLE, EPOQUES, FICTIF)
    e1 = next(e for e in r["epoques"] if e["id"] == "E1")
    assert sum(e1["corridor"]["parts"].values()) == pytest.approx(1, abs=1e-3)
    assert e1["corridor"]["couverture"] == pytest.approx(1)
    assert e1["partiel"] is False
    e3 = next(e for e in r["epoques"] if e["id"] == "E3")
    assert 0 < e3["corridor"]["couverture"] < 1 and e3["partiel"]
    for rive in ("nord", "sud"):
        assert sum(e3["par_rive"][rive]["parts"].values()) == pytest.approx(1, abs=1e-3)


def test_non_validees_ignorees():
    r = calculer(GRILLE, EPOQUES, FICTIF)
    e5 = next(e for e in r["epoques"] if e["id"] == "E5")
    assert e5["corridor"]["cellules_annotees"] == len(GRILLE) - 2  # segment 5 non validé (2 rives)


def test_fronts():
    r = calculer(GRILLE, EPOQUES, FICTIF)
    for e in r["epoques"]:
        ann = FICTIF["annotations"].get(e["id"], {})
        valides = {k: a for k, a in ann.items() if a["valide"]}
        attendu = max((c["pk_fin"] for c in GRILLE if valides.get(c["id"], {}).get("classe") == 4), default=None)
        f = e["fronts"]["industrie"]
        assert (f["pk_m"] if f else None) == attendu


def test_segments_sans_donnee_exclus():
    ep = [{"id": "EX", "libelle": "x", "disponible": True, "couverture": {"segments_sans_donnee": [0]}}]
    ann = {"annotations": {"EX": {"S000-N": {"classe": 4, "valide": True}, "S001-N": {"classe": 3, "valide": True}}}}
    r = calculer(GRILLE, ep, ann)["epoques"][0]
    assert r["corridor"]["cellules_annotables"] == len(GRILLE) - 2
    assert r["corridor"]["cellules_annotees"] == 1
    assert r["fronts"]["industrie"] is None


def test_cli_ecrit_hors_data(tmp_path):
    sortie = tmp_path / "ind.json"
    main(["--annotations", str(ROOT / "tests/fixtures/annotations_fictives.json"), "--sortie", str(sortie)])
    assert json.loads(sortie.read_text())["epoques"]


def test_lecture_ia_complete_les_non_validees():
    """Une cellule validée garde l'annotation humaine ; les autres prennent la lecture IA, comptée à part."""
    from pipeline.indicators import calculer
    cellules = [
        {"id": "A", "segment": 0, "rive": "nord", "commune": "X", "pk_debut": 0, "pk_fin": 250, "surface_m2": 100},
        {"id": "B", "segment": 0, "rive": "sud", "commune": "X", "pk_debut": 0, "pk_fin": 250, "surface_m2": 100},
    ]
    epoques = [{"id": "E1", "couverture": {"segments_sans_donnee": []}}]
    ann = {"annotations": {"E1": {"A": {"classe": 4, "valide": True}}}}
    ia = {"epoques": {"E1": {"cellules": {"A": {"classe": 2, "classe2": None}, "B": {"classe": 2, "classe2": None}}}}}
    e = calculer(cellules, epoques, ann, ia)["epoques"][0]
    assert e["corridor"]["cellules_lecture_ia"] == 1
    assert e["corridor"]["parts"]["4"] == 0.5 and e["corridor"]["parts"]["2"] == 0.5
    assert e["base"].startswith("mixte")
    assert calculer(cellules, epoques, ann)["epoques"][0]["base"] == "annotations validées"


def test_transitions_matrice():
    """Les flux d'un couple d'époques couvrent toute la surface comparée, sans cellule en double."""
    from pipeline.indicators import calculer
    cellules = [
        {"id": c, "segment": s, "rive": "nord", "commune": "X", "pk_debut": 0, "pk_fin": 250, "surface_m2": m}
        for c, s, m in (("A", 0, 100), ("B", 1, 300), ("C", 2, 100))
    ]
    epoques = [{"id": "E1", "couverture": {"segments_sans_donnee": []}},
               {"id": "E2", "couverture": {"segments_sans_donnee": [2]}}]
    ann = {"annotations": {
        "E1": {"A": {"classe": 2, "valide": True}, "B": {"classe": 2, "valide": True}, "C": {"classe": 2, "valide": True}},
        "E2": {"A": {"classe": 2, "valide": True}, "B": {"classe": 4, "valide": True}, "C": {"classe": 4, "valide": True}},
    }}
    t = calculer(cellules, epoques, ann)["transitions"]
    assert len(t) == 1
    t = t[0]
    assert (t["de"], t["a"], t["consecutives"]) == ("E1", "E2", True)
    assert t["cellules_comparees"] == 2          # C exclue : pas de donnée en E2
    assert t["part_inchangee"] == pytest.approx(0.25)
    assert sum(f["part"] for f in t["flux"]) == pytest.approx(1)
    assert t["flux"][0] == {"de": 2, "a": 4, "surface_m2": 300, "cellules": ["B"], "part": 0.75}
    ids = [c for f in t["flux"] for c in f["cellules"]]
    assert len(ids) == len(set(ids))


def test_transitions_donnees_reelles():
    """Sur les données du dépôt : 10 couples, chacun cohérent avec les époques."""
    import json as _json
    d = _json.loads((ROOT / "data/indicateurs.json").read_text())
    t = d["transitions"]
    assert len(t) == 10 and sum(x["consecutives"] for x in t) == 4
    for x in t:
        assert x["statut"] == "EXTRAPOLATION"
        assert sum(f["part"] for f in x["flux"]) == pytest.approx(1, abs=1e-3)
