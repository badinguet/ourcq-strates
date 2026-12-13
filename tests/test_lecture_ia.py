"""Tests de la pré-annotation par lecture IA (data/suggestions_ia.json)."""
import json

import pytest

from pipeline import lecture_ia
from pipeline.common import DATA

SUGG = DATA / "suggestions_ia.json"


@pytest.fixture(scope="module")
def sugg():
    if not SUGG.exists():
        pytest.skip("suggestions_ia.json absent (lancer pipeline.lecture_ia)")
    return json.loads(SUGG.read_text(encoding="utf-8"))


@pytest.fixture(scope="module")
def grille():
    return json.loads((DATA / "grille.geojson").read_text(encoding="utf-8"))


def test_statut_et_confiance(sugg):
    assert sugg["statut"].startswith("EXTRAPOLATION")
    for eid, ep in sugg["epoques"].items():
        for cid, c in ep["cellules"].items():
            assert c["confiance"] in ("probable", "incertain"), (eid, cid)
            assert c["statut"] == lecture_ia.STATUT


def test_cellules_de_la_grille_et_classes(sugg, grille):
    ids = {f["properties"]["id"] for f in grille["features"]}
    for eid, ep in sugg["epoques"].items():
        assert set(ep["cellules"]) <= ids, eid
        for c in ep["cellules"].values():
            assert 0 <= c["classe"] <= 7
            assert c["classe2"] is None or (0 <= c["classe2"] <= 7 and c["classe2"] != c["classe"])


def test_pas_de_lecture_sur_segment_sans_donnee(sugg, grille):
    seg = {f["properties"]["id"]: f["properties"]["segment"] for f in grille["features"]}
    epoques = {e["id"]: e for e in json.loads((DATA / "epoques.json").read_text(encoding="utf-8"))["epoques"]}
    for eid, ep in sugg["epoques"].items():
        sans = set(epoques[eid]["couverture"]["segments_sans_donnee"])
        assert not any(seg[c] in sans for c in ep["cellules"]), eid


def test_epoques_indispensables_completes(sugg):
    for eid in ("E1", "E3"):
        assert eid in sugg["epoques"]
        assert sugg["epoques"][eid]["manquantes"] == []


def test_lecture_refuse_sur(tmp_path):
    f = tmp_path / "E1.txt"
    f.write_text("000 N 2 - sûr champ\n", encoding="utf-8")
    with pytest.raises(ValueError):
        lecture_ia.lire(f)


def test_lecture_refuse_doublon_et_classe(tmp_path):
    f = tmp_path / "E1.txt"
    f.write_text("000 N 2 - probable a\n000 N 3 - probable b\n", encoding="utf-8")
    with pytest.raises(ValueError):
        lecture_ia.lire(f)
    f.write_text("000 N 9 - probable a\n", encoding="utf-8")
    with pytest.raises(ValueError):
        lecture_ia.lire(f)


def test_comparaison_e5():
    ia = {"A": {"classe": 3, "classe2": None}, "B": {"classe": 4, "classe2": 3}, "C": {"classe": 6, "classe2": None}}
    vec = {"A": {"classe": 3, "classe2": None}, "B": {"classe": 3, "classe2": None}, "C": {"classe": 2, "classe2": None}}
    r = lecture_ia.comparer_e5(ia, vec)
    assert r["accord_classe_dominante"] == round(1 / 3, 3)
    assert r["accord_souple"] == round(2 / 3, 3)
