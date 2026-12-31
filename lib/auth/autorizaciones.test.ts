import { test } from 'node:test'
import assert from 'node:assert/strict'
import { consultar, enTransaccion } from '../pos/db.ts'
import { ErrorPos } from '../pos/errores.ts'
import { crearUsuarioConRol } from '../pos/pruebas/fixtures.ts'
import { autorizacionPara, cargarAutorizaciones, consumirAutorizaciones, crearAutorizacion, errorFaltaAutorizacion } from './autorizaciones.ts'

const esCodigo = (codigo: string) => (e: unknown) => e instanceof ErrorPos && e.codigo === codigo
let ip = 0
const ctx = () => ({ ip: `aut-${++ip}` })

test('I-AUT-01: el regente autoriza al cajero; nadie se autoriza a sí mismo; sin permiso → 403; clave mal suma intentos', async () => {
    const cajero = await crearUsuarioConRol('cajero')
    const regente = await crearUsuarioConRol('regente')
    const auxiliar = await crearUsuarioConRol('auxiliar')
    const contexto = { articuloIds: [1, 2] }

    const a = await crearAutorizacion({ usuario: regente.usuario, clave: regente.clave, permiso: 'farmacia.controlados.dispensar', contexto }, cajero.actor, ctx())
    assert.match(a.id, /^[0-9a-f-]{36}$/)
    assert.equal(a.autorizadoPor, `Usuario ${regente.usuario}`)
    assert.ok(new Date(a.expiraEn).getTime() > Date.now())
    const [fila] = await consultar<{ autorizado_por: number; solicitado_por: number }>('SELECT autorizado_por, solicitado_por FROM pos.autorizaciones WHERE id = $1', [a.id])
    assert.deepEqual([fila.autorizado_por, fila.solicitado_por], [regente.id, cajero.id])
    const bit = await consultar("SELECT 1 FROM pos.bitacora WHERE accion = 'autorizacion.crear' AND entidad_id = $1", [a.id])
    assert.equal(bit.length, 1)

    await assert.rejects(
        crearAutorizacion({ usuario: regente.usuario, clave: regente.clave, permiso: 'ventas.cambiar_lote', contexto: { lotes: [{ articuloId: 1, loteId: 1 }] } }, regente.actor, ctx()),
        esCodigo('AUTORIZACION_INVALIDA')
    )
    await assert.rejects(
        crearAutorizacion({ usuario: auxiliar.usuario, clave: auxiliar.clave, permiso: 'farmacia.controlados.dispensar', contexto }, cajero.actor, ctx()),
        esCodigo('SIN_PERMISO')
    )
    await assert.rejects(
        crearAutorizacion({ usuario: regente.usuario, clave: 'clave-equivocada', permiso: 'farmacia.controlados.dispensar', contexto }, cajero.actor, ctx()),
        esCodigo('CREDENCIALES_INVALIDAS')
    )
    const [u] = await consultar<{ intentos_fallidos: number }>('SELECT intentos_fallidos FROM sifen.usuarios WHERE id = $1', [regente.id])
    assert.equal(u.intentos_fallidos, 1)
    await assert.rejects(crearAutorizacion({ usuario: regente.usuario, clave: regente.clave, permiso: 'ventas.crear', contexto }, cajero.actor, ctx()), esCodigo('VALIDACION'))
    await assert.rejects(
        crearAutorizacion({ usuario: regente.usuario, clave: regente.clave, permiso: 'farmacia.controlados.dispensar', contexto: { articuloIds: [] } }, cajero.actor, ctx()),
        esCodigo('VALIDACION')
    )
})

test('I-AUT-02 (base): contexto, uso único, vencida y de otro solicitante', async () => {
    const cajero = await crearUsuarioConRol('cajero')
    const otroCajero = await crearUsuarioConRol('cajero')
    const regente = await crearUsuarioConRol('regente')
    const lotes = await crearAutorizacion(
        { usuario: regente.usuario, clave: regente.clave, permiso: 'ventas.cambiar_lote', contexto: { lotes: [{ articuloId: 10, loteId: 100 }] } },
        cajero.actor,
        ctx()
    )
    const dispensa = await crearAutorizacion({ usuario: regente.usuario, clave: regente.clave, permiso: 'farmacia.controlados.dispensar', contexto: { articuloIds: [10] } }, cajero.actor, ctx())

    await enTransaccion(async (c) => {
        const lista = await cargarAutorizaciones(c, [lotes.id, dispensa.id, 'no-es-uuid'], cajero.actor)
        assert.equal(lista.length, 2)
        assert.equal(autorizacionPara(lista, 'ventas.cambiar_lote', { articuloId: 10, loteId: 100 })?.id, lotes.id)
        assert.equal(autorizacionPara(lista, 'ventas.cambiar_lote', { articuloId: 10, loteId: 101 }), null)
        assert.equal(autorizacionPara(lista, 'farmacia.controlados.dispensar', { articuloId: 10 })?.id, dispensa.id)
        assert.equal(autorizacionPara(lista, 'farmacia.controlados.dispensar', { articuloId: 11 }), null)
        assert.equal(errorFaltaAutorizacion(lista, 'farmacia.controlados.dispensar', 'x').codigo, 'AUTORIZACION_INVALIDA')
        assert.equal(errorFaltaAutorizacion([], 'farmacia.controlados.dispensar', 'x').codigo, 'REQUIERE_AUTORIZACION')
        // Pedida por otro cajero: no cubre.
        const ajena = await cargarAutorizaciones(c, [lotes.id], otroCajero.actor)
        assert.equal(ajena[0].vigente, false)
    })

    // Una venta la usa (se necesita una venta real por la FK: se prueba el UPDATE con una transacción que revierte).
    await assert.rejects(
        enTransaccion(async (c) => {
            await consumirAutorizaciones(c, [lotes.id], 999999)
        }),
        (e: unknown) => (e as { code?: string }).code === '23503'
    )
    // Vencida: se fuerza en la base de prueba.
    await consultar("UPDATE pos.autorizaciones SET creada_en = now() - interval '2 hours', expira_en = now() - interval '1 hour' WHERE id = $1", [dispensa.id])
    await enTransaccion(async (c) => {
        const lista = await cargarAutorizaciones(c, [dispensa.id], cajero.actor)
        assert.equal(lista[0].vigente, false)
        assert.equal(autorizacionPara(lista, 'farmacia.controlados.dispensar', { articuloId: 10 }), null)
    })
    await assert.rejects(enTransaccion((c) => consumirAutorizaciones(c, [dispensa.id], 1)), esCodigo('AUTORIZACION_INVALIDA'))
})
