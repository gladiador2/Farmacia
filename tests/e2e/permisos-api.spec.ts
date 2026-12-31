// E2E-ACC-04 (SPEC 10.4): matriz 401/403 contra el servidor real, con la cookie de cada rol.
// La misma tabla que I-ACC-01 (lib/pos/pruebas/matriz-acceso.test.ts), más las rutas del motor SIFEN.
// Los cuerpos van vacíos ({}): con el permiso, la respuesta es de validación o «no encontrado», nunca 401/403.
import type { APIRequestContext } from '@playwright/test'
import { apiComo, expect, test } from './utils.ts'
import type { RolE2E } from './utils.ts'

interface Caso {
    metodo: 'GET' | 'POST' | 'PUT'
    ruta: string
    /** Rol que NO tiene el permiso (null: alcanza con la sesión). */
    sinPermiso: RolE2E | null
    conPermiso: RolE2E
}

const CASOS: Caso[] = [
    { metodo: 'POST', ruta: '/api/auth/sesion/renovar', sinPermiso: null, conPermiso: 'cajero' },
    { metodo: 'POST', ruta: '/api/autorizaciones', sinPermiso: null, conPermiso: 'cajero' },
    { metodo: 'GET', ruta: '/api/usuarios', sinPermiso: 'regente', conPermiso: 'administrador' },
    { metodo: 'POST', ruta: '/api/usuarios', sinPermiso: 'regente', conPermiso: 'administrador' },
    { metodo: 'PUT', ruta: '/api/usuarios/999999', sinPermiso: 'regente', conPermiso: 'administrador' },
    { metodo: 'POST', ruta: '/api/usuarios/999999/restablecer-clave', sinPermiso: 'regente', conPermiso: 'administrador' },
    { metodo: 'GET', ruta: '/api/roles', sinPermiso: 'auditor', conPermiso: 'administrador' },
    { metodo: 'POST', ruta: '/api/roles', sinPermiso: 'auditor', conPermiso: 'administrador' },
    { metodo: 'PUT', ruta: '/api/roles/999999', sinPermiso: 'auditor', conPermiso: 'administrador' },
    { metodo: 'GET', ruta: '/api/sucursales', sinPermiso: 'auditor', conPermiso: 'administrador' },
    { metodo: 'POST', ruta: '/api/sucursales', sinPermiso: 'regente', conPermiso: 'administrador' },
    { metodo: 'PUT', ruta: '/api/sucursales/999999', sinPermiso: 'auditor', conPermiso: 'administrador' },
    { metodo: 'GET', ruta: '/api/articulos', sinPermiso: null, conPermiso: 'auxiliar' },
    { metodo: 'GET', ruta: '/api/articulos/buscar?q=para', sinPermiso: null, conPermiso: 'cajero' },
    { metodo: 'GET', ruta: '/api/articulos/999999', sinPermiso: null, conPermiso: 'auditor' },
    { metodo: 'GET', ruta: '/api/articulos/999999/alternativas', sinPermiso: null, conPermiso: 'cajero' },
    { metodo: 'POST', ruta: '/api/articulos', sinPermiso: 'cajero', conPermiso: 'regente' },
    { metodo: 'PUT', ruta: '/api/articulos/999999', sinPermiso: 'auxiliar', conPermiso: 'regente' },
    { metodo: 'POST', ruta: '/api/lotes', sinPermiso: 'cajero', conPermiso: 'auxiliar' },
    { metodo: 'GET', ruta: '/api/lotes?articuloId=999999', sinPermiso: 'auxiliar', conPermiso: 'regente' },
    { metodo: 'PUT', ruta: '/api/lotes/999999/estado', sinPermiso: 'auxiliar', conPermiso: 'regente' },
    { metodo: 'POST', ruta: '/api/inventario/ajustes', sinPermiso: 'auxiliar', conPermiso: 'regente' },
    { metodo: 'GET', ruta: '/api/inventario/movimientos', sinPermiso: null, conPermiso: 'auxiliar' },
    { metodo: 'GET', ruta: '/api/farmacia/alertas', sinPermiso: null, conPermiso: 'cajero' },
    { metodo: 'GET', ruta: '/api/farmacia/libro', sinPermiso: 'cajero', conPermiso: 'auditor' },
    { metodo: 'GET', ruta: '/api/farmacia/libro/exportar?articuloId=999999', sinPermiso: 'cajero', conPermiso: 'auditor' },
    { metodo: 'GET', ruta: '/api/farmacia/libro/verificar?articuloId=999999', sinPermiso: 'auxiliar', conPermiso: 'auditor' },
    { metodo: 'GET', ruta: '/api/bitacora', sinPermiso: 'regente', conPermiso: 'auditor' },
    { metodo: 'GET', ruta: '/api/comprobantes/plantilla', sinPermiso: null, conPermiso: 'cajero' },
    { metodo: 'PUT', ruta: '/api/comprobantes/plantilla', sinPermiso: 'regente', conPermiso: 'administrador' },
    { metodo: 'PUT', ruta: '/api/comprobantes/kude', sinPermiso: 'cajero', conPermiso: 'administrador' },
    { metodo: 'PUT', ruta: '/api/comprobantes/logo', sinPermiso: 'auditor', conPermiso: 'administrador' },
    { metodo: 'GET', ruta: '/api/ajustes', sinPermiso: null, conPermiso: 'cajero' },
    { metodo: 'PUT', ruta: '/api/ajustes', sinPermiso: 'regente', conPermiso: 'administrador' },
    { metodo: 'POST', ruta: '/api/ventas', sinPermiso: 'auxiliar', conPermiso: 'cajero' },
    { metodo: 'GET', ruta: '/api/ventas', sinPermiso: null, conPermiso: 'auditor' },
    { metodo: 'GET', ruta: '/api/ventas/999999', sinPermiso: null, conPermiso: 'cajero' },
    { metodo: 'GET', ruta: '/api/ventas/999999/ticket', sinPermiso: null, conPermiso: 'auxiliar' },
    { metodo: 'GET', ruta: '/api/ventas/999999/kude', sinPermiso: null, conPermiso: 'auditor' },
    { metodo: 'POST', ruta: '/api/ventas/999999/anular', sinPermiso: 'cajero', conPermiso: 'regente' },
    { metodo: 'POST', ruta: '/api/ventas/999999/devoluciones', sinPermiso: 'cajero', conPermiso: 'regente' },
    { metodo: 'POST', ruta: '/api/devoluciones/999999/reintentar', sinPermiso: 'auxiliar', conPermiso: 'regente' },
    { metodo: 'GET', ruta: '/api/cajas', sinPermiso: null, conPermiso: 'auxiliar' },
    { metodo: 'POST', ruta: '/api/cajas', sinPermiso: 'regente', conPermiso: 'administrador' },
    { metodo: 'PUT', ruta: '/api/cajas/999999', sinPermiso: 'regente', conPermiso: 'administrador' },
    { metodo: 'POST', ruta: '/api/cajas/999999/abrir', sinPermiso: 'auditor', conPermiso: 'cajero' },
    { metodo: 'POST', ruta: '/api/cajas/999999/movimientos', sinPermiso: 'auditor', conPermiso: 'cajero' },
    { metodo: 'GET', ruta: '/api/arqueos', sinPermiso: 'auxiliar', conPermiso: 'auditor' },
    { metodo: 'GET', ruta: '/api/arqueos/999999', sinPermiso: 'auxiliar', conPermiso: 'cajero' },
    { metodo: 'POST', ruta: '/api/arqueos/999999/cerrar', sinPermiso: 'auditor', conPermiso: 'cajero' },
    { metodo: 'GET', ruta: '/api/arqueos/999999/movimientos', sinPermiso: 'auxiliar', conPermiso: 'auditor' },
    { metodo: 'GET', ruta: '/api/arqueos/999999/ticket', sinPermiso: 'auxiliar', conPermiso: 'cajero' },
    { metodo: 'GET', ruta: '/api/sifen/documentos', sinPermiso: 'auxiliar', conPermiso: 'cajero' },
    { metodo: 'GET', ruta: '/api/sifen/documentos/resumen?desde=2026-02-10&hasta=2026-02-11', sinPermiso: 'auxiliar', conPermiso: 'cajero' },
    { metodo: 'GET', ruta: '/api/sifen/configuracion', sinPermiso: 'auxiliar', conPermiso: 'auditor' },
    { metodo: 'PUT', ruta: '/api/sifen/configuracion/emisor', sinPermiso: 'regente', conPermiso: 'administrador' },
    { metodo: 'POST', ruta: '/api/sifen/documentos', sinPermiso: 'cajero', conPermiso: 'administrador' },
    { metodo: 'GET', ruta: '/api/sifen/sistema/salud', sinPermiso: 'regente', conPermiso: 'administrador' },
]

const ROLES: RolE2E[] = ['administrador', 'regente', 'cajero', 'auxiliar', 'auditor']

function pedir(api: APIRequestContext, c: Caso) {
    return api.fetch(c.ruta, { method: c.metodo, ...(c.metodo === 'GET' ? {} : { data: {} }) })
}

test('E2E-ACC-04: matriz 401/403 por rol contra el servidor', async () => {
    test.setTimeout(120_000)
    const anonimo = await apiComo(null)
    const porRol = new Map<RolE2E, APIRequestContext>()
    for (const rol of ROLES) porRol.set(rol, await apiComo(rol))
    const fallas: string[] = []
    try {
        for (const c of CASOS) {
            const nombre = `${c.metodo} ${c.ruta}`
            const sin = await pedir(anonimo, c)
            if (sin.status() !== 401) fallas.push(`${nombre} sin sesión: ${sin.status()} (esperado 401)`)
            if (c.sinPermiso) {
                const r = await pedir(porRol.get(c.sinPermiso)!, c)
                if (r.status() !== 403) fallas.push(`${nombre} con ${c.sinPermiso}: ${r.status()} (esperado 403)`)
                else {
                    const cuerpo = (await r.json()) as { ok: boolean; error?: { mensaje?: string } }
                    if (cuerpo.ok !== false || !cuerpo.error?.mensaje) fallas.push(`${nombre} con ${c.sinPermiso}: 403 sin mensaje`)
                }
            }
            const r = await pedir(porRol.get(c.conPermiso)!, c)
            if (r.status() === 401 || r.status() === 403) fallas.push(`${nombre} con ${c.conPermiso}: ${r.status()} ${await r.text()}`)
        }
        // Cerrar la sesión deja la cookie sin valor: la siguiente llamada es 401.
        const cajero = porRol.get('cajero')!
        expect((await cajero.post('/api/auth/logout', { data: {} })).status()).toBeLessThan(400)
        expect((await cajero.get('/api/ventas')).status()).toBe(401)
    } finally {
        await anonimo.dispose()
        for (const api of porRol.values()) await api.dispose()
    }
    expect(fallas, fallas.join('\n')).toEqual([])
})
