// Contrôle qualité de la build : captures (carte, volet de comparaison, diagramme, fiche de lieu, passages)
// sur ordinateur (1440 px) et mobile (390 px), et relevé des erreurs console.
// Usage : node tests/e2e/qa.cjs <url> <dossier_sortie>
const { chromium } = require('playwright');
const fs = require('fs');
(async () => {
  const [url, dossier] = [process.argv[2] || 'http://127.0.0.1:4173/', process.argv[3] || 'docs/captures'];
  fs.mkdirSync(dossier, { recursive: true });
  const browser = await chromium.launch();
  const erreurs = [];
  const bilan = [];
  let annulees = 0;
  for (const [nom, vp] of [['bureau', { width: 1440, height: 900 }], ['mobile', { width: 390, height: 844 }]]) {
    const page = await browser.newPage({ viewport: vp, deviceScaleFactor: 2 });
    page.on('console', (m) => { if (m.type() === 'error') erreurs.push(`[${nom}] ${m.text()}`); });
    page.on('pageerror', (e) => erreurs.push(`[${nom}] pageerror ${e.message}`));
    // Les tuiles annulées par MapLibre lors d'un déplacement (net::ERR_ABORTED) ne sont pas des erreurs.
    page.on('requestfailed', (r) => {
      if (r.failure()?.errorText === 'net::ERR_ABORTED') { annulees++; return; }
      erreurs.push(`[${nom}] requête échouée ${r.url().slice(0, 140)} ${r.failure()?.errorText}`);
    });
    const mobile = nom === 'mobile';

    // 1. Carte (vue simple, époque de 1949)
    await page.goto(`${url}?a=E3&b=E5`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(14000);
    await page.screenshot({ path: `${dossier}/carte_${nom}.jpg`, quality: 80 });

    // 2. Volet de comparaison
    await page.check('#chkComparer');
    await page.waitForTimeout(10000);
    await page.screenshot({ path: `${dossier}/comparaison_${nom}.jpg`, quality: 80 });
    bilan.push(`${nom} comparaison : volet visible = ${await page.isVisible('#volet')}`);
    await page.uncheck('#chkComparer');

    // 3. Diagramme
    const diag = page.locator('#diagramme');
    await diag.scrollIntoViewIfNeeded();
    await page.waitForTimeout(800);
    await diag.screenshot({ path: `${dossier}/diagramme_${nom}.jpg`, quality: 80 });
    const n = await page.locator('rect.diag-cel[data-statut]').count();
    bilan.push(`${nom} diagramme : ${n} cellules colorées`);

    // 4. Fiche d'un lieu clé
    if (mobile && await page.locator('#panneau.replie').count()) await page.click('#btnPanneau');
    await page.waitForTimeout(500);
    const lieu = page.locator('[data-poi]').nth(3);
    await lieu.scrollIntoViewIfNeeded();
    await lieu.click();
    await page.waitForTimeout(12000);
    await page.screenshot({ path: `${dossier}/fiche_${nom}.jpg`, quality: 80 });
    bilan.push(`${nom} fiche : ${(await page.locator('#lieu').innerText()).split('\n')[0]}`);

    // 5. Passages entre époques (graphique de flux, après la fin de l'animation)
    if (mobile && !(await page.locator('#panneau.replie').count())) await page.click('#btnPanneau');
    await page.click('#btnPassages');
    await page.waitForTimeout(1800);
    await page.screenshot({ path: `${dossier}/passages_${nom}.jpg`, quality: 80 });
    await page.click('.pas-etape >> nth=3');
    await page.waitForTimeout(1800);
    bilan.push(`${nom} passages : ${await page.locator('.pas-ruban').count()} rubans (E4→E5), ${await page.locator('.pas-case').count()} cases`);
    await page.click('.pas-carte');
    await page.waitForTimeout(500);
    bilan.push(`${nom} passages → carte : comparer=${await page.isChecked('#chkComparer')} ${await page.inputValue('#selA')}/${await page.inputValue('#selB')}`);
    await page.close();
  }
  await browser.close();
  console.log(bilan.join('\n'));
  console.log(`${annulees} tuile(s) annulée(s) par la carte pendant les déplacements (normal)`);
  console.log(erreurs.length ? erreurs.join('\n') : 'aucune erreur console');
  process.exitCode = erreurs.length ? 1 : 0;
})();
