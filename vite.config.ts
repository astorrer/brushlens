import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'

const { version } = JSON.parse(readFileSync(new URL('./app.json', import.meta.url), 'utf8'))

export default defineConfig({
  server: { host: true, port: 5173 },
  build: { target: 'es2022' },
  define: { __APP_VERSION__: JSON.stringify(version) },
})
