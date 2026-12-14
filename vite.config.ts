import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vitest/config';
import vue from '@vitejs/plugin-vue';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    vue(),
    tailwindcss(),
    VitePWA({
      registerType: 'prompt',
      includeAssets: ['icon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'Steady — Personal training',
        short_name: 'Steady',
        description: 'A personal, local-first strength training companion.',
        start_url: './',
        scope: './',
        display: 'standalone',
        background_color: '#101215',
        theme_color: '#101215',
        icons: [
          { src: 'pwa-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
        ],
      },
      workbox: {
        // Bundled demo posters are small (under 1 MB); the clips themselves stay online.
        globPatterns: ['**/*.{js,css,html,svg,png,jpg,woff2}'],
        // Online demo posters are kept after their first view so guides show offline.
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/i\.(ytimg|vimeocdn)\.com\//,
            handler: 'CacheFirst',
            options: {
              cacheName: 'demo-posters',
              expiration: { maxEntries: 80, maxAgeSeconds: 60 * 60 * 24 * 90 },
              cacheableResponse: { statuses: [200] },
            },
          },
        ],
      },
    }),
  ],
  base: './',
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  test: { environment: 'jsdom', include: ['src/**/*.test.ts'] },
});
