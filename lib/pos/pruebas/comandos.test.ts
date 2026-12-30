// Los comandos que escriben en la base (scripts/pos-*.mjs) no trabajan sobre la principal cuando se les pide otra. pnpm le
// pasa al guion el «--» de `pnpm pos:semilla-demo -- --base otra`: si no lo saltea, ignora `--base`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const RAIZ = fileURLToPath(new URL('../../..', import.meta.url))
// La base no existe: el error la nombra, y eso prueba que el guion la leyó, sin escribir en ningún lado.
const BASE = 'farmacia_no_existe_test'
const COMANDOS: [guion: string, opciones: string[]][] = [
    ['scripts/pos-crear-admin.mjs', ['--usuario', 'prueba', '--nombre', 'Prueba']],
    ['scripts/pos-semilla-demo.mjs', []],
    ['scripts/pos-catalogo-paraguay.mjs', []],
]

for (const [guion, opciones] of COMANDOS) {
    test(`I-CMD-01: ${guion} no ignora la base que se le pide, con «--» o sin él, ni una palabra suelta`, () => {
        for (const argumentos of [[...opciones, '--base', BASE], ['--', ...opciones, '--base', BASE], [...opciones, BASE]]) {
            const r = spawnSync(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', guion, ...argumentos], { cwd: RAIZ, encoding: 'utf8' })
            assert.equal(r.status, 1)
            assert.match(r.stderr, new RegExp(BASE), `${[guion, ...argumentos].join(' ')}: ${r.stdout}${r.stderr}`)
        }
    })
}
