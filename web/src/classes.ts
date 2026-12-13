// Classes d'usage et palette (Okabe-Ito, lisible par les principales formes de daltonisme).
export interface ClasseUsage { code: number; court: string; libelle: string; couleur: string }

export const CLASSES: ClasseUsage[] = [
  { code: 1, court: 'Eau / port', libelle: 'eau / port', couleur: '#0072B2' },
  { code: 2, court: 'Agricole', libelle: 'agricole, maraîcher ou terrain ouvert', couleur: '#F0E442' },
  { code: 3, court: 'Résidentiel', libelle: 'bâti résidentiel', couleur: '#E69F00' },
  { code: 4, court: 'Industrie', libelle: 'industrie, entrepôts, activité', couleur: '#CC79A7' },
  { code: 5, court: 'Infrastructure', libelle: 'infrastructure (rail, route, autoroute)', couleur: '#555555' },
  { code: 6, court: 'Parc', libelle: 'parc, espace vert, promenade', couleur: '#009E73' },
  { code: 7, court: 'Friche', libelle: 'friche ou chantier', couleur: '#D55E00' },
  { code: 0, court: 'Illisible', libelle: 'illisible', couleur: '#BBBBBB' },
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
