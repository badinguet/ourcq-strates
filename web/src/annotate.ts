// Mode annotation (?mode=annotation, serveur de dev uniquement).
// Image de l'époque en grand, cellule courante surlignée, raccourcis clavier, sauvegarde fichier + localStorage.
import { fmtKm, lectureIA, sansDonnee, type Annotation, type AnnotationsFile, type CellProps, type Confiance, type Donnees, type Epoque } from './data';
import { creerCarte } from './mapview';
import { CLASSES, CONFIANCES, classe } from './classes';
import { badge, el, esc } from './ui';
import type { Feature, MultiPolygon, Polygon } from 'geojson';

const CLE_LOCALE = 'ourcq-strates:annotations';

type Cellule = Feature<Polygon | MultiPolygon, CellProps>;

function bboxCellule(f: Cellule): [[number, number], [number, number]] {
  let [x0, y0, x1, y1] = [180, 90, -180, -90];
  const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
  for (const poly of polys) for (const ring of poly) for (const [x, y] of ring) {
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  }
  return [[x0, y0], [x1, y1]];
}

/** Fusionne le fichier serveur et la copie locale : on garde, cellule par cellule, la version la plus récente. */
function fusionner(fichier: AnnotationsFile, locale: AnnotationsFile | null): { ann: AnnotationsFile; restaurees: number } {
  const ann: AnnotationsFile = { version: 1, maj: fichier.maj, annotations: structuredClone(fichier.annotations ?? {}) };
  let restaurees = 0;
  if (!locale?.annotations) return { ann, restaurees };
  for (const [ep, cells] of Object.entries(locale.annotations)) {
    ann.annotations[ep] ??= {};
    for (const [id, a] of Object.entries(cells)) {
      const f = ann.annotations[ep][id];
      if (!f || (a.maj && (!f.maj || a.maj > f.maj))) { ann.annotations[ep][id] = a; restaurees++; }
    }
  }
  return { ann, restaurees };
}

export function lancerAnnotation(racine: HTMLElement, d: Donnees) {
  const epoques = d.epoques.filter((e) => e.disponible);
  const params = new URLSearchParams(location.search);
  let ep: Epoque = epoques.find((e) => e.id === params.get('epoque')) ?? epoques[0];
  // ordre : segment par segment, rive nord puis rive sud (même vue à l'écran)
  const cellules = [...d.grille.features].sort((a, b) =>
    a.properties.segment - b.properties.segment || a.properties.rive.localeCompare(b.properties.rive)) as Cellule[];
  let i = Math.max(0, cellules.findIndex((c) => c.properties.id === params.get('cellule')));

  let locale: AnnotationsFile | null = null;
  try { locale = JSON.parse(localStorage.getItem(CLE_LOCALE) || 'null'); } catch { locale = null; }
  const { ann, restaurees } = fusionner(d.annotations, locale);
  d.annotations = ann; // la carte lit d.annotations pour colorer les cellules validées

  let brouillon: Annotation = { classe: null, valide: false };
  let modeSecondaire = false;
  let largeur = 'proche' as 'proche' | 'large';

  racine.innerHTML = '';
  const entete = el(`<header class="entete">
    <div class="titre"><strong>Ourcq, strates — annotation</strong><span class="sous-titre">mode développement</span></div>
    <div class="controles">
      <label class="ctl"><span>Époque</span><select id="selEp">${epoques.map((e) => `<option value="${e.id}">${e.id} · ${esc(e.libelle)}</option>`).join('')}</select></label>
      <span id="etat" class="etat-sauvegarde">—</span>
      <button class="btn" id="btnExport">Exporter JSON</button>
      <label class="btn" for="fichierImport">Importer JSON</label><input type="file" id="fichierImport" accept="application/json" hidden />
      <a class="btn" href="./">Quitter</a>
    </div>
  </header>`);
  const zone = el(`<main class="zone-carte"><div id="carteAnn" class="carte"></div><div class="etiquette etiquette-a" id="etqAnn"></div></main>`);
  const panneau = el(`<aside class="panneau panneau-ann">
    <section class="encart" id="progression"></section>
    <section class="encart" id="courante"></section>
    <section class="encart" id="saisie"></section>
    <section class="encart petit" id="aide">
      <h3>Raccourcis</h3>
      <ul class="raccourcis">
        <li><kbd>1</kbd>–<kbd>7</kbd>, <kbd>0</kbd> : classe dominante (touches du haut ou pavé numérique)</li>
        <li><kbd>S</kbd> puis chiffre : classe secondaire · <kbd>S</kbd> <kbd>S</kbd> : l'effacer</li>
        <li><kbd>Q</kbd> sûr · <kbd>W</kbd> probable · <kbd>E</kbd> incertain → valide et passe à la suivante</li>
        <li><kbd>Entrée</kbd> : valider (ou accepter la suggestion proposée : BD TOPO pour E5, lecture IA sinon) et passer à la suivante</li>
        <li><kbd>←</kbd> <kbd>→</kbd> : cellule précédente / suivante · <kbd>U</kbd> : prochaine non annotée</li>
        <li><kbd>N</kbd> : écrire une note (<kbd>Échap</kbd> pour sortir) · <kbd>Suppr</kbd> : effacer la cellule</li>
        <li><kbd>Pg↑</kbd> <kbd>Pg↓</kbd> : époque précédente / suivante · <kbd>Z</kbd> : vue proche / large · <kbd>H</kbd> : masquer grille, axe et limites</li>
      </ul>
    </section>
  </aside>`);
  racine.append(entete, zone, panneau);
  (entete.querySelector('#selEp') as HTMLSelectElement).value = ep.id;

  const carte = creerCarte(zone.querySelector('#carteAnn')!, d);
  carte.setEpoque(ep);
  let grilleVisible = true;

  // ------------------------------------------------------------------ sauvegarde
  const etat = entete.querySelector<HTMLElement>('#etat')!;
  let minuterie: number | undefined;
  const sauverLocal = () => localStorage.setItem(CLE_LOCALE, JSON.stringify(ann));
  const sauver = () => {
    sauverLocal();
    etat.textContent = 'enregistrement…';
    clearTimeout(minuterie);
    minuterie = window.setTimeout(async () => {
      try {
        const r = await fetch('/api/annotations', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(ann) });
        const j = await r.json();
        if (!j.ok) throw new Error(j.erreur);
        ann.maj = j.maj;
        etat.textContent = `enregistré dans data/annotations.json à ${new Date().toLocaleTimeString('fr-FR')}`;
        etat.className = 'etat-sauvegarde ok';
      } catch (e) {
        etat.textContent = `échec de l'écriture du fichier (copie locale conservée) : ${e}`;
        etat.className = 'etat-sauvegarde ko';
      }
    }, 400);
  };
  if (restaurees) {
    etat.textContent = `${restaurees} annotation(s) restaurée(s) depuis la copie locale`;
    sauver();
  }

  entete.querySelector('#btnExport')!.addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(ann, null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `annotations-ourcq-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  });
  entete.querySelector<HTMLInputElement>('#fichierImport')!.addEventListener('change', async (e) => {
    const f = (e.target as HTMLInputElement).files?.[0];
    if (!f) return;
    try {
      const j = JSON.parse(await f.text()) as AnnotationsFile;
      if (!j.annotations || typeof j.annotations !== 'object') throw new Error('clé « annotations » absente');
      const n = Object.values(j.annotations).reduce((s, c) => s + Object.keys(c).length, 0);
      if (!confirm(`Importer ${n} annotation(s) ? Les annotations actuelles des mêmes cellules seront remplacées.`)) return;
      for (const [k, cells] of Object.entries(j.annotations)) {
        ann.annotations[k] ??= {};
        Object.assign(ann.annotations[k], cells);
      }
      sauver();
      carte.rafraichirGrille();
      afficher();
    } catch (err) {
      alert(`Import impossible : ${err}`);
    }
  });

  // ------------------------------------------------------------------ affichage
  const cell = () => cellules[i];
  const annCourante = (): Annotation | undefined => ann.annotations[ep.id]?.[cell().properties.id];
  const suggestion = () => (ep.id === 'E5' ? d.suggestions.cellules[cell().properties.id] : undefined);
  const lecture = () => (sansDonnee(ep, cell().properties.segment) ? undefined : lectureIA(d, ep.id, cell().properties.id));

  const chargerBrouillon = () => {
    const a = annCourante();
    brouillon = a ? { ...a } : { classe: null, valide: false };
    modeSecondaire = false;
  };

  const progression = () => {
    const lignes = epoques.map((e) => {
      const total = cellules.filter((c) => !sansDonnee(e, c.properties.segment)).length;
      const faites = cellules.filter((c) => !sansDonnee(e, c.properties.segment) && ann.annotations[e.id]?.[c.properties.id]?.valide).length;
      const pct = total ? Math.round((100 * faites) / total) : 0;
      return `<div class="prog ${e.id === ep.id ? 'actif' : ''}"><span>${e.id}</span><div class="barre"><div style="width:${pct}%"></div></div><span>${faites}/${total}</span></div>`;
    }).join('');
    panneau.querySelector('#progression')!.innerHTML = `<h3>Progression par époque</h3>${lignes}`;
  };

  const afficher = () => {
    const c = cell();
    const p = c.properties;
    const nd = sansDonnee(ep, p.segment);
    const a = annCourante();
    const s = suggestion();
    const l = lecture();
    zone.querySelector('#etqAnn')!.textContent = `${ep.id} · ${ep.libelle} — ${ep.dates.texte}`;
    const avert = ep.avertissements.map((x) => `<li>${esc(x.texte)} ${badge(x.statut)}</li>`).join('');
    panneau.querySelector('#courante')!.innerHTML = `
      <h3>Cellule ${esc(p.id)} <span class="discret">(${i + 1}/${cellules.length})</span></h3>
      <p>PK ${fmtKm(p.pk_debut)} → ${fmtKm(p.pk_fin)} km · rive <strong>${p.rive}</strong> · ${esc(p.commune)}</p>
      ${avert ? `<ul class="avert">${avert}</ul>` : ''}
      ${nd ? '<p class="hachure bloc">Pas de donnée pour cette époque sur ce segment : passez à la suivante (→).</p>' : ''}
      ${a?.valide ? `<p>Enregistré : ${badge('INTERPRÉTATION')} ${esc(classe(a.classe)?.court ?? '')}${a.classe2 != null ? ` + ${esc(classe(a.classe2)?.court ?? '')}` : ''} · ${esc(a.confiance ?? '')}</p>` : ''}
      ${s ? `<div class="suggestion"><p>${badge('EXTRAPOLATION', 'suggestion automatique')}${a?.valide ? ' <span class="discret">(remplacée par votre annotation)</span>' : ''}</p>
        <p><span class="carre" style="background:${classe(s.classe)?.couleur}"></span><strong>${esc(classe(s.classe)?.court ?? '')}</strong>
        ${s.classe2 != null ? ` + ${esc(classe(s.classe2)?.court ?? '')}` : ''} · confiance proposée : ${esc(s.confiance)}</p>
        <p class="discret petit">Parts de surface : ${Object.entries(s.parts).sort((x, y) => y[1] - x[1]).map(([k, v]) => `${esc(classe(Number(k))?.court ?? k)} ${Math.round(v * 100)} %`).join(' · ') || '—'}
        ${s.indices && (s.indices as Record<string, unknown>).bati_annee_mediane ? `<br>Bâti (APUR) : année médiane ${(s.indices as Record<string, number>).bati_annee_mediane}, ${Math.round(100 * (s.indices as Record<string, number>).part_bati_depuis_2000)} % depuis 2000` : ''}</p>
        <p class="petit"><kbd>Entrée</kbd> pour l'accepter (elle devient une INTERPRÉTATION validée).</p></div>` : ''}
      ${l ? `<div class="suggestion ia"><p>${badge('EXTRAPOLATION', 'lecture IA, faible confiance')}${a?.valide ? ' <span class="discret">(remplacée par votre annotation)</span>' : ''}</p>
        <p><span class="carre" style="background:${classe(l.classe)?.couleur}"></span><strong>${esc(classe(l.classe)?.court ?? '')}</strong>
        ${l.classe2 != null ? ` + ${esc(classe(l.classe2)?.court ?? '')}` : ''} · confiance proposée : ${esc(l.confiance)}</p>
        ${l.note ? `<p class="discret petit">« ${esc(l.note)} »</p>` : ''}
        <p class="petit">${s ? 'Pour comparaison seulement (Entrée accepte la suggestion BD TOPO ci-dessus).' : "<kbd>Entrée</kbd> pour l'accepter telle quelle, ou tapez la bonne classe. Vérifiez sur l'image : cette lecture n'a été contrôlée par personne."}</p></div>` : ''}`;
    const boutons = CLASSES.map((k) => `<button class="cls ${brouillon.classe === k.code ? 'sel' : ''} ${brouillon.classe2 === k.code ? 'sel2' : ''}" data-code="${k.code}" ${nd ? 'disabled' : ''}>
      <span class="carre" style="background:${k.couleur}"></span><kbd>${k.code}</kbd> ${esc(k.libelle)}</button>`).join('');
    const confs = CONFIANCES.map((k) => `<button class="conf ${brouillon.confiance === k.valeur ? 'sel' : ''}" data-conf="${k.valeur}" ${nd ? 'disabled' : ''}><kbd>${k.cle.toUpperCase()}</kbd> ${k.valeur}</button>`).join('');
    panneau.querySelector('#saisie')!.innerHTML = `
      <h3>Saisie ${modeSecondaire ? '<span class="alerte">— classe secondaire : tapez un chiffre</span>' : ''}</h3>
      <div class="classes">${boutons}</div>
      <div class="confiances">${confs}</div>
      <label class="note">Note <textarea id="note" rows="2" ${nd ? 'disabled' : ''}>${esc(brouillon.note ?? '')}</textarea></label>
      <div class="nav"><button class="btn-c" id="prec">← Précédente</button><button class="btn-c" id="valider" ${nd ? 'disabled' : ''}>Valider ↵</button><button class="btn-c" id="suiv">Suivante →</button></div>`;
    panneau.querySelectorAll<HTMLButtonElement>('button.cls').forEach((b) => b.addEventListener('click', () => choisirClasse(Number(b.dataset.code))));
    panneau.querySelectorAll<HTMLButtonElement>('button.conf').forEach((b) => b.addEventListener('click', () => choisirConfiance(b.dataset.conf as Confiance)));
    panneau.querySelector('#prec')!.addEventListener('click', () => aller(i - 1));
    panneau.querySelector('#suiv')!.addEventListener('click', () => aller(i + 1));
    panneau.querySelector('#valider')!.addEventListener('click', () => valider());
    const note = panneau.querySelector<HTMLTextAreaElement>('#note')!;
    note.addEventListener('input', () => { brouillon.note = note.value; });
    note.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { note.blur(); e.stopPropagation(); }
    });
    progression();
    carte.surbrillance(c.id as number);
    const q = new URLSearchParams(location.search);
    q.set('epoque', ep.id); q.set('cellule', p.id);
    history.replaceState(null, '', `?${q.toString()}`);
  };

  const cadrer = () => {
    const b = bboxCellule(cell());
    const z = zone.getBoundingClientRect();
    const pad = largeur === 'proche' ? Math.min(z.width, z.height) * 0.12 : Math.min(z.width, z.height) * 0.38;
    carte.map.fitBounds(b, { padding: pad, duration: 300, maxZoom: Math.min(19, (ep.couche.maxzoom ?? 18) + 1) });
  };

  const aller = (j: number) => {
    i = (j + cellules.length) % cellules.length;
    chargerBrouillon();
    afficher();
    cadrer();
  };

  // ------------------------------------------------------------------ actions
  const choisirClasse = (code: number) => {
    if (sansDonnee(ep, cell().properties.segment)) return;
    if (modeSecondaire) {
      brouillon.classe2 = code === brouillon.classe ? null : code;
      modeSecondaire = false;
    } else {
      brouillon.classe = code;
      if (brouillon.classe2 === code) brouillon.classe2 = null;
    }
    afficher();
  };

  const enregistrer = (origine: Annotation['origine']) => {
    ann.annotations[ep.id] ??= {};
    ann.annotations[ep.id][cell().properties.id] = {
      classe: brouillon.classe, classe2: brouillon.classe2 ?? null, confiance: brouillon.confiance ?? 'probable',
      note: brouillon.note?.trim() || undefined, valide: true, origine, maj: new Date().toISOString(),
    };
    sauver();
    carte.rafraichirGrille();
  };

  const choisirConfiance = (c: Confiance) => {
    if (sansDonnee(ep, cell().properties.segment)) return;
    brouillon.confiance = c;
    if (brouillon.classe === null || brouillon.classe === undefined) { afficher(); return; }
    enregistrer('manuelle');
    aller(i + 1);
  };

  const valider = () => {
    if (sansDonnee(ep, cell().properties.segment)) { aller(i + 1); return; }
    const s = suggestion();
    const a = annCourante();
    if ((brouillon.classe === null || brouillon.classe === undefined) && s && !a?.valide) {
      brouillon = { ...brouillon, classe: s.classe, classe2: s.classe2, confiance: brouillon.confiance ?? s.confiance };
      enregistrer('suggestion_acceptee');
      aller(i + 1);
      return;
    }
    const l = lecture();
    if ((brouillon.classe === null || brouillon.classe === undefined) && l && !a?.valide) {
      brouillon = { ...brouillon, classe: l.classe, classe2: l.classe2, confiance: brouillon.confiance ?? l.confiance };
      enregistrer('suggestion_ia_acceptee');
      aller(i + 1);
      return;
    }
    if (brouillon.classe === null || brouillon.classe === undefined) return;
    const garde = (a?.origine === 'suggestion_acceptee' || a?.origine === 'suggestion_ia_acceptee') && !brouillon.confiance;
    enregistrer(garde ? a!.origine : 'manuelle');
    aller(i + 1);
  };

  const effacer = () => {
    delete ann.annotations[ep.id]?.[cell().properties.id];
    sauver();
    carte.rafraichirGrille();
    chargerBrouillon();
    afficher();
  };

  const prochaineNonAnnotee = () => {
    for (let k = 1; k <= cellules.length; k++) {
      const j = (i + k) % cellules.length;
      const c = cellules[j];
      if (!sansDonnee(ep, c.properties.segment) && !ann.annotations[ep.id]?.[c.properties.id]?.valide) { aller(j); return; }
    }
  };

  const changerEpoque = (delta: number | string) => {
    const k = typeof delta === 'string' ? epoques.findIndex((e) => e.id === delta) : (epoques.indexOf(ep) + delta + epoques.length) % epoques.length;
    ep = epoques[k];
    (entete.querySelector('#selEp') as HTMLSelectElement).value = ep.id;
    carte.setEpoque(ep);
    chargerBrouillon();
    afficher();
    cadrer();
  };
  entete.querySelector<HTMLSelectElement>('#selEp')!.addEventListener('change', (e) => changerEpoque((e.target as HTMLSelectElement).value));

  window.addEventListener('keydown', (e) => {
    const t = e.target as HTMLElement;
    if (t.tagName === 'TEXTAREA' || t.tagName === 'INPUT' || t.tagName === 'SELECT') return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const m = /^(Digit|Numpad)([0-7])$/.exec(e.code);
    if (m) { e.preventDefault(); choisirClasse(Number(m[2])); return; }
    const k = e.key.toLowerCase();
    const conf = CONFIANCES.find((c) => c.cle === k);
    if (conf) { e.preventDefault(); choisirConfiance(conf.valeur as Confiance); return; }
    switch (e.key) {
      case 'Enter': e.preventDefault(); valider(); return;
      case 'ArrowRight': e.preventDefault(); aller(i + 1); return;
      case 'ArrowLeft': e.preventDefault(); aller(i - 1); return;
      case 'PageDown': e.preventDefault(); changerEpoque(1); return;
      case 'PageUp': e.preventDefault(); changerEpoque(-1); return;
      case 'Delete': case 'Backspace': e.preventDefault(); effacer(); return;
    }
    if (k === 's') {
      e.preventDefault();
      if (modeSecondaire) { brouillon.classe2 = null; modeSecondaire = false; } else modeSecondaire = true;
      afficher();
    } else if (k === 'n') {
      e.preventDefault(); panneau.querySelector<HTMLTextAreaElement>('#note')?.focus();
    } else if (k === 'u') {
      e.preventDefault(); prochaineNonAnnotee();
    } else if (k === 'z') {
      e.preventDefault(); largeur = largeur === 'proche' ? 'large' : 'proche'; cadrer();
    } else if (k === 'h') {
      e.preventDefault(); grilleVisible = !grilleVisible; carte.setGrilleVisible(grilleVisible);
      for (const l of ['canal', 'communes-ligne', 'communes-casing', 'frontieres', 'bande']) {
        if (carte.map.getLayer(l)) carte.map.setLayoutProperty(l, 'visibility', grilleVisible ? 'visible' : 'none');
      }
    }
  });

  chargerBrouillon();
  carte.map.once('load', () => {
    // en annotation, les cellules déjà saisies restent lisibles : remplissage très atténué
    carte.map.setPaintProperty('grille-fill', 'fill-opacity', ['*', 0.3, ['coalesce', ['feature-state', 'opacite'], 0]]);
    carte.map.resize(); afficher(); cadrer();
  });
  afficher();
  (window as unknown as { ourcq: unknown }).ourcq = { carte, donnees: d, annotations: ann };
}
