import { copyFile, rm } from 'node:fs/promises';
import { build } from 'vite';
import { readVersion } from '../version.mjs';

readVersion();
// Only a packaging step may attach the commit identity of a build.
await rm(new URL('./dist/release.json', import.meta.url), { force: true });

await build({
  configFile: false,
  root: import.meta.dirname,
  logLevel: 'warn',
  build: {
    ssr: true,
    license: process.env.SILK_LICENSES === '1' ? { fileName: '.vite/licenses.json' } : false,
    outDir: 'dist',
    emptyOutDir: false,
    target: 'node22',
    rollupOptions: {
      input: { server: 'src/server.ts', 'run-metrics-worker': 'src/run-metrics-worker.ts', 'timeline-migrate': 'src/timeline-migrate.ts', 'timeline-summary-worker': 'src/timeline-summary-worker.ts', 'reader-search-worker': 'src/reader-search-worker.ts', 'reader-search-backfill': 'src/reader-search-backfill.ts' },
      output: {
        format: 'esm',
        entryFileNames: '[name].mjs',
      },
    },
  },
  ssr: {
    noExternal: true,
  },
});

await copyFile(new URL('./src/chatgpt-auth.mjs', import.meta.url), new URL('./dist/chatgpt-auth.mjs', import.meta.url));
