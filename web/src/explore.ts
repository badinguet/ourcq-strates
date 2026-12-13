// Vue d'exploration : sélecteur d'époques, comparaison par volet glissant, encart « Source de cette époque ».
import { ouvrirPassages } from './passages';
import type { MapLayerMouseEvent } from 'maplibre-gl';
import { annotationValidee, fmtKm, LIBELLE_IA, lectureAffichee, lectureIA, sansDonnee, type CellProps, type Donnees, type Epoque, type Poi } from './data';
import { creerDiagramme, legendeDiagramme, panneauIndicateurs } from './diagram';
import { creerCarte, emprise, synchroniser, type CarteEpoque } from './mapview';
import { classe } from './classes';
import { badge, el, esc, lienSource, panneauSources } from './ui';

export function lancerExploration(racine: HTMLElement, d: Donnees) {
  const dispo = d.epoques.filter((e) => e.disponible);
  const params = new URLSearchParams(location.search);
  let epA = dispo.find((e) => e.id === params.get('a')) ?? dispo[0];
  let epB = dispo.find((e) => e.id === params.get('b')) ?? dispo[dispo.length - 1];
  let comparer = params.get('comparer') !== '0';

  racine.innerHTML = '';
  const options = (sel: string) => dispo.map((e) => `<option value="${e.id}" ${e.id === sel ? 'selected' : ''}>${e.id} · ${esc(e.libelle)}</option>`).join('');
  const entete = el(`<header class="entete">
    <div class="titre"><strong>Ourcq, strates</strong><span class="sous-titre">de la Rotonde à Bondy</span></div>
    <div class="controles">
      <label class="ctl"><span>Gauche</span><select id="selA" aria-label="Époque de gauche">${options(epA.id)}</select></label>
      <label class="ctl" id="ctlB"><span>Droite</span><select id="selB" aria-label="Époque de droite">${options(epB.id)}</select></label>
      <label class="ctl bascule"><input type="checkbox" id="chkComparer" ${comparer ? 'checked' : ''}/> <span>Comparer</span></label>
      <label class="ctl bascule"><input type="checkbox" id="chkGrille" checked/> <span>Grille</span></label>
      <button id="btnPanneau" class="btn" aria-expanded="true">Panneau</button>
      <button id="btnPassages" class="btn">Passages ▶</button>
      <button id="btnSources" class="btn">Sources et méthode</button>
    </div>
  </header>`);
  const zone = el(`<main class="zone-carte">
    <div id="carteA" class="carte"></div>
    <div id="carteB" class="carte carte-b"></div>
    <div id="volet" class="volet" role="slider" aria-label="Volet de comparaison" tabindex="0"><div class="poignee">⇆</div></div>
    <div class="etiquette etiquette-a" id="etqA"></div>
    <div class="etiquette etiquette-b" id="etqB"></div>
    <div id="infobulle" class="infobulle" hidden></div>
  </main>`);
  const panneau = el(`<aside class="panneau" id="panneau">
    <section id="encartA"></section>
    <section id="encartB"></section>
    <section id="lieu"></section>
    <section id="lieux" class="encart"></section>
    <section id="indicateurs"></section>
    <section id="cellule" class="encart"><h3>Cellule</h3><p class="discret">Cliquez sur une cellule de la grille.</p></section>
    <section class="encart discret petit">
      <p><strong>PK</strong> : distance mesurée par nous le long de l'axe du canal depuis l'extrémité ouest du bassin de la Villette
      (côté Rotonde). Ce n'est pas le PK officiel de navigation. Longueur de l'axe étudié : ${fmtKm(d.longueur_m)} km. ${badge('FAIT')}</p>
      <p>Époques = instantanés distincts : aucune interpolation entre elles.</p>
    </section>
  </aside>`);
  // Statut affiché selon la provenance réelle des cellules colorées
  let nHumain = 0; let nIA = 0;
  for (const ep of d.epoques) for (const f of d.grille.features) {
    if (sansDonnee(ep, f.properties.segment)) continue;
    const l = lectureAffichee(d, ep.id, f.properties.id);
    if (l) { if (l.ia) nIA++; else nHumain++; }
  }
  const statutDiag = [nHumain ? `${badge('INTERPRÉTATION')} <span class="discret petit">${nHumain} validée(s)</span>` : '',
    nIA ? `${badge('EXTRAPOLATION', LIBELLE_IA)} <span class="discret petit">${nIA} non validée(s)</span>` : ''].filter(Boolean).join(' ') || badge('INTERPRÉTATION');
  const bandeDiag = el(`<section class="bande-diagramme" id="diagramme" aria-label="Diagramme du canal déroulé">
    <div class="diag-entete">
      <strong>Canal déroulé</strong>
      <span class="discret petit">usage par cellule, époque et rive</span> ${statutDiag}
      <span class="discret petit">· PK = notre mesure depuis la Rotonde · limites communales ${badge('FAIT')}</span>
      <button class="btn btn-clair" id="btnDiag" aria-expanded="true">Masquer</button>
    </div>
    <div class="diag-corps"></div>
  </section>`);
  bandeDiag.querySelector('.diag-entete')!.after(legendeDiagramme());
  racine.append(entete, zone, panneau, bandeDiag);
  if (d.fictif) {
    zone.append(el('<div class="banniere-fictif" role="alert">DONNÉES FICTIVES — jeu de test (?fictif=1), sans rapport avec le terrain</div>'));
  }
  panneau.querySelector('#indicateurs')!.replaceChildren(panneauIndicateurs(d));

  const cA = creerCarte(zone.querySelector('#carteA')!, d, { attribution: 'bottom-left', avecLectureIA: true });
  const cB = creerCarte(zone.querySelector('#carteB')!, d, { avecLectureIA: true });
  synchroniser([cA.map, cB.map]);
  // Le conteneur n'a sa taille définitive qu'après la mise en page : on recadre au chargement.
  cB.map.once('load', () => { cA.map.resize(); cB.map.resize(); cB.map.fitBounds(emprise(d), { padding: 30, duration: 0 }); });
  cA.setEpoque(epA);
  cB.setEpoque(epB);

  // --- volet glissant
  const volet = zone.querySelector<HTMLElement>('#volet')!;
  const divB = zone.querySelector<HTMLElement>('#carteB')!;
  let pos = 0.5;
  const appliquerVolet = () => {
    const w = zone.clientWidth;
    if (!comparer) {
      // une seule époque : la carte de droite occupe tout l'écran (époque « Gauche »)
      divB.style.clipPath = 'none';
      volet.hidden = true;
      return;
    }
    volet.hidden = false;
    const x = Math.round(pos * w);
    divB.style.clipPath = `inset(0 0 0 ${x}px)`;
    volet.style.left = `${x}px`;
  };
  const glisser = (clientX: number) => {
    const r = zone.getBoundingClientRect();
    pos = Math.min(0.98, Math.max(0.02, (clientX - r.left) / r.width));
    appliquerVolet();
  };
  volet.addEventListener('pointerdown', (e) => {
    volet.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => glisser(ev.clientX);
    const up = () => { volet.removeEventListener('pointermove', move); volet.removeEventListener('pointerup', up); };
    volet.addEventListener('pointermove', move);
    volet.addEventListener('pointerup', up);
  });
  volet.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') { pos = Math.max(0.02, pos - 0.05); appliquerVolet(); }
    if (e.key === 'ArrowRight') { pos = Math.min(0.98, pos + 0.05); appliquerVolet(); }
  });
  new ResizeObserver(appliquerVolet).observe(zone);

  // --- mise à jour des époques / encarts
  const majEtiquettes = () => {
    const a = zone.querySelector<HTMLElement>('#etqA')!;
    const b = zone.querySelector<HTMLElement>('#etqB')!;
    zone.classList.toggle('simple', !comparer);
    if (comparer) {
      a.textContent = `${epA.id} · ${epA.libelle}`; a.hidden = false;
      b.textContent = `${epB.id} · ${epB.libelle}`;
      cB.setEpoque(epB);
    } else {
      a.hidden = true;
      b.textContent = `${epA.id} · ${epA.libelle}`;
      cB.setEpoque(epA); // carte plein écran = époque choisie à gauche
    }
    cA.setEpoque(epA);
    (entete.querySelector('#ctlB') as HTMLElement).hidden = !comparer;
    panneau.querySelector('#encartA')!.replaceChildren(encartSource(epA, d, comparer ? 'Gauche' : ''));
    const encB = panneau.querySelector('#encartB')!;
    if (comparer) encB.replaceChildren(encartSource(epB, d, 'Droite')); else encB.replaceChildren();
    const q = new URLSearchParams(location.search);
    q.set('a', epA.id); q.set('b', epB.id); q.set('comparer', comparer ? '1' : '0');
    history.replaceState(null, '', `?${q.toString()}`);
    appliquerVolet();
  };
  entete.querySelector<HTMLSelectElement>('#selA')!.addEventListener('change', (e) => {
    epA = dispo.find((x) => x.id === (e.target as HTMLSelectElement).value)!; majEtiquettes();
  });
  entete.querySelector<HTMLSelectElement>('#selB')!.addEventListener('change', (e) => {
    epB = dispo.find((x) => x.id === (e.target as HTMLSelectElement).value)!; majEtiquettes();
  });
  entete.querySelector<HTMLInputElement>('#chkComparer')!.addEventListener('change', (e) => {
    comparer = (e.target as HTMLInputElement).checked; majEtiquettes();
  });
  entete.querySelector<HTMLInputElement>('#chkGrille')!.addEventListener('change', (e) => {
    const v = (e.target as HTMLInputElement).checked; cA.setGrilleVisible(v); cB.setGrilleVisible(v);
  });
  const btnP = entete.querySelector<HTMLButtonElement>('#btnPanneau')!;
  const basculerPanneau = (ouvert?: boolean) => {
    const o = ouvert ?? panneau.classList.contains('replie');
    panneau.classList.toggle('replie', !o);
    btnP.setAttribute('aria-expanded', String(o));
    setTimeout(() => { cA.map.resize(); cB.map.resize(); appliquerVolet(); }, 220);
  };
  btnP.addEventListener('click', () => basculerPanneau());
  if (window.matchMedia('(max-width: 700px)').matches) basculerPanneau(false);
  entete.querySelector('#btnSources')!.addEventListener('click', () => panneauSources(d));
  entete.querySelector('#btnPassages')!.addEventListener('click', () => ouvrirPassages(d, {
    voirSurCarte(a: string, b: string) {
      // place l'époque de départ à gauche et celle d'arrivée à droite, volet de comparaison actif
      const eA = dispo.find((x) => x.id === a); const eB = dispo.find((x) => x.id === b);
      if (!eA || !eB) return;
      epA = eA; epB = eB; comparer = true;
      entete.querySelector<HTMLSelectElement>('#selA')!.value = a;
      entete.querySelector<HTMLSelectElement>('#selB')!.value = b;
      entete.querySelector<HTMLInputElement>('#chkComparer')!.checked = true;
      majEtiquettes();
    },
  }));

  // --- survol / clic sur la grille (sur la carte du dessus)
  const bulle = zone.querySelector<HTMLElement>('#infobulle')!;
  const carteSous = (x: number): CarteEpoque => (comparer && x < pos * zone.clientWidth ? cA : cB);
  const surCellule = (e: MapLayerMouseEvent) => {
    const f = e.features?.[0];
    if (!f) return;
    cA.surbrillance(f.id as number); cB.surbrillance(f.id as number);
    const p = f.properties as Record<string, unknown>;
    const ep = carteSous(e.point.x).epoque!;
    const a = lectureAffichee(d, ep.id, String(p.id));
    bulle.hidden = false;
    bulle.style.left = `${e.point.x + 14}px`;
    bulle.style.top = `${e.point.y + 14}px`;
    bulle.innerHTML = `<strong>${p.id}</strong> · PK ${fmtKm(Number(p.pk_debut))}–${fmtKm(Number(p.pk_fin))} km · rive ${p.rive}<br>${p.commune}`
      + `<br>${ep.id} : ${sansDonnee(ep, Number(p.segment)) ? 'pas de donnée' : a ? `${esc(classe(a.classe)?.court ?? '')} ${a.ia ? badge('EXTRAPOLATION', LIBELLE_IA) : badge('INTERPRÉTATION')}` : 'non annotée'}`;
    window.dispatchEvent(new CustomEvent('ourcq:survol', { detail: { id: p.id } }));
  };
  // la carte B est au-dessus : elle reçoit les événements
  cB.map.on('mousemove', 'grille-fill', surCellule);
  cB.map.on('mouseleave', 'grille-fill', () => {
    bulle.hidden = true; cA.surbrillance(null); cB.surbrillance(null);
    window.dispatchEvent(new CustomEvent('ourcq:survol', { detail: { id: null } }));
  });
  cB.map.on('click', 'grille-fill', (e) => {
    const f = e.features?.[0];
    if (!f) return;
    const ep = carteSous(e.point.x).epoque!;
    panneau.querySelector('#cellule')!.replaceChildren(ficheCellule(d, f.properties as Record<string, unknown>, ep));
    if (panneau.classList.contains('replie')) basculerPanneau(true);
  });
  // --- lieux clés : liste + fiche
  const ouvrirLieu = (id: string, voler = false) => {
    const poi = d.pois.find((x) => x.id === id);
    if (!poi) return;
    const sec = panneau.querySelector('#lieu')!;
    sec.replaceChildren(ficheLieu(poi, d));
    if (voler) cB.map.flyTo({ center: poi.coords, zoom: Math.max(cB.map.getZoom(), 15), duration: 700 });
    if (panneau.classList.contains('replie')) basculerPanneau(true);
    (sec as HTMLElement).scrollIntoView({ block: 'start', behavior: 'smooth' });
    window.dispatchEvent(new CustomEvent('ourcq:poi', { detail: { id } }));
  };
  const lieux = panneau.querySelector<HTMLElement>('#lieux')!;
  if (d.pois.length) {
    lieux.innerHTML = `<h3>Lieux clés</h3><ul class="liste-lieux">${d.pois.map((p) => `<li><button class="lien" data-poi="${esc(p.id)}">${esc(p.nom)}</button></li>`).join('')}</ul>`;
    lieux.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-poi]');
      if (b) ouvrirLieu(b.dataset.poi!, true);
    });
  } else lieux.hidden = true;
  cB.map.on('click', 'pois', (e) => {
    const id = e.features?.[0]?.properties?.id;
    if (id) ouvrirLieu(String(id));
  });
  for (const l of ['grille-fill', 'pois']) {
    cB.map.on('mouseenter', l, () => { cB.map.getCanvas().style.cursor = 'pointer'; });
    cB.map.on('mouseleave', l, () => { cB.map.getCanvas().style.cursor = ''; });
  }

  // --- diagramme espace-temps ↔ carte
  const indexCellule = new Map(d.grille.features.map((f, i) => [f.properties.id, i]));
  const centrerSur = (id: string) => {
    const f = d.grille.features[indexCellule.get(id) ?? -1];
    if (!f) return;
    let [x0, y0, x1, y1] = [180, 90, -180, -90];
    const anneaux = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    for (const poly of anneaux) for (const [x, y] of poly[0]) {
      x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
    }
    cB.map.fitBounds([[x0, y0], [x1, y1]], { padding: 60, maxZoom: 17, duration: 600 });
  };
  const diagramme = creerDiagramme(bandeDiag.querySelector('.diag-corps')!, d, {
    clic(c: CellProps, ep: Epoque) {
      if (!ep.disponible) return;
      // « à cette époque » : on passe en vue simple sur l'époque cliquée
      epA = ep; comparer = false;
      entete.querySelector<HTMLSelectElement>('#selA')!.value = ep.id;
      entete.querySelector<HTMLInputElement>('#chkComparer')!.checked = false;
      majEtiquettes();
      centrerSur(c.id);
      const i = indexCellule.get(c.id) ?? null;
      cA.surbrillance(i); cB.surbrillance(i);
      panneau.querySelector('#cellule')!.replaceChildren(ficheCellule(d, c as unknown as Record<string, unknown>, ep));
      if (!window.matchMedia('(max-width: 700px)').matches && panneau.classList.contains('replie')) basculerPanneau(true);
    },
    survol(c: CellProps | null) {
      const i = c ? indexCellule.get(c.id) ?? null : null;
      cA.surbrillance(i); cB.surbrillance(i);
    },
  });
  window.addEventListener('ourcq:survol', (e) => diagramme.surligner((e as CustomEvent<{ id: string | null }>).detail.id));
  const btnDiag = bandeDiag.querySelector<HTMLButtonElement>('#btnDiag')!;
  btnDiag.addEventListener('click', () => {
    const replie = bandeDiag.classList.toggle('replie');
    btnDiag.textContent = replie ? 'Afficher' : 'Masquer';
    btnDiag.setAttribute('aria-expanded', String(!replie));
    setTimeout(() => { cA.map.resize(); cB.map.resize(); appliquerVolet(); }, 50);
  });

  majEtiquettes();
  // exposé pour les tests
  (window as unknown as { ourcq: unknown }).ourcq = { cartes: [cA, cB], donnees: d, diagramme };
}

function encartSource(ep: Epoque, d: Donnees, cote: string): HTMLElement {
  const src = d.sources[ep.couche.source];
  const avert = ep.avertissements.map((a) => `<li>${esc(a.texte)} ${badge(a.statut)}</li>`).join('');
  const lic = ep.couche.licence
    ? `${ep.couche.licence_url ? `<a href="${esc(ep.couche.licence_url)}" target="_blank" rel="noopener">${esc(ep.couche.licence)}</a>` : esc(ep.couche.licence)}`
    : 'non indiquée';
  const sansDon = ep.couverture.segments_sans_donnee.length;
  return el(`<div class="encart">
    <h3>Source de cette époque${cote ? ` <span class="discret">(${cote})</span>` : ''}</h3>
    <p class="ep-titre"><span class="pastille">${ep.id}</span> ${esc(ep.libelle)}</p>
    <dl>
      <dt>Source</dt><dd>${esc(ep.couche.titre)} ${badge('FAIT')}<br><span class="discret">${esc(src?.producteur ?? '')} · couche <code>${esc(ep.couche.id)}</code></span></dd>
      <dt>Dates</dt><dd>${esc(ep.dates.texte)} ${badge(ep.dates.statut)}${ep.dates.detail ? `<br><span class="discret">${esc(ep.dates.detail)}</span>` : ''}</dd>
      <dt>Licence</dt><dd>${lic}${ep.couche.licence_a_confirmer ? ' <span class="alerte">à confirmer</span>' : ''}</dd>
      <dt>Couverture</dt><dd>${ep.couverture.etat === 'complete' ? 'tout le corridor' : `partielle : ${sansDon} segment(s) sans donnée (hachurés)`} ${badge('FAIT')}</dd>
    </dl>
    ${avert ? `<ul class="avert">${avert}</ul>` : ''}
    <p class="discret petit">${src ? `${lienSource(src)} · consulté le ${esc(src.consulte_le)}` : ''}</p>
  </div>`);
}

function ficheCellule(d: Donnees, p: Record<string, unknown>, epActive: Epoque): HTMLElement {
  const lignes = d.epoques.map((ep) => {
    if (sansDonnee(ep, Number(p.segment))) return `<tr><td>${ep.id}</td><td colspan="2" class="hachure">pas de donnée</td></tr>`;
    const a = annotationValidee(d, ep.id, String(p.id));
    if (!a) {
      const s = ep.id === 'E5' ? d.suggestions.cellules[String(p.id)] : undefined;
      const l = lectureIA(d, ep.id, String(p.id));
      const props: string[] = [];
      if (s) props.push(`<em>${esc(classe(s.classe)?.court ?? '')}</em> ${badge('EXTRAPOLATION', 'suggestion automatique')}`);
      if (l) props.push(`<em>${esc(classe(l.classe)?.court ?? '')}</em> ${badge('EXTRAPOLATION', 'lecture IA, faible confiance')}`);
      return `<tr><td>${ep.id}</td><td colspan="2">${props.length ? `${props.join('<br>')}<br><span class="discret">non validée par un humain</span>` : 'non annotée'}</td></tr>`;
    }
    const c = classe(a.classe);
    const c2 = classe(a.classe2 ?? null);
    return `<tr${ep.id === epActive.id ? ' class="actif"' : ''}><td>${ep.id}</td><td><span class="carre" style="background:${c?.couleur}"></span>${esc(c?.court ?? '')}${c2 ? ` <span class="discret">+ ${esc(c2.court)}</span>` : ''}</td><td>${badge('INTERPRÉTATION')} <span class="discret">${esc(a.confiance ?? '')}</span>${a.note ? `<br><span class="discret">${esc(a.note)}</span>` : ''}</td></tr>`;
  }).join('');
  return el(`<div><h3>Cellule ${esc(String(p.id))}</h3>
    <p>PK ${fmtKm(Number(p.pk_debut))} → ${fmtKm(Number(p.pk_fin))} km · rive ${esc(String(p.rive))} · ${esc(String(p.commune))}
    <span class="discret">(commune majoritaire, ${Math.round(Number(p.part_commune) * 100)} %)</span> ${badge('FAIT')}</p>
    <table class="tab-cellule"><thead><tr><th>Époque</th><th>Usage</th><th>Statut</th></tr></thead><tbody>${lignes}</tbody></table></div>`);
}

function ficheLieu(p: Poi, d: Donnees): HTMLElement {
  const eps = p.epoques.map((id) => d.epoques.find((e) => e.id === id)).filter(Boolean)
    .map((e) => `<span class="pastille" title="${esc(e!.libelle)}">${e!.id}</span>`).join(' ');
  const src = p.sources.map((s) => `<li><a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.titre)}</a> <span class="discret">· consulté le ${esc(s.consulte_le)}</span></li>`).join('');
  const res = (p.reserves ?? []).map((r) => `<li>${esc(r)}</li>`).join('');
  return el(`<div class="encart fiche-lieu">
    <h3>${esc(p.nom)}</h3>
    <p>${esc(p.texte)} ${badge(p.statut)}</p>
    <p class="petit">Époques concernées : ${eps} ${badge('EXTRAPOLATION', 'déduit des dates')}</p>
    ${p.coords_note ? `<p class="petit discret">Position : ${esc(p.coords_note)} ${badge(p.coords_statut ?? 'FAIT')}</p>` : ''}
    ${res ? `<p class="petit"><strong>Réserves</strong></p><ul class="avert">${res}</ul>` : ''}
    <p class="petit"><strong>Sources</strong></p><ul class="avert">${src}</ul>
  </div>`);
}
