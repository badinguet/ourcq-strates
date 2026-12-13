// Carte MapLibre d'une époque : fond raster + couches superposées (axe, communes, grille, POI).
import { Map as MlMap, AttributionControl, type StyleSpecification, type LngLatBoundsLike, setWorkerUrl } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import 'maplibre-gl/dist/maplibre-gl.css';
import { annotationValidee, lectureAffichee, sansDonnee, type Donnees, type Epoque } from './data';
import { CONFIANCES, expressionCouleur } from './classes';

setWorkerUrl(workerUrl);

export function emprise(d: Donnees): LngLatBoundsLike {
  let [x0, y0, x1, y1] = [180, 90, -180, -90];
  for (const [x, y] of d.canal.features[0].geometry.coordinates) {
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  }
  return [[x0, y0], [x1, y1]];
}

function styleVide(): StyleSpecification {
  return {
    version: 8,
    sources: {},
    layers: [{ id: 'fond-uni', type: 'background', paint: { 'background-color': '#e9e6df' } }],
  };
}

/** Motif de hachures (pour « pas de donnée » et « incertain »). */
function motifHachure(couleur: [number, number, number, number], pas = 8, epaisseur = 2) {
  const size = 16;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const on = ((x + y) % pas) < epaisseur;
      const i = (y * size + x) * 4;
      if (on) { data[i] = couleur[0]; data[i + 1] = couleur[1]; data[i + 2] = couleur[2]; data[i + 3] = couleur[3]; }
    }
  }
  return { width: size, height: size, data };
}

export interface CarteEpoque {
  map: MlMap;
  epoque?: Epoque;
  setEpoque(ep: Epoque): void;
  rafraichirGrille(): void;
  setGrilleVisible(v: boolean): void;
  surbrillance(id: number | null): void;
}

export function creerCarte(conteneur: HTMLElement, d: Donnees, opts: { attribution?: 'bottom-left' | 'bottom-right' | false; avecLectureIA?: boolean } = {}): CarteEpoque {
  const map = new MlMap({
    container: conteneur,
    style: styleVide(),
    bounds: emprise(d),
    fitBoundsOptions: { padding: 40 },
    attributionControl: false,
    maxZoom: 19,
    minZoom: 10,
    dragRotate: false,
    pitchWithRotate: false,
  });
  map.touchZoomRotate.disableRotation();
  const attrib = new AttributionControl({ compact: true });
  if (opts.attribution !== false) map.addControl(attrib, opts.attribution ?? 'bottom-right');

  // Sur petit écran, MapLibre rouvre les crédits à chaque changement de source : le CSS les garde
  // repliés tant que l'utilisateur n'a pas lui-même appuyé sur ⓘ (attribut data-ouvert).
  // Les crédits restent toujours lisibles dans le bandeau du bas et la page « Sources et méthode ».
  conteneur.addEventListener('click', (e) => {
    const bouton = (e.target as HTMLElement).closest('.maplibregl-ctrl-attrib-button');
    if (!bouton) return;
    const bloc = bouton.closest<HTMLElement>('.maplibregl-ctrl-attrib');
    if (!bloc) return;
    const ouvrir = !bloc.hasAttribute('data-ouvert');
    setTimeout(() => { // après la bascule de MapLibre, on impose l'état voulu par l'utilisateur
      bloc.toggleAttribute('data-ouvert', ouvrir);
      bloc.classList.toggle('maplibregl-compact-show', ouvrir);
      bloc.toggleAttribute('open', ouvrir);
    }, 0);
  });
  let hover: number | null = null;
  let grilleVisible = true;
  let chargee = false; // l'événement « load » ne se produit qu'une fois : on le mémorise
  const carte: CarteEpoque = {
    map,
    setEpoque(ep: Epoque) {
      carte.epoque = ep;
      const apply = () => {
        if (map.getLayer('fond')) map.removeLayer('fond');
        if (map.getSource('fond')) map.removeSource('fond');
        if (!ep.disponible) return;
        const lic = ep.couche.licence ? ` — ${ep.couche.licence_a_confirmer ? 'licence à confirmer : ' : ''}${ep.couche.licence.split('(')[0].trim()}` : '';
        map.addSource('fond', {
          type: 'raster',
          tiles: ep.couche.tiles,
          tileSize: ep.couche.tileSize,
          minzoom: ep.couche.minzoom,
          maxzoom: ep.couche.maxzoom,
          attribution: `${ep.couche.attribution} (${ep.couche.titre})${lic}`,
        });
        map.addLayer({ id: 'fond', type: 'raster', source: 'fond', paint: { 'raster-fade-duration': 0 } }, 'bande');
        carte.rafraichirGrille();
          };
      if (!chargee) return; // appliqué à la fin du « load » (voir plus bas)
      try { apply(); } catch { map.once('idle', () => { if (carte.epoque === ep) apply(); }); }
    },
    rafraichirGrille() {
      const ep = carte.epoque;
      if (!ep || !map.getSource('grille')) return;
      for (const f of d.grille.features) {
        const p = f.properties;
        const a = opts.avecLectureIA ? lectureAffichee(d, ep.id, p.id) : annotationValidee(d, ep.id, p.id);
        const op = a ? (CONFIANCES.find((c) => c.valeur === a.confiance)?.opacite ?? 0.6) : 0;
        map.setFeatureState({ source: 'grille', id: f.id as number }, {
          classe: a ? a.classe : -1,
          opacite: op,
          incertain: a?.confiance === 'incertain',
          sansdonnee: sansDonnee(ep, p.segment),
        });
      }
    },
    setGrilleVisible(v: boolean) {
      grilleVisible = v;
      for (const id of ['grille-fill', 'grille-incertain', 'grille-nodata', 'grille-ligne']) {
        if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', v ? 'visible' : 'none');
      }
    },
    surbrillance(id: number | null) {
      if (!map.getSource('grille')) { hover = null; return; }
      if (hover !== null) map.setFeatureState({ source: 'grille', id: hover }, { hover: false });
      hover = id;
      if (id !== null) map.setFeatureState({ source: 'grille', id }, { hover: true });
    },
  };

  map.on('load', () => {
    // attribution repliée par défaut (sinon elle masque le bas de la carte sur mobile)
    const at = conteneur.querySelector('.maplibregl-ctrl-attrib');
    if (at) { at.removeAttribute('open'); at.classList.remove('maplibregl-compact-show'); }
    map.addImage('hachure-nodata', motifHachure([60, 60, 60, 200], 8, 2));
    map.addImage('hachure-incertain', motifHachure([255, 255, 255, 230], 6, 1));
    map.addSource('bande', { type: 'geojson', data: d.bande });
    map.addSource('communes', { type: 'geojson', data: d.communes });
    map.addSource('grille', { type: 'geojson', data: d.grille });
    map.addSource('canal', { type: 'geojson', data: d.canal });
    map.addSource('frontieres', {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: d.frontieres.map((f) => ({ type: 'Feature', properties: f, geometry: { type: 'Point', coordinates: [f.lon, f.lat] } })) },
    });
    map.addSource('pois', {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: d.pois.map((p) => ({ type: 'Feature', properties: { id: p.id, nom: p.nom }, geometry: { type: 'Point', coordinates: p.coords } })) },
    });
    map.addLayer({ id: 'bande', type: 'line', source: 'bande', filter: ['==', ['get', 'nom'], 'bande_carte'],
      paint: { 'line-color': '#ffffff', 'line-opacity': 0.7, 'line-width': 1, 'line-dasharray': [3, 3] } });
    map.addLayer({ id: 'grille-fill', type: 'fill', source: 'grille',
      paint: { 'fill-color': expressionCouleur() as never, 'fill-opacity': ['coalesce', ['feature-state', 'opacite'], 0] as never } });
    map.addLayer({ id: 'grille-incertain', type: 'fill', source: 'grille',
      paint: { 'fill-pattern': 'hachure-incertain', 'fill-opacity': ['case', ['boolean', ['feature-state', 'incertain'], false], 0.9, 0] as never } });
    map.addLayer({ id: 'grille-nodata', type: 'fill', source: 'grille',
      paint: { 'fill-pattern': 'hachure-nodata', 'fill-opacity': ['case', ['boolean', ['feature-state', 'sansdonnee'], false], 0.8, 0] as never } });
    map.addLayer({ id: 'grille-ligne', type: 'line', source: 'grille',
      paint: {
        'line-color': ['case', ['boolean', ['feature-state', 'hover'], false], '#ff2d55', '#ffffff'] as never,
        'line-width': ['case', ['boolean', ['feature-state', 'hover'], false], 3, 0.8] as never,
        'line-opacity': ['case', ['boolean', ['feature-state', 'hover'], false], 1, 0.75] as never,
      } });
    map.addLayer({ id: 'communes-casing', type: 'line', source: 'communes',
      paint: { 'line-color': '#1b1b1b', 'line-width': 3.5, 'line-opacity': 0.55 } });
    map.addLayer({ id: 'communes-ligne', type: 'line', source: 'communes',
      paint: { 'line-color': '#ffd400', 'line-width': 1.6, 'line-dasharray': [4, 2] } });
    map.addLayer({ id: 'canal', type: 'line', source: 'canal',
      paint: { 'line-color': '#00e5ff', 'line-width': 2, 'line-opacity': 0.9 } });
    map.addLayer({ id: 'frontieres', type: 'circle', source: 'frontieres',
      paint: { 'circle-radius': 5, 'circle-color': '#ffd400', 'circle-stroke-color': '#1b1b1b', 'circle-stroke-width': 1.5 } });
    map.addLayer({ id: 'pois', type: 'circle', source: 'pois',
      paint: { 'circle-radius': 7, 'circle-color': '#ff2d55', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 } });
    chargee = true;
    carte.setGrilleVisible(grilleVisible);
    if (carte.epoque) carte.setEpoque(carte.epoque);
  });
  return carte;
}

/** Synchronise la caméra de plusieurs cartes. */
export function synchroniser(cartes: MlMap[]) {
  let enCours = false;
  for (const m of cartes) {
    m.on('move', () => {
      if (enCours) return;
      enCours = true;
      for (const o of cartes) if (o !== m) o.jumpTo({ center: m.getCenter(), zoom: m.getZoom(), bearing: m.getBearing(), pitch: m.getPitch() });
      enCours = false;
    });
  }
}
