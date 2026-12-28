import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import { resolve } from 'node:path';

export default defineConfig({
  root: resolve(__dirname),
  base: './',
  plugins: [preact()],
  build: {
    outDir: resolve(__dirname, '../dist/webview'),
    emptyOutDir: true,
    assetsInlineLimit: 120000,
    cssCodeSplit: false,
    rollupOptions: {
      input: {
        commit: resolve(__dirname, 'src/commit/main.tsx'),
        diff: resolve(__dirname, 'src/diff/main.tsx'),
        log: resolve(__dirname, 'src/log/main.tsx'),
        settings: resolve(__dirname, 'src/settings/main.tsx'),
      },
      output: {
        entryFileNames: '[name].js',
        chunkFileNames: 'chunks/[name]-[hash].js',
        assetFileNames: (assetInfo) => {
          if (assetInfo.name?.endsWith('.css')) {
            return 'style.css';
          }
          return 'assets/[name][extname]';
        },
      },
    },
  },
});
