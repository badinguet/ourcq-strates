"""Phase 3 — préremplissage de E5 (aujourd'hui) à partir des vecteurs actuels.

Pour chaque cellule de la grille, on mesure la surface occupée par chaque classe d'usage
d'après la BD TOPO (bâtiments par usage, zones d'activité, végétation, terrains de sport,
voies ferrées et grandes routes élargies, eau résiduelle), et OSM landuse si Overpass répond.
On y ajoute des indices sur l'âge du bâti tirés de l'emprise bâtie APUR (année de construction).

Tout le résultat est une EXTRAPOLATION — suggestion automatique : l'utilisateur la valide ou la
corrige dans le mode annotation. La confiance proposée ne dépasse jamais « probable ».

Usage : uv run python -m pipeline.prefill
"""
from __future__ import annotations

import sys
from collections import defaultdict

import geopandas as gpd
import numpy as np
import shapely
from shapely.geometry import shape
from shapely.ops import unary_union

from .common import DATA, RAW, http_get, http_post, load_params, register_source, today, wfs_get_features, write_json

L93 = "EPSG:2154"

# --- correspondances BD TOPO → classes (1 eau, 2 agricole, 3 résidentiel, 4 activité, 5 infra, 6 parc, 7 friche)
USAGE_BATI = {"Résidentiel": 3, "Industriel": 4, "Commercial et services": 4, "Agricole": 2}
ZONE_CATEGORIE = {"Industriel et commercial": 4, "Transport": 5, "Sport": 6}
ZONE_NATURE_PARC = {"Parc", "Espace public", "Jardin", "Parc de loisirs", "Parc zoologique", "Jardin botanique", "Square"}
ROUTES_MAJEURES = {"Type autoroutier", "Route à 2 chaussées", "Bretelle"}


def gdf(features: list, crs=L93) -> gpd.GeoDataFrame:
    rows = [{**f["properties"], "geometry": shapely.force_2d(shape(f["geometry"]))} for f in features if f.get("geometry")]
    return gpd.GeoDataFrame(rows, geometry="geometry", crs=crs) if rows else gpd.GeoDataFrame(geometry=[], crs=crs)


def bdtopo(layer: str, bbox: list[float]) -> gpd.GeoDataFrame:
    g = gdf(wfs_get_features(f"BDTOPO_V3:{layer}", bbox_wgs84=bbox)["features"])
    print(f"  BD TOPO {layer} : {len(g)}")
    return g


def surfaces_par_classe(bbox: list[float], band) -> dict[int, object]:
    """Géométrie (union) de chaque classe d'usage sur la bande d'étude."""
    parts: dict[int, list] = defaultdict(list)

    bat = bdtopo("batiment", bbox)
    bat = bat[bat.intersects(band)]
    for usage, code in USAGE_BATI.items():
        parts[code].extend(bat[bat.usage_1 == usage].geometry)

    zones = bdtopo("zone_d_activite_ou_d_interet", bbox)
    zones = zones[zones.intersects(band) & zones.geom_type.isin(["Polygon", "MultiPolygon"])]
    for _, z in zones.iterrows():
        code = ZONE_CATEGORIE.get(z.get("categorie"))
        if z.get("categorie") == "Culture et loisirs" and z.get("nature") in ZONE_NATURE_PARC:
            code = 6
        if code:
            parts[code].append(z.geometry)

    veg = bdtopo("zone_de_vegetation", bbox)
    veg = veg[veg.intersects(band)]
    for _, v in veg.iterrows():
        if v.get("nature") == "Haie":
            continue
        parts[7 if v.get("nature") == "Lande ligneuse" else 6].append(v.geometry)

    sport = bdtopo("terrain_de_sport", bbox)
    sport = sport[sport.intersects(band) & sport.geom_type.isin(["Polygon", "MultiPolygon"])]
    parts[6].extend(sport.geometry)

    fer = bdtopo("troncon_de_voie_ferree", bbox)
    fer = fer[fer.intersects(band)]
    for _, t in fer.iterrows():
        if str(t.get("position_par_rapport_au_sol")) not in ("0", "1", "2"):
            continue  # tunnels et souterrains exclus
        n = t.get("nombre_de_voies") or 1
        try:
            n = int(n)
        except (TypeError, ValueError):
            n = 1
        parts[5].append(t.geometry.buffer(max(n, 1) * 2.5, cap_style="flat"))

    rte = bdtopo("troncon_de_route", bbox)
    rte = rte[rte.intersects(band)]
    for _, r in rte.iterrows():
        if str(r.get("position_par_rapport_au_sol")) not in ("0", "1", "2"):
            continue
        if r.get("nature") in ROUTES_MAJEURES or str(r.get("importance")) in ("1", "2"):
            w = r.get("largeur_de_chaussee") or 7
            try:
                w = float(w)
            except (TypeError, ValueError):
                w = 7.0
            parts[5].append(r.geometry.buffer(max(w, 6) / 2, cap_style="flat"))

    eau = bdtopo("surface_hydrographique", bbox)
    parts[1].extend(eau[eau.intersects(band)].geometry)

    return {k: unary_union(v).intersection(band) for k, v in parts.items() if v}


def osm_landuse(bbox: list[float]) -> gpd.GeoDataFrame | None:
    """OSM landuse (une seule tentative : Overpass est instable depuis l'environnement)."""
    lon0, lat0, lon1, lat1 = bbox
    q = f"""[out:json][timeout:60];(way["landuse"]({lat0},{lon0},{lat1},{lon1}););out geom;"""
    try:
        d = http_post(load_params()["overpass_url"], data={"data": q}, retries=1, timeout=90).json()
    except Exception as e:  # noqa: BLE001
        print(f"  OSM landuse indisponible ({type(e).__name__}) : ignoré")
        return None
    rows = []
    for el in d["elements"]:
        c = [(g["lon"], g["lat"]) for g in el.get("geometry", [])]
        if len(c) >= 4 and c[0] == c[-1]:
            rows.append({"landuse": el["tags"].get("landuse"), "geometry": shapely.Polygon(c)})
    return gpd.GeoDataFrame(rows, crs="EPSG:4326").to_crs(L93) if rows else None


OSM_LANDUSE = {"residential": 3, "industrial": 4, "commercial": 4, "retail": 4, "railway": 5, "construction": 7,
               "brownfield": 7, "grass": 6, "recreation_ground": 6, "allotments": 2, "farmland": 2, "meadow": 2,
               "cemetery": None, "religious": None}


def apur_batiments(service: str, bbox_l93: tuple[float, float, float, float]) -> gpd.GeoDataFrame:
    """Emprise bâtie APUR (ArcGIS REST, pagination par resultOffset)."""
    url = f"https://carto2.apur.org/apur/rest/services/OPENDATA/{service}/MapServer/0/query"
    x0, y0, x1, y1 = bbox_l93
    feats, off = [], 0
    while True:
        q = {"where": "1=1", "geometry": f"{x0},{y0},{x1},{y1}", "geometryType": "esriGeometryEnvelope",
             "inSR": 2154, "spatialRel": "esriSpatialRelIntersects", "outFields": "an_const,c_perconst",
             "outSR": 2154, "f": "geojson", "resultOffset": off, "resultRecordCount": 2000}
        d = http_get(url, params=q, timeout=180).json()
        batch = d.get("features", [])
        feats.extend(batch)
        if len(batch) < 2000:
            break
        off += 2000
    g = gdf(feats)
    print(f"  APUR {service} : {len(g)} emprises")
    return g


def main() -> int:
    p = load_params()
    grid = gpd.read_file(RAW / "grille_l93.gpkg")
    band = unary_union(list(grid.geometry))
    bbox = list(gpd.GeoSeries([band], crs=L93).to_crs(4326).total_bounds)
    print("Récupération des vecteurs actuels…")
    classes = surfaces_par_classe(bbox, band)

    osm = osm_landuse(bbox)
    osm_ok = osm is not None and len(osm) > 0
    if osm_ok:
        for lu, code in OSM_LANDUSE.items():
            if code:
                sel = osm[osm.landuse == lu]
                if len(sel):
                    # OSM landuse ne sert qu'à combler les zones sans objet BD TOPO
                    deja = unary_union(list(classes.values()))
                    extra = unary_union(list(sel.geometry)).intersection(band).difference(deja)
                    classes[code] = unary_union([classes.get(code, shapely.Polygon()), extra])

    # --- âge du bâti (APUR) : Paris → EMPRISE_BATIE_PARIS ; hors Paris → EMPRISE_BATIE_PETITE_COURONNE (MGP)
    b = band.bounds
    apur = {"Paris": apur_batiments("EMPRISE_BATIE_PARIS", b), "_mgp": apur_batiments("EMPRISE_BATIE_PETITE_COURONNE", b)}

    out = {}
    for _, cell in grid.iterrows():
        geom = cell.geometry
        a = geom.area
        shares = {}
        for code, cg in classes.items():
            s = geom.intersection(cg).area / a if a else 0
            if s > 0.005:
                shares[code] = round(s, 3)
        total = sum(shares.values())
        if shares:
            ranked = sorted(shares.items(), key=lambda kv: -kv[1])
            dom, sdom = ranked[0]
            sec = ranked[1][0] if len(ranked) > 1 and ranked[1][1] >= 0.25 * sdom else None
            conf = "probable" if (sdom >= 0.25 and sdom / max(total, 1e-9) >= 0.5) else "incertain"
        else:
            dom, sec, conf = 0, None, "incertain"
        src = apur["Paris"] if cell.commune == "Paris" else apur["_mgp"]
        idx = {}
        if len(src):
            cand = src.iloc[src.sindex.query(geom, predicate="intersects")]
            years = []
            for _, bt in cand.iterrows():
                try:
                    y = int(bt.get("an_const") or 0)
                except (TypeError, ValueError):
                    y = 0
                if 1700 < y <= 2030:
                    years.append((y, geom.intersection(bt.geometry).area))
            if years:
                ys = np.array([y for y, _ in years]); ws = np.array([w for _, w in years])
                order = np.argsort(ys); cw = np.cumsum(ws[order]) / ws.sum()
                idx = {"bati_annee_mediane": int(ys[order][np.searchsorted(cw, 0.5)]),
                       "part_bati_avant_1914": round(float(ws[ys < 1914].sum() / ws.sum()), 2),
                       "part_bati_depuis_2000": round(float(ws[ys >= 2000].sum() / ws.sum()), 2),
                       "n_emprises_datees": len(years),
                       "source": "APUR emprise bâtie (an_const), pondéré par la surface au sol"}
        out[cell.id] = {
            "classe": int(dom), "classe2": int(sec) if sec is not None else None, "confiance": conf,
            "parts": {str(k): v for k, v in shares.items()}, "part_non_couverte": round(max(0.0, 1 - total), 3),
            "statut": "EXTRAPOLATION — suggestion automatique", "indices": idx,
        }

    sources = ["ign_bdtopo_occupation", "apur_emprise_batie"] + (["osm"] if osm_ok else [])
    register_source("ign_bdtopo_occupation", "BD TOPO® — bâtiments, zones d'activité, végétation, réseaux (WFS Géoplateforme)",
                    "https://cartes.gouv.fr/rechercher-une-donnee/dataset/IGNF_BD-TOPO", "Licence Ouverte Etalab 2.0", "IGN",
                    "Préremplissage E5 (suggestion automatique)")
    register_source("apur_emprise_batie", "APUR — Emprise bâtie Paris et Métropole du Grand Paris (année de construction)",
                    "https://opendata.apur.org", "ODbL (métadonnées du portail opendata.apur.org)", "Apur",
                    "Indices d'âge du bâti en E5 (suggestion automatique)",
                    note="Services carto2.apur.org/apur/rest/services/OPENDATA/EMPRISE_BATIE_PARIS et EMPRISE_BATIE_PETITE_COURONNE")
    n_cls = defaultdict(int)
    for v in out.values():
        n_cls[v["classe"]] += 1
    write_json(DATA / "suggestions_e5.json", {
        "genere_le": today(),
        "statut": "EXTRAPOLATION — suggestion automatique",
        "methode": "Part de surface de chaque classe dans la cellule (bâtiments BD TOPO par usage, zones d'activité, "
                   "végétation, terrains de sport, voies ferrées et routes majeures élargies, eau) ; classe dominante = "
                   "plus grande part ; secondaire si ≥ 25 % de la dominante ; confiance « probable » si la dominante "
                   "couvre ≥ 25 % de la cellule et ≥ 50 % de la surface classée, sinon « incertain »."
                   " Les parts peuvent se recouvrir (une zone d'activité contient des bâtiments) : leur somme peut dépasser 100 %.",
        "osm_landuse_utilise": osm_ok,
        "sources": sources,
        "cellules": out,
    })
    print(f"→ data/suggestions_e5.json : {len(out)} cellules ; répartition des classes : {dict(n_cls)} ; OSM : {osm_ok}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
