// Captures Playwright + erreurs console. Usage : node tests/e2e/capture.cjs <url> <sortie_prefixe> [attente_ms]
const { chromium } = require('playwright');
(async () => {
  const [url, out, wait] = [process.argv[2], process.argv[3], Number(process.argv[4] || 6000)];
  const browser = await chromium.launch();
  const erreurs = [];
  for (const [nom, vp] of [['bureau', { width: 1440, height: 900 }], ['mobile', { width: 390, height: 844 }]]) {
    const page = await browser.newPage({ viewport: vp, deviceScaleFactor: 1 });
    page.on('console', (m) => { if (m.type() === 'error') erreurs.push(`[${nom}] ${m.text()}`); });
    page.on('pageerror', (e) => erreurs.push(`[${nom}] pageerror ${e.message}`));
    page.on('requestfailed', (r) => erreurs.push(`[${nom}] requête échouée ${r.url().slice(0, 140)} ${r.failure()?.errorText}`));
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(wait);
    await page.screenshot({ path: `${out}_${nom}.png` });
    await page.close();
  }
  await browser.close();
  console.log(erreurs.length ? erreurs.join('\n') : 'aucune erreur console');
})();
