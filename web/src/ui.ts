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
    <h3>Sources et licences</h3>
    <div class="defile"><table class="tab-sources"><thead><tr><th>Source</th><th>Producteur</th><th>Licence</th><th>Usage</th><th>Consulté le</th></tr></thead>
    <tbody>${lignes}</tbody></table></div>
    <h3>Limites</h3>
    <ul>
      <li>Les cartes anciennes sont calées approximativement (décalages de plusieurs dizaines à centaines de mètres observés) : on annote ce que montre l'image.</li>
      <li>Les classes d'usage sont une lecture humaine, avec un niveau de confiance ; les agrégats en sont des extrapolations.</li>
    </ul>
  </dialog>`);
  document.body.append(dlg);
  dlg.addEventListener('close', () => dlg.remove());
  (dlg as HTMLDialogElement).showModal();
}
