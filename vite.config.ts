import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import netlify from '@netlify/vite-plugin'

// https://vite.dev/config/
export default defineConfig(({ command }) => ({
  plugins: [react(), command === 'build' && netlify()].filter(Boolean),
  test: {
    environment: 'jsdom',
    setupFiles: './src/setupTests.ts',
    globals: true,
  },
}))
