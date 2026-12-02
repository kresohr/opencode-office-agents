import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import electron from 'vite-plugin-electron/simple';

const rootDir = path.dirname(fileURLToPath(import.meta.url));

// Electron + React 19 + Vite 8. `vite build` emits the renderer to `dist/`
// and the main/preload bundles to `dist-electron/` (package.json "main"
// points at dist-electron/main.js; preload is emitted as CommonJS .cjs).
export default defineConfig({
  base: './',
  plugins: [
    react(),
    electron({
      main: {
        entry: path.resolve(rootDir, 'electron/main.ts'),
        vite: {
          build: {
            outDir: 'dist-electron',
            emptyOutDir: false,
          },
        },
      },
      preload: {
        input: { preload: path.resolve(rootDir, 'electron/preload.ts') },
        vite: {
          build: {
            outDir: 'dist-electron',
            emptyOutDir: false,
            // package.json is `"type": "module"`, so a `.mjs` preload would be
            // parsed as ESM. Emit CommonJS with a `.cjs` extension instead and
            // point BrowserWindow at dist-electron/preload.cjs.
            rolldownOptions: {
              output: {
                format: 'cjs',
                entryFileNames: '[name].cjs',
                chunkFileNames: '[name].cjs',
              },
            },
          },
        },
      },
    }),
    {
      // Inject a Content-Security-Policy into the built index.html only. Vite's
      // dev server (and HMR websocket) is left untouched so `npm run dev` works.
      name: 'inject-csp',
      apply: 'build',
      transformIndexHtml(html: string) {
        const csp =
          "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
          "img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; " +
          "media-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none';";
        return html.replace(
          /<head(\s[^>]*)?>/i,
          (match) => `${match}\n    <meta http-equiv="Content-Security-Policy" content="${csp}" />`,
        );
      },
    },
  ],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
