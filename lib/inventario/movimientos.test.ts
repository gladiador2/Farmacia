import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import pg from 'pg'
import { consultar, enTransaccion, pool } from '../pos/db.ts'
import { escribirAjuste } from '../pos/ajustes.ts'
import { hoyParaguay } from '../pos/fechas.ts'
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

test('I-KAR-01: el kardex se busca por nombre, principio activo, código interno, código de barras o lote', async () => {
    const u = await crearUsuarioConRol('regente')
    const barras = `779${Date.now()}`
    const d = datosArticulo({ controlaLote: true, nombreComercial: 'Kardexína Forte 100 % Ñandú', principios: [{ nombre: 'Kardexinol sódico', concentracion: '5 mg' }] })
    d.presentaciones[1].codigosBarra = [barras]
    const a = await crearArticulo(d, u.id)
    const lote = async (numero: string) => {
        const [l] = await consultar<{ id: number }>("INSERT INTO pos.lotes (articulo_id, numero, vencimiento) VALUES ($1, $2, '2099-12-31') RETURNING id", [a.id, numero])
        await mover('apertura', l.id, 10, u.id)
        return l.id
    }
    const [uno, dos] = [await lote(`KX-${a.id}-A`), await lote(`KX-${a.id}-B`)]
    await articuloConLote({ usuarioId: u.id }) // otro artículo con movimientos: no tiene que aparecer
    const buscar = async (q: string, mas = {}) => (await listarMovimientos({ q, ...mas })).map((m) => m.loteId)

    for (const q of ['kardexina', 'KARDEXÍNA FORTE', '100 % ñan', 'kardexinol', a.sku, a.sku.toLowerCase(), barras, ` ${barras} `, `kx-${a.id}`]) assert.deepEqual(await buscar(q), [dos, uno], q)
    assert.deepEqual(await buscar(`KX-${a.id}-A`), [uno])
    // El código de barras va entero, y «%» o «_» son texto, no comodines.
    for (const q of [barras.slice(0, -1), 'kardexina%', 'k_rdexina', 'no existe este producto']) assert.deepEqual(await buscar(q), [], q)
    // Se suma a los demás filtros; vacío no filtra.
    assert.deepEqual(await buscar('kardexina', { loteId: uno }), [uno])
    assert.deepEqual(await buscar('kardexina', { hasta: '2020-01-01' }), [])
    assert.ok((await buscar('  ', { articuloId: a.id })).length === 2)
    // Un artículo dado de baja conserva su historia.
    await consultar('UPDATE pos.articulos SET activo = false WHERE id = $1', [a.id])
    assert.deepEqual(await buscar('kardexina'), [dos, uno])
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

/** Artículo con control de lote y un ingreso listo para mandar; `dias` es lo que falta para el vencimiento. */
async function ingresoDe(usuarioId: number, dias = 400) {
    const articulo = await crearArticulo(datosArticulo({ controlaLote: true }), usuarioId)
    const base = articulo.presentaciones.find((p) => p.factor === 1)
    assert.ok(base)
    const vencimiento = new Date(Date.parse(`${hoyParaguay()}T00:00:00Z`) + dias * 86_400_000).toISOString().slice(0, 10)
    const datos = {
        idempotencia: randomUUID() as string,
        proveedor: `Droguería ${articulo.sku}`,
        comprobante: '001-001-0000777' as string | null,
        items: [{ articuloId: articulo.id, presentacionId: base.id, cantidad: 10, lote: 'REP-1', vencimiento }],
    }
    const saldo = async () => (await consultar<{ n: number }>('SELECT coalesce(sum(saldo), 0)::int AS n FROM pos.lotes WHERE articulo_id = $1', [articulo.id]))[0].n
    return { articulo, datos, saldo, vencimiento }
}

/** El rechazo pide confirmar exactamente estos avisos. */
const pideConfirmar = (...avisos: string[]) => (e: unknown) => {
    assert.ok(e instanceof ErrorPos, String(e))
    assert.equal(e.codigo, 'REQUIERE_CONFIRMACION')
    assert.deepEqual((e.detalles as { aviso: string }[]).map((d) => d.aviso), avisos)
    return true
}

test('I-ING-01: repetir el ingreso con la misma clave (se cortó la respuesta) no suma dos veces, tampoco en paralelo', async () => {
    const u = await crearUsuarioConRol('regente')
    const { datos, saldo } = await ingresoDe(u.id)
    const [a, b] = await Promise.all([ingresarMercaderia(datos, u.id), ingresarMercaderia(datos, u.id)])
    assert.equal(a.ingresoId, b.ingresoId)
    assert.deepEqual([a.yaExistia, b.yaExistia].sort(), [false, true])
    assert.equal(await saldo(), 10)
    const tercera = await ingresarMercaderia(datos, u.id)
    assert.equal(tercera.yaExistia, true)
    assert.deepEqual(tercera.movimientos, a.movimientos)
    assert.equal(await saldo(), 10)
    // La misma clave con otros datos no es un reintento: dice cuál quedó registrado y no suma.
    await assert.rejects(() => ingresarMercaderia({ ...datos, items: [{ ...datos.items[0], cantidad: 12 }] }, u.id), (e: unknown) => {
        assert.ok(esCodigo('CONFLICTO')(e))
        assert.match((e as Error).message, new RegExp(`N° ${a.ingresoId}\\b`))
        return true
    })
    assert.equal(await saldo(), 10)
})

test('I-ING-02: el mismo comprobante del mismo proveedor pide confirmación; confirmado, entra', async () => {
    const u = await crearUsuarioConRol('regente')
    const { datos, saldo } = await ingresoDe(u.id)
    const primero = await ingresarMercaderia(datos, u.id)
    // Mismo comprobante escrito de otra forma: mayúsculas, tildes, espacios y guiones no lo hacen distinto.
    const otra = { ...datos, idempotencia: randomUUID(), proveedor: ` ${datos.proveedor.toUpperCase().replace('Í', 'I')} `, comprobante: '0010010000777' }
    await assert.rejects(() => ingresarMercaderia(otra, u.id), (e: unknown) => {
        pideConfirmar('comprobante_repetido')(e)
        assert.match((e as Error).message, new RegExp(`N° ${primero.ingresoId}\\b`))
        return true
    })
    assert.equal(await saldo(), 10)
    const segundo = await ingresarMercaderia({ ...otra, confirmar: ['comprobante_repetido'] }, u.id)
    assert.notEqual(segundo.ingresoId, primero.ingresoId)
    assert.equal(await saldo(), 20)
    // Otro número, otro proveedor o sin comprobante: no avisa.
    await ingresarMercaderia({ ...datos, idempotencia: randomUUID(), comprobante: '001-001-0000778' }, u.id)
    await ingresarMercaderia({ ...datos, idempotencia: randomUUID(), proveedor: 'Otra droguería' }, u.id)
    await ingresarMercaderia({ ...datos, idempotencia: randomUUID(), comprobante: null }, u.id)
    await ingresarMercaderia({ ...datos, idempotencia: randomUUID(), comprobante: null }, u.id)
    assert.equal(await saldo(), 60)
})

test('I-ING-03: un lote vencido o por vencer pide confirmación con la fecha; el último día del plazo avisa y el siguiente no', async () => {
    const u = await crearUsuarioConRol('regente')
    const vencido = await ingresoDe(u.id, -1)
    await assert.rejects(() => ingresarMercaderia(vencido.datos, u.id), (e: unknown) => {
        pideConfirmar('lote_vencido')(e)
        assert.match((e as Error).message, new RegExp(vencido.vencimiento.split('-').reverse().join('/')))
        return true
    })
    assert.equal(await vencido.saldo(), 0)
    // Aceptar un aviso no acepta los demás.
    await assert.rejects(() => ingresarMercaderia({ ...vencido.datos, confirmar: ['lote_por_vencer'] }, u.id), pideConfirmar('lote_vencido'))
    await ingresarMercaderia({ ...vencido.datos, confirmar: ['lote_vencido'] }, u.id)
    assert.equal(await vencido.saldo(), 10)

    // Plazo de alerta por defecto: 90 días.
    await assert.rejects(async () => ingresarMercaderia((await ingresoDe(u.id, 0)).datos, u.id), pideConfirmar('lote_por_vencer'))
    await assert.rejects(async () => ingresarMercaderia((await ingresoDe(u.id, 90)).datos, u.id), pideConfirmar('lote_por_vencer'))
    const lejos = await ingresoDe(u.id, 91)
    await ingresarMercaderia(lejos.datos, u.id)
    assert.equal(await lejos.saldo(), 10)

    // Una factura con muchos lotes por vencer trae un aviso por lote: se confirman todos juntos.
    const varios = await ingresoDe(u.id, 30)
    const items = [1, 2, 3, 4, 5].map((n) => ({ ...varios.datos.items[0], lote: `${varios.datos.items[0].lote}-${n}` }))
    let avisos: { aviso: 'lote_por_vencer' }[] = []
    await assert.rejects(() => ingresarMercaderia({ ...varios.datos, items }, u.id), (e: unknown) => {
        avisos = (e as { detalles: typeof avisos }).detalles
        return true
    })
    assert.equal(avisos.length, 5)
    await ingresarMercaderia({ ...varios.datos, items, confirmar: avisos.map((a) => a.aviso) }, u.id)
})

test('ajustar: controlado sin farmacia.controlados.ajustar → SIN_PERMISO; motivo obligatorio', async () => {
    const u = await crearUsuarioConRol('regente')
    const { loteId } = await articuloConLote({ usuarioId: u.id, extra: { condicionVenta: 'controlado_psicotropico' } })
    const sinControlados = new Set<Permiso>(['stock.ajustar'])
    await assert.rejects(() => ajustar({ loteId, tipo: 'baja_retiro', cantidad: 1, motivo: 'Envase dañado' }, u.id, sinControlados), esCodigo('SIN_PERMISO'))
    await assert.rejects(() => ajustar({ loteId, tipo: 'baja_retiro', cantidad: 1, motivo: 'x' }, u.id, TODOS), esCodigo('VALIDACION'))
    await ajustar({ loteId, tipo: 'baja_retiro', cantidad: 1, motivo: 'Envase dañado' }, u.id, TODOS)
    assert.equal(await saldoLote(loteId), 99)
})

test('I-INV-03: la baja «por vencimiento» es de un lote vencido o que ya no se vende por la fecha; los demás salen por retiro', async () => {
    const u = await crearUsuarioConRol('regente')
    const dia = (dias: number) => hoyParaguay(new Date(Date.now() + dias * 86_400_000))
    const conVencimiento = async (vencimiento: string | null) => (await articuloConLote({ usuarioId: u.id, vencimiento, cantidad: 10 })).loteId
    const baja = (loteId: number, tipo: 'baja_vencimiento' | 'baja_retiro') => ajustar({ loteId, tipo, cantidad: 4, motivo: 'Sale del estante' }, u.id, TODOS)

    const vencido = await conVencimiento(dia(-1))
    await baja(vencido, 'baja_vencimiento')
    assert.equal(await saldoLote(vencido), 6)

    // El día del vencimiento todavía se vende.
    const venceHoy = await conVencimiento(dia(0))
    await assert.rejects(() => baja(venceHoy, 'baja_vencimiento'), (e: unknown) => {
        esCodigo('ESTADO_NO_PERMITE')(e)
        assert.match((e as Error).message, new RegExp(`vence el ${dia(0).split('-').reverse().join('/')}.*baja por retiro`))
        return true
    })
    assert.equal(await saldoLote(venceHoy), 10)
    await baja(venceHoy, 'baja_retiro')
    assert.equal(await saldoLote(venceHoy), 6)

    const sinFecha = await conVencimiento(null)
    await assert.rejects(() => baja(sinFecha, 'baja_vencimiento'), /no tiene vencimiento/)

    await escribirAjuste('farmacia.bloqueoVentaDiasAntesVencimiento', 5, u.id)
    try {
        const [cuatro, cinco] = [await conVencimiento(dia(4)), await conVencimiento(dia(5))]
        await baja(cuatro, 'baja_vencimiento')
        assert.equal(await saldoLote(cuatro), 6)
        await assert.rejects(() => baja(cinco, 'baja_vencimiento'), esCodigo('ESTADO_NO_PERMITE'))
    } finally {
        await escribirAjuste('farmacia.bloqueoVentaDiasAntesVencimiento', 0, u.id)
    }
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
