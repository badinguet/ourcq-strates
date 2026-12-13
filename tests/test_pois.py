"""Tests des lieux clés (phase 5) : sources, longueur des textes, statuts, positions."""
import json
from pathlib import Path

import pytest
from pyproj import Transformer
from shapely.geometry import Point, shape
from shapely.ops import transform

ROOT = Path(__file__).resolve().parents[1]
POIS = json.loads((ROOT / "data/pois.json").read_text())["pois"]
SOURCES = json.loads((ROOT / "data/sources.json").read_text())["sources"]
EPOQUES = {e["id"] for e in json.loads((ROOT / "data/epoques.json").read_text())["epoques"]}
STATUTS = {"FAIT", "INTERPRÉTATION", "EXTRAPOLATION"}
L93 = Transformer.from_crs("EPSG:4326", "EPSG:2154", always_xy=True).transform
AXE = transform(L93, shape(json.loads((ROOT / "data/canal.geojson").read_text())["features"][0]["geometry"]))


def test_nombre_de_lieux():
    assert 6 <= len(POIS) <= 12


@pytest.mark.parametrize("p", POIS, ids=lambda p: p["id"])
def test_fiche(p):
    assert {"id", "nom", "coords", "epoques", "texte", "statut", "sources"} <= set(p)
    assert len(p["texte"].split()) <= 80
    assert p["statut"] in STATUTS and p.get("coords_statut", "FAIT") in STATUTS
    assert set(p["epoques"]) <= EPOQUES and p["epoques"]
    assert p["sources"]
    urls = {s["url"] for s in SOURCES.values()}
    for s in p["sources"]:
        assert s["url"].startswith("https://") and s["titre"] and s["consulte_le"]
        assert s["url"] in urls  # enregistrée dans data/sources.json


@pytest.mark.parametrize("p", POIS, ids=lambda p: p["id"])
def test_position_dans_le_corridor(p):
    pt = transform(L93, Point(p["coords"]))
    assert AXE.distance(pt) <= 600, f"{p['id']} à {AXE.distance(pt):.0f} m de l'axe"
