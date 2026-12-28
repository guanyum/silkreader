import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import path from 'node:path';

export default defineConfig({
  root: 'web',
  define: { __SILK_READER_TRACE__: process.env.SILK_READER_TRACE === '1' },
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'web/src') } },
  build: {
    outDir: '../dist/web',
    emptyOutDir: true,
    license: process.env.SILK_LICENSES === '1' ? { fileName: '.vite/licenses.json' } : false,
  },
  server: { proxy: { '/api': 'http://127.0.0.1:3000' } },
});
