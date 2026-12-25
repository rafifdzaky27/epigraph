import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig } from 'vitest/config';

const server = 'http://127.0.0.1:8080';
/** `--color-page` of the default palette. `index.html` has it too. */
const pageColour = '#16110c';

export default defineConfig({
  root: import.meta.dirname,
  plugins: [
    react(),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src/pwa',
      filename: 'sw.ts',
      registerType: 'prompt',
      injectRegister: false,
      injectManifest: { globPatterns: ['**/*.{js,css,html,woff2}', 'icons/*.png'] },
      manifest: {
        id: '/',
        name: 'Epigraph',
        short_name: 'Epigraph',
        description: 'A companion for the novel you are reading',
        start_url: '/',
        display: 'standalone',
        background_color: pageColour,
        theme_color: pageColour,
        icons: [
          { src: '/icons/192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icons/512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      // Cloudflare Access guards the manifest too, so the browser has to send its cookie.
      useCredentials: true,
    }),
  ],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: Object.fromEntries(
      ['/api', '/img', '/auth', '/kosync', '/healthz'].map((path) => [path, { target: server }]),
    ),
  },
  build: {
    target: 'safari17',
    rolldownOptions: {
      treeshake: {
        // The fixture novel makes its store when it is loaded. Only `VITE_DATA=fixture` needs it.
        moduleSideEffects: (id) => !/\/src\/data\/fixture\/|\/fixtures\/tiny-novel\//.test(id),
      },
    },
  },
  test: {
    name: 'web',
    environment: 'jsdom',
    env: { VITE_DATA: 'fixture' },
    setupFiles: ['./test/setup.ts'],
  },
});
