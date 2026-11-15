import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: { alias: { '@shared': resolve(__dirname, 'src/shared') } },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    exclude: ['tests/live/**', '**/node_modules/**'],
    // node-pty native modülü worker thread yerine ayrı süreçte daha güvenilir çalışır
    pool: 'forks',
    // Masaüstü otomasyonu (UIA, Edge) ve MCP süreçleri CPU'ya duyarlı: aşırı paralellik zaman aşımına yol açar
    maxWorkers: 4
  }
})
