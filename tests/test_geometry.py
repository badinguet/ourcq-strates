"""Tests de la phase 1 (géométrie). Lancer : uv run pytest"""
import json
import math
from pathlib import Path

import geopandas as gpd
import pytest
from shapely.ops import unary_union

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
PARAMS = json.loads((ROOT / "config" / "params.json").read_text(encoding="utf-8"))


@pytest.fixture(scope="module")
def canal():
    return gpd.read_file(DATA / "canal.geojson").to_crs(2154).geometry.iloc[0]


@pytest.fixture(scope="module")
def grille():
    return gpd.read_file(DATA / "grille.geojson").to_crs(2154)


@pytest.fixture(scope="module")
def communes():
    return gpd.read_file(DATA / "communes.geojson").to_crs(2154)


def test_axe_unique_oriente_ouest_est(canal):
    assert canal.geom_type == "LineString"
    assert canal.coords[0][0] < canal.coords[-1][0]


def test_pk_strictement_croissant(canal):
    # La projection des sommets successifs sur l'axe doit croître strictement.
    pks = [canal.project(gpd.points_from_xy([x], [y])[0]) for x, y in canal.coords]
    assert all(b > a for a, b in zip(pks, pks[1:]))


def test_pk_des_cellules_croissant_et_contigu(grille):
    segs = grille.drop_duplicates("segment").sort_values("segment")
    assert (segs.pk_fin > segs.pk_debut).all()
    assert list(segs.segment) == list(range(len(segs)))
    assert all(math.isclose(a, b, abs_tol=0.2) for a, b in zip(segs.pk_fin.iloc[:-1], segs.pk_debut.iloc[1:]))


def test_aucun_chevauchement(grille):
    sidx = grille.sindex
    for i, g in enumerate(grille.geometry):
        for j in sidx.query(g, predicate="intersects"):
            if j <= i:
                continue
            # tolérance : arrondi des coordonnées à 1e-7° (~1 cm) à l'export WGS84
            assert g.intersection(grille.geometry.iloc[j]).area < 1.0, (grille.id.iloc[i], grille.id.iloc[j])


def test_cellules_dans_les_communes(grille, communes):
    union = unary_union(list(communes.geometry)).buffer(1)
    outside = [cid for cid, g in zip(grille.id, grille.geometry) if g.difference(union).area > 1]
    assert not outside, outside
    assert grille.commune.notna().all()


def test_cellules_dans_la_bande_et_hors_eau(grille, canal):
    w = PARAMS["bande_grille_m"]
    band = canal.buffer(w + 1, cap_style="flat")
    assert all(g.difference(band).area < 1 for g in grille.geometry)
    eau = gpd.read_file(DATA / "eau.geojson").to_crs(2154).geometry.iloc[0]
    assert all(g.intersection(eau).area < 1 for g in grille.geometry)


def test_nombre_de_cellules_coherent(grille, canal):
    n_seg = math.ceil(canal.length / PARAMS["pas_segment_m"])
    assert grille.segment.nunique() == n_seg
    # 2 rives par segment (une rive peut manquer si elle est entièrement en eau)
    assert 2 * n_seg - 4 <= len(grille) <= 2 * n_seg
    assert set(grille.rive) == {"nord", "sud"}


def test_ids_uniques(grille):
    assert grille.id.is_unique


def test_communes_attendues_traversees():
    geo = json.loads((DATA / "geometrie.json").read_text(encoding="utf-8"))
    assert not geo["ecarts"]["manquantes"], geo["ecarts"]
    assert geo["communes_traversees"][0] == "Paris"
    assert PARAMS["commune_fin"] in geo["communes_traversees"]
