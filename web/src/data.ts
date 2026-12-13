// Types et chargement des données produites par le pipeline (dossier data/ du dépôt).
import type { FeatureCollection, Geometry, Polygon, MultiPolygon, LineString } from 'geojson';

export type Statut = 'FAIT' | 'INTERPRÉTATION' | 'EXTRAPOLATION';

export interface Avertissement { texte: string; statut: Statut; sources: string[] }

export interface Epoque {
  id: string;
  libelle: string;
  indispensable: boolean;
  disponible: boolean;
  raison?: string;
  couche: {
    id: string; type: 'wmts' | 'arcgis_export'; titre: string; tiles: string[]; tileSize: number;
    minzoom: number; maxzoom: number; format: string; attribution: string; licence: string | null;
    licence_url: string | null; licence_a_confirmer: boolean; source: string; url_source?: string;
  };
  dates: { texte: string; annees: string[]; statut: Statut; detail: string; sources: string[] };
  couverture: { etat: string; segments_sans_donnee: number[]; statut: Statut; methode: string };
  avertissements: Avertissement[];
  alternatives: string[];
}

export interface Source {
  titre: string; url: string; producteur: string; licence: string; usage: string; consulte_le: string; note?: string;
}

export interface CellProps {
  id: string; segment: number; pk_debut: number; pk_fin: number; rive: 'nord' | 'sud';
  commune: string; part_commune: number; surface_m2: number;
}

export type Confiance = 'sûr' | 'probable' | 'incertain';

export interface Annotation {
  classe: number | null;
  classe2?: number | null;
  confiance?: Confiance | null;
  note?: string;
  valide: boolean;            // true = validé par l'utilisateur → INTERPRÉTATION
  origine?: 'manuelle' | 'suggestion_acceptee' | 'suggestion_ia_acceptee';
  maj?: string;
}

export interface AnnotationsFile {
  version: number;
  maj?: string;
  annotations: Record<string, Record<string, Annotation>>; // époque → cellule → annotation
}

export interface Suggestion {
  classe: number; classe2: number | null; confiance: Confiance; parts: Record<string, number>;
  statut: string; indices?: Record<string, unknown>;
}

/** Lecture IA d'une cellule (EXTRAPOLATION — lecture IA, faible confiance). */
export interface LectureIA { classe: number; classe2: number | null; confiance: Confiance; note: string; statut: string }

export interface SuggestionsIA {
  genere_le?: string; statut?: string; methode?: string;
  epoques: Record<string, { n: number; manquantes: string[]; cellules: Record<string, LectureIA> }>;
  controle?: { E5_ia_vs_vecteurs?: { cellules_comparees: number; accord_classe_dominante: number | null; accord_souple: number | null; definition_souple: string } };
}

export interface Frontiere { pk_m: number; de: string; vers: string; lon: number; lat: number; statut: Statut; note: string }

export interface Poi {
  id: string; nom: string; coords: [number, number]; epoques: string[]; texte: string; statut: Statut;
  sources: { url: string; titre: string; consulte_le: string }[];
  coords_statut?: Statut; coords_note?: string; reserves?: string[];
}

export interface GroupeIndicateur {
  cellules_annotables: number; cellules_annotees: number; cellules_lecture_ia?: number; couverture: number; surface_annotee_m2: number;
  parts: Record<string, number> | null;
}
export interface Front { pk_m: number; cellule: string; commune: string; rive: string }
export interface IndicateursEpoque {
  id: string; libelle: string; disponible: boolean; segments_sans_donnee: number[];
  corridor: GroupeIndicateur; par_rive: Record<string, GroupeIndicateur>; par_commune: Record<string, GroupeIndicateur>;
  fronts: { industrie: Front | null; agricole: Front | null }; partiel: boolean; statut: Statut; etat?: string; base?: string;
}
/** Un flux d'un passage : cellules dont la classe dominante passe de `de` à `a`. */
export interface Flux { de: number; a: number; surface_m2: number; cellules: string[]; part: number }
/** Comparaison directe de deux instantanés (aucun état intermédiaire). Statut : EXTRAPOLATION. */
export interface Transition {
  de: string; a: string; consecutives: boolean; cellules_comparees: number; cellules_avec_lecture_ia: number;
  surface_comparee_m2: number; part_inchangee: number | null; flux: Flux[]; statut: Statut;
}
export interface Indicateurs { genere_le?: string; statut?: Statut; methode?: string; epoques: IndicateursEpoque[]; transitions?: Transition[] }

export interface Donnees {
  epoques: Epoque[];
  sources: Record<string, Source>;
  canal: FeatureCollection<LineString>;
  grille: FeatureCollection<Polygon | MultiPolygon, CellProps>;
  communes: FeatureCollection<Polygon | MultiPolygon, { nom: string; code_insee: string; traversee: boolean }>;
  frontieres: Frontiere[];
  bande: FeatureCollection<Geometry, { nom: string; largeur_m: number }>;
  annotations: AnnotationsFile;
  suggestionsIA: SuggestionsIA;
  suggestions: { genere_le?: string; methode?: string; sources?: string[]; cellules: Record<string, Suggestion> };
  pois: Poi[];
  indicateurs: Indicateurs;
  longueur_m: number;
  /** Jeu d'annotations FICTIF chargé pour les tests (serveur de dev, ?fictif=1). Jamais en production. */
  fictif: boolean;
}

/** Données intégrées à la page par la build « fichier unique » (clé = chemin relatif, ex. ./data/pois.json). */
const INTEGREES = (globalThis as { __OURCQ_DONNEES__?: Record<string, unknown> }).__OURCQ_DONNEES__;

async function getJson<T>(path: string, fallback?: T): Promise<T> {
  if (INTEGREES) {
    if (path in INTEGREES) return INTEGREES[path] as T;
    if (fallback !== undefined) return fallback;
    throw new Error(`Donnée absente de la version autonome : ${path}`);
  }
  try {
    const r = await fetch(path, { cache: 'no-store' });
    if (!r.ok) throw new Error(`${r.status}`);
    return (await r.json()) as T;
  } catch (e) {
    if (fallback !== undefined) return fallback;
    throw new Error(`Chargement impossible : ${path} (${e})`);
  }
}

export async function chargerDonnees(): Promise<Donnees> {
  const base = './data/';
  const fictif = import.meta.env.DEV && new URLSearchParams(location.search).get('fictif') === '1';
  const [ep, src, canal, grille, communes, fr, bande, ann, sugg, pois, ind, ia] = await Promise.all([
    getJson<{ epoques: Epoque[] }>(base + 'epoques.json'),
    getJson<{ sources: Record<string, Source> }>(base + 'sources.json'),
    getJson<FeatureCollection<LineString>>(base + 'canal.geojson'),
    getJson<FeatureCollection<Polygon | MultiPolygon, CellProps>>(base + 'grille.geojson'),
    getJson<Donnees['communes']>(base + 'communes.geojson'),
    getJson<{ frontieres: Frontiere[] }>(base + 'frontieres.json'),
    getJson<Donnees['bande']>(base + 'bande.geojson'),
    getJson<AnnotationsFile>(fictif ? './fixtures/annotations_fictives.json' : base + 'annotations.json', { version: 1, annotations: {} }),
    getJson<Donnees['suggestions']>(base + 'suggestions_e5.json', { cellules: {} }),
    getJson<{ pois: Poi[] }>(base + 'pois.json', { pois: [] }),
    getJson<Indicateurs>(fictif ? './fixtures/indicateurs_fictifs.json' : base + 'indicateurs.json', { epoques: [] }),
    getJson<SuggestionsIA>(base + 'suggestions_ia.json', { epoques: {} }),
  ]);
  // On numérote les entités pour pouvoir utiliser feature-state.
  grille.features.forEach((f, i) => { f.id = i; });
  const longueur = (canal.features[0]?.properties as { longueur_m?: number } | null)?.longueur_m ?? 0;
  return {
    epoques: ep.epoques, sources: src.sources, canal, grille, communes, frontieres: fr.frontieres, bande,
    annotations: ann, suggestions: sugg, suggestionsIA: ia, pois: pois.pois ?? [], indicateurs: ind, longueur_m: longueur, fictif,
  };
}

/** Annotation affichable d'une cellule pour une époque (validée uniquement). */
export function annotationValidee(d: Donnees, ep: string, cell: string): Annotation | null {
  const a = d.annotations.annotations?.[ep]?.[cell];
  return a && a.valide && a.classe !== null && a.classe !== undefined ? a : null;
}

/** Ce que l'exploration affiche pour une cellule : l'annotation validée (INTERPRÉTATION) si elle existe,
 *  sinon la lecture IA (EXTRAPOLATION — lecture IA, faible confiance). */
export interface LectureAffichee {
  classe: number; classe2: number | null; confiance: Confiance | null; note?: string;
  statut: 'INTERPRÉTATION' | 'EXTRAPOLATION'; ia: boolean;
}

export function lectureAffichee(d: Donnees, ep: string, cell: string): LectureAffichee | null {
  const a = annotationValidee(d, ep, cell);
  if (a) return { classe: a.classe as number, classe2: a.classe2 ?? null, confiance: a.confiance ?? null, note: a.note, statut: 'INTERPRÉTATION', ia: false };
  const l = lectureIA(d, ep, cell);
  if (l) return { classe: l.classe, classe2: l.classe2, confiance: l.confiance, note: l.note, statut: 'EXTRAPOLATION', ia: true };
  return null;
}

export const LIBELLE_IA = 'lecture IA, faible confiance';

/** Lecture IA d'une cellule pour une époque (jamais présentée comme une donnée validée). */
export function lectureIA(d: Donnees, ep: string, cell: string): LectureIA | undefined {
  return d.suggestionsIA.epoques?.[ep]?.cellules?.[cell];
}

export function sansDonnee(ep: Epoque | undefined, segment: number): boolean {
  if (!ep || !ep.disponible) return true;
  return ep.couverture.segments_sans_donnee.includes(segment);
}

export const fmtKm = (m: number) => (m / 1000).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
