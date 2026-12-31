// Pruebas E2E del POS (SPEC 10.1, T51). Correr con `corepack pnpm test:e2e` (scripts/pos-e2e.mjs), que compila en
// .next-e2e, prepara la base farmacia_e2e_test y la borra al terminar. No correr `playwright test` contra otra base.
import { defineConfig } from '@playwright/test'

const base = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL).pathname.slice(1) : ''
if (!base.endsWith('_test')) {
    throw new Error(`Las pruebas E2E solo corren contra una base *_test (DATABASE_URL apunta a «${base}»): usá corepack pnpm test:e2e`)
}

const PUERTO = Number(process.env.E2E_PUERTO ?? 3200)
const URL_BASE = `http://127.0.0.1:${PUERTO}`

export default defineConfig({
    testDir: 'tests/e2e',
    testMatch: '**/*.spec.ts',
    workers: 1,
    fullyParallel: false,
    retries: 0,
    timeout: 60_000,
    expect: { timeout: 10_000 },
    reporter: [['list']],
    outputDir: 'test-results',
    use: {
        baseURL: URL_BASE,
        channel: 'chrome',
        headless: true,
        locale: 'es-PY',
        timezoneId: 'America/Asuncion',
        trace: 'retain-on-failure',
        screenshot: 'only-on-failure',
    },
    // sucursales.spec.ts abre la segunda sucursal en la misma base: va cuando las demás ya probaron con una sola.
    projects: [
        { name: 'una-sucursal', testIgnore: '**/sucursales.spec.ts' },
        { name: 'dos-sucursales', testMatch: '**/sucursales.spec.ts', dependencies: ['una-sucursal'] },
    ],
    webServer: {
        command: `node node_modules/next/dist/bin/next start -p ${PUERTO} -H 127.0.0.1`,
        url: `${URL_BASE}/login`,
        reuseExistingServer: false,
        timeout: 120_000,
        stdout: 'ignore',
        stderr: 'pipe',
    },
})
