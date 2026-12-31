// Prepara la base E2E (la llama scripts/pos-e2e.mjs, con DATABASE_URL apuntando a farmacia_e2e_test):
// un usuario por rol (y uno para la prueba de bloqueo) con clave conocida, SIFEN configurado (simulado) y «Caja 1» abierta. El catálogo lo
// carga después la semilla demo.
// Escribe los usuarios en el archivo E2E_DATOS, que leen las pruebas (tests/e2e/utils.ts).
import { randomBytes } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { crearUsuario } from '../../lib/auth/usuarios.ts'
import { abrirCaja } from '../../lib/caja/arqueos.ts'
import { cajasPara } from '../../lib/caja/cajas.ts'
import { cerrarPool, consultar } from '../../lib/pos/db.ts'
import { configurarSifenPrueba } from '../../lib/sifen/pruebas/configurar.ts'
import { actorDeProceso } from '../../lib/sucursales/sucursales.ts'

export const ROLES_E2E = ['administrador', 'regente', 'cajero', 'auxiliar', 'auditor'] as const
export type RolE2E = (typeof ROLES_E2E)[number]
/** Un usuario por rol (e2e_<rol>) y uno extra para la prueba de bloqueo por intentos (queda bloqueado 15 min). */
export type ClaveE2E = RolE2E | 'bloqueo'
const USUARIOS: { clave: ClaveE2E; rol: RolE2E }[] = [...ROLES_E2E.map((rol) => ({ clave: rol, rol })), { clave: 'bloqueo', rol: 'cajero' }]

export interface UsuarioE2E {
    id: number
    usuario: string
    nombre: string
    clave: string
}

async function main(): Promise<void> {
    const destino = process.env.E2E_DATOS
    if (!destino) throw new Error('Falta E2E_DATOS (lo define scripts/pos-e2e.mjs)')
    const [{ base }] = await consultar<{ base: string }>('SELECT current_database() AS base')
    if (!base.endsWith('_test')) throw new Error(`La base ${base} no es de prueba: no se prepara`)

    const usuarios = {} as Record<ClaveE2E, UsuarioE2E>
    for (const { clave: k, rol } of USUARIOS) {
        const usuario = `e2e_${k}`
        const nombre = `E2E ${k[0].toUpperCase()}${k.slice(1)}`
        const clave = `clave-${k}-${randomBytes(6).toString('hex')}`
        const { id } = await crearUsuario({ usuario, nombre, clave, roles: [rol] })
        usuarios[k] = { id, usuario, nombre, clave }
    }
    await configurarSifenPrueba(usuarios.administrador.id)
    // Sin una caja abierta no se vende.
    const administrador = await actorDeProceso(usuarios.administrador.id)
    const [caja] = await cajasPara(administrador)
    await abrirCaja(caja.id, { fondoInicial: 0 }, administrador)
    writeFileSync(destino, JSON.stringify({ base, usuarios }, null, 2))
    console.log(`Base ${base} preparada: ${USUARIOS.length} usuarios, SIFEN simulado configurado y ${caja.nombre} abierta.`)
}

main()
    .then(() => cerrarPool())
    .then(() => process.exit(0))
    .catch((e: unknown) => {
        console.error(e instanceof Error ? `ERROR: ${e.message}` : e)
        process.exit(1)
    })
