// URL du worker MapLibre — build « fichier unique » (npm run build:autonome).
// Un navigateur refuse de lancer un worker depuis un fichier local (file://) : le code du worker
// est donc intégré à la page et servi par une URL blob.
import code from 'maplibre-gl/dist/maplibre-gl-worker.mjs?raw';

export default URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
