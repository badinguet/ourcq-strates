"""Fabrique tests/fixtures/annotations_fictives.json.

DONNÉES FICTIVES, pour les tests uniquement : motif arbitraire, sans aucun rapport avec
le terrain. Ce fichier ne doit jamais être copié dans data/ ni publié.

Usage : uv run python tests/fixtures/fabriquer_fictif.py
"""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
grille = json.loads((ROOT / "data/grille.geojson").read_text())
cellules = [f["properties"] for f in grille["features"]]
CONF = ["sûr", "probable", "incertain"]


def motif(ep: int, seg: int, rive: str) -> tuple[int, int | None, str]:
    # Motif volontairement artificiel (dents de scie) : aucune valeur ne prétend décrire le canal.
    k = (seg * 3 + ep * 5 + (rive == "sud")) % 8
    classe = [1, 2, 3, 4, 5, 6, 7, 0][k]
    return classe, (2 if k % 3 == 0 and classe != 2 else None), CONF[(seg + ep) % 3]


annotations = {}
for i, ep in enumerate(["E1", "E3", "E5"]):
    annotations[ep] = {}
    for c in cellules:
        if ep == "E3" and c["segment"] % 4 == 3:
            continue  # cellules laissées vides pour tester la couverture partielle
        cl, cl2, conf = motif(i, c["segment"], c["rive"])
        annotations[ep][c["id"]] = {"classe": cl, "classe2": cl2, "confiance": conf, "note": "FICTIF",
                                    "valide": not (ep == "E5" and c["segment"] == 5), "origine": "manuelle",
                                    "maj": "2000-01-01T00:00:00Z"}

out = {"_avertissement": "DONNÉES FICTIVES — tests uniquement, ne jamais publier ni copier dans data/",
       "version": 1, "fictif": True, "annotations": annotations}
(Path(__file__).parent / "annotations_fictives.json").write_text(json.dumps(out, ensure_ascii=False, indent=1))
print("ok", {k: len(v) for k, v in annotations.items()})
