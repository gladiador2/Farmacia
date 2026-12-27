// Capturas de pantalla del POS para la revisión visual (no son pruebas: no afirman nada, sacan fotos).
// Correr con `corepack pnpm capturas` (scripts/pos-capturas.mjs), que prepara una base temporal y la borra.
import { defineConfig } from '@playwright/test'

const base = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL).pathname.slice(1) : ''
if (!base.endsWith('_test')) {
    throw new Error(`Las capturas solo corren contra una base *_test (DATABASE_URL apunta a «${base}»): usá corepack pnpm capturas`)
}

const PUERTO = Number(process.env.CAPTURAS_PUERTO ?? 3300)
const URL_BASE = `http://127.0.0.1:${PUERTO}`

export default defineConfig({
    testDir: 'tests/capturas',
    testMatch: '**/*.captura.ts',
    workers: 1,
    fullyParallel: false,
    retries: 0,
    timeout: 180_000,
    expect: { timeout: 10_000 },
    reporter: [['list']],
    outputDir: 'test-results/capturas',
    use: {
        baseURL: URL_BASE,
        channel: 'chrome',
        headless: true,
        locale: 'es-PY',
        timezoneId: 'America/Asuncion',
        trace: 'off',
        screenshot: 'off',
    },
    webServer: {
        command: `node node_modules/next/dist/bin/next start -p ${PUERTO} -H 127.0.0.1`,
        url: `${URL_BASE}/login`,
        reuseExistingServer: false,
        timeout: 180_000,
        stdout: 'ignore',
        stderr: 'pipe',
    },
})
