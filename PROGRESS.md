# PROGRESS — Ourcq, strates

Journal de bord, tenu à jour au fil de l'eau. Dates au format AAAA-MM-JJ.

## État des phases

| Phase | État |
|---|---|
| 0 — Mise en place et découverte | terminée (pas de blocage : porte A non déclenchée) |
| 1 — Géométrie | terminée, tests verts |
| 2 — Carte | terminée |
| 3 — Annotation + préremplissage E5 | terminée ; porte B levée par l'utilisateur, qui a choisi de **ne pas annoter** et de s'appuyer sur la lecture IA (2026-12-13) |
| 4 — Indicateurs + diagramme | terminée, **sur la base de la lecture IA non validée** (EXTRAPOLATION) |
| 5 — Fiches, QA, build | terminée : pytest 43/43, build OK, Playwright sans erreur console |

## Phase 0 — découverte (2026-12-12)

### Réseau de l'environnement de travail
- Hôtes autorisés à la demande : `data.geopf.fr`, `overpass-api.de`, `geo.api.gouv.fr`, `opendata.apur.org`, `api.bdnb.io`, `carto2.apur.org`.
- **Overpass (overpass-api.de) est instable** depuis l'environnement : une requête a réussi, puis une vingtaine d'échecs (« connexion réinitialisée » au niveau du tunnel de sortie). geo.api.gouv.fr a été intermittent mais a répondu.
- `geocatalogue.apur.org` et `www.apur.org` ne sont pas joignables (ni depuis le conteneur, ni par l'outil de lecture web).

### Couches retenues (fait foi : `config/layers.json`, généré par `pipeline/discover.py`)
| Époque | Couche | Couverture du corridor | Dates (FAIT) |
|---|---|---|---|
| E1 | `GEOGRAPHICALGRIDSYSTEMS.ETATMAJOR10` (repli `ETATMAJOR40` aussi couvrant) | complète (3/3 points) | Titre GetCapabilities : « environs de Paris (1818 - 1824) » ; fiche CSW : levés initiaux 1818–1866, mises à jour partielles (voies ferrées notamment) jusqu'en 1889 |
| E2 | APUR `PLANS_HISTORIQUES/Atlas_departement_de_Seine_1895_Paris_et_environs` (ArcGIS, opération `export`) | partielle (voir plus bas) | « Atlas du département de la Seine, 1895 » (description du service) |
| E3 | `ORTHOIMAGERY.ORTHOPHOTOS.1950-1965` | complète | **Sur le corridor : prises de vue de 1949** (graphe de mosaïquage : vol du 1949-06-16 au 1949-07-27 ; graphes départementaux 75 et 93 : mission 1949) |
| E4 | `ORTHOIMAGERY.ORTHOPHOTOS.1965-1980` | complète | Sur le corridor : mission 1965 (graphes départementaux 75 et 93 ; année seule) |
| E5 | `ORTHOIMAGERY.ORTHOPHOTOS` (et `HR.ORTHOIMAGERY.ORTHOPHOTOS`) | complète | Sur le corridor : vols des 2024-08-12 et 2024-08-27 (graphe de mosaïquage BD ORTHO) |

- Licence des couches IGN : « Licence Ouverte / Open License (compatible ODC-BY, CC-BY 2.0) », lue dans chaque fiche CSW.
- Les jeux de tuiles ne s'appellent pas `PM` mais `PM_6_16`, `PM_0_18`, `PM_3_18`, `PM_0_19`… : on utilise ceux annoncés par le GetCapabilities.
- Vignettes de contrôle : `docs/apercus/` (+ `couverture.json`).

### Décisions et replis
1. **Axe du canal : BD TOPO au lieu d'OSM (repli).** L'extrait OSM obtenu (`waterway=canal` + `name="Canal de l'Ourcq"`) commence à la jonction avec le canal Saint-Denis : il manque le bassin de la Villette et ~640 m jusqu'au bassin (ces tronçons portent un autre nom ou aucun nom dans OSM). Overpass étant ensuite resté injoignable, l'axe complet est pris dans `BDTOPO_V3:troncon_hydrographique` (toponyme « Canal de l'Ourcq », bassin compris), et l'eau dans `BDTOPO_V3:surface_hydrographique`. L'extrait OSM est conservé dans `data/raw/` pour contrôle. `geometry.py` choisit automatiquement OSM si un extrait complet devient disponible.
2. **Communes** : geo.api.gouv.fr a répondu ; ADMIN EXPRESS (WFS IGN) est codé en repli.
3. **E2 conservée (bonus) avec réserves** :
   - accès ouvert (service ArcGIS public, sans jeton, CORS autorisé) ;
   - le service n'a pas de cache Web Mercator : on passe par `export` avec reprojection à la volée (`{bbox-epsg-3857}`), plus lent que des tuiles ;
   - **couverture partielle** : l'atlas « Paris et environs » ne couvre pas tout Paris ; le PK 0 tombe dans une marge blanche de feuille ;
   - **décalage de géoréférencement** mesuré à l'œil vers PK 7,3 km : ≈ 200–250 m entre le canal dessiné et l'axe actuel (identique en Lambert-93 et en Web Mercator, donc propre au calage de l'atlas). → annoter E2 en suivant le canal dessiné, pas la grille ; confiance plafonnée conseillée ;
   - licence : voir « Non vérifié ».
4. **E1** : un décalage d'environ 80 m entre le canal dessiné sur la minute d'état-major et l'axe actuel est visible au PK ~9 km (estimation visuelle).

## Phase 1 — géométrie (2026-12-12)
- Axe : 9 706 m, orienté ouest → est. PK 0 = sortie ouest de l'axe hors du polygone « Bassin de la Villette » (BD TOPO).
- **Fin** : l'axe quitte Bondy à PK 9 571 m, mais la rive nord reste bondynoise jusqu'à PK 9 706 m (le canal y sert de limite avec Les Pavillons-sous-Bois). Pour inclure toute la rive bondynoise, l'axe est prolongé jusqu'à 9 706 m.
- Communes traversées (calculées) : Paris, Pantin, Bobigny, Noisy-le-Sec, Bondy, **Les Pavillons-sous-Bois** (écart signalé : les 136 derniers mètres, voir ci-dessus). Bobigny est retraversée sur ~65 m entre Noisy-le-Sec et Bondy.
- **Romainville** n'est pas traversée mais apparaît comme commune majoritaire de cellules de la grille (bande de 300 m).
- Grille : 39 segments × 2 rives = 78 cellules. Partition par Voronoï sur l'axe densifié (pas de chevauchement), eau BD TOPO retirée.
- Tests `pytest` : 9 verts.

## Phase 2 — carte (2026-12-13)
- `pipeline/epochs.py` → `data/epoques.json` : chaque texte d'époque (dates, licence, avertissements) vient de `config/layers.json` et porte un statut + une source.
- Deux cartes MapLibre synchronisées, volet glissant (souris, tactile, flèches au clavier), sélecteurs d'époques, mode « une époque ».
- Couches : axe, frontières communales (+ points de passage), bande 500 m, grille masquable, hachures « pas de donnée », POI (vides jusqu'à la phase 5).
- E2 passe par l'opération `export` d'ArcGIS (`{bbox-epsg-3857}`) : plus lente que des tuiles en cache.
- Corrigé : la CSS MapLibre (`.maplibregl-map { position: relative }`) écrasait le positionnement des cartes.
- Captures Playwright 1440 px et 390 px : aucune erreur console.

## Phase 3 — annotation et préremplissage (2026-12-13)
- `pipeline/prefill.py` → `data/suggestions_e5.json` (78 cellules, `EXTRAPOLATION — suggestion automatique`, confiance plafonnée à « probable ») :
  - BD TOPO : bâtiments par usage, zones d'activité, végétation, terrains de sport, voies ferrées et routes majeures élargies, eau ;
  - APUR emprise bâtie (Paris + Métropole du Grand Paris) : année médiane du bâti, part construite avant 1914 / depuis 2000 ;
  - **OSM landuse : non utilisé** (Overpass injoignable lors du calcul ; le code le prend si disponible) ;
  - **BDNB : non utilisée** — licence non vérifiable depuis l'environnement (bdnb.io, data.gouv.fr injoignables ; l'API ne publie pas sa description). Repli : APUR, qui couvre déjà tout le corridor.
  - Répartition des classes suggérées : activité 32, résidentiel 23, parc 12, infrastructure 11 ; confiance : 38 probable, 40 incertain.
  - Limite constatée : les chantiers récents (ex. S014-N, Pantin) ressortent en « activité » ; la validation humaine est indispensable.
- Mode annotation (`?mode=annotation`, dev uniquement) : touches physiques 0–7 (compatibles AZERTY), `S` + chiffre pour la classe secondaire, Q/W/E pour la confiance avec passage automatique, Entrée pour accepter une suggestion E5, sauvegarde `POST /api/annotations` → `data/annotations.json` + localStorage + export/import JSON.
- Testé avec Playwright (saisie, sauvegarde fichier, acceptation de suggestion) ; fichier d'annotations remis à zéro après les tests.

## Phase 4 — préparation hors annotations (2026-12-13)

Sur décision de l'utilisateur (« avancer hors annotations »), le code de la phase 4 est écrit avant la porte B, sans produire de résultat chiffré.

- `pipeline/indicators.py` → `data/indicateurs.json` : parts de chaque classe (pondérées par la surface des cellules) sur le corridor, par rive et par commune ; couverture ; fronts industrie et agricole. Seules les annotations **validées** comptent. Statut `EXTRAPOLATION`. Avec les annotations actuelles (vides), chaque époque porte « pas encore de donnée ».
  - Front industriel = PK de fin le plus à l'est d'une cellule à dominante industrie (4). Front agricole = PK de fin le plus à l'est d'une cellule où l'agricole (2) est dominant **ou secondaire** (lecture de « subsiste »). Choix prudent, à revoir au besoin.
  - Une époque est marquée `partiel` tant qu'elle n'est pas entièrement annotée.
- Diagramme du canal déroulé (`web/src/diagram.ts`, D3) sous la carte : une bande par époque, séparée des autres par un vide, rive nord en haut et sud en bas ; PK en abscisse ; limites communales en tirets ; opacité selon la confiance ; hachures pour « incertain », « illisible » et « pas de donnée » ; cellules non annotées en gris clair. Un clic centre la carte sur la cellule et passe en vue simple sur l'époque cliquée. Le survol de la carte met la cellule en évidence dans le diagramme, et inversement. Sur mobile, le diagramme défile horizontalement.
- Panneau « Indicateurs » : barres empilées par époque et tableau (parts, couverture, fronts).
- **Palette des classes refaite** : l'ancienne (Okabe-Ito avec deux gris) échouait au validateur sur la luminosité, la chroma (gris) et les contrastes. La nouvelle passe la bande de luminosité, la chroma et la séparation daltonisme et vision normale entre classes voisines, sur fond clair. « Illisible » reste un gris neutre, toujours hachuré. Les couleurs à contraste inférieur à 3:1 sont doublées d'étiquettes (légende, infobulle, tableau).
- **Jeu FICTIF de test** : `tests/fixtures/annotations_fictives.json`, avec un motif arbitraire, fabriqué par `tests/fixtures/fabriquer_fictif.py`. Il n'est servi qu'en dev via `?fictif=1` (bandeau rouge « DONNÉES FICTIVES ») et n'est jamais copié dans `data/` ni dans la build. Le mode annotation refuse `?fictif=1` pour ne pas risquer d'écraser `data/annotations.json`.
- Correctif carte : un changement d'époque demandé pendant le chargement des tuiles pouvait être perdu, car `setEpoque` attendait un second événement `load` qui ne vient jamais. Il est corrigé.
- Tests : `tests/test_indicators.py` (6 tests : données vides, sommes à 1, couverture partielle, annotations non validées ignorées, fronts, segments sans donnée). pytest : 18/18. Captures Playwright (1440 et 390 px) sans erreur console.

## Phase 5 — préparation : lieux clés (2026-12-13)

- **Réseau** : la lecture des sources primaires était bloquée (pop.culture.gouv.fr, paris.fr, DRIEAT/MRAe, sequano.fr, pantin.fr, iledefrance.fr). Ces sept hôtes ont été ajoutés à l'environnement, avec l'approbation de l'utilisateur. iledefrance.fr répond « Access Denied » : source non utilisée.
- **Méthode** : documents téléchargés puis lus en texte intégral (pdftotext pour les PDF). Fiches rédigées dans `config/pois_sources.json` à partir des seuls passages lus ; `pipeline/pois.py` géocode les lieux (géocodeur de la Géoplateforme), contrôle les 80 mots et enregistre les sources.
- **8 lieux** : Rotonde (Mérimée PA00086761), bassin de la Villette (paris.fr), anciens marchés et abattoirs de la Villette (Mérimée PA00086767), Grands Moulins de Pantin (dossier d'Inventaire IA93000093), Magasins généraux et ZAC du Port (Ville de Pantin 2003 + Séquano 2022), ZAC Écocité (Séquano), ZAC du Quartier durable à Noisy-le-Sec (avis MRAe 2018 + Séquano), port de Bondy, Halle des Salins et ZAC des Rives de l'Ourcq (avis MRAe 2021).
- **Corrections apportées par la lecture des sources primaires**, par rapport aux résumés de moteur de recherche :
  - la Rotonde est datée 1782 et 1789 par Mérimée, et non 1784–1788 ;
  - la Grande Halle et les pavillons sont **inscrits**, et non classés, monuments historiques (arrêté du 2 mars 1979) ;
  - la notice PA00125672, proposée par un moteur, est une halle d'Angoulême.
- La Halle des Salins et le port de Bondy sont regroupés avec la ZAC des Rives de l'Ourcq (même source), et les Magasins généraux avec la ZAC du Port.
- Le parc de la Villette n'a pas de fiche propre : sa date d'ouverture n'est pas vérifiée dans une source primaire.
- « Époques concernées » d'un lieu = époques postérieures à la construction attestée (déduction, affichée en EXTRAPOLATION). Positions des ZAC = points indicatifs (EXTRAPOLATION).

## Pré-annotation par lecture IA (option A, 2026-12-13)

Choix de l'utilisateur : l'assistant IA pré-annote toutes les cellules, l'utilisateur valide ou corrige.

- **Méthode** : `pipeline/vignettes.py` produit, pour chaque époque, une vignette par segment de 250 m (cellule nord en rouge, sud en jaune), à partir des mêmes services que la carte (tuiles en cache dans `data/raw/tuiles/`, planches dans `data/raw/planches/`, non versionnées). L'assistant a lu chaque planche à l'œil et noté une ligne par cellule dans `data/raw/lecture_ia/{E}.txt` (classe, classe secondaire, confiance, note). `pipeline/lecture_ia.py` contrôle ces fichiers et produit `data/suggestions_ia.json`.
- **Statut** : « EXTRAPOLATION — lecture IA, faible confiance ». La confiance « sûr » est refusée (test). Ces lectures n'entrent **ni dans le diagramme ni dans les indicateurs** : elles s'affichent dans la fiche de cellule (« non validée par un humain ») et dans le mode annotation, où Entrée les accepte (origine `suggestion_ia_acceptee`). Elles deviennent alors des INTERPRÉTATIONS. En E5, Entrée accepte toujours la suggestion BD TOPO ; la lecture IA sert seulement de comparaison.
- **Volume** : 388 lectures (E1 78, E2 76 car le segment 0 est hors couverture, E3 78, E4 78, E5 78).
- **Contrôle indirect (E5, EXTRAPOLATION)** : sur les 78 cellules, la lecture IA de l'orthophoto actuelle et la suggestion BD TOPO/APUR ont la même classe dominante dans 60 % des cas. L'accord « souple » (dominante de l'une = dominante ou secondaire de l'autre) est de 92 %. Désaccord le plus fréquent : l'IA voit du résidentiel là où les vecteurs voient de l'activité (14 cellules). Ce n'est pas une mesure de justesse (aucune des deux n'est une vérité terrain).
- **Limites connues** :
  - E1 : décalage de calage d'environ 80 m, donc les cellules sud contiennent souvent le canal et la route dessinés.
  - E2 : décalage d'environ 200 à 250 m. La lecture suit le canal **dessiné**, pas la grille ; la rive sud du canal dessiné est peu visible dans les vignettes ; l'atlas ne dessine pas le bâti courant des îlots parisiens (les îlots y sont lus « résidentiel, incertain »).
  - E3/E4 : photos en noir et blanc. Distinguer un atelier d'un immeuble, ou une friche d'un jardin, est souvent impossible à cette échelle.
  - Les grands équipements (Cité des sciences, salles de spectacle) n'ont pas de classe dédiée : ils sont lus « parc » ou « activité », en incertain.
  - Lectures faites en une passe, sans relecture humaine.

## Porte B : décision de l'utilisateur (2026-12-13)

Après la pré-annotation, l'utilisateur a écrit : « je ne vais pas faire l'exercice et me reposer sur ton travail ». Conséquences :
- aucune cellule n'est validée par une personne : aucune donnée d'usage n'a le statut INTERPRÉTATION ;
- la carte, le diagramme et les indicateurs affichent la lecture IA, marquée « EXTRAPOLATION — lecture IA, faible confiance » (en-tête du diagramme, infobulles, fiches, panneau d'indicateurs, page Sources et méthode) ;
- une cellule validée plus tard en mode annotation remplace la lecture IA (contour foncé dans le diagramme) ; relancer alors `pipeline.indicators`.

## Phase 4 — indicateurs et diagramme (2026-12-13)

- `pipeline/indicators.py` : une cellule sans annotation validée prend la lecture IA. La provenance est comptée par groupe (`cellules_lecture_ia`) et par époque (`base`). L'option `--sans-lecture-ia` revient au calcul sur les seules validations. Test ajouté (fusion validée / IA).
- Résultats actuels, tous en **EXTRAPOLATION** (agrégats de lectures IA non validées, pondérés par la surface ; ordre de grandeur seulement) :

| Époque | 3 premières classes (part de surface) | Front industriel (PK) | Front agricole (PK) |
|---|---|---|---|
| E1 | agricole 94 %, résidentiel 5 %, parc 1 % | — | 9,71 km |
| E2 | agricole 57 %, résidentiel 21 %, infrastructure 10 % | 4,50 km | 9,71 km |
| E3 | résidentiel 42 %, industrie 21 %, infrastructure 15 % | 7,50 km | 9,71 km |
| E4 | résidentiel 42 %, industrie 34 %, infrastructure 13 % | 8,50 km | 8,00 km |
| E5 | résidentiel 55 %, parc 14 %, infrastructure 13 % | 8,75 km | — |

- Lecture prudente :
  - le front agricole à 9,71 km (fin de l'axe) pour E1 à E3 signifie seulement qu'une cellule de l'extrémité est lue agricole, dominante ou secondaire ;
  - la progression du front industriel vers l'est (4,5 → 7,5 → 8,5 → 8,75 km) et le recul de l'agricole de E3 à E5 sont cohérents avec les images, mais reposent sur peu de cellules ;
  - en E5, le front industriel est celui de bâtiments commerciaux ou d'activité lus près de Bondy.
- Diagramme : l'en-tête indique le nombre de cellules validées et non validées, avec leur statut ; la légende explique le contour des cellules validées. La carte colore la grille de la même façon ; le mode annotation, lui, ne colore que les validations.

## Phase 5 — contrôle qualité et build (2026-12-13)

- `pytest` : 43 tests réussis (9 avertissements de dépréciation shapely).
- `npm run build` : réussi, sans avertissement affiché. Paquet JS d'environ 1,15 Mo (324 Ko compressé), principalement MapLibre et D3.
- `tests/e2e/qa.cjs` (Playwright, sur la build) : captures de la carte, du volet de comparaison, du diagramme et d'une fiche de lieu, à 1440 px et à 390 px, dans `docs/captures/`. **Aucune erreur console.** Les tuiles annulées par MapLibre pendant un déplacement (`net::ERR_ABORTED`) sont comptées à part, car ce ne sont pas des erreurs.
- Correctif mobile : MapLibre rouvrait les crédits de la carte à chaque changement de source, et ils masquaient le bas de la carte. Ils sont désormais repliés tant que l'utilisateur n'appuie pas sur ⓘ. Ils restent affichés en permanence dans le bandeau du bas et dans la page Sources et méthode.
- Les captures peuvent montrer des zones grises : ce sont des tuiles encore en chargement dans l'environnement de test. Vérification faite : les tuiles concernées existent (HTTP 200) et s'affichent après une attente plus longue.
- Relecture des statuts : chaque usage affiché porte INTERPRÉTATION ou EXTRAPOLATION ; les dates, noms et chiffres des fiches et des époques portent FAIT, avec leur source dans `data/sources.json`.

## Résumé final

**Ce qui marche**
- Carte des cinq époques (1820–1866, 1895, 1949, 1965, aujourd'hui), avec un volet de comparaison synchronisé, la grille de 78 cellules, les limites communales et 8 lieux clés sourcés par des sources primaires.
- Diagramme du canal déroulé et indicateurs, sur ordinateur et sur mobile.
- Mode annotation (en développement) pour remplacer la lecture IA par des validations humaines.

**Ce qui n'est pas vérifié** : voir la rubrique « Non vérifié » ci-dessous. Le point principal est que la justesse des 388 lectures IA n'est pas mesurée.

**Pistes suivantes**
- Faire valider au moins un échantillon de cellules par une personne (par exemple 10 % par époque) pour mesurer la justesse de la lecture IA.
- Recaler les cartes anciennes (E1, E2) pour supprimer les décalages de 80 et 200–250 m.
- Géoréférencer d'autres plans anciens (Gallica, archives départementales), hors périmètre de la version actuelle.
- Ajouter une classe « grand équipement ».
- Mettre l'outil en ligne (seulement sur demande : la build statique `web/dist` est prête).

## Version autonome (2026-12-13)

Demande de l'utilisateur : une application autonome. Option retenue avec lui : **un seul fichier HTML**.
- Écartés : une page publiée sur claude.ai, dont la politique de sécurité bloque les images d'autres sites (donc les tuiles IGN) ; une application Mac, plus lourde et non signée ; la mise en ligne.
- `npm run build:autonome` produit `autonome/ourcq-strates.html` (environ 2 Mo) :
  - données publiées intégrées dans la page (`window.__OURCQ_DONNEES__`) ;
  - worker MapLibre intégré et servi par une URL blob, car un navigateur refuse un worker chargé depuis `file://` ;
  - JS et CSS intégrés (vite-plugin-singlefile).
- Vérifié :
  - les cinq services d'images renvoient un en-tête CORS compatible avec une page locale (origine `null`) : `*` pour l'IGN, `null` pour l'APUR ;
  - ouverture en `file://` dans Chromium, sur ordinateur et sur mobile : 388 cellules, 8 lieux, images E2 et E5 affichées, aucune erreur console.
- Non vérifié : Safari et Firefox (seul Chromium est disponible dans l'environnement de test).

## Passages entre époques (2026-12-13)

Demande de l'utilisateur : « ajoute une analyse dynamique de passage entre les époques, graphique et animé ».
- **Calcul** : `pipeline/indicators.py` (`_transitions`) produit, pour chaque couple d'époques (10 couples, dont 4 successifs), la surface des cellules qui passent de chaque classe dominante à chaque autre. Seules les cellules lues aux deux dates sont comparées. Le résultat est écrit dans `data/indicateurs.json` (`transitions`), avec le statut EXTRAPOLATION. Deux tests ont été ajoutés (45 tests passent).
- **Interface** : `web/src/passages.ts`, ouvert par le bouton « Passages ▶ ».
  - Graphique de flux D3.
  - Lecture animée par sauts : les rubans se dévoilent de gauche à droite, puis la colonne d'arrivée apparaît, avec une pause d'environ 3,6 s par passage. Pas d'animation si le système demande moins de mouvement.
  - Bande le long du canal liée au survol des rubans.
  - Tableau, précautions de lecture, lien vers le volet de la carte.
- **Respect de la règle « pas d'interpolation »** : aucun état intermédiaire n'est dessiné. Les dates réelles des deux sources sont affichées à chaque saut, avec la mention « comparaison directe, aucun état intermédiaire ».
- **Résultats** (EXTRAPOLATION, lecture IA non relue) :

  | Passage | Cellules comparées | Surface inchangée | Principaux changements |
  |---|---|---|---|
  | E1 → E2 | 76 | 58 % | agricole → résidentiel 17 % ; agricole → infrastructure 10 % |
  | E2 → E3 | 76 | 38 % | agricole → résidentiel 17 % ; agricole → infrastructure 12 % |
  | E3 → E4 | 78 | 74 % | résidentiel → industrie 6 % ; agricole → résidentiel 5 % |
  | E4 → E5 | 78 | 53 % | industrie → résidentiel 14 % ; friche → parc 5 % |
  | E1 → E5 (non successives) | 78 | 4 % | agricole → résidentiel 51 % ; agricole → parc 14 % |

- **Point d'attention** : certains flux viennent probablement d'écarts de lecture plutôt que du terrain. C'est le cas de « résidentiel → industrie » entre 1949 et 1965 : les photos noir et blanc ne permettent pas de distinguer de façon fiable un immeuble d'un bâtiment d'activité. À relire en mode annotation avant toute conclusion.
- **Vérifications** :
  - Playwright sur ordinateur (1440 px) et mobile (390 px) : graphique, lecture complète jusqu'à E4→E5, survol, choix libre E1→E5, renvoi vers la carte. Aucune erreur console.
  - Captures `docs/captures/passages_*.jpg`.
  - Version autonome régénérée et testée en `file://`.
- **Correctif** : la build ne contenait pas le module de transitions de d3, retiré à l'optimisation. L'animation passe donc par `requestAnimationFrame`.

## Non vérifié
- **Licence de l'Atlas 1895 (E2)** : le service indique seulement « Apur, IGN » ; la fiche du géocatalogue APUR mentionnerait l'ODbL (vu dans un résultat de moteur de recherche, page non lue directement car hôte injoignable). Affichée « à confirmer » dans l'interface.
- Les décalages E1 (~80 m) et E2 (~200–250 m) sont des estimations visuelles ponctuelles, pas des mesures systématiques.
- **Licence de la BDNB** (non utilisée pour cette raison).
- Le libellé du cahier des charges « E2 : vers 1895–1900 » : le service APUR date l'atlas de 1895 ; la fourchette 1895–1900 n'a été vue que dans un résumé de moteur de recherche. L'interface affiche « daté 1895 par le producteur ».
- **Magasins généraux** : la Ville de Pantin (2003) date les entrepôts de la CCI de 1928 (légende) ou 1929 (texte), et un résumé de moteur citant Google Arts & Culture donne 1931 (page non lue). Le rapprochement « entrepôts de la CCI = Magasins généraux » n'est écrit explicitement dans aucune source lue : il est affiché comme réserve (INTERPRÉTATION).
- **Nombre de logements des ZAC Écocité et Quartier durable** : le cartoguide Séquano 2022 donne « 1 380 logements » pour les deux, ce qui ressemble à une erreur de copie. Chiffre non repris.
- **Date d'ouverture du parc de la Villette** et **état d'avancement actuel des ZAC** (sources de 2018 à 2022) : non vérifiés.
- **Licences des sources des lieux clés** autres que POP (paris.fr, Pantin, MRAe, Séquano) : non vérifiées. Ces sources sont seulement citées et reformulées.
- **Justesse des lectures IA** (388 cellules) : non mesurée. Seul l'accord avec la BD TOPO en E5 est connu (60 % pour la classe dominante).
- **Version autonome dans Safari et Firefox** : non testée (seul Chromium est disponible ici).
- **Flux des passages entre époques** : non vérifiés cellule par cellule. Ils héritent de la justesse non mesurée des lectures IA, et une erreur à l'une des deux dates crée un faux changement.
