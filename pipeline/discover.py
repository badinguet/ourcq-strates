"""Phase 0 — découverte des couches WMTS de la Géoplateforme.

Interroge le GetCapabilities, repère les couches candidates de chaque époque
(liste de candidats + recherche par mots-clés), lit leurs métadonnées CSW
(licence, résumé) et écrit config/layers.json, qui fait foi pour le front.

Usage : uv run python -m pipeline.discover
"""
from __future__ import annotations

import re
import sys

from lxml import etree

from .common import CONFIG, http_get, load_params, register_source, today, write_json

NS = {
    "wmts": "http://www.opengis.net/wmts/1.0",
    "ows": "http://www.opengis.net/ows/1.1",
    "xlink": "http://www.w3.org/1999/xlink",
}
NS_ISO = {
    "gco": "http://standards.iso.org/iso/19115/-3/gco/1.0",
    "mri": "http://standards.iso.org/iso/19115/-3/mri/1.0",
    "mco": "http://standards.iso.org/iso/19115/-3/mco/1.0",
}


def fetch_capabilities(url: str) -> etree._Element:
    r = http_get(url, params={"SERVICE": "WMTS", "REQUEST": "GetCapabilities"})
    return etree.fromstring(r.content)


def tms_zoom_names(root: etree._Element) -> dict[str, list[str]]:
    """Nom des niveaux de chaque TileMatrixSet."""
    out = {}
    for tms in root.findall("wmts:Contents/wmts:TileMatrixSet", NS):
        ident = tms.findtext("ows:Identifier", namespaces=NS)
        crs = tms.findtext("ows:SupportedCRS", namespaces=NS)
        out[ident] = {"crs": crs, "levels": [tm.findtext("ows:Identifier", namespaces=NS)
                                              for tm in tms.findall("wmts:TileMatrix", NS)]}
    return out


def parse_layer(layer: etree._Element) -> dict:
    txt = lambda p: (layer.findtext(p, namespaces=NS) or "").strip()  # noqa: E731
    styles = []
    default_style = None
    for st in layer.findall("wmts:Style", NS):
        sid = st.findtext("ows:Identifier", namespaces=NS)
        styles.append(sid)
        if st.get("isDefault") == "true":
            default_style = sid
    links = []
    for link in layer.findall("wmts:TileMatrixSetLink", NS):
        tms = link.findtext("wmts:TileMatrixSet", namespaces=NS)
        zooms = [int(z.text) for z in link.findall(".//wmts:TileMatrixLimits/wmts:TileMatrix", NS)
                 if z.text and z.text.isdigit()]
        links.append({"tile_matrix_set": tms,
                      "zoom_min": min(zooms) if zooms else None,
                      "zoom_max": max(zooms) if zooms else None})
    lc = txt("ows:WGS84BoundingBox/ows:LowerCorner").split()
    uc = txt("ows:WGS84BoundingBox/ows:UpperCorner").split()
    metadata = [m.get(f"{{{NS['xlink']}}}href") for m in layer.findall("ows:Metadata", NS)]
    return {
        "identifier": txt("ows:Identifier"),
        "title": txt("ows:Title"),
        "abstract": txt("ows:Abstract"),
        "format": txt("wmts:Format"),
        "styles": styles,
        "style": default_style or (styles[0] if styles else "normal"),
        "tile_matrix_sets": links,
        "bbox_wgs84": [float(v) for v in lc + uc] if lc and uc else None,
        "metadata_urls": metadata,
    }


def read_csw(url: str) -> dict:
    """Lit licence, résumé et titre dans la fiche ISO 19115-3 (CSW)."""
    try:
        root = etree.fromstring(http_get(url, timeout=60).content)
    except Exception as e:  # noqa: BLE001
        return {"erreur": str(e)}
    # La licence est souvent dans un gcx:Anchor (texte + lien), parfois dans un CharacterString.
    nodes = root.xpath("//*[local-name()='CharacterString' or local-name()='Anchor']")
    licence = licence_url = None
    for n in nodes:
        t = (n.text or "").strip()
        if t and re.search(r"(?i)licence ouverte|open licen[cs]e|etalab|ODbL", t):
            licence = t
            licence_url = n.get("{http://www.w3.org/1999/xlink}href")
            break
    abstract = root.xpath("//mri:abstract/gco:CharacterString/text()", namespaces=NS_ISO)
    title = root.xpath("//mri:citation//mri:title/gco:CharacterString/text() | //mri:citation//*[local-name()='title']/gco:CharacterString/text()", namespaces=NS_ISO)
    return {"licence": licence, "licence_url": licence_url, "abstract": abstract[0].strip() if abstract else None,
            "title": title[0].strip() if title else None}


def probe_arcgis(cfg: dict) -> list[dict]:
    """Cherche dans un dossier ArcGIS Server les services correspondant au motif (ex. Atlas 1895 de l'APUR).

    Ces services n'ont pas de cache Web Mercator : on utilise l'opération « export » avec
    reprojection à la volée (gabarit {bbox-epsg-3857} compris par MapLibre).
    """
    base = f"{cfg['serveur']}/{cfg['dossier']}"
    try:
        lst = http_get(base, params={"f": "json"}, timeout=60).json()
    except Exception as e:  # noqa: BLE001
        print(f"  ArcGIS injoignable : {e}")
        return []
    out = []
    for svc in lst.get("services", []):
        if not re.search(cfg["motif"], svc["name"]) or svc["type"] != "MapServer":
            continue
        url = f"{cfg['serveur']}/{svc['name']}/MapServer"
        info = http_get(url, params={"f": "json"}, timeout=60).json()
        ext = info.get("fullExtent", {})
        out.append({
            "id": svc["name"],
            "type": "arcgis_export",
            "titre": (info.get("documentInfo", {}).get("Subject") or info.get("serviceDescription") or svc["name"])
                     .replace("//** NE PAS SUPPRIMER **// ", ""),
            "resume": info.get("serviceDescription"),
            "format": "image/png",
            "copyright": info.get("copyrightText"),
            "srs_natif": info.get("spatialReference"),
            "etendue_native": ext,
            "echelle_min": info.get("minScale"),
            "echelle_max": info.get("maxScale"),
            "zoom_min": 10,
            "zoom_max": 18,
            "metadonnees": [url],
            "attribution": f"© {info.get('copyrightText') or 'Apur'} – Atlas du département de la Seine",
            "tuile_url": f"{url}/export?bbox={{bbox-epsg-3857}}&bboxSR=3857&imageSR=3857&size=256,256"
                         "&format=png32&transparent=true&f=image",
        })
    return out


def pick_tms(layer: dict) -> dict | None:
    """Choisit le TileMatrixSet Pseudo-Mercator (PM*) de la couche."""
    pm = [t for t in layer["tile_matrix_sets"] if t["tile_matrix_set"].startswith("PM")]
    return pm[0] if pm else None


def main() -> int:
    p = load_params()
    url = p["wmts_url"]
    root = fetch_capabilities(url)
    tms_info = tms_zoom_names(root)
    layers = {lyr["identifier"]: lyr for lyr in (parse_layer(e) for e in root.findall("wmts:Contents/wmts:Layer", NS))}
    print(f"{len(layers)} couches WMTS dans le GetCapabilities")

    out = {
        "_doc": "Généré par pipeline/discover.py à partir du GetCapabilities. Ne pas éditer à la main.",
        "genere_le": today(),
        "wmts_url": url,
        "capabilities_url": f"{url}?SERVICE=WMTS&REQUEST=GetCapabilities",
        "epoques": {},
    }
    csw_cache: dict[str, dict] = {}
    for ep in p["epoques"]:
        found = [c for c in ep["candidats"] if c in layers]
        missing = [c for c in ep["candidats"] if c not in layers]
        kw_hits = sorted({lid for lid in layers for k in ep["mots_cles"] if k.upper() in lid.upper()})
        entry = {
            "libelle": ep["libelle"],
            "indispensable": ep["indispensable"],
            "candidats_trouves": found,
            "candidats_absents": missing,
            "correspondances_mots_cles": kw_hits[:40],
            "couches": [],
        }
        for lid in found:
            lyr = layers[lid]
            tms = pick_tms(lyr)
            csw_url = next((m for m in lyr["metadata_urls"] if m and "csw" in m.lower()), None)
            meta = {}
            if csw_url:
                meta = csw_cache.setdefault(csw_url, read_csw(csw_url))
            couche = {
                "id": lid,
                "titre": lyr["title"],
                "resume": lyr["abstract"],
                "format": lyr["format"],
                "style": lyr["style"],
                "styles": lyr["styles"],
                "tile_matrix_set": tms["tile_matrix_set"] if tms else None,
                "zoom_min": tms["zoom_min"] if tms else None,
                "zoom_max": tms["zoom_max"] if tms else None,
                "bbox_wgs84": lyr["bbox_wgs84"],
                "metadonnees": lyr["metadata_urls"],
                "fiche_resume": meta.get("abstract"),
                "licence": meta.get("licence"),
                "licence_url": meta.get("licence_url"),
                "attribution": "© IGN – Géoplateforme",
                "tuile_url": (f"{url}?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER={lid}"
                              f"&STYLE={lyr['style']}&TILEMATRIXSET={tms['tile_matrix_set'] if tms else 'PM'}"
                              f"&FORMAT={lyr['format']}&TILEMATRIX={{z}}&TILEROW={{y}}&TILECOL={{x}}"),
            }
            entry["couches"].append(couche)
            register_source(
                f"ign_{lid}", lyr["title"], couche["metadonnees"][-1] if couche["metadonnees"] else url,
                couche["licence"] or "à vérifier", "IGN",
                f"Fond raster de l'époque {ep['id']} (WMTS {lid})",
                note=(meta.get("abstract") or "")[:600] or None,
            )
        if ep.get("arcgis"):
            for couche in probe_arcgis(ep["arcgis"]):
                # Licence : le service ne l'indique pas. La fiche du géocatalogue APUR (lue via un
                # moteur de recherche, hôte non joignable depuis l'environnement) mentionne l'ODbL.
                couche["licence"] = "ODbL (d'après la fiche du géocatalogue APUR — non relue directement, à confirmer)"
                couche["licence_url"] = "https://geocatalogue.apur.org/catalogue/srv/api/records/a08c9f45-fa87-4715-b5b4-7cd5afe56694"
                couche["licence_a_confirmer"] = True
                entry["couches"].append(couche)
                entry["candidats_trouves"].append(couche["id"])
                register_source(f"apur_{couche['id'].split('/')[-1]}", couche["titre"], couche["metadonnees"][0],
                                couche["licence"], "Apur (copyright du service : " + str(couche["copyright"]) + ")",
                                f"Fond raster de l'époque {ep['id']} (ArcGIS export)",
                                note="Fiche descriptive : " + couche["licence_url"])
        out["epoques"][ep["id"]] = entry
        print(f"{ep['id']}: trouvés={found} absents={missing}")

    out["tile_matrix_sets"] = {k: v for k, v in tms_info.items() if k.startswith("PM")}
    register_source("ign_wmts_capabilities", "GetCapabilities WMTS de la Géoplateforme",
                    out["capabilities_url"], "Licence Ouverte Etalab 2.0 (selon fiches CSW)", "IGN",
                    "Découverte des couches et paramètres de service")
    write_json(CONFIG / "layers.json", out)
    print("→ config/layers.json écrit")
    return 0


if __name__ == "__main__":
    sys.exit(main())
