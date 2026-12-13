// Configuration Vite : sert les données du dépôt (data/, config/) et l'API d'annotation (dev uniquement).
import { defineConfig, type Plugin } from 'vite';
import { promises as fs, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { viteSingleFile } from 'vite-plugin-singlefile';

const ROOT = path.resolve(import.meta.dirname, '..');
// Fichiers publiés dans la build statique (data/raw et les annotations brutes restent locaux).
const PUBLISHED = [
  'data/canal.geojson', 'data/grille.geojson', 'data/communes.geojson', 'data/frontieres.json',
  'data/bande.geojson', 'data/eau.geojson', 'data/epoques.json', 'data/sources.json',
  'data/annotations.json', 'data/suggestions_e5.json', 'data/suggestions_ia.json', 'data/pois.json', 'data/geometrie.json',
  'data/indicateurs.json',
];

function donneesDuDepot(): Plugin {
  return {
    name: 'ourcq-donnees',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = (req.url || '').split('?')[0];
        // API d'annotation : écrit data/annotations.json (serveur de dev uniquement)
        if (url === '/api/annotations' && req.method === 'POST') {
          let body = '';
          req.on('data', (c) => (body += c));
          req.on('end', async () => {
            try {
              const parsed = JSON.parse(body);
              if (typeof parsed !== 'object' || !parsed.annotations) throw new Error('format invalide');
              parsed.maj = new Date().toISOString();
              const target = path.join(ROOT, 'data', 'annotations.json');
              await fs.writeFile(target + '.tmp', JSON.stringify(parsed, null, 1), 'utf-8');
              await fs.rename(target + '.tmp', target);
              res.setHeader('Content-Type', 'application/json');
              res.end(JSON.stringify({ ok: true, maj: parsed.maj }));
            } catch (e) {
              res.statusCode = 400;
              res.end(JSON.stringify({ ok: false, erreur: String(e) }));
            }
          });
          return;
        }
        // Jeu FICTIF de test (tests/fixtures) : servi par le serveur de dev seulement, jamais publié.
        const estFixture = url.startsWith('/fixtures/');
        if (url.startsWith('/data/') || url.startsWith('/config/') || estFixture) {
          const rel = estFixture ? path.join('tests', decodeURIComponent(url)) : decodeURIComponent(url);
          const file = path.join(ROOT, rel);
          if (!file.startsWith(ROOT) || file.includes(`${path.sep}raw${path.sep}`)) return next();
          try {
            const buf = await fs.readFile(file);
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.setHeader('Cache-Control', 'no-store');
            res.end(buf);
          } catch {
            res.statusCode = 404;
            res.end('{}');
          }
          return;
        }
        next();
      });
    },
    generateBundle() {
      for (const rel of PUBLISHED) {
        try {
          this.emitFile({ type: 'asset', fileName: rel, source: readFileSync(path.join(ROOT, rel)) });
        } catch {
          /* fichier facultatif absent */
        }
      }
      // vignettes de contrôle (utiles à la page « Sources et méthode »)
      try {
        for (const f of readdirSync(path.join(ROOT, 'docs', 'apercus'))) {
          if (f.endsWith('.jpg')) this.emitFile({ type: 'asset', fileName: `apercus/${f}`, source: readFileSync(path.join(ROOT, 'docs', 'apercus', f)) });
        }
      } catch { /* rien */ }
    },
  };
}

/** Build « fichier unique » : les données publiées sont intégrées à la page (aucun fetch local),
 *  ce qui permet d'ouvrir le fichier par double-clic. Les images restent lues en ligne (IGN, APUR). */
function donneesIntegrees(): Plugin {
  return {
    name: 'ourcq-donnees-integrees',
    transformIndexHtml(html) {
      const donnees: Record<string, unknown> = {};
      for (const rel of PUBLISHED) {
        try {
          donnees[`./${rel}`] = JSON.parse(readFileSync(path.join(ROOT, rel), 'utf-8'));
        } catch {
          /* fichier facultatif absent */
        }
      }
      // « < » échappé : le JSON ne peut pas fermer la balise <script>.
      const json = JSON.stringify(donnees).replace(/</g, '\\u003c');
      return html.replace('</head>', `<script>window.__OURCQ_DONNEES__=${json};</script>\n</head>`);
    },
  };
}

export default defineConfig(({ mode }) => mode === 'autonome'
  ? {
    base: './',
    plugins: [donneesIntegrees(), viteSingleFile()],
    resolve: { alias: [{ find: /^\.\/workerUrl$/, replacement: path.resolve(import.meta.dirname, 'src/workerUrl.autonome.ts') }] },
    build: { target: 'es2022', outDir: 'dist-autonome', emptyOutDir: true, chunkSizeWarningLimit: 4000 },
  }
  : {
    base: './',
    plugins: [donneesDuDepot()],
    server: { port: 5173, host: '127.0.0.1' },
    build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
  });
