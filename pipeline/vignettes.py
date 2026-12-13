"""Planches de vignettes pour la pré-annotation (lecture IA) : une vignette par segment de 250 m
et par époque, montrant la cellule nord (contour rouge) et la cellule sud (contour jaune).

Les tuiles sont lues dans les mêmes services que la carte (data/epoques.json) et mises en cache
dans data/raw/tuiles/ (non versionné). Les planches vont dans data/raw/planches/ (non versionnées).

Usage : uv run python -m pipeline.vignettes [E1 E3 ...]
"""
from __future__ import annotations

import math
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

from .common import DATA, RAW, read_json
from .coverage import fetch_tile, lonlat_to_tile

CACHE = RAW / "tuiles"
SORTIE = RAW / "planches"
ZOOM = {"E1": 16, "E2": 17, "E3": 17, "E4": 17, "E5": 17}
COTE = 430          # taille maximale d'une vignette (px)
PAR_PLANCHE = (3, 2)  # colonnes × lignes
MARGE_PX = 30


def tuile(ep: dict, z: int, x: int, y: int) -> Image.Image | None:
    f = CACHE / ep["id"] / f"{z}_{x}_{y}.png"
    if f.exists():
        return Image.open(f).convert("RGB")
    img, _ = fetch_tile(ep["couche"]["tiles"][0], z, x, y)
    if img is None:
        return None
    f.parent.mkdir(parents=True, exist_ok=True)
    img = img.convert("RGB")
    img.save(f)
    return img


def anneaux(geom: dict) -> list[list[list[float]]]:
    if geom["type"] == "Polygon":
        return [geom["coordinates"][0]]
    return [p[0] for p in geom["coordinates"]]


def vignette(ep: dict, cells: list[dict], segment: int) -> Image.Image:
    z = ZOOM[ep["id"]]
    pts = [(lon, lat) for c in cells for r in anneaux(c["geometry"]) for lon, lat in r]
    px = [tuple(v * 256 for v in lonlat_to_tile(lon, lat, z)) for lon, lat in pts]
    x0, x1 = min(p[0] for p in px) - MARGE_PX, max(p[0] for p in px) + MARGE_PX
    y0, y1 = min(p[1] for p in px) - MARGE_PX, max(p[1] for p in px) + MARGE_PX
    tx0, tx1, ty0, ty1 = int(x0 // 256), int(x1 // 256), int(y0 // 256), int(y1 // 256)
    mosaique = Image.new("RGB", ((tx1 - tx0 + 1) * 256, (ty1 - ty0 + 1) * 256), (235, 235, 235))
    coords = [(x, y) for x in range(tx0, tx1 + 1) for y in range(ty0, ty1 + 1)]
    with ThreadPoolExecutor(6) as ex:
        for (x, y), img in zip(coords, ex.map(lambda c: tuile(ep, z, *c), coords)):
            if img is not None:
                mosaique.paste(img, ((x - tx0) * 256, (y - ty0) * 256))
    ox, oy = tx0 * 256, ty0 * 256
    crop = mosaique.crop((int(x0 - ox), int(y0 - oy), int(x1 - ox), int(y1 - oy)))
    d = ImageDraw.Draw(crop)
    for c in cells:
        coul = (255, 40, 60) if c["properties"]["rive"] == "nord" else (255, 215, 0)
        for r in anneaux(c["geometry"]):
            poly = [tuple(v * 256 for v in lonlat_to_tile(lon, lat, z)) for lon, lat in r]
            d.line([(x - x0, y - y0) for x, y in poly], fill=coul, width=3)
    k = COTE / max(crop.size)
    crop = crop.resize((max(1, int(crop.width * k)), max(1, int(crop.height * k))), Image.LANCZOS)
    cadre = Image.new("RGB", (COTE, COTE + 18), (255, 255, 255))
    cadre.paste(crop, ((COTE - crop.width) // 2, 18 + (COTE - crop.height) // 2))
    dc = ImageDraw.Draw(cadre)
    p = cells[0]["properties"]
    dc.text((4, 3), f"{ep['id']} S{segment:03d}  PK {p['pk_debut']/1000:.2f}-{p['pk_fin']/1000:.2f} km  N=rouge S=jaune",
            fill=(0, 0, 0), font=ImageFont.load_default())
    return cadre


def main(ids: list[str]) -> None:
    grille = read_json(DATA / "grille.geojson")["features"]
    epoques = {e["id"]: e for e in read_json(DATA / "epoques.json")["epoques"] if e["disponible"]}
    segments = sorted({f["properties"]["segment"] for f in grille})
    cols, rows = PAR_PLANCHE
    for eid in ids or list(epoques):
        ep = epoques[eid]
        exclus = set(ep["couverture"]["segments_sans_donnee"])
        segs = [s for s in segments if s not in exclus]
        (SORTIE / eid).mkdir(parents=True, exist_ok=True)
        for i in range(0, len(segs), cols * rows):
            lot = segs[i:i + cols * rows]
            planche = Image.new("RGB", (cols * (COTE + 6), rows * (COTE + 24)), (255, 255, 255))
            for j, s in enumerate(lot):
                cells = [f for f in grille if f["properties"]["segment"] == s]
                planche.paste(vignette(ep, cells, s), ((j % cols) * (COTE + 6), (j // cols) * (COTE + 24)))
            nom = SORTIE / eid / f"{eid}_S{lot[0]:03d}-S{lot[-1]:03d}.jpg"
            planche.save(nom, quality=85)
            print(nom.name)


if __name__ == "__main__":
    main(sys.argv[1:])
