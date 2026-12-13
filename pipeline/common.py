"""Outils communs du pipeline : chemins, paramètres, session HTTP, registre des sources."""
from __future__ import annotations

import datetime as dt
import json
import time
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent.parent
CONFIG = ROOT / "config"
DATA = ROOT / "data"
RAW = DATA / "raw"
APERCUS = ROOT / "docs" / "apercus"
SOURCES_PATH = DATA / "sources.json"

# Agent HTTP générique (aucune donnée personnelle).
USER_AGENT = "ourcq-strates/0.1 (outil d'etude urbaine, usage non commercial)"


def today() -> str:
    return dt.date.today().isoformat()


def load_params() -> dict:
    return json.loads((CONFIG / "params.json").read_text(encoding="utf-8"))


def read_json(path: Path, default=None):
    if not path.exists():
        return default
    return json.loads(path.read_text(encoding="utf-8"))


def write_json(path: Path, obj, indent: int | None = 2) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(obj, ensure_ascii=False, indent=indent), encoding="utf-8")


_session: requests.Session | None = None


def session() -> requests.Session:
    global _session
    if _session is None:
        _session = requests.Session()
        _session.headers["User-Agent"] = USER_AGENT
    return _session


def http_get(url: str, params=None, retries: int = 3, timeout: int = 120, **kw) -> requests.Response:
    """GET avec quelques reprises (erreurs réseau et 5xx/429)."""
    last: Exception | None = None
    for i in range(retries):
        try:
            r = session().get(url, params=params, timeout=timeout, **kw)
            if r.status_code in (429, 502, 503, 504):
                raise requests.HTTPError(f"HTTP {r.status_code}", response=r)
            r.raise_for_status()
            return r
        except requests.RequestException as e:  # noqa: PERF203
            last = e
            time.sleep(2 * (i + 1))
    assert last is not None
    raise last


def http_post(url: str, data=None, retries: int = 3, timeout: int = 180) -> requests.Response:
    last: Exception | None = None
    for i in range(retries):
        try:
            r = session().post(url, data=data, timeout=timeout)
            if r.status_code in (429, 502, 503, 504):
                raise requests.HTTPError(f"HTTP {r.status_code}", response=r)
            r.raise_for_status()
            return r
        except requests.RequestException as e:  # noqa: PERF203
            last = e
            time.sleep(3 * (i + 1))
    assert last is not None
    raise last


def register_source(sid: str, titre: str, url: str, licence: str, producteur: str,
                    usage: str, note: str | None = None, consulte_le: str | None = None) -> None:
    """Ajoute ou met à jour une source dans data/sources.json (URL + date de consultation)."""
    sources = read_json(SOURCES_PATH, default={"_doc": "Toute donnée affichée doit renvoyer à une entrée de ce fichier.", "sources": {}})
    entry = {
        "titre": titre,
        "url": url,
        "producteur": producteur,
        "licence": licence,
        "usage": usage,
        "consulte_le": consulte_le or today(),
    }
    if note:
        entry["note"] = note
    sources["sources"][sid] = entry
    write_json(SOURCES_PATH, sources)


def wfs_get_features(typename: str, bbox_wgs84: list[float] | None = None, cql: str | None = None,
                     srs: str = "EPSG:2154", page: int = 5000) -> dict:
    """Récupère toutes les entités d'une couche WFS de la Géoplateforme (pagination incluse)."""
    p = load_params()
    feats: list = []
    start = 0
    while True:
        q = {
            "SERVICE": "WFS", "VERSION": "2.0.0", "REQUEST": "GetFeature",
            "TYPENAMES": typename, "OUTPUTFORMAT": "application/json", "SRSNAME": srs,
            "COUNT": page, "STARTINDEX": start,
        }
        filters = []
        if bbox_wgs84:
            # Filtre exprimé en Lambert-93 : évite toute ambiguïté d'ordre des axes en EPSG:4326.
            from pyproj import Transformer
            t = Transformer.from_crs(4326, 2154, always_xy=True)
            lon0, lat0, lon1, lat1 = bbox_wgs84
            xs, ys = zip(*(t.transform(x, y) for x, y in [(lon0, lat0), (lon1, lat0), (lon0, lat1), (lon1, lat1)]))
            filters.append(f"BBOX(geometrie,{min(xs):.1f},{min(ys):.1f},{max(xs):.1f},{max(ys):.1f},'EPSG:2154')")
        if cql:
            filters.append(cql)
        if filters:
            q["CQL_FILTER"] = " AND ".join(filters)
        r = http_get(p["wfs_url"], params=q, timeout=300)
        d = r.json()
        batch = d.get("features", [])
        feats.extend(batch)
        if len(batch) < page:
            break
        start += page
    return {"type": "FeatureCollection", "features": feats}
