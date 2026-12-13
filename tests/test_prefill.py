"""Tests du préremplissage E5 (phase 3)."""
import json
from pathlib import Path

DATA = Path(__file__).resolve().parent.parent / "data"


def test_une_suggestion_par_cellule_marquee_extrapolation():
    grille = json.loads((DATA / "grille.geojson").read_text(encoding="utf-8"))
    sugg = json.loads((DATA / "suggestions_e5.json").read_text(encoding="utf-8"))
    ids = {f["properties"]["id"] for f in grille["features"]}
    assert set(sugg["cellules"]) == ids
    for s in sugg["cellules"].values():
        assert s["statut"].startswith("EXTRAPOLATION")
        assert s["confiance"] in ("probable", "incertain")  # jamais « sûr » pour une suggestion
        assert s["classe"] in range(0, 8)


def test_sources_du_prefill_declarees():
    sugg = json.loads((DATA / "suggestions_e5.json").read_text(encoding="utf-8"))
    sources = json.loads((DATA / "sources.json").read_text(encoding="utf-8"))["sources"]
    for sid in sugg["sources"]:
        assert sid in sources, sid


def test_annotations_bien_formees():
    ann = json.loads((DATA / "annotations.json").read_text(encoding="utf-8"))
    for ep, cells in ann["annotations"].items():
        for cid, a in cells.items():
            assert a["classe"] in range(0, 8)
            assert a.get("confiance") in ("sûr", "probable", "incertain")
