"""Phase 0 — contrôle de couverture des fonds raster sur le corridor.

Pour chaque couche candidate de config/layers.json, télécharge une mosaïque 3×3 de
tuiles autour de trois points de l'axe (PK 0, milieu, fin), l'enregistre dans
docs/apercus/ et mesure si la tuile est vide (absente, blanche, noire ou transparente).

Écrit docs/apercus/couverture.json et complète config/layers.json avec, pour chaque
époque, la couche retenue (« couche_retenue ») : la première candidate qui couvre
les trois points.

Usage : uv run python -m pipeline.coverage   (après pipeline.geometry)
"""
from __future__ import annotations

import io
import re
from concurrent.futures import ThreadPoolExecutor
import math
import sys

import geopandas as gpd
import numpy as np
from PIL import Image, ImageDraw

from .common import APERCUS, CONFIG, DATA, RAW, http_get, load_params, read_json, today, write_json


def lonlat_to_tile(lon: float, lat: float, z: int) -> tuple[float, float]:
    n = 2 ** z
    x = (lon + 180.0) / 360.0 * n
    y = (1.0 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2.0 * n
    return x, y


def tile_bbox_3857(z: int, x: int, y: int) -> str:
    size = 2 * math.pi * 6378137 / 2 ** z
    x0 = -math.pi * 6378137 + x * size
    y1 = math.pi * 6378137 - y * size
    return f"{x0},{y1 - size},{x0 + size},{y1}"


def fetch_tile(url_tpl: str, z: int, x: int, y: int) -> tuple[Image.Image | None, int]:
    url = (url_tpl.replace("{z}", str(z)).replace("{x}", str(x)).replace("{y}", str(y))
           .replace("{bbox-epsg-3857}", tile_bbox_3857(z, x, y)))
    try:
        r = http_get(url, retries=3, timeout=30)
    except Exception as e:  # noqa: BLE001
        code = getattr(getattr(e, "response", None), "status_code", 0) or 0
        return None, code
    ctype = r.headers.get("Content-Type", "")
    if not ctype.startswith("image/"):
        return None, r.status_code
    return Image.open(io.BytesIO(r.content)).convert("RGBA"), r.status_code


def emptiness(img: Image.Image | None) -> dict:
    """Mesure simple du vide : pixels transparents, blancs, noirs, et écart-type."""
    if img is None:
        return {"vide": True, "raison": "tuile absente"}
    a = np.asarray(img).astype(np.float32)
    rgb, alpha = a[..., :3], a[..., 3]
    transp = float((alpha < 10).mean())
    white = float(((rgb > 245).all(axis=-1) & (alpha >= 10)).mean())
    black = float(((rgb < 10).all(axis=-1) & (alpha >= 10)).mean())
    std = float(rgb[alpha >= 10].std()) if (alpha >= 10).any() else 0.0
    vide = transp + white + black > 0.95 or std < 4
    # « partiel » : plus de la moitié de la tuile est vide (marge de feuille, hors emprise…)
    partiel = (not vide) and (transp + white + black > 0.5)
    return {"vide": bool(vide), "partiel": bool(partiel), "transparent": round(transp, 3), "blanc": round(white, 3),
            "noir": round(black, 3), "ecart_type": round(std, 1)}


def segment_coverage(c: dict, p: dict) -> dict[int, bool]:
    """Échantillonne le centre de chaque segment de grille (une tuile z15 par segment)."""
    line = gpd.read_file(DATA / "canal.geojson").to_crs(2154).geometry.iloc[0]
    step = p["pas_segment_m"]
    n = int(math.ceil(line.length / step))
    centers = gpd.GeoSeries([line.interpolate(min((k + 0.5) * step, line.length)) for k in range(n)], crs=2154).to_crs(4326)
    z = min(15, c["zoom_max"] or 15)

    def check(pt):
        fx, fy = lonlat_to_tile(pt.x, pt.y, z)
        img, _ = fetch_tile(c["tuile_url"], z, int(fx), int(fy))
        if img is None:
            return False
        # on examine un carré de 64 px autour du point (≈ 300 m à z15)
        px, py = int((fx % 1) * 256), int((fy % 1) * 256)
        crop = img.crop((max(px - 32, 0), max(py - 32, 0), min(px + 32, 256), min(py + 32, 256)))
        e = emptiness(crop)
        return not e["vide"] and not e["partiel"]

    with ThreadPoolExecutor(max_workers=5) as ex:
        oks = list(ex.map(check, centers))
    return dict(zip(range(n), oks))


def axis_points() -> dict[str, tuple[float, float]]:
    canal_path = DATA / "canal.geojson"
    if canal_path.exists():
        line = gpd.read_file(canal_path).to_crs(2154).geometry.iloc[0]
    else:  # avant la phase 1 : on prend les lignes brutes
        line = gpd.read_file(RAW / "canal_lignes.geojson").to_crs(2154).union_all()
        from shapely.ops import linemerge
        line = linemerge(line)
        if line.geom_type != "LineString":
            line = max(line.geoms, key=lambda g: g.length)
    pts = {"pk0": line.interpolate(0), "milieu": line.interpolate(0.5, normalized=True), "fin": line.interpolate(1, normalized=True)}
    g = gpd.GeoSeries(list(pts.values()), crs=2154).to_crs(4326)
    return {k: (p.x, p.y) for k, p in zip(pts, g)}


def main() -> int:
    p = load_params()
    layers = read_json(CONFIG / "layers.json")
    pts = axis_points()
    APERCUS.mkdir(parents=True, exist_ok=True)
    report = {"genere_le": today(), "points": {k: [round(v[0], 6), round(v[1], 6)] for k, v in pts.items()}, "couches": {}}
    for ep_id, ep in layers["epoques"].items():
        retenue = None
        for c in ep["couches"]:
            z = min(p["zoom_apercu"], c["zoom_max"] or p["zoom_apercu"])
            res = {}
            for name, (lon, lat) in pts.items():
                fx, fy = lonlat_to_tile(lon, lat, z)
                cx, cy = int(fx), int(fy)
                mosaic = Image.new("RGBA", (768, 768), (255, 255, 255, 0))
                center_stats = None
                n_ok = 0
                offsets = [(dx, dy) for dx in (-1, 0, 1) for dy in (-1, 0, 1)]
                with ThreadPoolExecutor(max_workers=5) as ex:
                    fetched = list(ex.map(lambda o: fetch_tile(c["tuile_url"], z, cx + o[0], cy + o[1]), offsets))
                for (dx, dy), (img, code) in zip(offsets, fetched):
                        if img is not None:
                            mosaic.paste(img, ((dx + 1) * 256, (dy + 1) * 256))
                            n_ok += 1
                        if dx == 0 and dy == 0:
                            center_stats = emptiness(img)
                            center_stats["http"] = code
                # repère du point de l'axe
                px, py = (fx - cx + 1) * 256, (fy - cy + 1) * 256
                d = ImageDraw.Draw(mosaic)
                d.ellipse([px - 8, py - 8, px + 8, py + 8], outline=(230, 0, 60, 255), width=3)
                d.text((8, 8), f"{ep_id} {c['id']} z{z} {name}", fill=(230, 0, 60, 255))
                short = re.sub(r"[^A-Za-z0-9]+", "_", c["id"].replace("ORTHOIMAGERY.", "").replace("GEOGRAPHICALGRIDSYSTEMS.", "").replace("PLANS_HISTORIQUES/", ""))
                fname = f"{ep_id}_{short}_{name}.jpg"
                bg = Image.new("RGB", mosaic.size, (255, 255, 255))
                bg.paste(mosaic, mask=mosaic.split()[3])
                bg.save(APERCUS / fname, quality=85)
                center_stats.update({"fichier": f"docs/apercus/{fname}", "zoom": z, "tuiles_recues": n_ok})
                res[name] = center_stats
            couvert = all(not r["vide"] and not r["partiel"] for r in res.values())
            etat = "complete" if couvert else ("aucune" if all(r["vide"] for r in res.values()) else "partielle")
            seg = segment_coverage(c, p) if etat != "complete" else None
            report["couches"][c["id"]] = {"epoque": ep_id, "couvre_corridor": couvert, "couverture": etat,
                                          "points": res, "segments": seg}
            c["couverture"] = {"couvre_corridor": couvert, "etat": etat, "controle_le": today()}
            if seg is not None:
                c["couverture"]["segments_sans_donnee"] = [k for k, ok in seg.items() if not ok]
            print(f"{ep_id} {c['id']}: {etat.upper()} "
                  + " ".join(f"{k}={'vide' if v['vide'] else ('partiel' if v['partiel'] else 'ok')}" for k, v in res.items())
                  + (f" ; segments sans donnée : {c['couverture']['segments_sans_donnee']}" if seg is not None else ""))
            if couvert and retenue is None:
                retenue = c["id"]
        if retenue is None:  # aucune couche complète : on garde la meilleure couverture partielle, signalée
            partielles = [c for c in ep["couches"] if c["couverture"]["etat"] == "partielle"]
            if partielles:
                best = min(partielles, key=lambda c: len(c["couverture"].get("segments_sans_donnee", [])))
                retenue = best["id"]
        ep["couche_retenue"] = retenue
    write_json(APERCUS / "couverture.json", report)
    write_json(CONFIG / "layers.json", layers)
    return 0


if __name__ == "__main__":
    sys.exit(main())
