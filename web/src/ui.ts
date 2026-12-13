// Petits utilitaires d'interface : création d'éléments, badges de statut, fenêtre « Sources et méthode ».
import type { Donnees, Source, Statut } from './data';
import { CLASSES } from './classes';

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

export function el(html: string): HTMLElement {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild as HTMLElement;
}

const DEF_STATUT: Record<Statut, string> = {
  'FAIT': 'vient directement d\'une source (carte, base de données, document officiel)',
  'INTERPRÉTATION': 'lecture humaine d\'une image (annotation validée)',
  'EXTRAPOLATION': 'déduit ou calculé au-delà de ce que montre la source',
};

export function badge(s: Statut | string, complement?: string): string {
  const cls = s === 'FAIT' ? 'fait' : s === 'INTERPRÉTATION' ? 'interp' : 'extrap';
  const titre = DEF_STATUT[s as Statut] ?? '';
  return `<span class="badge badge-${cls}" title="${esc(titre)}">${esc(s)}${complement ? ` — ${esc(complement)}` : ''}</span>`;
}

export const lienSource = (s: Source) => `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.titre)}</a>`;

/** Attributions courtes, dédoublonnées par producteur. */
export function attributions(d: Donnees): string {
  const prod = new Map<string, Set<string>>();
  for (const s of Object.values(d.sources)) {
    const k = s.producteur.split(' (')[0];
    if (!prod.has(k)) prod.set(k, new Set());
    prod.get(k)!.add(s.licence.split(' (')[0]);
  }
  return [...prod.entries()].map(([p, l]) => `${esc(p)} (${[...l].map(esc).join(', ')})`).join(' · ');
}

export function panneauSources(d: Donnees) {
  const lignes = Object.entries(d.sources)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, s]) => `<tr><td>${lienSource(s)}<br><code class="discret">${esc(id)}</code></td><td>${esc(s.producteur)}</td>
      <td>${esc(s.licence)}</td><td>${esc(s.usage)}</td><td>${esc(s.consulte_le)}</td></tr>`).join('');
  const ctrl = d.suggestionsIA.controle?.E5_ia_vs_vecteurs;
  const legende = CLASSES.map((c) => `<li><span class="carre" style="background:${c.couleur}"></span>${c.code} — ${esc(c.libelle)}</li>`).join('');
  const dlg = el(`<dialog class="dialogue" aria-label="Sources et méthode">
    <form method="dialog"><button class="btn fermer" aria-label="Fermer">✕</button></form>
    <h2>Sources et méthode</h2>
    <h3>Trois statuts</h3>
    <ul>
      <li>${badge('FAIT')} : ${DEF_STATUT['FAIT']}.</li>
      <li>${badge('INTERPRÉTATION')} : ${DEF_STATUT['INTERPRÉTATION']}.</li>
      <li>${badge('EXTRAPOLATION')} : ${DEF_STATUT['EXTRAPOLATION']} (suggestions automatiques, indicateurs agrégés).</li>
    </ul>
    <h3>Point kilométrique (PK)</h3>
    <p>Le PK est notre propre mesure le long de l'axe du canal retenu (BD TOPO de l'IGN), depuis l'extrémité ouest du bassin
    de la Villette, côté Rotonde. Ce n'est pas le PK officiel de navigation.</p>
    <h3>Grille d'annotation</h3>
    <p>Segments de 250 m le long de l'axe × 2 rives (nord = à gauche du sens ouest → est) × 0 à 300 m de profondeur, surface en eau retirée.
    Chaque cellule reçoit, pour chaque époque, une classe dominante, une classe secondaire facultative, une confiance et une note.</p>
    <ul class="legende">${legende}</ul>
    <h3>Époques</h3>
    <p>Les époques sont des instantanés distincts : aucune continuité n'est supposée entre elles. Une époque sans donnée sur une cellule est hachurée.</p>
    <h3>Annotation et indicateurs</h3>
    <p>Les cellules ont d'abord été lues par un assistant IA, époque par époque, sur des vignettes tirées des mêmes services
    que la carte (${badge('EXTRAPOLATION', 'lecture IA, faible confiance')}). Sa confiance ne dépasse jamais « probable ».
    <strong>Ces lectures n'ont pas été relues par une personne</strong> : ce sont elles qui colorent la carte et le diagramme,
    et qui alimentent les indicateurs. Les décalages de calage des cartes anciennes (≈ 80 m pour l'état-major, ≈ 200–250 m pour
    l'atlas de 1895, estimations visuelles) et les photos en noir et blanc limitent leur justesse.</p>
    ${ctrl ? `<p>Seul contrôle disponible ${badge('EXTRAPOLATION')} : pour l'époque actuelle, la lecture IA et la suggestion tirée de la
    BD TOPO et de l'APUR donnent la même classe dominante dans ${Math.round((ctrl.accord_classe_dominante ?? 0) * 100)} % des
    ${ctrl.cellules_comparees} cellules (${Math.round((ctrl.accord_souple ?? 0) * 100)} % si l'on admet que la dominante de l'une soit
    la secondaire de l'autre). Ce n'est pas une mesure de justesse : aucune des deux n'est une vérité terrain.</p>` : ''}
    <p>Toute cellule validée en mode annotation (serveur de développement) remplace la lecture IA ; elle s'affiche alors comme
    ${badge('INTERPRÉTATION')} et porte un contour foncé dans le diagramme.</p>
    <p>Les indicateurs (${badge('EXTRAPOLATION')}) agrègent ces lectures, pondérées par la surface des cellules :
    part de chaque classe dominante, couverture, « front industriel » (PK de fin le plus à l'est d'une cellule à dominante industrie)
    et « front agricole » (PK de fin le plus à l'est d'une cellule où l'agricole est dominant ou secondaire). Ils ne valent
    qu'ordre de grandeur. Une époque non entièrement couverte est marquée d'un astérisque.</p>
    <p>Le diagramme du canal déroulé place une bande par époque, sans transition entre elles ; l'opacité suit la confiance
    (sûr › probable › incertain) et les hachures signalent « incertain », « illisible » et « pas de donnée ».</p>
    <h3>Passages entre époques</h3>
    <p>La fenêtre « Passages » (${badge('EXTRAPOLATION')}) compare deux époques cellule par cellule : pour chaque couple
    de classes dominantes (avant → après), elle additionne la surface des cellules concernées. Seules les cellules lues aux deux
    dates sont comparées. Un ruban compte la surface <em>entière</em> des cellules dont la classe dominante change, pas la surface
    réellement transformée. La lecture animée enchaîne les passages entre époques successives par sauts, avec les dates réelles de
    chaque source : elle ne montre aucun état intermédiaire, car rien n'est connu entre deux instantanés. Chaque passage cumule
    l'incertitude de deux lectures, et le passage d'une carte dessinée (E1, E2) à une photographie aérienne (E3 à E5) peut créer
    de faux changements.</p>
    <h3>Lieux clés</h3>
    <p>Les fiches sont rédigées uniquement à partir des passages lus dans les sources citées (de préférence primaires : base Mérimée,
    Inventaire général, Ville de Paris, avis de l'autorité environnementale, aménageurs). Les « époques concernées » sont déduites
    des dates de construction (${badge('EXTRAPOLATION')}). Pour les ZAC, la position est un point indicatif, pas un périmètre.</p>
    <h3>Sources et licences</h3>
    <div class="defile"><table class="tab-sources"><thead><tr><th>Source</th><th>Producteur</th><th>Licence</th><th>Usage</th><th>Consulté le</th></tr></thead>
    <tbody>${lignes}</tbody></table></div>
    <h3>Limites</h3>
    <ul>
      <li>Les cartes anciennes sont calées approximativement (décalages de plusieurs dizaines à centaines de mètres observés) : on annote ce que montre l'image.</li>
      <li>Les classes d'usage sont une lecture humaine, avec un niveau de confiance ; les agrégats en sont des extrapolations.</li>
      <li>La grille de 250 m × 300 m est grossière : une cellule mêle souvent plusieurs usages, résumés par une classe dominante.</li>
      <li>Les dates d'une époque sont celles de la couche entière ; sur le corridor, elles sont précisées quand les métadonnées le permettent.</li>
    </ul>
  </dialog>`);
  document.body.append(dlg);
  dlg.addEventListener('close', () => dlg.remove());
  (dlg as HTMLDialogElement).showModal();
}
