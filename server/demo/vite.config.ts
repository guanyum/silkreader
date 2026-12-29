import { copyFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const root = import.meta.dirname
const outDir = resolve(root, './dist')

export default defineConfig({
  root,
  resolve: { alias: { '@': resolve(root, '../web/src') } },
  define: { __SILK_READER_TRACE__: false },
  plugins: [
    react(), tailwindcss(),
    {
      name: 'silk-demo-assets',
      writeBundle() {
        // Only these public assets belong to the demo. No production manifest or data.
        for (const file of ['LICENSE', 'THIRD_PARTY_NOTICES']) {
          copyFileSync(resolve(root, '../..', file), resolve(outDir, file + '.txt'))
        }
        copyFileSync(resolve(root, '../web/public/favicon-thread.png'), resolve(outDir, 'favicon-thread.png'))
        copyFileSync(resolve(root, '../../assets/demo.en.mp4'), resolve(outDir, 'tour.mp4'))
        copyFileSync(resolve(root, '../../assets/poster.en.png'), resolve(outDir, 'tour.png'))
      },
    },
  ],
  build: {
    outDir, emptyOutDir: true, modulePreload: { polyfill: false },
    // App also imports the settings and player entry points. Only keep the
    // UI exports in use here, without pulling in their unused lazy loaders.
    rolldownOptions: { treeshake: {
      moduleSideEffects: [{ test: /\/web\/src\/.*\.tsx?$/, sideEffects: false }],
    } },
  },
})
