import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

// Gerçek yerel modelle canlı testler (npm run test:live). Normal `npm test` bunları çalıştırmaz.
export default defineConfig({
  resolve: { alias: { '@shared': resolve(__dirname, 'src/shared') } },
  test: { environment: 'node', include: ['tests/live/**/*.test.ts'], pool: 'forks', maxWorkers: 1 }
})
