// La sucursal de cada pedido: la dice la pantalla (cabecera) o la terminal (cookie), y el servidor decide si vale.
import { before, test } from 'node:test'
import assert from 'node:assert/strict'
import { consultar, pool } from '../pos/db.ts'
import { actorDe, sucursalesDeFiltro } from '../pos/http.ts'
import { crearUsuarioConRol, dosSucursales, usuarioConSesion } from '../pos/pruebas/fixtures.ts'
import type { SucursalDePrueba } from '../pos/pruebas/fixtures.ts'
import { sucursalDe, sucursalVista } from '../sucursales/alcance.ts'
import { actorDeProceso, emisionDe } from '../sucursales/sucursales.ts'
import { conPermiso } from './guardas.ts'
import { login, logout, sesion as sesionPublica } from './rutas.ts'
import { estadoSesionParaPagina } from './sesiones.ts'
import type { EstadoSesionPos } from './sesiones.ts'

let centro: SucursalDePrueba
let norte: SucursalDePrueba

before(async () => {
    const admin = await crearUsuarioConRol('administrador')
    ;({ centro, norte } = await dosSucursales(admin.id))
})

const operar = conPermiso('sesion', async (_req, _ctx, s) => Response.json({ ok: true, data: sucursalDe(actorDe(s).alcance) }))
const mirar = conPermiso('sesion', async (_req, _ctx, s) => Response.json({ ok: true, data: sucursalVista(actorDe(s).alcance) }))
const listar = conPermiso('sesion', async (req, _ctx, s) => Response.json({ ok: true, data: sucursalesDeFiltro(req, actorDe(s).alcance) }))

type Handler = (req: Request, ctx: object) => Promise<Response>
interface Respuesta { status: number; data?: unknown; error?: { codigo: string; mensaje: string; detalles?: unknown } }

async function pedir(handler: Handler, token: string, o: { cabecera?: number | string; cookie?: number; q?: string; metodo?: string } = {}): Promise<Respuesta> {
    const headers = new Headers({ host: 'localhost:3000', cookie: `farmacia_sesion=${token}${o.cookie === undefined ? '' : `; farmacia_sucursal=${o.cookie}`}` })
    if (o.cabecera !== undefined) headers.set('X-Sucursal', String(o.cabecera))
    const r = await handler(new Request(`http://localhost:3000/api/prueba${o.q ?? ''}`, { method: o.metodo ?? 'GET', headers }), {})
    return { status: r.status, ...((await r.json()) as object) }
}

test('I-SUC-08: la cabecera dice en qué sucursal se trabaja; con la de una ajena no se opera, y se puede salir', async () => {
    const { token } = await usuarioConSesion('cajero', new Date(), [norte.id])
    assert.deepEqual(await pedir(operar, token, { cabecera: norte.id }), { status: 200, ok: true, data: norte.id })
    assert.deepEqual(await pedir(operar, token), { status: 200, ok: true, data: norte.id }, 'la única suya, sin decirla')
    assert.deepEqual(await pedir(operar, token, { cookie: centro.id }), { status: 200, ok: true, data: norte.id }, 'la terminal quedó en otra')

    for (const cabecera of [centro.id, 999_999, 'norte', '']) {
        const { status, error } = await pedir(operar, token, { cabecera })
        assert.equal(status, 409, String(cabecera))
        assert.deepEqual(error, { codigo: 'REQUIERE_SUCURSAL', mensaje: 'Ya no podés ver esa sucursal: elegí otra', detalles: [{ id: norte.id, nombre: 'Norte' }] })
    }
    assert.equal((await pedir(logout, token, { cabecera: centro.id, metodo: 'POST' })).status, 200)
    assert.equal((await pedir(operar, token, { cabecera: norte.id })).status, 401)
})

test('la terminal recuerda la sucursal: la cookie vale para la página, para el pedido y para la sesión, y la cabecera manda sobre ella', async () => {
    const { token, usuario, clave } = await usuarioConSesion('regente', new Date(), [centro.id, norte.id])
    const elegir = await pedir(mirar, token)
    assert.equal(elegir.status, 409)
    assert.equal(elegir.error?.mensaje, 'Elegí en qué sucursal estás trabajando')
    assert.deepEqual(elegir.error?.detalles, [{ id: centro.id, nombre: 'Centro' }, { id: norte.id, nombre: 'Norte' }])

    assert.equal((await pedir(operar, token, { cookie: norte.id })).data, norte.id)
    assert.equal((await pedir(operar, token, { cookie: norte.id, cabecera: centro.id })).data, centro.id)
    const estado = (await pedir(sesionPublica, token, { cookie: norte.id })).data as EstadoSesionPos
    assert.equal(estado.usuario?.alcance.actual, norte.id)
    assert.equal((await estadoSesionParaPagina(token, String(norte.id))).usuario?.alcance.actual, norte.id)
    assert.equal((await estadoSesionParaPagina(token)).usuario?.alcance.actual, null)
    const entrada = await login(new Request('http://localhost:3000/api/auth/login', { method: 'POST', headers: { host: 'localhost:3000', cookie: `farmacia_sucursal=${norte.id}` }, body: JSON.stringify({ usuario, clave }) }), {})
    assert.equal(((await entrada.json()) as { data: EstadoSesionPos }).data.usuario?.alcance.actual, norte.id)
})

test('I-SUC-09: al que le sacan la sucursal no le vale desde su próxima acción, sin volver a entrar', async () => {
    const u = await usuarioConSesion('cajero', new Date(), [centro.id, norte.id])
    assert.equal((await pedir(operar, u.token, { cabecera: norte.id })).status, 200)
    await consultar('DELETE FROM pos.usuario_sucursales WHERE usuario_id = $1 AND sucursal_id = $2', [u.id, norte.id])
    const { status, error } = await pedir(operar, u.token, { cabecera: norte.id })
    assert.equal(status, 409)
    assert.deepEqual(error, { codigo: 'REQUIERE_SUCURSAL', mensaje: 'Ya no podés ver esa sucursal: elegí otra', detalles: [{ id: centro.id, nombre: 'Centro' }] })
})

test('I-SUC-10: sin ninguna sucursal no hay nada para elegir, y se lo dice', async () => {
    const { id, token } = await usuarioConSesion('cajero', new Date(), [norte.id])
    await consultar('DELETE FROM pos.usuario_sucursales WHERE usuario_id = $1', [id])
    for (const handler of [operar, mirar, listar]) {
        const { status, error } = await pedir(handler, token, { q: '?sucursal=todas' })
        assert.equal(status, 409)
        assert.deepEqual(error, { codigo: 'REQUIERE_SUCURSAL', mensaje: 'No tenés ninguna sucursal asignada: pedile a quien administra los usuarios' })
    }
})

test('I-SUC-11: una lista muestra la sucursal actual, otra que se ve o todas las que se ven', async () => {
    const { token } = await usuarioConSesion('cajero', new Date(), [norte.id])
    const data = async (t: string, q: string, cabecera?: number) => (await pedir(listar, t, { q, cabecera })).data
    assert.deepEqual(await data(token, ''), [norte.id])
    assert.deepEqual(await data(token, '?sucursal='), [norte.id])
    assert.deepEqual(await data(token, '?sucursal=todas'), [norte.id])
    const ajena = await pedir(listar, token, { q: `?sucursal=${centro.id}` })
    assert.deepEqual([ajena.status, ajena.error?.codigo], [403, 'SIN_PERMISO'])
    for (const mal of ['x', '0', '-1', '1.5']) {
        const r = await pedir(listar, token, { q: `?sucursal=${mal}` })
        assert.deepEqual([r.status, r.error?.codigo], [400, 'VALIDACION'], mal)
    }

    const auditor = await usuarioConSesion('auditor')
    assert.deepEqual(await data(auditor.token, '?sucursal=todas'), [centro.id, norte.id])
    assert.deepEqual(await data(auditor.token, `?sucursal=${norte.id}`, centro.id), [norte.id])
    const operando = await pedir(operar, auditor.token, { cabecera: norte.id })
    assert.deepEqual([operando.status, operando.error?.codigo, operando.error?.mensaje], [403, 'SIN_PERMISO', 'No trabajás en «Norte»: solo podés ver sus datos'])
})

test('actorDeProceso se para donde se le pide; sin decirlo, en la primera donde el usuario trabaja. emisionDe: con qué factura cada una', async () => {
    const cajero = await crearUsuarioConRol('cajero', [], [norte.id])
    assert.equal((await actorDeProceso(cajero.id)).alcance.actual, norte.id)
    assert.deepEqual([(await actorDeProceso(cajero.id, centro.id)).alcance.actual, (await actorDeProceso(cajero.id, centro.id)).alcance.ajena], [null, true])
    const auditor = await crearUsuarioConRol('auditor', [], [norte.id])
    assert.equal((await actorDeProceso(auditor.id)).alcance.actual, norte.id)
    const admin = await crearUsuarioConRol('administrador')
    assert.equal((await actorDeProceso(admin.id)).alcance.actual, centro.id)
    assert.equal((await actorDeProceso(admin.id, norte.id)).alcance.actual, norte.id)
    assert.deepEqual([await emisionDe(pool, centro.id), await emisionDe(pool, norte.id)], [{ establecimiento: '001', punto: '001' }, { establecimiento: '002', punto: '001' }])
})
