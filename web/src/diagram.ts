// Diagramme du canal déroulé (D3) et panneau d'indicateurs.
// Abscisse : PK (notre mesure, km depuis la Rotonde). Une bande distincte par époque, chacune
// coupée en deux demi-bandes (rive nord en haut, rive sud en bas). Aucune interpolation ni
// dégradé entre époques : les bandes sont séparées par un vide. Couleur = classe dominante
// (annotation validée = INTERPRÉTATION, sinon lecture IA = EXTRAPOLATION ; les cellules validées
// par une personne portent un contour foncé), opacité = confiance, hachures = « incertain »,
// « illisible » et « pas de donnée ».
import { axisBottom, scaleLinear, select, type Selection } from 'd3';
import { fmtKm, LIBELLE_IA, lectureAffichee, sansDonnee, type CellProps, type Donnees, type Epoque } from './data';
import { CLASSES, CONFIANCES, classe } from './classes';
import { badge, el, esc } from './ui';

const OPACITE: Record<string, number> = Object.fromEntries(CONFIANCES.map((c) => [c.valeur, c.opacite]));
const H_DEMI = 15;        // hauteur d'une demi-bande (une rive)
const GAP_RIVE = 2;       // vide entre rive nord et rive sud
const GAP_EPOQUE = 9;     // vide entre deux époques (pas de continuité visuelle)
const MARGE = { haut: 20, droite: 12, bas: 24, gauche: 92 };
const LARGEUR_MIN = 960;  // en dessous, le diagramme défile horizontalement (mobile)

export interface Diagramme {
  surligner(cellId: string | null): void;
}

export function creerDiagramme(
  conteneur: HTMLElement,
  d: Donnees,
  rappels: { clic(cell: CellProps, ep: Epoque): void; survol(cell: CellProps | null): void },
): Diagramme {
  const cellules = d.grille.features.map((f) => f.properties);
  const epoques = d.epoques;
  const hBande = 2 * H_DEMI + GAP_RIVE;
  const hauteur = MARGE.haut + epoques.length * hBande + (epoques.length - 1) * GAP_EPOQUE + MARGE.bas;
  const bulle = el('<div class="infobulle" hidden></div>');
  const defile = el('<div class="diag-defile"></div>');
  conteneur.append(defile, bulle);
  let surligne: string | null = null;
  let svg: Selection<SVGSVGElement, unknown, null, undefined> | null = null;

  const dessiner = () => {
    const largeur = Math.max(LARGEUR_MIN, defile.clientWidth);
    defile.replaceChildren();
    svg = select(defile).append('svg')
      .attr('width', largeur).attr('height', hauteur)
      .attr('role', 'img')
      .attr('aria-label', 'Diagramme du canal déroulé : usage annoté de chaque cellule, par époque et par rive. Détail au survol, tableau dans la fiche de cellule.');
    const defs = svg.append('defs');
    const motif = (id: string, trait: string, fond: string | null, ep = 2) => {
      const p = defs.append('pattern').attr('id', id).attr('patternUnits', 'userSpaceOnUse')
        .attr('width', 6).attr('height', 6).attr('patternTransform', 'rotate(45)');
      if (fond) p.append('rect').attr('width', 6).attr('height', 6).attr('fill', fond);
      p.append('rect').attr('width', ep).attr('height', 6).attr('fill', trait);
    };
    motif('diag-nodata', '#b9b5ab', '#f4f2ed');
    motif('diag-incertain', 'rgba(255,255,255,.75)', null);

    const x = scaleLinear().domain([0, d.longueur_m]).range([MARGE.gauche, largeur - MARGE.droite]);
    const yBande = (i: number) => MARGE.haut + i * (hBande + GAP_EPOQUE);
    const bas = hauteur - MARGE.bas;

    // Tronçons communaux (FAIT) : libellés en haut, limites en tirets sur toute la hauteur.
    const fr = [...d.frontieres].sort((a, b) => a.pk_m - b.pk_m);
    const bornes = [0, ...fr.map((f) => f.pk_m), d.longueur_m];
    const noms = [fr[0]?.de ?? '', ...fr.map((f) => f.vers)];
    const gCom = svg.append('g').attr('class', 'diag-communes');
    noms.forEach((nom, i) => {
      const x0 = x(bornes[i]); const x1 = x(bornes[i + 1]);
      // libellé seulement s'il tient dans le tronçon (sinon : infobulle)
      if (x1 - x0 > nom.length * 6.2 + 6) {
        gCom.append('text').attr('x', (x0 + x1) / 2).attr('y', 12).attr('text-anchor', 'middle').text(nom);
      }
    });
    gCom.selectAll('line').data(fr).join('line')
      .attr('x1', (f) => x(f.pk_m)).attr('x2', (f) => x(f.pk_m)).attr('y1', 15).attr('y2', bas)
      .append('title').text((f) => `Limite ${f.de} → ${f.vers} · PK ${fmtKm(f.pk_m)} km (FAIT)`);

    // Bandes d'époques
    epoques.forEach((ep, i) => {
      const y0 = yBande(i);
      const g = svg!.append('g').attr('class', 'diag-epoque');
      g.append('text').attr('class', 'diag-ep-id').attr('x', 6).attr('y', y0 + 13).text(ep.id);
      g.append('text').attr('class', 'diag-ep-lib').attr('x', 6).attr('y', y0 + 26).text(ep.libelle.length > 14 ? `${ep.libelle.slice(0, 13)}…` : ep.libelle)
        .append('title').text(ep.libelle);
      g.append('text').attr('class', 'diag-rive').attr('x', MARGE.gauche - 4).attr('y', y0 + H_DEMI - 4).attr('text-anchor', 'end').text('N');
      g.append('text').attr('class', 'diag-rive').attr('x', MARGE.gauche - 4).attr('y', y0 + hBande - 4).attr('text-anchor', 'end').text('S');

      let annotees = 0;
      for (const c of cellules) {
        const yc = c.rive === 'nord' ? y0 : y0 + H_DEMI + GAP_RIVE;
        const xc = x(c.pk_debut) + 1;
        const wc = Math.max(1, x(c.pk_fin) - x(c.pk_debut) - 2); // 2 px de vide entre cellules
        const r = g.append('rect').attr('class', 'diag-cel').attr('data-cel', c.id)
          .attr('x', xc).attr('y', yc).attr('width', wc).attr('height', H_DEMI).attr('rx', 1.5);
        if (sansDonnee(ep, c.segment)) {
          r.attr('fill', 'url(#diag-nodata)').attr('data-etat', 'nodata');
        } else {
          const a = lectureAffichee(d, ep.id, c.id);
          if (!a) {
            r.attr('fill', '#ebe8e1');
          } else {
            annotees++;
            r.attr('fill', classe(a.classe)?.couleur ?? '#ebe8e1').attr('fill-opacity', OPACITE[a.confiance ?? ''] ?? 0.6)
              .attr('data-statut', a.statut);
            if (!a.ia) r.classed('valide', true);
            if (a.confiance === 'incertain' || a.classe === 0) {
              g.append('rect').attr('class', 'diag-hachure').attr('x', xc).attr('y', yc).attr('width', wc).attr('height', H_DEMI)
                .attr('fill', 'url(#diag-incertain)').attr('pointer-events', 'none');
            }
          }
        }
        r.on('mouseenter', (ev: MouseEvent) => { montrer(ev, c, ep); rappels.survol(c); marquer(c.id); })
          .on('mousemove', (ev: MouseEvent) => placer(ev))
          .on('mouseleave', () => { bulle.hidden = true; rappels.survol(null); marquer(null); })
          .on('click', () => rappels.clic(c, ep));
      }
      const tout = !ep.disponible;
      if (tout || annotees === 0) {
        g.append('text').attr('class', 'diag-vide').attr('x', (x(0) + x(d.longueur_m)) / 2).attr('y', y0 + hBande / 2 + 4)
          .attr('text-anchor', 'middle').text(tout ? 'pas de donnée' : 'pas encore annotée');
      }
    });

    // Axe des PK
    const axe = axisBottom(x).ticks(Math.min(20, Math.floor(largeur / 70))).tickFormat((v) => `${Number(v) / 1000}`);
    const gAxe = svg.append('g').attr('class', 'diag-axe').attr('transform', `translate(0,${bas + 2})`).call(axe);
    gAxe.append('text').attr('x', MARGE.gauche - 4).attr('y', 14).attr('text-anchor', 'end').text('PK km');
    marquer(surligne);
  };

  const placer = (ev: MouseEvent) => {
    const r = conteneur.getBoundingClientRect();
    const xb = ev.clientX - r.left + 14;
    bulle.style.left = `${Math.min(xb, r.width - 250)}px`;
    bulle.style.top = `${Math.max(0, ev.clientY - r.top - 70)}px`;
  };
  const montrer = (ev: MouseEvent, c: CellProps, ep: Epoque) => {
    let etat: string;
    if (sansDonnee(ep, c.segment)) etat = 'pas de donnée';
    else {
      const a = lectureAffichee(d, ep.id, c.id);
      const c2 = a ? classe(a.classe2 ?? null) : undefined;
      etat = a
        ? `${esc(classe(a.classe)?.court ?? '')}${c2 ? ` + ${esc(c2.court)}` : ''} · ${esc(a.confiance ?? 'confiance non indiquée')} ${a.ia ? badge('EXTRAPOLATION', LIBELLE_IA) : badge('INTERPRÉTATION')}`
        : 'non annotée';
    }
    bulle.innerHTML = `<strong>${ep.id}</strong> · ${esc(ep.libelle)}<br><strong>${c.id}</strong> · PK ${fmtKm(c.pk_debut)}–${fmtKm(c.pk_fin)} km · rive ${c.rive} · ${esc(c.commune)}<br>${etat}`;
    bulle.hidden = false;
    placer(ev);
  };
  const marquer = (id: string | null) => {
    if (!svg) return;
    svg.selectAll<SVGRectElement, unknown>('rect.diag-cel').classed('sel', function () { return id !== null && this.dataset.cel === id; });
  };

  new ResizeObserver(() => dessiner()).observe(defile);
  dessiner();
  return {
    surligner(id) { surligne = id; marquer(id); },
  };
}

/** Légende (classes + codes visuels), en HTML : les étiquettes restent lisibles quel que soit le contraste. */
export function legendeDiagramme(): HTMLElement {
  const cls = CLASSES.map((c) => `<li><span class="carre${c.code === 0 ? ' carre-hachure' : ''}" style="background-color:${c.couleur}"></span>${c.code} ${esc(c.court)}</li>`).join('');
  return el(`<ul class="diag-legende">${cls}
    <li><span class="carre carre-hachure" style="background-color:#888"></span>incertain</li>
    <li><span class="carre carre-nodata"></span>pas de donnée</li>
    <li><span class="carre" style="background:#ebe8e1"></span>non annotée</li>
    <li><span class="carre carre-valide" style="background:#ccc"></span>contour = validée par une personne</li>
    <li class="discret">opacité = confiance (sûr › probable › incertain)</li></ul>`);
}

/** Panneau d'indicateurs : barres empilées (part de chaque classe) par époque, + tableau. */
export function panneauIndicateurs(d: Donnees): HTMLElement {
  const parId = new Map(d.indicateurs.epoques.map((e) => [e.id, e]));
  const lignes = d.epoques.map((ep) => {
    const ind = parId.get(ep.id);
    const parts = ind?.corridor.parts;
    if (!ep.disponible || !ind || !ind.disponible) {
      return `<div class="ind-ligne"><span class="ind-ep">${ep.id}</span><div class="ind-barre ind-nodata">pas de donnée</div><span class="ind-couv"></span></div>`;
    }
    if (!parts) {
      return `<div class="ind-ligne"><span class="ind-ep">${ep.id}</span><div class="ind-barre ind-vide">pas encore annotée</div><span class="ind-couv">0 %</span></div>`;
    }
    const segs = CLASSES.filter((c) => (parts[String(c.code)] ?? 0) > 0).map((c) => {
      const p = parts[String(c.code)];
      return `<div class="ind-seg${c.code === 0 ? ' carre-hachure' : ''}" style="flex-grow:${p};background-color:${c.couleur}" title="${esc(c.court)} : ${Math.round(p * 100)} %"></div>`;
    }).join('');
    return `<div class="ind-ligne"><span class="ind-ep" title="${esc(ep.libelle)}">${ep.id}</span><div class="ind-barre">${segs}</div>`
      + `<span class="ind-couv" title="part de la surface annotable couverte (lecture IA comprise)">${Math.round(ind.corridor.couverture * 100)} %${ind.partiel ? '*' : ''}</span></div>`;
  }).join('');

  const pct = (v: number | undefined) => (v === undefined ? '—' : `${Math.round(v * 100)} %`);
  const entetes = CLASSES.map((c) => `<th title="${esc(c.libelle)}">${esc(c.court)}</th>`).join('');
  const rangees = d.indicateurs.epoques.map((e) => {
    const p = e.corridor.parts;
    const fi = e.fronts.industrie ? `${fmtKm(e.fronts.industrie.pk_m)} km` : '—';
    const fa = e.fronts.agricole ? `${fmtKm(e.fronts.agricole.pk_m)} km` : '—';
    return `<tr><td>${e.id}</td>${CLASSES.map((c) => `<td>${p ? pct(p[String(c.code)]) : '—'}</td>`).join('')}`
      + `<td>${pct(e.corridor.couverture)}</td><td>${fi}</td><td>${fa}</td></tr>`;
  }).join('');
  const aucune = d.indicateurs.epoques.every((e) => !e.corridor.parts);

  return el(`<div class="encart">
    <h3>Indicateurs ${badge('EXTRAPOLATION', 'agrégats')}</h3>
    ${d.indicateurs.epoques.some((e) => (e.corridor.cellules_lecture_ia ?? 0) > 0) ? `<p class="petit alerte">Calculés en tout ou partie sur la lecture IA non validée (${esc(LIBELLE_IA)}) : ordre de grandeur seulement.</p>` : ''}
    ${aucune ? '<p class="discret petit">Pas encore de donnée : les indicateurs se calculent à partir des annotations validées (pipeline/indicators.py).</p>' : ''}
    <p class="discret petit">Part de la surface annotée, par classe dominante, sur tout le corridor. * = époque pas entièrement annotée. Pas d'interpolation entre époques.</p>
    <div class="ind-barres">${lignes}</div>
    <details class="petit"><summary>Tableau (parts, couverture, fronts)</summary>
      <div class="defile"><table class="tab-ind"><thead><tr><th>Ép.</th>${entetes}<th>Couverture</th><th>Front industrie</th><th>Front agricole</th></tr></thead><tbody>${rangees}</tbody></table></div>
      <p class="discret">Front industrie : PK de fin le plus à l'est d'une cellule à dominante industrie. Front agricole : PK de fin le plus à l'est d'une cellule où l'agricole est dominant ou secondaire. ${esc(d.indicateurs.genere_le ? `Calculé le ${d.indicateurs.genere_le}.` : '')}</p>
    </details>
  </div>`);
}
