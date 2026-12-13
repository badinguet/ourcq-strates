# Ourcq, strates

Outil web autonome pour voir comment l'urbanisme a changé le long du canal de l'Ourcq, de la Rotonde de la Villette (Paris 19e) jusqu'à la sortie de Bondy, entre les années 1820 et aujourd'hui.

> État : phases 0 à 5 faites. **Les usages affichés (carte, diagramme, indicateurs) reposent sur une lecture par un assistant IA, non relue par une personne** : ils sont marqués « EXTRAPOLATION — lecture IA, faible confiance ». Toute cellule validée en mode annotation remplace cette lecture. Voir `PROGRESS.md`.

## Version autonome (sans installation)

Le fichier `autonome/ourcq-strates.html` contient tout l'outil (code et données) : un double-clic l'ouvre dans le navigateur, sans Terminal ni installation. Il faut une connexion internet pour les images (IGN, APUR), lues en direct comme dans la version normale. Le mode annotation n'y est pas disponible.

Pour le régénérer après une modification : `cd web && npm run build:autonome`. Testé dans Chromium (moteur de Chrome) ; non testé dans Safari ni Firefox.

## Installation

Prérequis : Python 3.12+ avec [`uv`](https://docs.astral.sh/uv/) (pour le pipeline seulement), Node.js (version LTS, pour le front). Pour simplement consulter l'outil, Node.js suffit : les données sont déjà dans `data/`.

```bash
uv sync                    # dépendances du pipeline
cd web && npm install      # dépendances du front
```

## Commandes

### Pipeline (depuis la racine)
```bash
uv run python -m pipeline.discover   # GetCapabilities WMTS (+ service APUR) → config/layers.json
uv run python -m pipeline.axis       # axe (OSM / BD TOPO), eau, communes → data/raw/
uv run python -m pipeline.geometry   # axe orienté, PK, communes, grille → data/*.geojson
uv run python -m pipeline.coverage   # vignettes de contrôle → docs/apercus/ + couverture
uv run python -m pipeline.dates      # dates réelles des prises de vue (graphes de mosaïquage IGN)
uv run python -m pipeline.epochs     # description consolidée des époques → data/epoques.json
uv run python -m pipeline.prefill    # suggestions automatiques pour E5 → data/suggestions_e5.json
uv run python -m pipeline.vignettes E1 E3  # planches de vignettes par segment → data/raw/planches/ (non versionné)
uv run python -m pipeline.lecture_ia # lectures IA notées dans data/raw/lecture_ia/*.txt → data/suggestions_ia.json
uv run python -m pipeline.indicators # indicateurs agrégés (validées, sinon lecture IA) → data/indicateurs.json ; --sans-lecture-ia
uv run python -m pipeline.pois       # lieux clés (config/pois_sources.json + géocodage IGN) → data/pois.json
uv run pytest                        # tests du pipeline
```

### Front (depuis `web/`)
```bash
npm run dev       # http://127.0.0.1:5173/            exploration
                  # http://127.0.0.1:5173/?mode=annotation   annotation (dev uniquement)
                  # http://127.0.0.1:5173/?fictif=1          jeu d'annotations FICTIF de test (dev uniquement)
npm run build     # build statique dans web/dist (données copiées dans dist/data)
```

**Lecture IA.** Un assistant IA a lu chaque cellule, époque par époque, sur les planches de vignettes, et a noté sa lecture dans `data/raw/lecture_ia/{E}.txt` (388 lectures). Ces lectures sont affichées « EXTRAPOLATION — lecture IA, faible confiance », jamais en « sûr ». Faute de validation humaine, ce sont elles qui colorent la carte et le diagramme et qui alimentent les indicateurs. En mode annotation, Entrée accepte la lecture affichée (sauf en E5, où Entrée accepte la suggestion BD TOPO) ; une cellule validée devient une INTERPRÉTATION, remplace la lecture IA et porte un contour foncé dans le diagramme. Après des validations, relancer `uv run python -m pipeline.indicators`.

Le jeu fictif (`tests/fixtures/annotations_fictives.json`, motif arbitraire) sert uniquement à tester le diagramme et les indicateurs : il n'est jamais copié dans `data/` ni dans la build, et le mode annotation le refuse.

Contrôle qualité (Playwright, sur la build servie par `npm run preview` sur le port 4173) :
`node tests/e2e/qa.cjs http://127.0.0.1:4173/ docs/captures` — captures de la carte, du volet de comparaison, du diagramme, d'une fiche et de la fenêtre « Passages », sur ordinateur (1440 px) et mobile (390 px), et relevé des erreurs console. Captures du 2026-12-13 dans `docs/captures/`.

## Passages entre époques

Le bouton **Passages ▶** ouvre une fenêtre qui compare deux époques, cellule par cellule (statut EXTRAPOLATION) :
- un **graphique de flux** : à gauche, la classe dominante à la première date ; à droite, à la seconde ; chaque ruban est proportionnel à la surface des cellules qui passent d'une classe à l'autre ;
- **▶ Lecture** enchaîne E1→E2, E2→E3, E3→E4 puis E4→E5. Chaque saut est annoncé avec les dates réelles des deux sources. L'animation ne montre aucun état intermédiaire : rien n'est connu entre deux instantanés ;
- une **bande le long du canal** montre où sont les cellules qui changent (gris : inchangée ; couleur : nouvelle classe ; hachures : pas de donnée). Le survol d'un ruban met ses cellules en évidence ;
- un tableau des flux, la liste des précautions de lecture et un bouton qui ouvre les deux époques dans le volet de la carte.

Les données viennent de `data/indicateurs.json`, clé `transitions`, calculée par `pipeline/indicators.py` pour tous les couples d'époques.

## Époques

| Id | Libellé | Source retenue |
|---|---|---|
| E1 | vers 1820–1866 | IGN SCAN État-major 10k (`GEOGRAPHICALGRIDSYSTEMS.ETATMAJOR10`) |
| E2 | vers 1895–1900 | APUR, Atlas du département de la Seine 1895 (service ArcGIS, bonus) |
| E3 | 1950–1965 | IGN `ORTHOIMAGERY.ORTHOPHOTOS.1950-1965` (corridor : prises de vue de 1949) |
| E4 | 1965–1980 | IGN `ORTHOIMAGERY.ORTHOPHOTOS.1965-1980` (corridor : mission 1965) |
| E5 | aujourd'hui | IGN `ORTHOIMAGERY.ORTHOPHOTOS` (corridor : vols d'août 2024) |

Le fichier `config/layers.json` (généré) fait foi pour les noms de couches et paramètres de service.

## Sources et licences

La liste complète (URL, licence, date de consultation) est dans `data/sources.json` et dans la fenêtre « Sources et méthode » de l'interface.

- **IGN – Géoplateforme** : SCAN État-major, BD ORTHO et BD ORTHO historique, BD TOPO, ADMIN EXPRESS, graphes de mosaïquage — Licence Ouverte Etalab 2.0.
- **APUR** : Atlas du département de la Seine 1895 (licence ODbL d'après le géocatalogue APUR, **à confirmer**), emprise bâtie Paris / Métropole du Grand Paris — ODbL.
- **OpenStreetMap** (contrôle de l'axe) — © contributeurs OpenStreetMap, ODbL.
- **geo.api.gouv.fr** (contours communaux) — Licence Ouverte Etalab 2.0.
- **Lieux clés** : base Mérimée et Inventaire général (ministère de la Culture, plateforme POP — Licence Ouverte Etalab 2.0), Ville de Paris, Ville de Pantin, avis de la MRAe d'Île-de-France, Séquano. Ces sources sont citées et reformulées, sans reproduction ; leurs licences propres ne sont pas vérifiées (voir `data/sources.json`). Positions : service de géocodage de la Géoplateforme (IGN).
- **BDNB (CSTB)** : prévue par le cahier des charges mais **non utilisée** (licence non vérifiable depuis l'environnement de travail ; l'emprise bâtie APUR couvre déjà tout le corridor).

## Statuts affichés

- `FAIT` : vient directement d'une source.
- `INTERPRÉTATION` : lecture humaine d'une image (annotation validée).
- `EXTRAPOLATION` : déduit ou calculé au-delà de la source (suggestions automatiques, lecture IA, agrégats).

## Limites

- Le PK est notre mesure le long de l'axe BD TOPO depuis l'extrémité ouest du bassin de la Villette ; ce n'est pas le PK officiel de navigation.
- Les cartes anciennes sont calées approximativement (≈ 80 m observés sur E1, ≈ 200 m sur E2, estimations visuelles ponctuelles).
- Les usages affichés sont une lecture IA non relue. Seul contrôle disponible : sur l'époque actuelle, la lecture IA et la suggestion BD TOPO/APUR ont la même classe dominante dans 60 % des 78 cellules (92 % en accord « souple »). La justesse réelle n'est pas mesurée ; elle est probablement plus faible sur les photos noir et blanc et les cartes anciennes.
- Les indicateurs (parts, fronts) héritent de cette incertitude : ordre de grandeur seulement.
- Les passages entre époques cumulent l'incertitude de deux lectures. Ils comptent la surface entière des cellules dont la classe *dominante* change, pas la surface réellement transformée. Passer d'une carte dessinée (E1, E2) à une photographie aérienne (E3 à E5) peut créer de faux changements.
- Les grands équipements (Cité des sciences, salles de spectacle, cimetières) n'ont pas de classe dédiée.
