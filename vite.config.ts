import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// base is set for GitHub Pages project hosting; override with BASE=/ for local preview
export default defineConfig({
  plugins: [react()],
  base: process.env.BASE ?? '/dark-distillery/',
  test: { environment: 'node', include: ['src/__tests__/**/*.test.ts'] },
})
