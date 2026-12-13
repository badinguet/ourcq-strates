"""Phase 1 — géométrie : axe orienté, PK, communes traversées, grille d'annotation.

Entrées (data/raw, produits par pipeline.axis) : lignes et surfaces en eau (OSM et BD TOPO),
contours communaux.

Sorties :
- data/canal.geojson     : axe unique orienté ouest → est (WGS84), PK 0 = extrémité ouest du bassin de la Villette ;
- data/communes.geojson  : communes à moins de 500 m de l'axe (WGS84) ;
- data/frontieres.json   : passages de frontière communale le long de l'axe, en PK ;
- data/bande.geojson     : bandes d'étude (carte 500 m, grille 300 m) ;
- data/eau.geojson       : surface en eau retirée de la grille ;
- data/grille.geojson    : cellules (segments de 250 m × rive nord/sud × 0–300 m, eau retirée) ;
- data/geometrie.json    : résumé (longueur, communes, écarts, choix de source).

Le PK est NOTRE mesure le long de l'axe retenu, pas le PK officiel de navigation.

Usage : uv run python -m pipeline.geometry
"""
from __future__ import annotations

import math
import sys

import geopandas as gpd
import networkx as nx
import numpy as np
import shapely
from shapely.geometry import LineString, MultiPoint, Point, Polygon
from shapely.ops import linemerge, split, substring, unary_union

from .common import DATA, RAW, load_params, read_json, today, write_json

L93 = "EPSG:2154"
WGS = "EPSG:4326"


# --------------------------------------------------------------------------- axe
def longest_path(lines: list[LineString]) -> LineString:
    """Fusionne des tronçons en une seule ligne : plus long chemin entre deux extrémités du graphe."""
    merged = linemerge(unary_union(lines))
    parts = [merged] if merged.geom_type == "LineString" else list(merged.geoms)
    G = nx.Graph()
    key = lambda c: (round(c[0], 1), round(c[1], 1))  # noqa: E731
    for i, ln in enumerate(parts):
        a, b = key(ln.coords[0]), key(ln.coords[-1])
        G.add_edge(a, b, weight=ln.length, idx=i)
    best, best_len = None, -1.0
    leaves = [n for n in G.nodes if G.degree[n] == 1] or list(G.nodes)
    for i, a in enumerate(leaves):
        dist, paths = nx.single_source_dijkstra(G, a, weight="weight")
        for b in leaves[i + 1:]:
            if b in dist and dist[b] > best_len:
                best, best_len = paths[b], dist[b]
    coords: list = []
    for u, v in zip(best, best[1:]):
        ln = parts[G.edges[u, v]["idx"]]
        c = list(ln.coords)
        if key(c[0]) != u:
            c = c[::-1]
        coords.extend(c if not coords else c[1:])
    return LineString(coords)


def orient_west_east(line: LineString) -> LineString:
    return line if line.coords[0][0] <= line.coords[-1][0] else LineString(line.coords[::-1])


def choose_axis(p: dict, communes: gpd.GeoDataFrame) -> tuple[LineString, gpd.GeoDataFrame, Polygon, dict]:
    """OSM si l'extrait est complet (atteint le bassin et traverse la commune de fin), sinon BD TOPO."""
    end_commune = communes[communes.nom == p["commune_fin"]].geometry.union_all()
    diag = {}
    choix = None
    for src in ("osm", "bdtopo"):
        lp, sp = RAW / f"canal_lignes_{src}.geojson", RAW / f"eau_surfaces_{src}.geojson"
        if not lp.exists():
            diag[src] = "absent"
            continue
        lines = gpd.read_file(lp).to_crs(L93)
        water = gpd.read_file(sp).to_crs(L93) if sp.exists() else gpd.GeoDataFrame(geometry=[], crs=L93)
        water["geometry"] = shapely.force_2d(water.geometry)
        axis = orient_west_east(longest_path(list(shapely.force_2d(lines.geometry))))
        bassin = water[water["name"].fillna("").str.contains("Villette")]
        reaches_bassin = (not bassin.empty) and axis.intersects(bassin.union_all())
        crosses_end = axis.intersects(end_commune)
        diag[src] = {"longueur_m": round(axis.length), "atteint_bassin": bool(reaches_bassin),
                     "traverse_" + p["commune_fin"]: bool(crosses_end)}
        if reaches_bassin and crosses_end and choix is None:
            choix = (src, axis, water, bassin.union_all())
    if choix is None:
        raise SystemExit(f"Aucun axe complet : {diag}")
    src, axis, water, bassin = choix
    return axis, water, bassin, {"source_retenue": src, "diagnostic": diag}


def cut_axis(axis: LineString, bassin, communes: gpd.GeoDataFrame, p: dict) -> tuple[LineString, dict]:
    """PK 0 = extrémité ouest du bassin ; fin = dernier point où la commune de fin touche la bande de grille."""
    inter = axis.intersection(bassin)
    s0 = min(axis.project(Point(c)) for g in getattr(inter, "geoms", [inter]) for c in g.coords)
    end_poly = communes[communes.nom == p["commune_fin"]].geometry.union_all()
    inter_end = axis.intersection(end_poly)
    s_axis = max(axis.project(Point(c)) for g in getattr(inter_end, "geoms", [inter_end]) for c in g.coords)
    # Rive bondynoise : on avance tant qu'une coupe perpendiculaire de ±bande touche la commune de fin.
    w = p["bande_grille_m"]
    s_band = s_axis
    s = s_axis
    while s < axis.length:
        pt = axis.interpolate(s)
        nxt = axis.interpolate(min(s + 1, axis.length))
        dx, dy = nxt.x - pt.x, nxt.y - pt.y
        n = math.hypot(dx, dy) or 1.0
        nx_, ny_ = -dy / n, dx / n
        cut = LineString([(pt.x - nx_ * w, pt.y - ny_ * w), (pt.x + nx_ * w, pt.y + ny_ * w)])
        if cut.intersects(end_poly) and cut.intersection(end_poly).length > 1:
            s_band = s
        elif s - s_band > 200:
            break
        s += 5
    s_end = max(s_axis, s_band)
    line = substring(axis, s0, s_end)
    return line, {"pk0_offset_sur_axe_brut_m": round(s0, 1), "fin_axe_dans_commune_m": round(s_axis - s0, 1),
                  "fin_rive_dans_commune_m": round(s_band - s0, 1), "longueur_m": round(line.length, 1)}


# --------------------------------------------------------------------------- communes / frontières
def walk_communes(line: LineString, communes: gpd.GeoDataFrame, step: float = 5.0) -> list[dict]:
    """Suite des communes le long de l'axe, en PK (petits allers-retours < 20 m fusionnés)."""
    sidx = communes.sindex
    runs: list[dict] = []
    s = 0.0
    while s <= line.length:
        pt = line.interpolate(s)
        hits = communes.iloc[sidx.query(pt, predicate="intersects")]
        name = hits.nom.iloc[0] if len(hits) else None
        if runs and runs[-1]["commune"] == name:
            runs[-1]["pk_fin"] = s
        else:
            runs.append({"commune": name, "pk_debut": s, "pk_fin": s})
        s += step
    runs[-1]["pk_fin"] = line.length
    # fusion des micro-segments (axe qui longe une limite)
    cleaned: list[dict] = []
    for r in runs:
        if cleaned and (r["pk_fin"] - r["pk_debut"] < 20 or r["commune"] == cleaned[-1]["commune"]):
            cleaned[-1]["pk_fin"] = r["pk_fin"]
        else:
            cleaned.append(dict(r))
    merged: list[dict] = []
    for r in cleaned:
        if merged and merged[-1]["commune"] == r["commune"]:
            merged[-1]["pk_fin"] = r["pk_fin"]
        else:
            merged.append(r)
    return [{"commune": r["commune"], "pk_debut_m": round(r["pk_debut"], 1), "pk_fin_m": round(r["pk_fin"], 1)} for r in merged]


def bank_communes(line: LineString, communes: gpd.GeoDataFrame, offset: float = 40.0, step: float = 50.0) -> list[dict]:
    """Commune de chaque rive (à `offset` m de l'axe), pour repérer les tronçons où le canal sert de limite."""
    sidx = communes.sindex
    out = []
    s = step / 2
    while s < line.length:
        pt, nxt = line.interpolate(s), line.interpolate(min(s + 1, line.length))
        dx, dy = nxt.x - pt.x, nxt.y - pt.y
        n = math.hypot(dx, dy) or 1.0
        nx_, ny_ = -dy / n, dx / n
        res = {"pk_m": round(s)}
        for side, sg in (("nord", 1), ("sud", -1)):
            q = Point(pt.x + sg * nx_ * offset, pt.y + sg * ny_ * offset)
            hits = communes.iloc[sidx.query(q, predicate="intersects")]
            res[side] = hits.nom.iloc[0] if len(hits) else None
        out.append(res)
        s += step
    return out


# --------------------------------------------------------------------------- grille
def side_of(line: LineString, pt: Point) -> str:
    """'nord' si le point est à gauche du sens ouest → est de l'axe, 'sud' sinon."""
    s = line.project(pt)
    a = line.interpolate(max(s - 1, 0))
    b = line.interpolate(min(s + 1, line.length))
    cross = (b.x - a.x) * (pt.y - a.y) - (b.y - a.y) * (pt.x - a.x)
    return "nord" if cross > 0 else "sud"


def extend(line: LineString, d: float) -> LineString:
    c = list(line.coords)
    (x0, y0), (x1, y1) = c[0], c[1]
    n = math.hypot(x1 - x0, y1 - y0)
    start = (x0 - (x1 - x0) / n * d, y0 - (y1 - y0) / n * d)
    (xa, ya), (xb, yb) = c[-2], c[-1]
    n = math.hypot(xb - xa, yb - ya)
    end = (xb + (xb - xa) / n * d, yb + (yb - ya) / n * d)
    return LineString([start] + c + [end])


def build_grid(line: LineString, water, communes: gpd.GeoDataFrame, p: dict) -> gpd.GeoDataFrame:
    w, step = p["bande_grille_m"], p["pas_segment_m"]
    band = line.buffer(w, cap_style="flat", quad_segs=16)
    halves = split(band, extend(line, 5))
    side_polys: dict[str, list] = {"nord": [], "sud": []}
    for poly in halves.geoms:
        side_polys[side_of(line, poly.representative_point())].append(poly)
    half = {k: unary_union(v) for k, v in side_polys.items()}

    # Partition de Voronoï : chaque point de la bande est rattaché au segment de 250 m le plus proche.
    dens = 2.0
    n_pts = int(line.length / dens) + 1
    ss = np.linspace(0, line.length, n_pts)
    pts = [line.interpolate(s) for s in ss]
    seg_idx = np.minimum((ss // step).astype(int), int(math.ceil(line.length / step)) - 1)
    vor = shapely.voronoi_polygons(MultiPoint(pts), extend_to=band.buffer(50))
    vor_polys = list(vor.geoms)
    # voronoi_polygons ne garantit pas l'ordre : on rattache chaque polygone à son point générateur.
    tree = shapely.STRtree(pts)
    region: dict[int, list] = {}
    for vp in vor_polys:
        hit = tree.query(vp, predicate="contains")
        if len(hit) == 0:
            hit = [tree.nearest(vp.representative_point())]
        region.setdefault(int(seg_idx[hit[0]]), []).append(vp)
    seg_regions = {k: unary_union(v) for k, v in region.items()}

    water_u = water if water is not None else Polygon()
    rows = []
    n_seg = int(math.ceil(line.length / step))
    for k in range(n_seg):
        pk0, pk1 = k * step, min((k + 1) * step, line.length)
        reg = seg_regions.get(k)
        if reg is None:
            continue
        for side in ("nord", "sud"):
            cell = reg.intersection(half[side]).difference(water_u)
            cell = shapely.make_valid(cell)
            # on ne garde que les surfaces (pas les résidus linéaires)
            polys = [g for g in getattr(cell, "geoms", [cell]) if g.geom_type in ("Polygon", "MultiPolygon")]
            cell = unary_union(polys) if polys else Polygon()
            if cell.is_empty or cell.area < 1:
                continue
            inter = communes.geometry.intersection(cell).area
            major = communes.nom.iloc[int(np.argmax(inter.values))] if inter.max() > 0 else None
            part = float(inter.max() / cell.area) if cell.area else 0.0
            rows.append({
                "id": f"S{k:03d}-{'N' if side == 'nord' else 'S'}",
                "segment": k,
                "pk_debut": round(pk0, 1),
                "pk_fin": round(pk1, 1),
                "rive": side,
                "commune": major,
                "part_commune": round(part, 3),
                "surface_m2": round(cell.area),
                "geometry": cell,
            })
    return gpd.GeoDataFrame(rows, crs=L93)


# --------------------------------------------------------------------------- main
def main() -> int:
    p = load_params()
    communes = gpd.read_file(RAW / "communes.geojson").to_crs(L93)
    communes["geometry"] = communes.geometry.make_valid()
    raw_axis, water_gdf, bassin, choix = choose_axis(p, communes)
    print(f"axe retenu : {choix['source_retenue']} — {choix['diagnostic']}")
    line, cut_info = cut_axis(raw_axis, bassin, communes, p)
    print(f"axe coupé : {cut_info}")

    # eau : surfaces qui touchent l'axe retenu (canal + bassin)
    water_sel = water_gdf[water_gdf.intersects(line.buffer(15))]
    water = unary_union(list(water_sel.geometry)) if len(water_sel) else Polygon()

    runs = walk_communes(line, communes)
    traversed = [r["commune"] for r in runs if r["commune"]]
    order = list(dict.fromkeys(traversed))
    attendues = p["communes_attendues"]
    ecarts = {"en_plus": [c for c in order if c not in attendues], "manquantes": [c for c in attendues if c not in order]}
    frontieres = []
    for a, b in zip(runs, runs[1:]):
        pt = gpd.GeoSeries([line.interpolate(b["pk_debut_m"])], crs=L93).to_crs(WGS).iloc[0]
        frontieres.append({"pk_m": b["pk_debut_m"], "de": a["commune"], "vers": b["commune"],
                           "lon": round(pt.x, 6), "lat": round(pt.y, 6), "statut": "FAIT",
                           "note": "Intersection de l'axe avec les contours communaux (ADMIN EXPRESS)."})
    rives = bank_communes(line, communes)

    grid = build_grid(line, water, communes, p)
    print(f"grille : {len(grid)} cellules ({grid.segment.nunique()} segments)")

    # --- écritures
    prov = read_json(RAW / "_provenance.json", default={})
    src_label = {"osm": "OpenStreetMap (Overpass)", "bdtopo": "IGN BD TOPO® (troncon_hydrographique)"}[choix["source_retenue"]]
    canal = gpd.GeoDataFrame([{
        "nom": p["nom_canal"], "source": src_label, "longueur_m": round(line.length, 1),
        "pk_definition": "PK mesuré par nous le long de cet axe depuis l'extrémité ouest du bassin de la Villette "
                         "(côté Rotonde / place de Stalingrad). Ce n'est pas le PK officiel de navigation.",
        "statut": "FAIT", "geometry": line}], crs=L93).to_crs(WGS)
    canal.to_file(DATA / "canal.geojson", driver="GeoJSON")

    near = communes[communes.distance(line) <= p["bande_carte_m"]].copy()
    near["traversee"] = near.nom.isin(order)
    near[["nom", "code_insee", "traversee", "geometry"]].to_crs(WGS).to_file(DATA / "communes.geojson", driver="GeoJSON")

    bands = gpd.GeoDataFrame([
        {"nom": "bande_carte", "largeur_m": p["bande_carte_m"], "geometry": line.buffer(p["bande_carte_m"])},
        {"nom": "bande_grille", "largeur_m": p["bande_grille_m"], "geometry": line.buffer(p["bande_grille_m"], cap_style="flat")},
    ], crs=L93).to_crs(WGS)
    bands.to_file(DATA / "bande.geojson", driver="GeoJSON")
    gpd.GeoDataFrame([{"nom": "eau retirée de la grille", "geometry": water}], crs=L93).to_crs(WGS).to_file(DATA / "eau.geojson", driver="GeoJSON")

    g_out = grid.to_crs(WGS)
    g_out["geometry"] = g_out.geometry.set_precision(1e-7)
    g_out.to_file(DATA / "grille.geojson", driver="GeoJSON", COORDINATE_PRECISION=7)
    grid.to_file(RAW / "grille_l93.gpkg", driver="GPKG")

    write_json(DATA / "frontieres.json", {"genere_le": today(), "frontieres": frontieres, "troncons": runs, "rives": rives})
    summary = {
        "genere_le": today(),
        "axe": {"source": src_label, **choix, **cut_info, "provenance_telechargements": prov},
        "communes_traversees": order,
        "communes_attendues": attendues,
        "ecarts": ecarts,
        "communes_dans_la_grille": sorted(grid.commune.dropna().unique().tolist()),
        "cellules": {"total": len(grid), "par_rive": grid.rive.value_counts().to_dict(),
                     "segments": int(grid.segment.nunique()), "pas_m": p["pas_segment_m"], "profondeur_m": p["bande_grille_m"]},
    }
    write_json(DATA / "geometrie.json", summary)
    print(f"communes traversées : {order} ; écarts : {ecarts}")
    print(f"communes dans la grille : {summary['communes_dans_la_grille']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
