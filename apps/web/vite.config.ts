import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig } from 'vitest/config';

const server = 'http://127.0.0.1:8080';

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
      injectManifest: { globPatterns: ['**/*.{js,css,html,woff2}'] },
      manifest: {
        name: 'Epigraph',
        short_name: 'Epigraph',
        description: 'A companion for the novel you are reading',
        start_url: '/',
        display: 'standalone',
        background_color: '#0e1116',
        theme_color: '#0e1116',
        icons: [],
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
  build: { target: 'safari17' },
  test: {
    name: 'web',
    environment: 'jsdom',
    setupFiles: ['./test/setup.ts'],
  },
});
