import { test } from 'node:test'
import assert from 'node:assert/strict'
import pg from 'pg'
import { consultar, enTransaccion, pool } from '../pos/db.ts'
import { ErrorPos, traducirErrorPg } from '../pos/errores.ts'
import { articuloConLote, crearUsuarioConRol, datosArticulo } from '../pos/pruebas/fixtures.ts'
import { crearArticulo, editarArticulo } from '../catalogo/articulos.ts'
import { PERMISOS } from '../auth/catalogo-permisos.ts'
import type { Permiso } from '../auth/catalogo-permisos.ts'
import { ajustar, ingresarMercaderia, listarMovimientos, registrarMovimiento } from './movimientos.ts'
import { cambiarEstadoLote, contextoLotes, lotesDeArticulos } from './lotes.ts'

const esCodigo = (codigo: string) => (e: unknown) => e instanceof ErrorPos && e.codigo === codigo
const TODOS = new Set(Object.keys(PERMISOS) as Permiso[])
const RECETA = { recetaNumero: 'R-1', prescriptorNombre: 'Dra. Prueba', prescriptorRegistro: 'MP 123', pacienteNombre: 'Paciente', pacienteDocumento: '1234567' }

async function saldoLote(id: number): Promise<number> {
    const [l] = await consultar<{ saldo: number }>('SELECT saldo FROM pos.lotes WHERE id = $1', [id])
    return l.saldo
}

async function mover(tipo: Parameters<typeof registrarMovimiento>[1], loteId: number, cantidad: number, usuarioId: number, datos = {}) {
    try {
        return await enTransaccion((c) => registrarMovimiento(c, tipo, loteId, cantidad, usuarioId, datos))
    } catch (e) {
        throw e instanceof ErrorPos ? e : traducirErrorPg(e)
    }
}

test('I-INV-01: apertura +100, venta −30 → 70; −80 → STOCK_INSUFICIENTE', async () => {
    const u = await crearUsuarioConRol('regente')
    const { articulo, loteId } = await articuloConLote({ usuarioId: u.id })
    assert.equal(await saldoLote(loteId), 100)
    await mover('venta', loteId, -30, u.id)
    assert.equal(await saldoLote(loteId), 70)
    await assert.rejects(() => mover('venta', loteId, -80, u.id), esCodigo('STOCK_INSUFICIENTE'))
    assert.equal(await saldoLote(loteId), 70)
    const kardex = await listarMovimientos({ articuloId: articulo.id })
    assert.deepEqual(kardex.map((m) => [m.tipo, m.cantidad, m.saldoLote, m.saldoArticulo]), [['venta', -30, 70, 70], ['apertura', 100, 100, 100]])
})

test('I-INV-02: cambiar es_controlado con stock → error; con stock 0 → permitido', async () => {
    const u = await crearUsuarioConRol('administrador')
    const { articulo, loteId } = await articuloConLote({ usuarioId: u.id, cantidad: 10 })
    const reclasificar = () => {
        const d = datosArticulo({ sku: articulo.sku, controlaLote: true, condicionVenta: 'controlado_psicotropico' })
        d.presentaciones = articulo.presentaciones.map((p) => ({ id: p.id, nombre: p.nombre, factor: p.factor, precio: p.precio, codigoItem: p.codigoItem, esBase: p.esBase }))
        return editarArticulo(articulo.id, d, u.id)
    }
    await assert.rejects(reclasificar, esCodigo('ESTADO_NO_PERMITE'))
    await ajustar({ loteId, tipo: 'ajuste_negativo', cantidad: 10, motivo: 'Reclasificación a controlado' }, u.id, TODOS)
    const r = await reclasificar()
    assert.equal(r.esControlado, true)
})

test('ingresarMercaderia: lote nuevo y existente (mismo vencimiento), fracciona por factor, genérico sin lote', async () => {
    const u = await crearUsuarioConRol('regente')
    const conLote = await crearArticulo(datosArticulo({ controlaLote: true }), u.id)
    const sinLote = await crearArticulo(datosArticulo({ controlaLote: false }), u.id)
    const caja = conLote.presentaciones.find((p) => p.factor === 20)
    assert.ok(caja)
    const r = await ingresarMercaderia({
        proveedor: 'Droguería Prueba',
        comprobante: '001-001-0000123',
        items: [
            { articuloId: conLote.id, presentacionId: caja.id, cantidad: 2, lote: 'ING-1', vencimiento: '2030-01-31', costoUnitario: 10000 },
            { articuloId: sinLote.id, presentacionId: sinLote.presentaciones[2].id, cantidad: 7 },
        ],
    }, u.id)
    assert.equal(r.movimientos.length, 2)
    const nuevo = r.movimientos.find((m) => m.articuloId === conLote.id)
    assert.equal(nuevo?.unidadesBase, 40)
    await ingresarMercaderia({ proveedor: 'Droguería Prueba', items: [{ articuloId: conLote.id, presentacionId: caja.id, cantidad: 1, lote: 'ING-1', vencimiento: '2030-01-31' }] }, u.id)
    assert.equal(await saldoLote(nuevo?.loteId ?? 0), 60)
    await assert.rejects(
        () => ingresarMercaderia({ proveedor: 'X', items: [{ articuloId: conLote.id, presentacionId: caja.id, cantidad: 1, lote: 'ING-1', vencimiento: '2031-01-31' }] }, u.id),
        esCodigo('VALIDACION')
    )
    await assert.rejects(
        () => ingresarMercaderia({ proveedor: 'X', items: [{ articuloId: conLote.id, presentacionId: caja.id, cantidad: 1 }] }, u.id),
        esCodigo('VALIDACION')
    )
    const generico = r.movimientos.find((m) => m.articuloId === sinLote.id)
    assert.equal(await saldoLote(generico?.loteId ?? 0), 7)
})

test('ajustar: controlado sin farmacia.controlados.ajustar → SIN_PERMISO; motivo obligatorio', async () => {
    const u = await crearUsuarioConRol('regente')
    const { loteId } = await articuloConLote({ usuarioId: u.id, extra: { condicionVenta: 'controlado_psicotropico' } })
    const sinControlados = new Set<Permiso>(['stock.ajustar'])
    await assert.rejects(() => ajustar({ loteId, tipo: 'baja_vencimiento', cantidad: 1, motivo: 'Vencido en góndola' }, u.id, sinControlados), esCodigo('SIN_PERMISO'))
    await assert.rejects(() => ajustar({ loteId, tipo: 'baja_vencimiento', cantidad: 1, motivo: 'x' }, u.id, TODOS), esCodigo('VALIDACION'))
    await ajustar({ loteId, tipo: 'baja_vencimiento', cantidad: 1, motivo: 'Vencido en góndola' }, u.id, TODOS)
    assert.equal(await saldoLote(loteId), 99)
})

test('cambiarEstadoLote y lotesDeArticulos (FEFO, motivo y nivel)', async () => {
    const u = await crearUsuarioConRol('regente')
    const { articulo, loteId: lejano } = await articuloConLote({ usuarioId: u.id, vencimiento: '2099-01-01', cantidad: 5 })
    const [cercano] = await consultar<{ id: number }>("INSERT INTO pos.lotes (articulo_id, numero, vencimiento) VALUES ($1, 'CERCA', '2026-06-30') RETURNING id", [articulo.id])
    await mover('apertura', cercano.id, 5, u.id)
    const [vencido] = await consultar<{ id: number }>("INSERT INTO pos.lotes (articulo_id, numero, vencimiento) VALUES ($1, 'VIEJO', '2026-01-31') RETURNING id", [articulo.id])
    await mover('apertura', vencido.id, 5, u.id)
    await cambiarEstadoLote(cercano.id, { estado: 'cuarentena', motivo: 'Envase dañado' }, u.id)
    await assert.rejects(() => cambiarEstadoLote(cercano.id, { estado: 'bloqueado' }, u.id), esCodigo('VALIDACION'))
    const ctx = { ...(await contextoLotes()), hoy: '2026-06-01' }
    const lotes = (await lotesDeArticulos(pool, [articulo.id], ctx)).get(articulo.id) ?? []
    assert.deepEqual(lotes.map((l) => [l.id, l.motivoNoVendible, l.nivelVencimiento]), [
        [vencido.id, 'vencido', 'vencido'],
        [cercano.id, 'cuarentena', 'critico'],
        [lejano, null, 'ok'],
    ])
    await cambiarEstadoLote(cercano.id, { estado: 'disponible' }, u.id)
    const [b] = await consultar<{ n: number }>("SELECT count(*)::int AS n FROM pos.bitacora WHERE accion = 'lote.cambiar_estado' AND entidad_id = $1", [String(cercano.id)])
    assert.equal(b.n, 2)
})

test('I-LIB-01: controlado apertura, venta, anulación y devolución → folios 1..4, saldos encadenados, libro íntegro', async () => {
    const u = await crearUsuarioConRol('regente')
    const { articulo, loteId } = await articuloConLote({ usuarioId: u.id, extra: { condicionVenta: 'controlado_estupefaciente' }, cantidad: 30 })
    const venta = await mover('venta', loteId, -10, u.id, { libro: RECETA })
    await mover('anulacion_venta', loteId, 10, u.id, { revierteId: venta, libro: RECETA })
    const venta2 = await mover('venta', loteId, -5, u.id, { libro: RECETA })
    await mover('devolucion_venta', loteId, 5, u.id, { revierteId: venta2, libro: RECETA })
    const libro = await consultar<{ folio: number; tipo: string; saldo_articulo: number; paciente_documento: string | null }>(
        'SELECT folio, tipo, saldo_articulo, paciente_documento FROM pos.libro_controlados WHERE articulo_id = $1 ORDER BY folio',
        [articulo.id]
    )
    assert.deepEqual(libro.map((l) => [l.folio, l.tipo, l.saldo_articulo]), [
        [1, 'apertura', 30], [2, 'salida_dispensacion', 20], [3, 'anulacion_dispensacion', 30], [4, 'salida_dispensacion', 25], [5, 'entrada_devolucion', 30],
    ])
    assert.equal(libro[1].paciente_documento, '1234567')
    assert.deepEqual(await consultar('SELECT * FROM pos.verificar_libro($1)', [articulo.id]), [])
})

test('I-LIB-02: falsificar una cantidad en la base de prueba → verificar_libro informa el folio', async () => {
    assert.match(new URL(process.env.DATABASE_URL ?? '').pathname, /_test$/)
    const u = await crearUsuarioConRol('regente')
    const { articulo, loteId } = await articuloConLote({ usuarioId: u.id, extra: { condicionVenta: 'controlado_psicotropico' }, cantidad: 20 })
    await mover('venta', loteId, -3, u.id, { libro: RECETA })
    const c = new pg.Client({ connectionString: process.env.DATABASE_URL })
    await c.connect()
    try {
        await c.query('BEGIN')
        await c.query('ALTER TABLE pos.libro_controlados DISABLE TRIGGER USER')
        await c.query('UPDATE pos.libro_controlados SET cantidad = -2 WHERE articulo_id = $1 AND folio = 2', [articulo.id])
        await c.query('ALTER TABLE pos.libro_controlados ENABLE TRIGGER USER')
        await c.query('COMMIT')
    } finally {
        await c.end()
    }
    const problemas = await consultar<{ folio_con_problema: number | null; problema: string }>('SELECT * FROM pos.verificar_libro($1)', [articulo.id])
    assert.ok(problemas.some((p) => p.folio_con_problema === 2 && /alterado/.test(p.problema)), JSON.stringify(problemas))
})

test('I-LIB-03: venta de un controlado sin receta → RECETA_REQUERIDA y nada escrito', async () => {
    const u = await crearUsuarioConRol('regente')
    const { articulo, loteId } = await articuloConLote({ usuarioId: u.id, extra: { condicionVenta: 'controlado_psicotropico' }, cantidad: 10 })
    await assert.rejects(() => mover('venta', loteId, -1, u.id), esCodigo('RECETA_REQUERIDA'))
    assert.equal(await saldoLote(loteId), 10)
    const [m] = await consultar<{ n: number }>('SELECT count(*)::int AS n FROM pos.movimientos_stock WHERE articulo_id = $1', [articulo.id])
    assert.equal(m.n, 1)
})
