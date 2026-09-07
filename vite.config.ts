/// <reference types="vitest/config" />
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// The production bundle is served from https://<user>.github.io/explain-lens/,
// so every asset URL has to be prefixed with the repository name. In dev the
// app is served from the root to keep local URLs short.
const BASE_PATH = process.env.BASE_PATH ?? '/explain-lens/'

export default defineConfig(({ command }) => ({
  base: command === 'build' ? BASE_PATH : '/',
  plugins: [react(), tailwindcss()],
  build: {
    target: 'es2022',
    // The app is a single view; a couple of hundred KB gzipped is fine and
    // splitting it would only add round trips.
    chunkSizeWarningLimit: 700,
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./vitest.setup.ts'],
    css: false,
    include: ['src/**/*.test.{ts,tsx}'],
  },
}))
