"""Phase 5 — lieux clés : géocode les fiches de config/pois_sources.json et écrit data/pois.json.

Les textes sont rédigés à la main à partir des seuls passages lus dans les sources citées
(voir config/pois_sources.json). Ce script ne crée aucun fait : il ajoute la position
(géocodage d'adresse par le service de la Géoplateforme IGN, ou centre du bassin de la
Villette calculé sur data/eau.geojson), contrôle la longueur des textes (80 mots au plus)
et enregistre les sources dans data/sources.json.

Usage : uv run python -m pipeline.pois
"""
from __future__ import annotations

from shapely.geometry import shape

from .common import CONFIG, DATA, RAW, http_get, read_json, register_source, write_json

GEOCODEUR = "https://data.geopf.fr/geocodage/search"
MOTS_MAX = 80
STATUTS = {"FAIT", "INTERPRÉTATION", "EXTRAPOLATION"}


PRODUCTEURS = {
    "pop.culture.gouv.fr": ("Ministère de la Culture — Plateforme ouverte du patrimoine (POP)",
                            "Licence Ouverte Etalab 2.0 (mention en pied de page du site POP)"),
    "www.paris.fr": ("Ville de Paris", None),
    "www.drieat.ile-de-france.developpement-durable.gouv.fr": ("MRAe Île-de-France (publié par la DRIEAT)", None),
    "www.sequano.fr": ("Séquano (aménageur)", None),
    "citoyen.pantin.fr": ("Ville de Pantin", None),
}
SANS_LICENCE = "non vérifiée : source seulement citée, texte reformulé, aucune reproduction"


def licence_source(url: str) -> tuple[str, str]:
    hote = url.split("/")[2]
    prod, lic = PRODUCTEURS.get(hote, (hote, None))
    return prod, lic or SANS_LICENCE


def nb_mots(texte: str) -> int:
    return len(texte.split())


def geocoder(requete: str) -> dict | None:
    """Premier résultat du géocodeur IGN (adresses, puis lieux-dits/POI)."""
    for index in ("address", "poi"):
        try:
            r = http_get(GEOCODEUR, params={"q": requete, "index": index, "limit": 1}, timeout=40, retries=3)
            feats = r.json().get("features") or []
        except Exception as e:  # service lent ou indisponible : on essaie la suite
            print(f"  géocodage indisponible ({index}) pour « {requete} » : {e}")
            continue
        if feats and feats[0]["properties"].get("score", 0) >= 0.6:
            f = feats[0]
            lib = f["properties"].get("label") or f["properties"].get("name") or requete
            if isinstance(lib, list):
                lib = lib[0]
            return {"coords": [round(c, 6) for c in f["geometry"]["coordinates"]], "label": lib,
                    "score": round(f["properties"]["score"], 2), "index": index}
    return None


def centre_bassin() -> list[float]:
    """Point intérieur du plan d'eau nommé « …Villette » dans les surfaces d'eau BD TOPO (source de l'axe)."""
    eau = read_json(RAW / "eau_surfaces_bdtopo.geojson")
    polys = [shape(f["geometry"]) for f in eau["features"] if "villette" in str(f["properties"].get("name") or "").lower()]
    if not polys:
        raise RuntimeError("plan d'eau « Villette » absent des surfaces d'eau BD TOPO")
    p = max(polys, key=lambda g: g.area).representative_point()
    return [round(p.x, 6), round(p.y, 6)]


def point_axe_commune(commune: str) -> tuple[list[float], str]:
    """Point de l'axe au milieu du plus long tronçon de la commune (PK en Lambert-93)."""
    from pyproj import Transformer
    from shapely.ops import transform
    tr = [t for t in read_json(DATA / "frontieres.json")["troncons"] if t["commune"] == commune]
    if not tr:
        raise RuntimeError(f"aucun tronçon pour {commune}")
    t = max(tr, key=lambda t: t["pk_fin_m"] - t["pk_debut_m"])
    pk = (t["pk_debut_m"] + t["pk_fin_m"]) / 2
    vers93 = Transformer.from_crs("EPSG:4326", "EPSG:2154", always_xy=True).transform
    vers84 = Transformer.from_crs("EPSG:2154", "EPSG:4326", always_xy=True).transform
    axe = transform(vers93, shape(read_json(DATA / "canal.geojson")["features"][0]["geometry"]))
    pt = transform(vers84, axe.interpolate(pk))
    return [round(pt.x, 6), round(pt.y, 6)], f"PK {pk / 1000:.2f} km"


def main() -> None:
    entree = read_json(CONFIG / "pois_sources.json")
    consulte = entree["consulte_le"]
    ancien = {p["id"]: p for p in (read_json(DATA / "pois.json", default={}) or {}).get("pois", [])}
    sortie, manquants = [], []
    for p in entree["pois"]:
        assert p["statut"] in STATUTS, p["id"]
        assert nb_mots(p["texte"]) <= MOTS_MAX, f"{p['id']} : {nb_mots(p['texte'])} mots"
        loc = p["localisation"]
        if loc["mode"] == "eau_villette":
            coords, note, statut_c = centre_bassin(), loc["note"], "FAIT"
        elif loc["mode"] == "axe_commune":
            coords, pk = point_axe_commune(loc["commune"])
            note, statut_c = f"{loc['note']} ({pk})", "EXTRAPOLATION"
        else:
            res = None
            for q in loc["requetes"]:
                res = geocoder(q)
                if res:
                    break
            if not res and p["id"] in ancien:  # repli : dernière position obtenue
                res = {"coords": ancien[p["id"]]["coords"], "label": ancien[p["id"]].get("coords_note", ""), "index": "cache"}
            if not res:
                manquants.append(p["id"])
                continue
            coords = res["coords"]
            indicatif = loc.get("point_indicatif", False)
            statut_c = "EXTRAPOLATION" if indicatif else "FAIT"
            note = f"{loc['note']} ; géocodage IGN : {res['label']}" if res["index"] != "cache" else res["label"]
        for s in p["sources"]:
            s.setdefault("consulte_le", consulte)
        sortie.append({
            "id": p["id"], "nom": p["nom"], "coords": coords, "coords_statut": statut_c, "coords_note": note,
            "epoques": p["epoques"], "texte": p["texte"], "statut": p["statut"], "sources": p["sources"],
            "reserves": p.get("reserves", []),
        })
        for i, s in enumerate(p["sources"]):
            prod, lic = licence_source(s["url"])
            register_source(f"poi_{p['id']}_{i}", s["titre"], s["url"], licence=lic, producteur=prod,
                            usage=f"Lieu clé : {p['nom']}", consulte_le=consulte)
    register_source("ign_geocodage", "Service de géocodage de la Géoplateforme", GEOCODEUR,
                    licence="Licence Ouverte / Open License (Etalab 2.0)", producteur="IGN",
                    usage="Position des lieux clés (géocodage d'adresses)", consulte_le=consulte)
    write_json(DATA / "pois.json", {
        "_doc": "Lieux clés. Textes : config/pois_sources.json (rédigés d'après les sources citées). "
                "'epoques' : époques postérieures à la construction attestée (déduction). "
                "coords_statut EXTRAPOLATION = point indicatif, pas un périmètre.",
        "pois": sortie,
    })
    print(f"{len(sortie)} lieux écrits dans data/pois.json")
    if manquants:
        print("Sans position (non publiés) :", ", ".join(manquants))


if __name__ == "__main__":
    main()
