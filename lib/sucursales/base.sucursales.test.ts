// Lo que impone la base con dos sucursales: cada una repite sus lotes, sus folios y sus cajas, y nada se mezcla.
import { before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { consultar, enTransaccion } from '../pos/db.ts'
import { articuloConLote, crearUsuarioConRol, dosSucursales, ventaCargada } from '../pos/pruebas/fixtures.ts'
import type { SucursalDePrueba, UsuarioDePrueba } from '../pos/pruebas/fixtures.ts'

let admin: UsuarioDePrueba
let centro: SucursalDePrueba
let norte: SucursalDePrueba

before(async () => {
    admin = await crearUsuarioConRol('administrador')
    ;({ centro, norte } = await dosSucursales(admin.id))
})

const loteEn = async (sucursalId: number, articuloId: number, numero: string, generico = false): Promise<number> => {
    const [lote] = await consultar<{ id: number }>(
        `INSERT INTO pos.lotes (sucursal_id, articulo_id, numero, vencimiento, es_generico) VALUES ($1, $2, $3, CASE WHEN $4 THEN NULL ELSE date '2099-06-30' END, $4) RETURNING id`,
        [sucursalId, articuloId, numero, generico]
    )
    return lote.id
}
const movimiento = (tipo: string, loteId: number, cantidad: number, datos: object = {}) =>
    consultar('SELECT pos.registrar_movimiento($1, $2, $3, $4, $5)', [tipo, loteId, cantidad, admin.id, JSON.stringify(datos)])

/** La base rechaza la sentencia con ese código. No deja nada a medias. */
async function rechaza(codigo: string, regla: string | RegExp, sql: string, params: readonly unknown[] = []): Promise<void> {
    await assert.rejects(enTransaccion((c) => c.query(sql, [...params])), (e: unknown) => {
        const { code, constraint, message } = e as { code?: string; constraint?: string; message: string }
        assert.equal(code, codigo, `${message} (${sql})`)
        if (typeof regla === 'string') assert.equal(constraint, regla)
        else assert.match(message, regla)
        return true
    })
}

test('I-SUC-04: en dos sucursales se repiten el lote, el lote sin número, el folio y la caja', async () => {
    const { articulo, loteId } = await articuloConLote({ usuarioId: admin.id, numero: 'LOTE-COMUN', cantidad: 10, extra: { condicionVenta: 'controlado_psicotropico' } })
    const enNorte = await loteEn(norte.id, articulo.id, 'LOTE-COMUN')
    await movimiento('apertura', enNorte, 4)
    await movimiento('ajuste_negativo', loteId, -3, { motivo: 'Rotura' })
    assert.deepEqual(
        await consultar('SELECT sucursal_id, folio, saldo_articulo FROM pos.libro_controlados WHERE articulo_id = $1 ORDER BY sucursal_id, folio', [articulo.id]),
        [{ sucursal_id: centro.id, folio: 1, saldo_articulo: 10 }, { sucursal_id: centro.id, folio: 2, saldo_articulo: 7 }, { sucursal_id: norte.id, folio: 1, saldo_articulo: 4 }]
    )
    for (const s of [centro, norte]) assert.deepEqual(await consultar('SELECT * FROM pos.verificar_libro($1, $2)', [s.id, articulo.id]), [], s.nombre)
    assert.deepEqual(
        await consultar('SELECT sucursal_id, saldo_total FROM pos.v_stock_sucursales WHERE articulo_id = $1 ORDER BY 1', [articulo.id]),
        [{ sucursal_id: centro.id, saldo_total: 7 }, { sucursal_id: norte.id, saldo_total: 4 }]
    )

    const { articulo: otro } = await articuloConLote({ usuarioId: admin.id, cantidad: 0 })
    for (const s of [centro, norte]) await loteEn(s.id, otro.id, 'S/L', true)
    await rechaza('23505', /lotes_(numero|generico)_por_sucursal/, "INSERT INTO pos.lotes (sucursal_id, articulo_id, numero, es_generico) VALUES ($1, $2, 'S/L', true)", [norte.id, otro.id])

    assert.deepEqual(await consultar("SELECT sucursal_id FROM pos.cajas WHERE nombre = 'Caja 1' ORDER BY 1"), [{ sucursal_id: centro.id }, { sucursal_id: norte.id }])
})

test('I-SUC-05: la base no deja mezclar dos sucursales ni olvidarse de decir cuál', async () => {
    const { articulo, loteId } = await articuloConLote({ usuarioId: admin.id, cantidad: 5 })
    const enNorte = await loteEn(norte.id, articulo.id, 'OTRO')
    await movimiento('apertura', enNorte, 5)
    const venta = await ventaCargada({ sucursalId: centro.id, usuarioId: admin.id, total: 1100 })
    await rechaza('23503', 'movimientos_venta_sucursal', "SELECT pos.registrar_movimiento('venta', $1, -1, $2, jsonb_build_object('ventaId', $3::int))", [enNorte, admin.id, venta])
    await rechaza('23514', /no cambia de sucursal/, 'UPDATE pos.lotes SET sucursal_id = $2 WHERE id = $1', [loteId, norte.id])
    const enCajaDeNorte = `INSERT INTO pos.movimientos_caja (sucursal_id, caja_id, arqueo_id, tipo, medio, monto, venta_id, usuario_id)
        SELECT $1, $2, a.id, 'anulacion', 'efectivo', -1100, $3, $4 FROM pos.arqueos a WHERE a.caja_id = $2 AND a.cerrado_en IS NULL`
    await rechaza('23503', 'movimientos_caja_venta_sucursal', enCajaDeNorte, [norte.id, norte.cajaId, venta, admin.id])
    await rechaza('23503', 'movimientos_caja_caja_sucursal', enCajaDeNorte, [centro.id, norte.cajaId, venta, admin.id])
    await rechaza('23502', /sucursal_id/, "INSERT INTO pos.lotes (articulo_id, numero, vencimiento) VALUES ($1, 'SIN-DECIR', '2099-06-30')", [articulo.id])
    await rechaza('P0001', /Ya hay más de una sucursal/, readFileSync(new URL('../../db/pos/pendientes/deshacer_0013.sql', import.meta.url), 'utf8'))
})
