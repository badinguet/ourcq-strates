"""Dates réelles des prises de vue sur le corridor, d'après les graphes de mosaïquage IGN (WFS).

Le nom d'une couche (« 1950-1965 ») donne la fourchette nationale ; les graphes indiquent
quelle mission couvre effectivement le corridor. Résultat ajouté à config/layers.json
(clé « dates_corridor » de chaque époque) avec le statut FAIT.

Usage : uv run python -m pipeline.dates   (après pipeline.geometry)
"""
from __future__ import annotations

import sys

import geopandas as gpd
from shapely.geometry import shape

from .common import CONFIG, DATA, http_get, load_params, read_json, register_source, today, write_json

# Graphes de mosaïquage par couche WMTS (noms vérifiés dans le GetCapabilities WFS).
GRAPHES = {
    "ORTHOIMAGERY.ORTHOPHOTOS.1950-1965": ["ORTHOIMAGERY.ORTHOPHOTOS.1950-1965.GRAPHE-MOSAIQUAGE:graphe",
                                           "ORTHOIMAGERY.ORTHOPHOTOS.GRAPHE.1950-1965:graphe_bdortho"],
    "ORTHOIMAGERY.ORTHOPHOTOS.1965-1980": ["ORTHOIMAGERY.ORTHOPHOTOS.GRAPHE.1965-1980:graphe_bdortho"],
    "ORTHOIMAGERY.ORTHOPHOTOS": ["ORTHOIMAGERY.ORTHOPHOTOS.GRAPHE-MOSAIQUAGE:graphe_bdortho"],
}


def wfs_caps_names() -> set[str]:
    import re
    p = load_params()
    xml = http_get(p["wfs_url"], params={"SERVICE": "WFS", "VERSION": "2.0.0", "REQUEST": "GetCapabilities"}, timeout=300).text
    return set(re.findall(r"<Name>([^<]+)</Name>", xml))


def main() -> int:
    p = load_params()
    layers = read_json(CONFIG / "layers.json")
    band = gpd.read_file(DATA / "bande.geojson")
    band = band[band.nom == "bande_carte"].geometry.iloc[0]
    lon0, lat0, lon1, lat1 = band.bounds
    names = wfs_caps_names()
    for ep in layers["epoques"].values():
        for c in ep["couches"]:
            graphes = [g for g in GRAPHES.get(c["id"], []) if g in names]
            if not graphes:
                continue
            res = []
            for tn in graphes:
                q = {"SERVICE": "WFS", "VERSION": "2.0.0", "REQUEST": "GetFeature", "TYPENAMES": tn,
                     "OUTPUTFORMAT": "application/json", "SRSNAME": "EPSG:4326", "COUNT": 500,
                     "BBOX": f"{lat0},{lon0},{lat1},{lon1},urn:ogc:def:crs:EPSG::4326"}
                feats = http_get(p["wfs_url"], params=q, timeout=300).json()["features"]
                for f in feats:
                    geom = shape(f["geometry"]) if f.get("geometry") else None
                    # ordre des axes : on teste les deux si besoin
                    if geom is not None and not geom.intersects(band):
                        from shapely.ops import transform
                        g2 = transform(lambda x, y, z=None: (y, x), geom)
                        if not g2.intersects(band):
                            continue
                    pr = f["properties"]
                    dates = sorted({str(pr[k]).rstrip("Z") for k in ("date_vol", "begin_date", "end_date") if pr.get(k)})
                    res.append({"graphe": tn, "mission": pr.get("pva") or pr.get("nom"), "departement": pr.get("dep"),
                                "dates": dates})
            # Les dates « AAAA-01-01 » des graphes départementaux indiquent seulement l'année.
            years = sorted({d[:4] for r in res for d in r["dates"]})
            precise = sorted({d for r in res for d in r["dates"] if not d.endswith("-01-01")})
            c["dates_corridor"] = {
                "statut": "FAIT",
                "source": "Graphes de mosaïquage IGN (WFS Géoplateforme) : " + ", ".join(graphes),
                "annees": years,
                "dates_precises": precise,
                "detail": res,
                "controle_le": today(),
                "note": "Une date au 1er janvier dans un graphe départemental signifie que seule l'année est connue.",
            }
            print(c["id"], "→ années", years, "dates précises", precise)
            register_source(f"ign_graphe_{c['id']}", f"Graphe de mosaïquage — {c['titre']}",
                            "https://data.geopf.fr/wfs/ows?SERVICE=WFS&REQUEST=GetCapabilities",
                            "Licence Ouverte Etalab 2.0", "IGN", f"Dates des prises de vue sur le corridor ({c['id']})")
    write_json(CONFIG / "layers.json", layers)
    return 0


if __name__ == "__main__":
    sys.exit(main())
