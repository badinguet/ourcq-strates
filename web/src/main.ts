// Point d'entrée : exploration (par défaut) ou annotation (?mode=annotation, serveur de dev uniquement).
import './style.css';
import { chargerDonnees } from './data';
import { lancerExploration } from './explore';
import { attributions } from './ui';

async function demarrer() {
  const app = document.getElementById('app')!;
  try {
    const d = await chargerDonnees();
    document.getElementById('pied')!.innerHTML = `Données : ${attributions(d)} · © contributeurs des sources citées`;
    const mode = new URLSearchParams(location.search).get('mode');
    if (mode === 'annotation') {
      if (!import.meta.env.DEV) {
        app.innerHTML = '<p class="chargement">Le mode annotation n\'est disponible qu\'en développement (npm run dev).</p>';
        return;
      }
      if (d.fictif) {
        // garde-fou : le jeu fictif ne doit jamais être enregistré dans data/annotations.json
        app.innerHTML = '<p class="chargement">Mode annotation impossible avec ?fictif=1 (jeu de test fictif).</p>';
        return;
      }
      const { lancerAnnotation } = await import('./annotate');
      document.body.classList.add('mode-annotation');
      lancerAnnotation(app, d);
    } else {
      if (d.fictif) document.body.classList.add('fictif');
      lancerExploration(app, d);
    }
  } catch (e) {
    app.innerHTML = `<p class="chargement">Erreur de chargement des données : ${String(e)}</p>`;
    console.error(e);
  }
}
demarrer();
