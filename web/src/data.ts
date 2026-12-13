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
  origine?: 'manuelle' | 'suggestion_acceptee';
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

export interface Frontiere { pk_m: number; de: string; vers: string; lon: number; lat: number; statut: Statut; note: string }

export interface Poi {
  id: string; nom: string; coords: [number, number]; epoques: string[]; texte: string; statut: Statut;
  sources: { url: string; titre: string; consulte_le: string }[];
}

export interface Donnees {
  epoques: Epoque[];
  sources: Record<string, Source>;
  canal: FeatureCollection<LineString>;
  grille: FeatureCollection<Polygon | MultiPolygon, CellProps>;
  communes: FeatureCollection<Polygon | MultiPolygon, { nom: string; code_insee: string; traversee: boolean }>;
  frontieres: Frontiere[];
  bande: FeatureCollection<Geometry, { nom: string; largeur_m: number }>;
  annotations: AnnotationsFile;
  suggestions: { genere_le?: string; methode?: string; sources?: string[]; cellules: Record<string, Suggestion> };
  pois: Poi[];
  longueur_m: number;
}

async function getJson<T>(path: string, fallback?: T): Promise<T> {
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
  const [ep, src, canal, grille, communes, fr, bande, ann, sugg, pois] = await Promise.all([
    getJson<{ epoques: Epoque[] }>(base + 'epoques.json'),
    getJson<{ sources: Record<string, Source> }>(base + 'sources.json'),
    getJson<FeatureCollection<LineString>>(base + 'canal.geojson'),
    getJson<FeatureCollection<Polygon | MultiPolygon, CellProps>>(base + 'grille.geojson'),
    getJson<Donnees['communes']>(base + 'communes.geojson'),
    getJson<{ frontieres: Frontiere[] }>(base + 'frontieres.json'),
    getJson<Donnees['bande']>(base + 'bande.geojson'),
    getJson<AnnotationsFile>(base + 'annotations.json', { version: 1, annotations: {} }),
    getJson<Donnees['suggestions']>(base + 'suggestions_e5.json', { cellules: {} }),
    getJson<{ pois: Poi[] }>(base + 'pois.json', { pois: [] }),
  ]);
  // On numérote les entités pour pouvoir utiliser feature-state.
  grille.features.forEach((f, i) => { f.id = i; });
  const longueur = (canal.features[0]?.properties as { longueur_m?: number } | null)?.longueur_m ?? 0;
  return {
    epoques: ep.epoques, sources: src.sources, canal, grille, communes, frontieres: fr.frontieres, bande,
    annotations: ann, suggestions: sugg, pois: pois.pois ?? [], longueur_m: longueur,
  };
}

/** Annotation affichable d'une cellule pour une époque (validée uniquement). */
export function annotationValidee(d: Donnees, ep: string, cell: string): Annotation | null {
  const a = d.annotations.annotations?.[ep]?.[cell];
  return a && a.valide && a.classe !== null && a.classe !== undefined ? a : null;
}

export function sansDonnee(ep: Epoque | undefined, segment: number): boolean {
  if (!ep || !ep.disponible) return true;
  return ep.couverture.segments_sans_donnee.includes(segment);
}

export const fmtKm = (m: number) => (m / 1000).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
