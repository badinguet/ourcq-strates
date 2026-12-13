"""Consolide la description des époques pour l'interface → data/epoques.json.

Chaque texte affiché (dates, licence, avertissements) est tiré de config/layers.json
(GetCapabilities, fiches CSW, graphes de mosaïquage, contrôle de couverture) et porte
un statut (FAIT / EXTRAPOLATION) et une ou plusieurs références vers data/sources.json.
Les seuls textes rédigés ici sont des avertissements de méthode, signalés comme tels.

Usage : uv run python -m pipeline.epochs
"""
from __future__ import annotations

import re
import sys

from .common import CONFIG, DATA, APERCUS, load_params, read_json, today, write_json


def source_id(c: dict) -> str:
    if c.get("type") == "arcgis_export":
        return f"apur_{c['id'].split('/')[-1]}"
    return f"ign_{c['id']}"


def fourchette_fiche(text: str | None) -> dict | None:
    """Extrait « levés initiaux entre X et Y … jusqu'en Z » d'un résumé de fiche IGN."""
    if not text:
        return None
    m = re.search(r"lev[ée]s initiaux ont été réalisés entre (\d{4}) et (\d{4})", text)
    if not m:
        return None
    z = re.search(r"jusqu[’']en (\d{4})", text)
    return {"leves": [int(m.group(1)), int(m.group(2))], "maj_jusqua": int(z.group(1)) if z else None}


def dates_block(ep_id: str, c: dict) -> dict:
    sid = source_id(c)
    if c.get("dates_corridor"):
        dc = c["dates_corridor"]
        annees = dc["annees"]
        precise = dc.get("dates_precises") or []
        if precise:
            txt = f"prises de vue sur le corridor : {precise[0]} → {precise[-1]}" if len(precise) > 1 else f"prise de vue : {precise[0]}"
        else:
            txt = f"prises de vue sur le corridor : mission {', '.join(annees)} (année seule)"
        return {"texte": txt, "annees": annees, "statut": "FAIT",
                "detail": f"Couche IGN « {c['titre']} » ; date lue dans les graphes de mosaïquage.",
                "sources": [sid, f"ign_graphe_{c['id']}"]}
    f = fourchette_fiche(c.get("fiche_resume"))
    if f:
        txt = f"levés {f['leves'][0]}–{f['leves'][1]}"
        if f["maj_jusqua"]:
            txt += f", mises à jour partielles jusqu'en {f['maj_jusqua']}"
        m = re.search(r"\((\d{4})\s*-\s*(\d{4})\)", c["titre"])
        detail = f"Fiche IGN : levés initiaux {f['leves'][0]}–{f['leves'][1]}"
        if m:
            detail += f" ; titre de la couche : « {c['titre']} »"
        return {"texte": txt, "annees": [str(f["leves"][0]), str(f["maj_jusqua"] or f["leves"][1])], "statut": "FAIT",
                "detail": detail, "sources": [sid]}
    m = re.search(r"(1[89]\d{2})", c.get("titre", ""))
    if m:
        return {"texte": f"daté {m.group(1)} par le producteur", "annees": [m.group(1)], "statut": "FAIT",
                "detail": f"Titre du service : « {c['titre']} ».", "sources": [sid]}
    return {"texte": "dates non établies", "annees": [], "statut": "FAIT", "detail": "", "sources": [sid]}


def main() -> int:
    p = load_params()
    layers = read_json(CONFIG / "layers.json")
    sources = read_json(DATA / "sources.json")["sources"]
    couverture = read_json(APERCUS / "couverture.json", default={"couches": {}})
    out = []
    for ep in p["epoques"]:
        L = layers["epoques"].get(ep["id"], {})
        rid = L.get("couche_retenue")
        if not rid:
            out.append({"id": ep["id"], "libelle": ep["libelle"], "indispensable": ep["indispensable"],
                        "disponible": False, "raison": "aucune couche couvrant le corridor"})
            continue
        c = next(x for x in L["couches"] if x["id"] == rid)
        sid = source_id(c)
        is_arcgis = c.get("type") == "arcgis_export"
        avert = []
        if ep["id"] == "E1":
            avert.append({"texte": "Les voies ferrées ont pu être ajoutées lors des mises à jour, après les levés initiaux.",
                          "statut": "FAIT", "sources": [sid]})
            avert.append({"texte": "Calage approximatif : décalage d'environ 80 m observé ponctuellement entre le canal dessiné et l'axe actuel.",
                          "statut": "EXTRAPOLATION", "sources": []})
        if ep["id"] == "E2":
            avert.append({"texte": "Calage approximatif : décalage de l'ordre de 200 m observé ponctuellement (vers PK 7 km). "
                                   "Annoter en suivant le canal dessiné sur l'atlas.", "statut": "EXTRAPOLATION", "sources": []})
        if ep["id"] == "E3" and c.get("dates_corridor"):
            avert.append({"texte": f"La couche s'intitule « {c['titre']} », mais le corridor est couvert par des prises de vue de "
                                   f"{', '.join(c['dates_corridor']['annees'])}.", "statut": "FAIT",
                          "sources": [sid, f"ign_graphe_{c['id']}"]})
        cov = c.get("couverture", {})
        segs = cov.get("segments_sans_donnee", [])
        if segs:
            pk = ", ".join(f"{k * p['pas_segment_m'] / 1000:.2f}–{(k + 1) * p['pas_segment_m'] / 1000:.2f}" for k in segs)
            avert.append({"texte": f"Couverture partielle : pas de donnée sur {len(segs)} segment(s) (PK {pk} km), hachurés.",
                          "statut": "FAIT", "sources": [sid]})
        out.append({
            "id": ep["id"],
            "libelle": ep["libelle"],
            "indispensable": ep["indispensable"],
            "disponible": True,
            "couche": {
                "id": c["id"],
                "type": "arcgis_export" if is_arcgis else "wmts",
                "titre": c["titre"],
                "tiles": [c["tuile_url"]],
                "tileSize": 256,
                "minzoom": max(c.get("zoom_min") or 0, 0),
                "maxzoom": c.get("zoom_max") or 18,
                "format": c.get("format"),
                "attribution": c.get("attribution"),
                "licence": c.get("licence"),
                "licence_url": c.get("licence_url"),
                "licence_a_confirmer": bool(c.get("licence_a_confirmer")),
                "source": sid,
                "url_source": sources.get(sid, {}).get("url"),
            },
            "dates": dates_block(ep["id"], c),
            "couverture": {"etat": cov.get("etat", "inconnue"), "segments_sans_donnee": segs, "statut": "FAIT",
                           "methode": "contrôle automatique de tuiles (docs/apercus/couverture.json)"},
            "avertissements": avert,
            "alternatives": [x["id"] for x in L["couches"] if x["id"] != rid],
        })
    write_json(DATA / "epoques.json", {"genere_le": today(), "epoques": out})
    for e in out:
        print(e["id"], e.get("couche", {}).get("id"), "|", e.get("dates", {}).get("texte"), "|", e.get("couverture", {}).get("etat"))
    return 0


if __name__ == "__main__":
    sys.exit(main())
