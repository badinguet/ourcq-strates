// Classes d'usage et palette.
// Palette catégorielle validée par script (bande de luminosité, chroma, séparation
// daltonisme ΔE ≥ 8 et vision normale ΔE ≥ 15 entre classes voisines dans l'ordre 1→7),
// fond clair. « Illisible » (0) n'est pas une classe d'usage : gris neutre, toujours
// accompagné d'une hachure. Les couleurs à contraste < 3:1 sur fond blanc (jaune,
// rose, turquoise) sont toujours doublées d'une étiquette (légende, infobulle, tableau).
export interface ClasseUsage { code: number; court: string; libelle: string; couleur: string }

export const CLASSES: ClasseUsage[] = [
  { code: 1, court: 'Eau / port', libelle: 'eau / port', couleur: '#257de0' },
  { code: 2, court: 'Agricole', libelle: 'agricole, maraîcher ou terrain ouvert', couleur: '#f2a600' },
  { code: 3, court: 'Résidentiel', libelle: 'bâti résidentiel', couleur: '#ee7fac' },
  { code: 4, court: 'Industrie', libelle: 'industrie, entrepôts, activité', couleur: '#6a4ce2' },
  { code: 5, court: 'Infrastructure', libelle: 'infrastructure (rail, route, autoroute)', couleur: '#00b894' },
  { code: 6, court: 'Parc', libelle: 'parc, espace vert, promenade', couleur: '#008a17' },
  { code: 7, court: 'Friche', libelle: 'friche ou chantier', couleur: '#ec4647' },
  { code: 0, court: 'Illisible', libelle: 'illisible', couleur: '#9a9a9a' },
];

export const classe = (code: number | null | undefined) => CLASSES.find((c) => c.code === code);

export const CONFIANCES = [
  { cle: 'q', valeur: 'sûr', opacite: 0.85 },
  { cle: 'w', valeur: 'probable', opacite: 0.6 },
  { cle: 'e', valeur: 'incertain', opacite: 0.35 },
] as const;

/** Expression MapLibre : couleur selon le code de classe stocké en feature-state. */
export function expressionCouleur(prop = 'classe'): unknown[] {
  const expr: unknown[] = ['match', ['coalesce', ['feature-state', prop], -1]];
  for (const c of CLASSES) expr.push(c.code, c.couleur);
  expr.push('rgba(0,0,0,0)');
  return expr;
}
