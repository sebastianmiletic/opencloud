import { cp } from 'node:fs/promises';
import { createBooksHandler } from './web/books.mjs';
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import { createStandingsHandler } from './js/sports-standings-server.js';
import packageJson from './package.json' with { type: 'json' };

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const publicConfig = {
    TMDB_BEARER_TOKEN: env.TMDB_BEARER_TOKEN || '',
    OMDB_API_KEY: env.OMDB_API_KEY || '',
    SUPABASE_URL: env.SUPABASE_URL || '',
    SUPABASE_ANON_KEY: env.SUPABASE_ANON_KEY || '',
    MOVIE_DOWNLOAD_CATALOG_URL: env.MOVIE_DOWNLOAD_CATALOG_URL || '',
    APP_VERSION: packageJson.version,
    APP_PLATFORM: 'web',
    APP_ARCHITECTURE: 'browser'
  };

  return {
    clearScreen: false,
    plugins: [{
      name: 'opencloud-pdf-resources',
      apply: 'build',
      async writeBundle({ dir }) {
        for (const folder of ['cmaps', 'standard_fonts', 'wasm', 'LICENSE']) {
          await cp('node_modules/pdfjs-dist/' + folder, dir + '/pdf-resources/' + folder, { recursive: true });
        }
      }
    }, {
      name: 'opencloud-local-env',
      configureServer(server) {
        const books = createBooksHandler(fetch, env);
        const standings = createStandingsHandler();
        server.middlewares.use((request, response, next) => {
          const url = new URL(request.url || '/', 'http://localhost');
          if (/^\/api\/books(?:\/|$)/.test(url.pathname)) return void books(request, response, url);
          if (!['/api/standings', '/api/sports-content'].includes(url.pathname)) return next();
          void standings(request, response, url);
        });
        server.middlewares.use('/env.js', (_request, response) => {
          response.setHeader('Content-Type', 'application/javascript; charset=utf-8');
          response.setHeader('Cache-Control', 'no-store');
          response.end(`window.ENV = ${JSON.stringify(publicConfig)};`);
        });
      }
    }],
    server: {
      host: '127.0.0.1',
      port: 1420,
      strictPort: true
    },
    build: {
      outDir: 'web-dist',
      emptyOutDir: true,
      sourcemap: true,
      rollupOptions: {
        input: {
          app: fileURLToPath(new URL('./index.html', import.meta.url)),
          offline: fileURLToPath(new URL('./offline.html', import.meta.url))
        }
      },
      target: ['es2020', 'safari13']
    }
  };
});
