# Ourcq, strates — CLAUDE.md

Outil web autonome pour voir comment l'urbanisme a changé le long du canal de l'Ourcq, de la Rotonde de la Villette (Paris 19e) jusqu'à la sortie du canal de Bondy, entre les années 1820 et aujourd'hui.

Ce fichier est le cahier des charges complet. Enchaîne toutes les phases dans l'ordre sans demander de validation. Ne t'arrête qu'aux deux portes décrites plus bas.

---

## 1. Règles de vérité (non négociables)

1. **Aucun fait inventé.** Toute date, tout nom ou tout chiffre affiché dans l'interface doit avoir une source (URL et date de consultation) dans `data/sources.json`. Si tu ne peux pas vérifier une information, n'affiche rien et note-la dans `PROGRESS.md`, rubrique « Non vérifié ».
2. **Trois statuts affichés dans l'interface** :
   - `FAIT` : vient directement d'une source (carte, base de données, document officiel) ;
   - `INTERPRÉTATION` : lecture humaine d'une image (les annotations de l'utilisateur) ;
   - `EXTRAPOLATION` : déduit ou calculé au-delà de ce que montre la source (suggestions automatiques, indicateurs agrégés).
3. **Pas d'interpolation entre époques.** Les époques sont des instantanés distincts. Le diagramme et la carte ne doivent jamais faire croire à une continuité entre deux époques. Une époque manquante s'affiche en hachuré, avec la mention « pas de donnée ».
4. **Les dates incertaines s'affichent en fourchette** (ex. « levés 1818–1866, mises à jour jusqu'en 1889 »). Signale que les voies ferrées de la carte d'état-major ont pu être ajoutées après les levés initiaux.
5. **Aucun nom de couche ni paramètre de service écrit en dur sans l'avoir vérifié** dans le GetCapabilities. Le script de découverte génère `config/layers.json`, et c'est ce fichier qui fait foi.
6. **Licences** : vérifie la licence de chaque source et affiche toutes les attributions (IGN, OpenStreetMap, APUR, CSTB/BDNB…) dans l'interface et dans le README.
7. Si une source est inaccessible, ne la remplace pas en silence par une autre. Écris dans `PROGRESS.md` ce qui manque et la solution de repli choisie.

---

## 2. Périmètre

### Géographique
- **Axe** : tracé du canal de l'Ourcq et du bassin de la Villette, récupéré dans OpenStreetMap (Overpass : `waterway=canal` nommé « Canal de l'Ourcq », plus le plan d'eau du bassin de la Villette).
- **PK 0** : extrémité ouest du bassin de la Villette, côté Rotonde / place de Stalingrad. Le PK est **notre propre mesure** le long de l'axe, pas le PK officiel de navigation, et l'interface doit le dire.
- **Fin** : le dernier point de l'axe situé dans la commune de Bondy (contours communaux pris dans geo.api.gouv.fr ou IGN ADMIN EXPRESS). Toute la rive bondynoise doit être incluse.
- **Communes traversées** : calcule-les (attendues : Paris, Pantin, Bobigny, Noisy-le-Sec, Bondy). Ne les écris pas en dur, et signale tout écart par rapport à cette liste.
- **Bande d'étude** : 500 m de part et d'autre de l'axe pour la carte, 300 m pour la grille d'annotation (paramètres réglables dans `config/params.json`).

### Temporel (époques)

| Id | Libellé affiché | Source | Statut d'accès |
|---|---|---|---|
| E1 | vers 1820–1866 | SCAN État-Major 10k de l'IGN (minutes au 1:10 000, couverture partielle de l'Île-de-France). Repli : État-major 40k | Vérifier que le corridor est couvert |
| E2 | vers 1895–1900 | Atlas du département de la Seine (APUR, 37 feuilles) | **Optionnelle** : accès et licence à confirmer. Abandonner si l'accès n'est pas ouvert |
| E3 | 1950–1965 | Orthophotos IGN `ORTHOIMAGERY.ORTHOPHOTOS.1950-1965` (Géoplateforme) | Vérifié en WMTS |
| E4 | 1965–1980 | Orthophotos historiques IGN 1965–1980 | Optionnelle : présente au catalogue WMS-R, vérifier en WMTS et la couverture du corridor |
| E5 | aujourd'hui | Orthophoto IGN actuelle + bâti BD TOPO + OSM ; à Paris, emprise bâtie APUR (période de construction, ODbL) ; hors Paris, BDNB (année de construction) | À vérifier |

Les époques E1, E3 et E5 sont **indispensables**. E2 et E4 sont un bonus.

---

## 3. Stack

- **Pipeline** : Python 3.12, `uv`, `geopandas`, `shapely` 2, `pyproj`, `requests`. Travaille en Lambert-93 (EPSG:2154) et exporte en WGS84 (EPSG:4326) pour le web.
- **Front** : Vite + TypeScript, MapLibre GL JS, D3 pour le diagramme. Pas de framework lourd.
- **Rasters** : servis directement depuis le WMTS de la Géoplateforme (`https://data.geopf.fr/wmts`, matrice `PM`), sans stocker les tuiles. Lis le format, le style et le zoom max dans le GetCapabilities.
- **Tests** : `pytest` pour le pipeline, Playwright pour les captures d'écran et les erreurs console.
- **Git** : un commit à la fin de chaque phase, avec un message en français.

### Arborescence cible
```
pipeline/            # scripts Python (découverte, géométrie, préremplissage, indicateurs)
config/              # params.json, layers.json (généré)
data/                # canal.geojson, grille.geojson, annotations.json, indicateurs.json, pois.json, sources.json
web/                 # application Vite
docs/apercus/        # vignettes de contrôle par époque
tests/
PROGRESS.md          # journal de bord, à tenir à jour en continu
README.md
```

---

## 4. Phases

### Phase 0 — Mise en place et découverte des données
- Initialise le dépôt, `uv`, Vite, Playwright et le squelette de `PROGRESS.md`.
- `pipeline/discover.py` : interroge le GetCapabilities WMTS de la Géoplateforme, repère les couches candidates de chaque époque (recherche par mots-clés : `ETATMAJOR`, `ORTHOPHOTOS.1950-1965`, `1965-1980`, `ORTHOPHOTOS`…), puis écrit `config/layers.json` (nom, format, style, zoom min/max, attribution, licence).
- **Contrôle de couverture** : pour chaque époque, télécharge 3 tuiles (PK 0, milieu, fin) et enregistre-les dans `docs/apercus/`. Une tuile vide ou blanche signifie que le corridor n'est pas couvert.
- E2 (Atlas 1900 de l'APUR) : cherche un service ou un téléchargement ouvert et sa licence. S'il n'y a rien d'exploitable, abandonne E2 et note-le dans le journal.

**Porte A (seulement en cas de blocage)** : si E1, E3 ou E5 est introuvable ou ne couvre pas le corridor, arrête-toi et explique ce qui manque, avec des solutions de repli. Sinon, continue.

### Phase 1 — Géométrie
- `pipeline/geometry.py` : axe du canal fusionné en une seule ligne orientée ouest → est, PK calculé, communes traversées, frontières communales placées en PK.
- Grille d'annotation : segments de 250 m le long de l'axe × 2 rives (nord / sud, déterminées par le côté par rapport au sens de l'axe) × profondeur de 0 à 300 m. Retire la surface en eau (le polygone OSM du bassin et du canal).
- Chaque cellule porte : `id`, `pk_debut`, `pk_fin`, `rive`, `commune` (majoritaire).
- Tests : PK strictement croissant, aucune cellule qui en chevauche une autre, toutes les cellules dans les communes, nombre de cellules cohérent avec la longueur de l'axe.

### Phase 2 — Carte
- Carte MapLibre centrée sur le corridor, avec un sélecteur d'époques.
- **Comparaison par volet glissant** (swipe) entre deux époques au choix, sur deux cartes synchronisées.
- Couches superposées : axe du canal, frontières communales, grille (masquable), points d'intérêt.
- Encart « Source de cette époque » : nom, fourchette de dates, licence, statut `FAIT`.
- Mise en page adaptée au mobile (largeur 390 px) : la carte occupe tout l'écran, les panneaux sont repliables.

### Phase 3 — Mode annotation et préremplissage
- **Classes d'usage** (avec raccourcis clavier) :
  1 eau / port · 2 agricole, maraîcher ou terrain ouvert · 3 bâti résidentiel · 4 industrie, entrepôts, activité · 5 infrastructure (rail, route, autoroute) · 6 parc, espace vert, promenade · 7 friche ou chantier · 0 illisible.
- Pour chaque cellule et chaque époque : classe dominante, classe secondaire (facultative), confiance (`sûr` / `probable` / `incertain`), note libre.
- **Préremplissage de E5** à partir des vecteurs actuels (BD TOPO, OSM landuse, APUR, BDNB), marqué `EXTRAPOLATION — suggestion automatique` tant que l'utilisateur ne l'a pas validé.
- Pas de suggestion automatique pour E1 et E3 par défaut (la fiabilité serait trop faible). Si tu ajoutes une heuristique, elle doit rester clairement marquée « suggestion, faible confiance ».
- Interface d'annotation (`?mode=annotation`, en développement uniquement) : image de l'époque en grand, cellule courante surlignée, touches 0–7 pour la classe, Q/W/E pour la confiance, passage automatique à la cellule suivante, barre de progression par époque.
- Sauvegarde : un middleware du serveur de dev Vite (`POST /api/annotations`) écrit dans `data/annotations.json`, avec une copie dans le localStorage et des boutons « Exporter / Importer JSON » en secours.
- Les annotations validées s'affichent avec le statut `INTERPRÉTATION`.

**Porte B (obligatoire)** : arrête-toi ici. Indique à l'utilisateur :
- la commande pour lancer l'outil en mode annotation ;
- le nombre de cellules à annoter par époque et une estimation du temps ;
- les raccourcis clavier.
Attends son message « annotations faites » avant de continuer.

### Phase 4 — Indicateurs et diagramme espace-temps
- `pipeline/indicators.py` → `data/indicateurs.json` :
  - pour chaque époque, la part de chaque classe sur tout le corridor, par commune et par rive ;
  - un « front » par époque : le PK le plus à l'est où figure de l'industrie, et le PK le plus à l'est où l'agricole subsiste ;
  - tous ces indicateurs portent le statut `EXTRAPOLATION` (agrégats d'interprétations).
- **Diagramme du canal déroulé** (D3) :
  - abscisse : PK en km depuis la Rotonde, frontières communales marquées ;
  - ordonnée : une bande distincte par époque (aucun dégradé entre les bandes), chaque bande divisée en deux demi-bandes, rive nord et rive sud ;
  - couleur : classe d'usage, avec une palette lisible par les daltoniens et une légende ;
  - opacité selon la confiance, hachures pour « incertain » et pour « pas de donnée » ;
  - un clic sur une cellule centre la carte sur cette cellule, à cette époque ; inversement, survoler la carte met la cellule en évidence dans le diagramme.
- Petit panneau d'indicateurs : barres empilées de la part des classes par époque.
- Sur mobile, le diagramme passe sous la carte et défile horizontalement.

### Phase 5 — Fiches récit, contrôle qualité, build
- `data/pois.json` : 6 à 12 lieux clés. Champs : `id`, `nom`, `coords`, `epoques`, `texte` (80 mots maximum), `statut`, `sources` (URL, titre, date de consultation).
- Candidats **à vérifier par recherche** (ne garde que ce qui est sourcé, de préférence par une source primaire : Ville de Paris, archives, Inventaire général du patrimoine, avis de la MRAe, aménageurs) : Rotonde de la Villette, bassin de la Villette, parc de la Villette (anciens abattoirs), Magasins généraux de Pantin, Grands Moulins de Pantin, port de Bondy, Halle des Salins (Bondy), ZAC de la Plaine de l'Ourcq (ZAC du Port à Pantin, Écocité à Bobigny, Quartier durable à Noisy-le-Sec, Rives de l'Ourcq à Bondy).
- Page « Sources et méthode » : la liste des sources et licences, la définition du PK, la méthode d'annotation, les trois statuts, et les limites de l'outil.
- Contrôle qualité :
  - `pytest` passe ;
  - `npm run build` passe sans avertissement bloquant ;
  - Playwright : captures d'écran sur ordinateur (1440 px) et sur mobile (390 px) de la carte, du volet de comparaison, du diagramme et d'une fiche, sans aucune erreur dans la console ;
  - relecture : chaque texte affiché a une source ou un statut.
- README : installation, commandes, sources, licences, limites.
- Termine par un résumé dans `PROGRESS.md` : ce qui marche, ce qui est non vérifié, les pistes suivantes.

---

## 5. Hors périmètre
- La 3D et le diorama en pixel art (projet séparé).
- La vectorisation automatique du bâti historique.
- La mise en ligne. Elle se fera seulement sur demande (une build statique déployable suffit).
- Le géoréférencement manuel de plans anciens supplémentaires (Gallica, archives départementales) : c'est une extension possible, à lister dans les pistes suivantes.

## 6. Conduite du travail
- Tiens `PROGRESS.md` à jour au fil de l'eau (phase en cours, décisions, problèmes, non vérifié).
- En cas de doute sur une donnée, choisis l'option la plus prudente et note-la. Ne bloque pas pour autant, sauf aux portes A et B.
- Code et commentaires en français, noms de variables en anglais acceptés.
