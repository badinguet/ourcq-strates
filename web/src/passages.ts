// Fenêtre « Passages entre époques » : pour deux époques, d'où vient et où va la surface du
// corridor, classe d'usage par classe d'usage (graphique de flux), et où se trouvent les
// changements le long du canal (bande déroulée).
//
// Règle du projet : pas d'interpolation entre époques. Un passage compare deux instantanés.
// L'animation passe d'un passage au suivant par sauts annoncés, avec les dates réelles des
// sources. Elle ne montre aucun état intermédiaire et ne laisse pas croire que les rubans
// « s'écoulent » dans le temps entre deux dates : rien n'est connu entre elles.
// Tous les chiffres portent le statut EXTRAPOLATION (agrégats de lectures, IA pour l'essentiel).
import { scaleLinear, select } from 'd3';
import { fmtKm, LIBELLE_IA, type CellProps, type Donnees, type Flux, type Transition } from './data';
import { CLASSES, classe } from './classes';
import { badge, el, esc } from './ui';

const GRIS_INCHANGE = '#d6d2c8';
const ORDRE = new Map(CLASSES.map((c, i) => [c.code, i]));
const nomCourt = (code: number) => classe(code)?.court ?? `classe ${code}`;
const pct = (x: number) => `${Math.round(x * 100)} %`;
const ha = (m2: number) => `${(m2 / 10000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} ha`;
const reduit = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

interface Options { voirSurCarte(a: string, b: string): void }

export function ouvrirPassages(d: Donnees, opts: Options) {
  const transitions = d.indicateurs.transitions ?? [];
  const epoques = d.epoques.filter((e) => e.disponible);
  const ep = (id: string) => d.epoques.find((e) => e.id === id)!;
  const etapes = transitions.filter((t) => t.consecutives);
  const trouver = (a: string, b: string) => transitions.find((t) => t.de === a && t.a === b);

  const dlg = el(`<dialog class="dialogue passages" aria-labelledby="titrePassages">
    <form method="dialog"><button class="btn fermer" aria-label="Fermer">Fermer</button></form>
    <h2 id="titrePassages">Passages entre époques</h2>
    <p class="pas-statut">${badge('EXTRAPOLATION', LIBELLE_IA)}</p>
    <p class="pas-intro">Chaque passage compare <strong>deux instantanés</strong>. Les rubans relient la classe dominante
      d'une cellule à la première date à sa classe dominante à la seconde. Rien n'est connu entre les deux dates :
      ni l'ordre ni le moment des changements.</p>
    <div class="pas-controles">
      <div class="pas-etapes" role="group" aria-label="Passages entre époques successives"></div>
      <button type="button" class="btn pas-lecture" aria-pressed="false">▶ Lecture</button>
      <span class="pas-libre">
        <label>De <select class="pas-de" aria-label="Époque de départ"></select></label>
        <label>à <select class="pas-a" aria-label="Époque d'arrivée"></select></label>
      </span>
    </div>
    <div class="pas-dates" aria-live="polite"></div>
    <div class="pas-chiffres"></div>
    <div class="pas-flux"></div>
    <p class="pas-aide">Les classes trop petites pour porter une étiquette se lisent au survol et dans le tableau des flux.</p>
    <h3 class="pas-h3">Où, le long du canal</h3>
    <p class="pas-aide">Une case par cellule de 250 m (rive nord en haut, rive sud en bas), de la Rotonde (gauche) à Bondy (droite).
      Gris : même classe dominante aux deux dates. Couleur : la nouvelle classe. Hachures : pas de donnée à l'une des deux dates.</p>
    <div class="pas-bande"></div>
    <details class="pas-tableau"><summary>Tableau des flux</summary><div></div></details>
    <h3 class="pas-h3">À lire avec prudence</h3>
    <ul class="pas-avert"></ul>
    <p><button type="button" class="btn pas-carte">Voir ces deux époques sur la carte (volet)</button></p>
    <div class="infobulle pas-bulle" hidden></div>
  </dialog>`) as HTMLDialogElement;
  document.body.append(dlg);

  const q = <T extends HTMLElement>(s: string) => dlg.querySelector<T>(s)!;
  const selDe = q<HTMLSelectElement>('.pas-de');
  const selA = q<HTMLSelectElement>('.pas-a');
  const bulle = q<HTMLElement>('.pas-bulle');
  const btnLecture = q<HTMLButtonElement>('.pas-lecture');
  const zoneFlux = q<HTMLElement>('.pas-flux');
  const zoneBande = q<HTMLElement>('.pas-bande');
  const opt = (sel: string) => epoques.map((e) => `<option value="${e.id}" ${e.id === sel ? 'selected' : ''}>${e.id} · ${esc(e.libelle)}</option>`).join('');

  let courant: Transition | undefined = etapes[0] ?? transitions[0];
  let minuterie: number | undefined;
  let enLecture = false;

  q('.pas-etapes').innerHTML = etapes.map((t, i) =>
    `<button type="button" class="btn pas-etape" data-i="${i}" title="${esc(ep(t.de).libelle)} → ${esc(ep(t.a).libelle)}">${t.de}→${t.a}</button>`).join('');

  // --- infobulle
  const montrerBulle = (ev: MouseEvent, html: string) => {
    bulle.innerHTML = html; bulle.hidden = false;
    const r = dlg.getBoundingClientRect();
    const x = Math.min(ev.clientX - r.left + dlg.scrollLeft + 12, dlg.clientWidth - 270);
    bulle.style.left = `${Math.max(4, x)}px`;
    bulle.style.top = `${ev.clientY - r.top + dlg.scrollTop + 14}px`;
  };
  const cacherBulle = () => { bulle.hidden = true; };

  // --- surlignage partagé (ruban ↔ bande)
  let surligner: (f: Flux | null) => void = () => {};

  // ---------------------------------------------------------------- graphique de flux
  const dessinerFlux = (t: Transition, animer: boolean) => {
    zoneFlux.replaceChildren();
    const largeur = Math.max(320, zoneFlux.clientWidth || 600);
    const etroit = largeur < 560;
    const mg = etroit ? 112 : 150;          // place des libellés de part et d'autre
    const hauteur = etroit ? 300 : 340;
    const lNoeud = 12; const gap = 6; const haut = 26; const bas = 8;
    const total = t.surface_comparee_m2 || 1;

    const sommes = (cote: 'de' | 'a') => {
      const m = new Map<number, number>();
      for (const f of t.flux) m.set(f[cote], (m.get(f[cote]) ?? 0) + f.surface_m2);
      return [...m.entries()].sort((x, y) => ORDRE.get(x[0])! - ORDRE.get(y[0])!);
    };
    const gauche = sommes('de'); const droite = sommes('a');
    const nMax = Math.max(gauche.length, droite.length);
    const k = (hauteur - haut - bas - gap * (nMax - 1)) / total; // px par m²
    const placer = (liste: [number, number][]) => {
      // centre verticalement la colonne la plus courte
      const h = liste.reduce((s, [, v]) => s + v * k, 0) + gap * (liste.length - 1);
      let y = haut + (hauteur - haut - bas - h) / 2;
      const pos = new Map<number, { y: number; h: number; v: number }>();
      for (const [c, v] of liste) { pos.set(c, { y, h: v * k, v }); y += v * k + gap; }
      return pos;
    };
    const pG = placer(gauche); const pD = placer(droite);
    const x0 = mg; const x1 = largeur - mg - lNoeud;

    // ordre des rubans : dans chaque nœud, empilés selon l'ordre des classes d'en face
    const offG = new Map<number, number>(); const offD = new Map<number, number>();
    const rubans = [...t.flux].sort((f, g) => ORDRE.get(f.de)! - ORDRE.get(g.de)! || ORDRE.get(f.a)! - ORDRE.get(g.a)!)
      .map((f) => {
        const h = f.surface_m2 * k;
        const yg = pG.get(f.de)!.y + (offG.get(f.de) ?? 0); offG.set(f.de, (offG.get(f.de) ?? 0) + h);
        return { f, h, yg, yd: 0 };
      });
    [...rubans].sort((r, s) => ORDRE.get(r.f.a)! - ORDRE.get(s.f.a)! || ORDRE.get(r.f.de)! - ORDRE.get(s.f.de)!)
      .forEach((r) => { r.yd = pD.get(r.f.a)!.y + (offD.get(r.f.a) ?? 0); offD.set(r.f.a, (offD.get(r.f.a) ?? 0) + r.h); });

    const svg = select(zoneFlux).append('svg').attr('width', largeur).attr('height', hauteur)
      .attr('role', 'img')
      .attr('aria-label', `Flux de surface entre ${t.de} et ${t.a} par classe d'usage dominante. Détail dans le tableau des flux.`);
    const idClip = `pas-clip-${t.de}-${t.a}`;
    const clip = svg.append('defs').append('clipPath').attr('id', idClip).append('rect')
      .attr('x', x0).attr('y', 0).attr('height', hauteur).attr('width', animer ? 0 : x1 - x0);

    // en-têtes de colonnes : dates réelles, et rappel « aucun état intermédiaire » au milieu
    const eDe = ep(t.de); const eA = ep(t.a);
    // sur écran étroit, en-têtes calés sur les bords pour qu'ils ne se chevauchent pas
    svg.append('text').attr('class', 'pas-col').attr('x', etroit ? 2 : x0 + lNoeud / 2).attr('y', 14)
      .attr('text-anchor', etroit ? 'start' : 'middle').text(`${t.de} · ${eDe.libelle}`);
    svg.append('text').attr('class', 'pas-col').attr('x', etroit ? largeur - 2 : x1 + lNoeud / 2).attr('y', 14)
      .attr('text-anchor', etroit ? 'end' : 'middle').text(`${t.a} · ${eA.libelle}`);
    if (!etroit) svg.append('text').attr('class', 'pas-milieu').attr('x', (x0 + x1) / 2).attr('y', 14).attr('text-anchor', 'middle')
      .text('comparaison directe, aucun état intermédiaire');

    const gR = svg.append('g').attr('clip-path', `url(#${idClip})`);
    const chemin = (r: typeof rubans[number]) => {
      const xa = x0 + lNoeud; const xb = x1; const xm = (xa + xb) / 2;
      return `M${xa},${r.yg} C${xm},${r.yg} ${xm},${r.yd} ${xb},${r.yd}`
        + ` L${xb},${r.yd + r.h} C${xm},${r.yd + r.h} ${xm},${r.yg + r.h} ${xa},${r.yg + r.h} Z`;
    };
    const ru = gR.selectAll('path').data(rubans).join('path')
      .attr('class', (r) => `pas-ruban${r.f.de === r.f.a ? ' inchange' : ''}`)
      .attr('d', chemin)
      .attr('fill', (r) => classe(r.f.de)?.couleur ?? '#999')
      .on('mousemove', (ev: MouseEvent, r) => {
        surligner(r.f);
        const meme = r.f.de === r.f.a;
        montrerBulle(ev, `<strong>${esc(nomCourt(r.f.de))} → ${esc(nomCourt(r.f.a))}</strong>${meme ? ' (inchangé)' : ''}<br>
          ${pct(r.f.part)} de la surface comparée · ${r.f.cellules.length} cellule${r.f.cellules.length > 1 ? 's' : ''} · ${ha(r.f.surface_m2)}<br>
          <small>Surface entière des cellules dont la classe dominante ${meme ? 'reste' : 'passe de'} ${esc(classe(r.f.de)?.libelle ?? '')}${meme ? '' : ` à ${esc(classe(r.f.a)?.libelle ?? '')}`}. ${badge('EXTRAPOLATION')}</small>`);
      })
      .on('mouseleave', () => { surligner(null); cacherBulle(); });
    ru.append('title').text((r) => `${nomCourt(r.f.de)} → ${nomCourt(r.f.a)} : ${pct(r.f.part)}`);

    const noeuds = (pos: Map<number, { y: number; h: number; v: number }>, x: number, cote: 'g' | 'd') => {
      const g = svg.append('g').attr('class', `pas-noeuds pas-noeuds-${cote}`);
      for (const [c, p] of pos) {
        const cl = classe(c);
        g.append('rect').attr('x', x).attr('y', p.y).attr('width', lNoeud).attr('height', Math.max(1, p.h))
          .attr('rx', 2).attr('fill', cl?.couleur ?? '#999')
          .append('title').text(`${nomCourt(c)} : ${pct(p.v / total)} (${ha(p.v)})`);
        if (p.h >= 9) {
          const tx = cote === 'g' ? x - 6 : x + lNoeud + 6;
          const txt = g.append('text').attr('class', 'pas-lib').attr('x', tx).attr('y', p.y + p.h / 2 + 4)
            .attr('text-anchor', cote === 'g' ? 'end' : 'start');
          txt.append('tspan').text(nomCourt(c));
          txt.append('tspan').attr('class', 'pas-lib-val').text(` ${pct(p.v / total)}`);
        }
      }
      return g;
    };
    noeuds(pG, x0, 'g');
    const gD = noeuds(pD, x1, 'd');

    if (animer && !reduit()) {
      // rubans dévoilés de gauche à droite (900 ms), puis la colonne d'arrivée apparaît (350 ms)
      gD.attr('opacity', 0);
      const t0 = performance.now(); const plein = x1 - x0;
      const pas = (maintenant: number) => {
        if (!clip.node()?.isConnected) return; // redessiné ou fermé entre-temps
        const u = Math.min(1, Math.max(0, (maintenant - t0) / 900));
        clip.attr('width', plein * (1 - (1 - u) ** 3));
        const v = Math.min(1, Math.max(0, (maintenant - t0 - 900) / 350));
        gD.attr('opacity', v);
        if (v < 1) requestAnimationFrame(pas);
      };
      requestAnimationFrame(pas);
    } else clip.attr('width', x1 - x0);

    return ru;
  };

  // ---------------------------------------------------------------- bande le long du canal
  const dessinerBande = (t: Transition) => {
    zoneBande.replaceChildren();
    const cellules = d.grille.features.map((f) => f.properties);
    const parCellule = new Map<string, Flux>();
    for (const f of t.flux) for (const id of f.cellules) parCellule.set(id, f);
    const largeur = Math.max(620, zoneBande.clientWidth || 620);
    const mg = { g: 22, d: 8, h: 16, b: 20 }; const hDemi = 16;
    const hauteur = mg.h + 2 * hDemi + 2 + mg.b;
    const x = scaleLinear().domain([0, d.longueur_m]).range([mg.g, largeur - mg.d]);
    const svg = select(zoneBande).append('svg').attr('width', largeur).attr('height', hauteur)
      .attr('role', 'img').attr('aria-label', `Cellules qui changent de classe dominante entre ${t.de} et ${t.a}, le long du canal.`);
    const defs = svg.append('defs');
    const p = defs.append('pattern').attr('id', 'pas-nodata').attr('patternUnits', 'userSpaceOnUse')
      .attr('width', 6).attr('height', 6).attr('patternTransform', 'rotate(45)');
    p.append('rect').attr('width', 6).attr('height', 6).attr('fill', '#f4f2ed');
    p.append('rect').attr('width', 2).attr('height', 6).attr('fill', '#b9b5ab');

    // limites communales (FAIT)
    const fr = [...d.frontieres].sort((a, b) => a.pk_m - b.pk_m);
    const bornes = [0, ...fr.map((f) => f.pk_m), d.longueur_m];
    const noms = [fr[0]?.de ?? '', ...fr.map((f) => f.vers)];
    noms.forEach((nom, i) => {
      const xa = x(bornes[i]); const xb = x(bornes[i + 1]);
      if (xb - xa > nom.length * 6 + 6) svg.append('text').attr('class', 'pas-commune').attr('x', (xa + xb) / 2).attr('y', 11).attr('text-anchor', 'middle').text(nom);
    });
    svg.append('text').attr('class', 'pas-rive').attr('x', mg.g - 6).attr('y', mg.h + hDemi - 4).attr('text-anchor', 'end').text('N');
    svg.append('text').attr('class', 'pas-rive').attr('x', mg.g - 6).attr('y', mg.h + 2 * hDemi - 2).attr('text-anchor', 'end').text('S');

    const cases = svg.append('g').selectAll('rect').data(cellules).join('rect')
      .attr('class', 'pas-case')
      .attr('x', (c) => x(c.pk_debut) + 1).attr('width', (c) => Math.max(1, x(c.pk_fin) - x(c.pk_debut) - 2))
      .attr('y', (c) => (c.rive === 'nord' ? mg.h : mg.h + hDemi + 2)).attr('height', hDemi).attr('rx', 1.5)
      .attr('fill', (c) => {
        const f = parCellule.get(c.id);
        if (!f) return 'url(#pas-nodata)';
        return f.de === f.a ? GRIS_INCHANGE : classe(f.a)?.couleur ?? '#999';
      })
      .on('mousemove', (ev: MouseEvent, c: CellProps) => {
        const f = parCellule.get(c.id);
        surligner(f ?? null);
        const txt = !f ? 'pas de donnée à l\'une des deux dates'
          : f.de === f.a ? `${esc(nomCourt(f.de))} aux deux dates` : `${esc(nomCourt(f.de))} → ${esc(nomCourt(f.a))}`;
        montrerBulle(ev, `<strong>${c.id}</strong> · ${esc(c.commune)} · rive ${c.rive}<br>PK ${fmtKm(c.pk_debut)}–${fmtKm(c.pk_fin)} km<br>${txt}`);
      })
      .on('mouseleave', () => { surligner(null); cacherBulle(); });

    svg.selectAll('line.pas-limite').data(fr).join('line').attr('class', 'pas-limite')
      .attr('x1', (f) => x(f.pk_m)).attr('x2', (f) => x(f.pk_m)).attr('y1', 13).attr('y2', mg.h + 2 * hDemi + 4);
    svg.append('text').attr('class', 'pas-pk').attr('x', mg.g).attr('y', hauteur - 4).text('PK 0 (Rotonde)');
    svg.append('text').attr('class', 'pas-pk').attr('x', largeur - mg.d).attr('y', hauteur - 4).attr('text-anchor', 'end')
      .text(`PK ${fmtKm(d.longueur_m)} km`);
    return cases;
  };

  // ---------------------------------------------------------------- textes
  const majTextes = (t: Transition) => {
    const eDe = ep(t.de); const eA = ep(t.a);
    q('.pas-dates').innerHTML = `<span><strong>${t.de}</strong> ${esc(eDe.dates.texte)}</span>
      <span class="pas-saut" aria-hidden="true">⟶</span>
      <span><strong>${t.a}</strong> ${esc(eA.dates.texte)}</span>`;
    const change = t.flux.filter((f) => f.de !== f.a);
    const top = change[0];
    const nCellules = d.grille.features.length;
    q('.pas-chiffres').innerHTML = `
      <div class="pas-tuile"><span class="pas-val">${t.part_inchangee == null ? '—' : pct(t.part_inchangee)}</span>
        <span class="pas-leg">de la surface comparée garde la même classe dominante</span></div>
      <div class="pas-tuile"><span class="pas-val">${t.part_inchangee == null ? '—' : pct(1 - t.part_inchangee)}</span>
        <span class="pas-leg">change de classe dominante</span></div>
      <div class="pas-tuile"><span class="pas-val pas-val-txt">${top ? `${esc(nomCourt(top.de))} → ${esc(nomCourt(top.a))}` : 'aucun'}</span>
        <span class="pas-leg">changement le plus étendu${top ? ` (${pct(top.part)}, ${top.cellules.length} cellules)` : ''}</span></div>
      <div class="pas-tuile"><span class="pas-val">${t.cellules_comparees}/${nCellules}</span>
        <span class="pas-leg">cellules comparées${t.cellules_comparees < nCellules ? ' (les autres : pas de donnée à l\'une des dates)' : ''}</span></div>`;
    q('.pas-tableau div').innerHTML = `<table class="tab-sources pas-tab">
      <thead><tr><th>${t.de}</th><th>${t.a}</th><th>Part de la surface comparée</th><th>Surface</th><th>Cellules</th></tr></thead>
      <tbody>${t.flux.map((f) => `<tr${f.de === f.a ? ' class="inchange"' : ''}><td>${esc(nomCourt(f.de))}</td><td>${esc(nomCourt(f.a))}</td>
        <td>${pct(f.part)}</td><td>${ha(f.surface_m2)}</td><td>${f.cellules.length}</td></tr>`).join('')}</tbody></table>
      <p class="pas-aide">Statut : ${badge('EXTRAPOLATION')} — agrégat de lectures d'images (${t.cellules_avec_lecture_ia} cellules sur ${t.cellules_comparees} reposent sur la lecture IA non relue à au moins une des deux dates).</p>`;
    const av: string[] = [
      `<strong>Deux instantanés, pas un film.</strong> ${eDe.id} : ${esc(eDe.dates.texte)} ; ${eA.id} : ${esc(eA.dates.texte)}. Un changement visible peut avoir eu lieu n'importe quand entre ces dates, en une ou plusieurs fois, et des états intermédiaires (une friche, une usine démolie) peuvent avoir disparu sans laisser de trace ici.`,
      `<strong>Classe dominante seulement.</strong> Un ruban compte la surface entière des cellules dont la classe <em>dominante</em> change, pas la surface réellement transformée. Une cellule à moitié bâtie peut basculer d'une classe à l'autre ; une transformation partielle peut ne pas apparaître.`,
      `<strong>Incertitude cumulée.</strong> Chaque passage combine deux lectures d'images, chacune incertaine (lecture IA non relue, faible confiance). Une erreur à l'une des deux dates crée un faux changement ou en masque un vrai.`,
    ];
    if ([t.de, t.a].some((id) => id === 'E1' || id === 'E2')) {
      av.push(`<strong>Sources de nature différente.</strong> E1 (carte d'état-major) et E2 (atlas de la Seine) sont des cartes dessinées, avec leurs propres conventions ; E3 à E5 sont des photographies aériennes. Une partie des changements lus peut venir de la différence de source plutôt que du terrain.`);
    }
    for (const e of [eDe, eA]) for (const a of e.avertissements) av.push(`<strong>${e.id}.</strong> ${esc(a.texte)} ${badge(a.statut)}`);
    if (!t.consecutives) av.unshift(`<strong>Époques non successives.</strong> Ce passage saute ${epoques.filter((e) => e.id > t.de && e.id < t.a).map((e) => e.id).join(', ')} : des changements dans les deux sens peuvent s'annuler.`);
    q('.pas-avert').innerHTML = av.map((x) => `<li>${x}</li>`).join('');
  };

  // ---------------------------------------------------------------- orchestration
  const afficher = (t: Transition | undefined, animer: boolean) => {
    courant = t;
    selDe.innerHTML = opt(t?.de ?? epoques[0]?.id ?? '');
    selA.innerHTML = opt(t?.a ?? epoques[1]?.id ?? '');
    dlg.querySelectorAll<HTMLButtonElement>('.pas-etape').forEach((b) => {
      const e = etapes[Number(b.dataset.i)];
      b.setAttribute('aria-pressed', String(!!t && e.de === t.de && e.a === t.a));
    });
    if (!t) {
      zoneFlux.innerHTML = '<p class="pas-aide">Choisissez une époque de départ antérieure à l\'époque d\'arrivée.</p>';
      zoneBande.replaceChildren(); return;
    }
    majTextes(t);
    const rubans = dessinerFlux(t, animer);
    const cases = dessinerBande(t);
    surligner = (f) => {
      rubans.classed('attenue', (r) => !!f && r.f !== f).classed('actif', (r) => r.f === f);
      cases.classed('attenue', (c) => !!f && !f.cellules.includes(c.id));
    };
  };

  const arreter = () => {
    enLecture = false; window.clearTimeout(minuterie);
    btnLecture.textContent = '▶ Lecture'; btnLecture.setAttribute('aria-pressed', 'false');
  };
  const lire = (i: number) => {
    if (!enLecture) return;
    afficher(etapes[i], true);
    minuterie = window.setTimeout(() => {
      if (i + 1 < etapes.length) lire(i + 1); else arreter();
    }, reduit() ? 4000 : 3600);
  };
  btnLecture.addEventListener('click', () => {
    if (enLecture) { arreter(); return; }
    enLecture = true; btnLecture.textContent = '❚❚ Pause'; btnLecture.setAttribute('aria-pressed', 'true');
    // rejoue à partir du passage affiché s'il fait partie des étapes (sauf le dernier), sinon depuis le début
    const i = courant ? etapes.findIndex((e) => e.de === courant!.de && e.a === courant!.a) : -1;
    lire(i >= 0 && i + 1 < etapes.length ? i : 0);
  });
  q('.pas-etapes').addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('.pas-etape');
    if (!b) return;
    arreter(); afficher(etapes[Number(b.dataset.i)], true);
  });
  const choixLibre = () => { arreter(); afficher(trouver(selDe.value, selA.value), true); };
  selDe.addEventListener('change', choixLibre);
  selA.addEventListener('change', choixLibre);
  q('.pas-carte').addEventListener('click', () => {
    if (!courant) return;
    arreter(); dlg.close(); opts.voirSurCarte(courant.de, courant.a);
  });

  // redessin à la largeur (rotation d'écran, redimensionnement), sans animation
  let largeurVue = 0;
  const ro = new ResizeObserver(() => {
    const w = zoneFlux.clientWidth;
    if (Math.abs(w - largeurVue) > 8 && courant) { largeurVue = w; afficher(courant, false); }
  });
  dlg.addEventListener('close', () => { arreter(); ro.disconnect(); dlg.remove(); });

  dlg.showModal();
  largeurVue = zoneFlux.clientWidth;
  afficher(courant, true);
  ro.observe(zoneFlux);
}
