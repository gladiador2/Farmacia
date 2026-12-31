// Cada sucursal tiene sus cajas: no se cobra, no se abre ni se mira la de otra, y lo que se devuelve sale de la que vendió.
import { before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { Listado } from '../catalogo/articulos.ts'
import { consultar, enTransaccion } from '../pos/db.ts'
import { ErrorPos } from '../pos/errores.ts'
import { crearUsuarioConRol, dosSucursales, usuarioConSesion, ventaCargada } from '../pos/pruebas/fixtures.ts'
import type { SucursalDePrueba, UsuarioDePrueba } from '../pos/pruebas/fixtures.ts'
import type { ArqueoResumen, CajaEstado } from '../pos-types.ts'
import type { ActorPos } from '../sucursales/alcance.ts'
import { actorDeProceso } from '../sucursales/sucursales.ts'
import { abrirCaja, anotarManual, cerrarArqueo, operacionesDelArqueo, ticketDeArqueo, verArqueo } from './arqueos.ts'
import { cajasPara, crearCaja, editarCaja, listarCajas } from './cajas.ts'
import { anotarAnulacion, exigirCajaAbierta } from './movimientos.ts'
import * as rutas from './rutas.ts'

let admin: UsuarioDePrueba
let centro: SucursalDePrueba
let norte: SucursalDePrueba
/** El administrador, parado en cada una. */
let enCentro: ActorPos
let enNorte: ActorPos

before(async () => {
    admin = await crearUsuarioConRol('administrador')
    ;({ centro, norte } = await dosSucursales(admin.id))
    enCentro = await actorDeProceso(admin.id, centro.id)
    enNorte = await actorDeProceso(admin.id, norte.id)
})

const falla = (codigo: string, mensaje: string | RegExp) => (e: unknown) => {
    assert.ok(e instanceof ErrorPos, String(e))
    assert.equal(e.codigo, codigo, e.message)
    if (typeof mensaje === 'string') assert.equal(e.message, mensaje)
    else assert.match(e.message, mensaje)
    return true
}

const CIERRE = { contado: { efectivo: 0 }, ultimoMovimientoId: Number.MAX_SAFE_INTEGER, confirmar: true }

/** Otra caja en esa sucursal: se abre, se usa, se cierra y queda desactivada, para que cada una siga con una sola activa. */
async function cajaUsada(s: ActorPos, usar: (cajaId: number) => Promise<unknown> = async () => undefined): Promise<{ cajaId: number; arqueoId: number }> {
    const { id: cajaId } = await crearCaja({ nombre: `Caja ${randomUUID().slice(0, 8)}` }, s)
    const { id: arqueoId } = await abrirCaja(cajaId, { fondoInicial: 0 }, s)
    await usar(cajaId)
    await cerrarArqueo(arqueoId, CIERRE, s)
    await editarCaja(cajaId, { activa: false }, s)
    return { cajaId, arqueoId }
}

test('I-SUC-28: se cobra en la caja de la sucursal: con una en cada una no hace falta decir cuál, y la de otra no sirve', async () => {
    const elegir = (cajaId: number | undefined, sucursalId: number) => enTransaccion((c) => exigirCajaAbierta(c, cajaId, sucursalId))
    assert.equal((await elegir(undefined, norte.id)).cajaId, norte.cajaId)
    assert.equal((await elegir(undefined, centro.id)).cajaId, centro.cajaId)
    await assert.rejects(elegir(centro.cajaId, norte.id), falla('VALIDACION', 'Esa caja no existe o está desactivada: elegí otra'))
})

test('I-SUC-28: cada sucursal administra sus cajas sin frenar lo que se cobra en las demás', async () => {
    const nombre = `Caja ${randomUUID().slice(0, 8)}`
    const nueva = await enTransaccion(async (c) => {
        await exigirCajaAbierta(c, centro.cajaId, centro.id)
        return crearCaja({ nombre }, enNorte)
    })
    assert.equal(nueva.sucursalId, norte.id)
    // El nombre no se repite adentro de cada una.
    const enLaOtra = await crearCaja({ nombre }, enCentro)
    await assert.rejects(crearCaja({ nombre: nombre.toUpperCase() }, enNorte), falla('CONFLICTO', `Ya hay una caja que se llama «${nombre}»`))
    await editarCaja(nueva.id, { activa: false }, enNorte)
    // Centro sigue con dos activas, y Norte con una.
    await assert.rejects(editarCaja(norte.cajaId, { activa: false }, enNorte), falla('ESTADO_NO_PERMITE', /única caja activa/))
    await editarCaja(enLaOtra.id, { activa: false }, enCentro)
})

test('I-SUC-28: un ingreso de efectivo que ya quedó anotado en una sucursal no se anota en otra', async () => {
    const manual = { idempotencia: randomUUID(), tipo: 'ingreso', monto: 1000, motivo: 'Cambio' }
    const { cajaId } = await cajaUsada(enNorte, async (id) => {
        assert.equal((await anotarManual(id, manual, enNorte)).yaExistia, false)
        assert.equal((await anotarManual(id, manual, enNorte)).yaExistia, true)
    })
    await assert.rejects(anotarManual(centro.cajaId, manual, enCentro), falla('CONFLICTO', 'Ya quedó anotado en «Norte»: acá no se anotó nada'))
    const soloCentro = (await crearUsuarioConRol('cajero', [], [centro.id])).actor
    await assert.rejects(anotarManual(centro.cajaId, manual, soloCentro), falla('CONFLICTO', 'Ya quedó anotado en otra sucursal: acá no se anotó nada'))
    assert.deepEqual(await consultar('SELECT caja_id, sucursal_id FROM pos.movimientos_caja WHERE idempotencia = $1', [manual.idempotencia]), [{ caja_id: cajaId, sucursal_id: norte.id }])
})

test('I-SUC-29: la caja y el arqueo de otra sucursal no existen para quien no la ve; quien la ve sin estar en ella, solo mira', async () => {
    const abiertoEnCentro = async () => (await listarCajas([centro.id])).find((k) => k.id === centro.cajaId)?.arqueo?.id ?? 0
    const arqueoId = await abiertoEnCentro()
    const manual = { idempotencia: randomUUID(), tipo: 'ingreso', monto: 1000, motivo: 'Cambio' }
    const conLaCaja = (s: ActorPos) => [
        () => abrirCaja(centro.cajaId, { fondoInicial: 0 }, s),
        () => anotarManual(centro.cajaId, manual, s),
        () => editarCaja(centro.cajaId, { nombre: 'De otro' }, s),
    ]
    const leer = (s: ActorPos) => [() => verArqueo(arqueoId, s), () => operacionesDelArqueo(arqueoId, {}, s)]

    const { actor: cajero } = await crearUsuarioConRol('cajero', [], [norte.id])
    for (const f of conLaCaja(cajero)) await assert.rejects(f, falla('NO_ENCONTRADO', 'No existe la caja'))
    for (const f of [...leer(cajero), () => ticketDeArqueo(arqueoId, false, cajero), () => cerrarArqueo(arqueoId, CIERRE, cajero)]) {
        await assert.rejects(f, falla('NO_ENCONTRADO', 'No existe el arqueo'))
    }

    // El auditor ve todas y no trabaja en Centro.
    const auditor = await actorDeProceso((await crearUsuarioConRol('auditor', [], [norte.id])).id, centro.id)
    assert.deepEqual((await verArqueo(arqueoId, auditor)).sucursal, { id: centro.id, nombre: 'Centro' })
    const soloMira = falla('SIN_PERMISO', 'No trabajás en «Centro»: solo podés ver sus datos')
    for (const f of [...conLaCaja(auditor), () => cerrarArqueo(arqueoId, CIERRE, auditor)]) await assert.rejects(f, soloMira)

    // El administrador trabaja en las dos, pero su pantalla dice Norte.
    for (const f of leer(enNorte)) await assert.doesNotReject(f)
    const enOtra = falla('REQUIERE_SUCURSAL', 'Es de «Centro»: cambiá a esa sucursal para seguir')
    for (const f of [...conLaCaja(enNorte), () => cerrarArqueo(arqueoId, CIERRE, enNorte)]) await assert.rejects(f, enOtra)

    assert.equal(await abiertoEnCentro(), arqueoId)
    assert.deepEqual(await consultar('SELECT id FROM pos.movimientos_caja WHERE idempotencia = $1', [manual.idempotencia]), [])
})

test('I-SUC-29: las listas de cajas y de arqueos son las de la sucursal', async () => {
    const deCentro = await cajaUsada(enCentro)
    const deNorte = await cajaUsada(enNorte)
    const pedir = async <T>(handler: typeof rutas.cajas, token: string, ruta: string): Promise<T | [number, string | undefined]> => {
        const r = await handler(new Request(`http://localhost:3000${ruta}`, { headers: { host: 'localhost:3000', cookie: `farmacia_sesion=${token}; farmacia_sucursal=${norte.id}` } }), {})
        const { data, error } = (await r.json()) as { data?: T; error?: { codigo: string } }
        return data ?? [r.status, error?.codigo]
    }
    const cajas = async (token: string, q = '') => {
        const r = await pedir<CajaEstado[]>(rutas.cajas, token, `/api/cajas${q}`)
        return typeof r[0] === 'number' ? r : [...new Set((r as CajaEstado[]).map((k) => k.sucursalId))]
    }
    const arqueos = async (token: string, q = '') => {
        const r = await pedir<Listado<ArqueoResumen>>(rutas.arqueos, token, `/api/arqueos${q}`)
        if (Array.isArray(r)) return r
        assert.equal(r.total, r.items.length, 'el total cuenta lo mismo que la lista')
        return r.items.filter((a) => [deCentro.arqueoId, deNorte.arqueoId].includes(a.id)).map((a) => a.sucursal.nombre)
    }

    const { token } = await usuarioConSesion('regente', new Date(), [norte.id])
    assert.deepEqual([await cajas(token), await arqueos(token)], [[norte.id], ['Norte']])
    assert.deepEqual([await cajas(token, '?sucursal=todas'), await arqueos(token, '?sucursal=todas')], [[norte.id], ['Norte']])
    const negado = [403, 'SIN_PERMISO']
    assert.deepEqual([await cajas(token, `?sucursal=${centro.id}`), await arqueos(token, `?sucursal=${centro.id}`)], [negado, negado])

    const deTodas = (await usuarioConSesion('auditor', new Date(), [norte.id])).token
    assert.deepEqual([await cajas(deTodas), await arqueos(deTodas)], [[norte.id], ['Norte']])
    assert.deepEqual([await cajas(deTodas, `?sucursal=${centro.id}`), await arqueos(deTodas, `?sucursal=${centro.id}`)], [[centro.id], ['Centro']])
    assert.deepEqual(await arqueos(deTodas, '?sucursal=todas'), ['Norte', 'Centro'], 'el último cerrado, primero')

    // La página se dibuja aunque falte elegir la sucursal: es la que pregunta cuál.
    assert.deepEqual(await cajasPara({ ...enNorte, alcance: { ...enNorte.alcance, actual: null } }), [])
    assert.deepEqual([...new Set((await cajasPara(enCentro)).map((k) => k.sucursalId))], [centro.id])
})

test('I-SUC-29: con varias sucursales, el arqueo impreso dice de cuál es', async () => {
    const { arqueoId } = await cajaUsada(enNorte)
    const { renglones } = await ticketDeArqueo(arqueoId, false, enNorte)
    assert.ok(renglones.some((r) => r.t === 'texto' && r.texto === 'Sucursal: Norte'), JSON.stringify(renglones))
})

test('I-SUC-30: lo que se devuelve sale de una caja de la sucursal que vendió, aunque la que cobró ya no se use', async () => {
    let ventaId = 0
    const cobro = await cajaUsada(enNorte, async (cajaId) => {
        ventaId = await ventaCargada({ sucursalId: norte.id, usuarioId: admin.id, total: 5000, cajaId })
    })
    await enTransaccion((c) => anotarAnulacion(c, ventaId, admin.id))
    const movimientos = await consultar('SELECT tipo, caja_id, sucursal_id, monto::int AS monto FROM pos.movimientos_caja WHERE venta_id = $1 ORDER BY id', [ventaId])
    assert.deepEqual(movimientos, [
        { tipo: 'venta', caja_id: cobro.cajaId, sucursal_id: norte.id, monto: 5000 },
        { tipo: 'anulacion', caja_id: norte.cajaId, sucursal_id: norte.id, monto: -5000 },
    ])
})
