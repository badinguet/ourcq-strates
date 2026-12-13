"""Récupération des données brutes : axe du canal, surfaces en eau, contours communaux.

Sources prévues par le cahier des charges :
- axe et eau : OpenStreetMap (Overpass) ;
- communes : geo.api.gouv.fr (ou IGN ADMIN EXPRESS).

Si une source est injoignable, on bascule sur un repli IGN (BD TOPO / ADMIN EXPRESS)
et on l'écrit dans data/raw/_provenance.json, repris dans PROGRESS.md.
Rien n'est remplacé en silence.

Usage : uv run python -m pipeline.axis
"""
from __future__ import annotations

import sys

import geopandas as gpd
from shapely.geometry import LineString, MultiPolygon, Polygon, shape

from .common import RAW, http_get, http_post, load_params, read_json, register_source, wfs_get_features, write_json

PROV_PATH = RAW / "_provenance.json"


def _prov(key: str, value: dict) -> None:
    prov = read_json(PROV_PATH, default={})
    prov[key] = value
    write_json(PROV_PATH, prov)


# --------------------------------------------------------------------------- axe + eau
def overpass_canal(p: dict) -> tuple[gpd.GeoDataFrame, gpd.GeoDataFrame]:
    lon0, lat0, lon1, lat1 = p["bbox_recherche_wgs84"]
    bbox = f"{lat0},{lon0},{lat1},{lon1}"
    q = f"""[out:json][timeout:120];
(
  way["waterway"="canal"]["name"="{p['nom_canal']}"]({bbox});
  way["natural"="water"]["name"~"Villette|Ourcq"]({bbox});
  relation["natural"="water"]["name"~"Villette|Ourcq"]({bbox});
  way["water"~"canal|basin"]({bbox});
);
out geom;"""
    d = http_post(p["overpass_url"], data={"data": q}, retries=2, timeout=200).json()
    lines, polys = [], []
    for el in d["elements"]:
        tags = el.get("tags", {})
        if el["type"] == "way" and "geometry" in el:
            coords = [(g["lon"], g["lat"]) for g in el["geometry"]]
            if tags.get("waterway") == "canal":
                lines.append({"geometry": LineString(coords), "name": tags.get("name"), "osm_id": el["id"]})
            elif len(coords) >= 4 and coords[0] == coords[-1]:
                polys.append({"geometry": Polygon(coords), "name": tags.get("name"), "osm_id": el["id"]})
    gl = gpd.GeoDataFrame(lines, crs="EPSG:4326")
    gp = gpd.GeoDataFrame(polys, crs="EPSG:4326")
    return gl, gp


def bdtopo_canal(p: dict) -> tuple[gpd.GeoDataFrame, gpd.GeoDataFrame]:
    bbox = p["bbox_recherche_wgs84"]
    tr = wfs_get_features("BDTOPO_V3:troncon_hydrographique", bbox_wgs84=bbox)
    feats = [f for f in tr["features"]
             if (f["properties"].get("cpx_toponyme_de_cours_d_eau") or "") == p["nom_canal"]]
    gl = gpd.GeoDataFrame(
        [{"geometry": shape(f["geometry"]), "name": f["properties"]["cpx_toponyme_de_cours_d_eau"],
          "cleabs": f["properties"]["cleabs"], "nature": f["properties"].get("nature")} for f in feats],
        crs="EPSG:2154")
    sf = wfs_get_features("BDTOPO_V3:surface_hydrographique", bbox_wgs84=bbox)
    gp = gpd.GeoDataFrame(
        [{"geometry": shape(f["geometry"]), "nature": f["properties"].get("nature"),
          "cleabs": f["properties"]["cleabs"],
          "name": f["properties"].get("cpx_toponyme_de_plan_d_eau") or f["properties"].get("cpx_toponyme_de_cours_d_eau")}
         for f in sf["features"]],
        crs="EPSG:2154")
    # On garde les surfaces qui touchent l'axe du canal (canal + bassin de la Villette).
    axis_buf = gl.union_all().buffer(15)
    gp = gp[gp.intersects(axis_buf)].copy()
    return gl.to_crs(4326), gp.to_crs(4326)


def fetch_axis(p: dict) -> None:
    """Télécharge les deux sources d'axe : OSM (meilleur effort) et BD TOPO (toujours).

    Le choix final est fait dans geometry.py (OSM s'il est complet, sinon BD TOPO),
    et consigné dans data/raw/_provenance.json.
    """
    osm_ok = False
    try:
        gl, gp = overpass_canal(p)
        if gl.empty:
            raise RuntimeError("Overpass : aucun way waterway=canal trouvé")
        gl.to_file(RAW / "canal_lignes_osm.geojson", driver="GeoJSON")
        gp.to_file(RAW / "eau_surfaces_osm.geojson", driver="GeoJSON")
        osm_ok = True
        print(f"OSM : {len(gl)} lignes, {len(gp)} surfaces")
    except Exception as e:  # noqa: BLE001
        print(f"Overpass indisponible ({type(e).__name__}: {str(e)[:120]})")
        if (RAW / "canal_lignes_osm.geojson").exists():
            print("  → on garde l'extrait OSM déjà téléchargé")
    _prov("osm_telechargement", {"reussi_cette_fois": osm_ok,
                                 "extrait_present": (RAW / "canal_lignes_osm.geojson").exists()})
    register_source("osm", "OpenStreetMap — Canal de l'Ourcq et plans d'eau (Overpass)",
                    "https://www.openstreetmap.org/copyright", "ODbL 1.0", "Contributeurs OpenStreetMap",
                    "Contrôle croisé de l'axe ; préremplissage E5 si disponible")
    gl, gp = bdtopo_canal(p)
    gl.to_file(RAW / "canal_lignes_bdtopo.geojson", driver="GeoJSON")
    gp.to_file(RAW / "eau_surfaces_bdtopo.geojson", driver="GeoJSON")
    register_source("ign_bdtopo_hydro", "BD TOPO® — tronçons et surfaces hydrographiques (WFS Géoplateforme)",
                    "https://cartes.gouv.fr/rechercher-une-donnee/dataset/IGNF_BD-TOPO",
                    "Licence Ouverte Etalab 2.0", "IGN", "Axe du canal et surface en eau")
    print(f"BD TOPO : {len(gl)} tronçons, {len(gp)} surfaces")


# --------------------------------------------------------------------------- communes
def geoapi_communes(p: dict) -> gpd.GeoDataFrame:
    rows = []
    for dep in p["departements"]:
        r = http_get(f"https://geo.api.gouv.fr/departements/{dep}/communes",
                     params={"fields": "nom,code,contour", "format": "json", "geometry": "contour"},
                     retries=3, timeout=60)
        for c in r.json():
            if c.get("contour"):
                rows.append({"nom": c["nom"], "code_insee": c["code"], "geometry": shape(c["contour"])})
    return gpd.GeoDataFrame(rows, crs="EPSG:4326")


def adminexpress_communes(p: dict) -> gpd.GeoDataFrame:
    lon0, lat0, lon1, lat1 = p["bbox_recherche_wgs84"]
    d = wfs_get_features("ADMINEXPRESS-COG.LATEST:commune", bbox_wgs84=[lon0 - 0.02, lat0 - 0.02, lon1 + 0.02, lat1 + 0.02],
                         srs="EPSG:4326")
    rows = [{"nom": f["properties"]["nom_officiel"] if "nom_officiel" in f["properties"] else f["properties"].get("nom"),
             "code_insee": f["properties"].get("code_insee"), "geometry": shape(f["geometry"])} for f in d["features"]]
    g = gpd.GeoDataFrame(rows, crs="EPSG:4326")
    # WFS 2.0 en EPSG:4326 renvoie parfois lat/lon : on vérifie l'ordre des axes.
    if not g.empty and g.total_bounds[0] > 40:
        from shapely.ops import transform
        g["geometry"] = g.geometry.apply(lambda geom: transform(lambda x, y, z=None: (y, x), geom))
    return g


def fetch_communes(p: dict) -> None:
    try:
        g = geoapi_communes(p)
        src = {"source": "geo_api_gouv", "statut": "prévu", "detail": "geo.api.gouv.fr (contours issus d'ADMIN EXPRESS)"}
        register_source("geo_api_gouv", "API Découpage administratif (geo.api.gouv.fr)", "https://geo.api.gouv.fr/decoupage-administratif",
                        "Licence Ouverte Etalab 2.0", "DINUM / IGN", "Contours communaux")
    except Exception as e:  # noqa: BLE001
        print(f"geo.api.gouv.fr indisponible ({type(e).__name__}) → ADMIN EXPRESS (WFS IGN)")
        g = adminexpress_communes(p)
        src = {"source": "ign_adminexpress", "statut": "alternative prévue par le cahier des charges",
               "detail": f"geo.api.gouv.fr instable depuis l'environnement ({type(e).__name__}) ; "
                         "contours pris dans ADMINEXPRESS-COG.LATEST:commune (WFS Géoplateforme)."}
    register_source("ign_adminexpress", "ADMIN EXPRESS COG — communes (WFS Géoplateforme)",
                    "https://cartes.gouv.fr/rechercher-une-donnee/dataset/IGNF_ADMIN-EXPRESS-COG",
                    "Licence Ouverte Etalab 2.0", "IGN", "Contours communaux")
    lon0, lat0, lon1, lat1 = p["bbox_recherche_wgs84"]
    from shapely.geometry import box
    g = g[g.intersects(box(lon0 - 0.02, lat0 - 0.02, lon1 + 0.02, lat1 + 0.02))].copy()
    g["geometry"] = g.geometry.apply(lambda x: x if isinstance(x, (Polygon, MultiPolygon)) else x.buffer(0))
    g.to_file(RAW / "communes.geojson", driver="GeoJSON")
    _prov("communes", src)
    print(f"communes : {len(g)} ({src['source']})")


def main() -> int:
    p = load_params()
    RAW.mkdir(parents=True, exist_ok=True)
    fetch_axis(p)
    fetch_communes(p)
    return 0


if __name__ == "__main__":
    sys.exit(main())
