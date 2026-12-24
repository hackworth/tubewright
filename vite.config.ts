import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  // Relative asset paths, so a build works at a domain root or in a sub-folder.
  base: './',
  plugins: [react()],
  worker: { format: 'es' },
  build: { chunkSizeWarningLimit: 1000 },
  test: { include: ['test/**/*.test.ts'], testTimeout: 30000 },
})
