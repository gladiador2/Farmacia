// I-VEN-01..13 (SPEC 10.3): venta con FEFO, lotes, recetas, autorizaciones y factura en una sola transacción.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { crearAutorizacion } from '../auth/autorizaciones.ts'
import { cambiarEstadoLote } from '../inventario/lotes.ts'
import { abrirStock } from '../inventario/movimientos.ts'
import { escribirAjuste } from '../pos/ajustes.ts'
import { consultar } from '../pos/db.ts'
import { ErrorPos } from '../pos/errores.ts'
import { hoyParaguay } from '../pos/fechas.ts'
import { abrirCajaDePrueba, articuloConLote, CASA_CENTRAL, crearUsuarioConRol } from '../pos/pruebas/fixtures.ts'
import type { UsuarioDePrueba } from '../pos/pruebas/fixtures.ts'
import type { ArticuloCatalogo } from '../pos-types.ts'
import { arrancarSifen } from '../sifen/arranque.ts'
import { escribirConfig } from '../sifen/config/configuracion.ts'
import { detenerCola } from '../sifen/nucleo/cola.ts'
import { detenerRecuperacionEventos } from '../sifen/nucleo/eventos.ts'
import { detenerConsultaLotes } from '../sifen/nucleo/lotes.ts'
import { configurarSifenPrueba } from '../sifen/pruebas/configurar.ts'
import { detalleDocumento, xmlFirmadoDe } from '../sifen/pos-puente.ts'
import { actorDeProceso } from '../sucursales/sucursales.ts'
import { obtenerVenta, ticketDeVenta } from './consultas.ts'
import { crearVenta } from './crear-venta.ts'
import type { PedidoVentaEntrada } from './esquemas.ts'
import { pagosDelCobro } from './pagos-cobro.ts'

const esCodigo = (codigo: string) => (e: unknown) => {
    const c = (e as { codigo?: string }).codigo
    if (c !== codigo) throw new Error(`Se esperaba ${codigo} y vino ${c ?? String(e)}: ${(e as Error).message}`)
    return true
}

let admin: UsuarioDePrueba
let cajero: UsuarioDePrueba
let regente: UsuarioDePrueba
let ip = 0

before(async () => {
    admin = await crearUsuarioConRol('administrador')
    cajero = await crearUsuarioConRol('cajero')
    regente = await crearUsuarioConRol('regente')
    await configurarSifenPrueba(admin.id)
    assert.equal(await arrancarSifen(), true)
    await abrirCajaDePrueba(admin.id)
    await escribirAjuste('ventas.emitirFactura', true, admin.id)
})

after(async () => {
    detenerConsultaLotes()
    await detenerRecuperacionEventos()
    await detenerCola(5000)
})

const sesion = (u: UsuarioDePrueba) => actorDeProceso(u.id)

function presentacion(a: ArticuloCatalogo, factor: number): number {
    const p = a.presentaciones.find((x) => x.factor === factor)
    assert.ok(p, `sin presentación x${factor}`)
    return p.id
}

async function agregarLote(articuloId: number, vencimiento: string | null, cantidad: number, numero = `L${randomUUID().slice(0, 6).toUpperCase()}`): Promise<number> {
    const [l] = await consultar<{ id: number }>('INSERT INTO pos.lotes (sucursal_id, articulo_id, numero, vencimiento) VALUES ($1, $2, $3, $4) RETURNING id', [CASA_CENTRAL, articuloId, numero, vencimiento])
    if (cantidad > 0) await abrirStock(l.id, cantidad, admin.actor)
    return l.id
}

async function saldo(loteId: number): Promise<number> {
    return (await consultar<{ saldo: number }>('SELECT saldo FROM pos.lotes WHERE id = $1', [loteId]))[0].saldo
}

const contarVentas = async () => (await consultar<{ n: number }>('SELECT count(*)::int AS n FROM pos.ventas'))[0].n

function pedido(items: PedidoVentaEntrada['items'], total: number, extra: Partial<PedidoVentaEntrada> = {}): PedidoVentaEntrada {
    return { idempotencia: randomUUID(), items, pagos: [{ tipo: 'efectivo', monto: total, entregado: total + 5000 }], ...extra }
}

const RECETA_CONTROLADA = {
    ref: 'r1', tipo: 'oficial' as const, numero: 'RX-001', fechaEmision: '2026-01-01',
    prescriptor: { nombre: 'Dra. Prescriptora', registro: 'MP 555' },
    paciente: { nombre: 'Paciente de Prueba', documentoTipo: 1 as const, documento: '4567890' },
    retenida: true,
}

test('I-VEN-01: venta libre FEFO con factura (simulador): stock, kardex, ítems copiados, documento aprobado y totales', async () => {
    const { articulo, loteId: loteA } = await articuloConLote({ usuarioId: admin.id, vencimiento: '2027-06-30', cantidad: 100 })
    const loteB = await agregarLote(articulo.id, '2028-06-30', 100)
    const r = await crearVenta(pedido([{ presentacionId: presentacion(articulo, 20), cantidad: 2, loteId: loteA }], 40000), await sesion(cajero), { esperarSegundos: 30 })
    assert.equal(r.yaExistia, false)
    assert.equal(r.venta.total, 40000)
    assert.equal(r.venta.referencia, `V-${r.venta.id}`)
    assert.equal(r.documento?.estado, 'aprobado')
    assert.equal(await saldo(loteA), 60)
    assert.equal(await saldo(loteB), 100)

    const [mov] = await consultar<{ tipo: string; cantidad: number; venta_id: number }>('SELECT tipo, cantidad, venta_id FROM pos.movimientos_stock WHERE lote_id = $1 ORDER BY id DESC LIMIT 1', [loteA])
    assert.deepEqual([mov.tipo, mov.cantidad, mov.venta_id], ['venta', -40, r.venta.id])

    const d = await obtenerVenta(r.venta.id, regente.actor)
    assert.equal(d.items.length, 1)
    const it = d.items[0]
    assert.deepEqual(
        [it.codigoItem, it.presentacionNombre, it.numeroLote, it.vencimiento, it.cantidadBase, it.precioUnitario, it.total, it.loteSugeridoId],
        [`${articulo.sku}-CJ20`, 'Caja x 20', it.numeroLote, '2027-06-30', 40, 20000, 40000, loteA]
    )
    assert.deepEqual(d.pagos, [{ tipo: 'efectivo', monto: 40000, entregado: 45000, vuelto: 5000, descripcion: null }])
    const doc = await detalleDocumento(r.venta.documentoId ?? 0)
    assert.equal(doc.referencia, `V-${r.venta.id}`)
    assert.equal(doc.total, d.total)
    assert.equal(doc.totalIva, d.totalIva)
    assert.equal(d.acciones.reimprimir.permitido, true)
    assert.equal(d.acciones.kude.permitido, true)
    const t = await ticketDeVenta(r.venta.id, regente.actor)
    assert.ok(t.renglones.some((x) => x.t === 'qr'))
})

test('I-VEN-02: cambio de lote: sin permiso → REQUIERE_AUTORIZACION; sin motivo → VALIDACION; con autorización → OK', async () => {
    const { articulo, loteId: loteA } = await articuloConLote({ usuarioId: admin.id, vencimiento: '2027-01-31', cantidad: 50 })
    const loteB = await agregarLote(articulo.id, '2028-01-31', 50)
    const unidad = presentacion(articulo, 1)
    const item = { presentacionId: unidad, cantidad: 1, loteId: loteB }
    await assert.rejects(crearVenta(pedido([item], 1100), await sesion(cajero)), esCodigo('REQUIERE_AUTORIZACION'))
    await assert.rejects(crearVenta(pedido([item], 1100), await sesion(regente)), esCodigo('VALIDACION'))

    const aut = await crearAutorizacion(
        { usuario: regente.usuario, clave: regente.clave, permiso: 'ventas.cambiar_lote', contexto: { lotes: [{ articuloId: articulo.id, loteId: loteB }] } },
        cajero.actor,
        { ip: `ven-${++ip}` }
    )
    const r = await crearVenta(pedido([{ ...item, motivoCambioLote: 'El cliente pidió el lote más nuevo' }], 1100, { autorizaciones: [aut.id] }), await sesion(cajero))
    const d = await obtenerVenta(r.venta.id, regente.actor)
    assert.equal(d.items[0].loteId, loteB)
    assert.equal(d.items[0].loteSugeridoId, loteA)
    assert.equal(d.items[0].motivoCambioLote, 'El cliente pidió el lote más nuevo')
    assert.equal(d.items[0].autorizadoCambioLotePor, `Usuario ${regente.usuario}`)
    const [a] = await consultar<{ venta_id: number }>('SELECT venta_id FROM pos.autorizaciones WHERE id = $1', [aut.id])
    assert.equal(a.venta_id, r.venta.id)
    // Reusar la misma autorización en otra venta → AUTORIZACION_INVALIDA (I-AUT-02).
    await assert.rejects(
        crearVenta(pedido([{ ...item, motivoCambioLote: 'Otra vez el lote nuevo' }], 1100, { autorizaciones: [aut.id] }), await sesion(cajero)),
        esCodigo('AUTORIZACION_INVALIDA')
    )
    // Una línea partida (el lote A no alcanza) no es cambio de lote.
    const { articulo: art2, loteId: chico } = await articuloConLote({ usuarioId: admin.id, vencimiento: '2027-01-31', cantidad: 2 })
    const grande = await agregarLote(art2.id, '2028-01-31', 10)
    const u2 = presentacion(art2, 1)
    const partida = await crearVenta(pedido([{ presentacionId: u2, cantidad: 2, loteId: chico }, { presentacionId: u2, cantidad: 1, loteId: grande }], 3300), await sesion(cajero))
    assert.equal(partida.venta.total, 3300)
})

test('I-VEN-03: lote vencido, en cuarentena o bloqueado → LOTE_NO_VENDIBLE; sin saldo → STOCK_INSUFICIENTE; nada cambia', async () => {
    const vencido = await articuloConLote({ usuarioId: admin.id, vencimiento: '2025-01-31', cantidad: 10 })
    const cuarentena = await articuloConLote({ usuarioId: admin.id, vencimiento: '2029-01-31', cantidad: 10 })
    await cambiarEstadoLote(cuarentena.loteId, { estado: 'cuarentena', motivo: 'Control de calidad' }, admin.actor)
    const bloqueado = await articuloConLote({ usuarioId: admin.id, vencimiento: '2029-01-31', cantidad: 10 })
    await cambiarEstadoLote(bloqueado.loteId, { estado: 'bloqueado', motivo: 'Denuncia de falla' }, admin.actor)
    const vacio = await articuloConLote({ usuarioId: admin.id, vencimiento: '2029-01-31', cantidad: 0 })
    const poco = await articuloConLote({ usuarioId: admin.id, vencimiento: '2029-01-31', cantidad: 5 })
    const antes = await contarVentas()
    for (const caso of [vencido, cuarentena, bloqueado]) {
        await assert.rejects(crearVenta(pedido([{ presentacionId: presentacion(caso.articulo, 1), cantidad: 1, loteId: caso.loteId }], 1100), await sesion(regente)), esCodigo('LOTE_NO_VENDIBLE'))
    }
    await assert.rejects(crearVenta(pedido([{ presentacionId: presentacion(vacio.articulo, 1), cantidad: 1, loteId: vacio.loteId }], 1100), await sesion(regente)), esCodigo('STOCK_INSUFICIENTE'))
    await assert.rejects(crearVenta(pedido([{ presentacionId: presentacion(poco.articulo, 1), cantidad: 6, loteId: poco.loteId }], 6600), await sesion(regente)), esCodigo('STOCK_INSUFICIENTE'))
    // Una caja x20 no sale de un lote con 5 unidades.
    await assert.rejects(crearVenta(pedido([{ presentacionId: presentacion(poco.articulo, 20), cantidad: 1, loteId: poco.loteId }], 20000), await sesion(regente)), esCodigo('STOCK_INSUFICIENTE'))
    // Lote de otro artículo → VALIDACION.
    await assert.rejects(crearVenta(pedido([{ presentacionId: presentacion(poco.articulo, 1), cantidad: 1, loteId: vencido.loteId }], 1100), await sesion(regente)), esCodigo('VALIDACION'))
    assert.equal(await contarVentas(), antes)
    assert.deepEqual([await saldo(vencido.loteId), await saldo(cuarentena.loteId), await saldo(poco.loteId)], [10, 10, 5])
})

test('I-VEN-04: controlado: receta, regente y libro con autorizado_por y datos del paciente', async () => {
    const { articulo, loteId } = await articuloConLote({ usuarioId: admin.id, vencimiento: '2029-01-31', cantidad: 60, extra: { condicionVenta: 'controlado_psicotropico', maxUnidadesPorReceta: 30 } })
    const caja = presentacion(articulo, 20)
    const item = { presentacionId: caja, cantidad: 1, loteId, recetaRef: 'r1' }
    const hoy = hoyParaguay()
    const receta = { ...RECETA_CONTROLADA, fechaEmision: hoy }

    await assert.rejects(crearVenta(pedido([{ presentacionId: caja, cantidad: 1, loteId }], 20000), await sesion(regente)), esCodigo('RECETA_REQUERIDA'))
    await assert.rejects(crearVenta(pedido([item], 20000, { recetas: [{ ...receta, fechaEmision: '2020-01-01' }] }), await sesion(regente)), esCodigo('RECETA_INVALIDA'))
    await assert.rejects(crearVenta(pedido([{ ...item, cantidad: 2 }], 40000, { recetas: [receta] }), await sesion(regente)), esCodigo('RECETA_INVALIDA'))
    await assert.rejects(crearVenta(pedido([item], 20000, { recetas: [receta] }), await sesion(cajero)), esCodigo('REQUIERE_AUTORIZACION'))
    assert.equal(await saldo(loteId), 60)

    const aut = await crearAutorizacion(
        { usuario: regente.usuario, clave: regente.clave, permiso: 'farmacia.controlados.dispensar', contexto: { articuloIds: [articulo.id] } },
        cajero.actor,
        { ip: `ven-${++ip}` }
    )
    const r = await crearVenta(pedido([item], 20000, { recetas: [receta], autorizaciones: [aut.id] }), await sesion(cajero))
    assert.equal(await saldo(loteId), 40)
    const [libro] = await consultar<{ tipo: string; cantidad: number; autorizado_por: number; paciente_documento: string; receta_numero: string; venta_id: number; receta_id: number }>(
        "SELECT tipo, cantidad, autorizado_por, paciente_documento, receta_numero, venta_id, receta_id FROM pos.libro_controlados WHERE articulo_id = $1 AND tipo = 'salida_dispensacion'",
        [articulo.id]
    )
    assert.deepEqual([libro.tipo, libro.cantidad, libro.autorizado_por, libro.paciente_documento, libro.receta_numero, libro.venta_id], ['salida_dispensacion', -20, regente.id, '4567890', 'RX-001', r.venta.id])
    assert.ok(libro.receta_id > 0)
    const d = await obtenerVenta(r.venta.id, regente.actor)
    assert.equal(d.items[0].recetaNumero, 'RX-001')
    assert.equal(d.items[0].autorizadoDispensaPor, `Usuario ${regente.usuario}`)
    // El regente vende sin autorización.
    await crearVenta(pedido([item], 20000, { recetas: [{ ...receta, numero: 'RX-002' }] }), await sesion(regente))
    assert.equal(await saldo(loteId), 20)
    const problemas = await consultar('SELECT * FROM pos.verificar_libro($1)', [articulo.id])
    assert.deepEqual(problemas, [])
})

test('I-VEN-05: fraccionamiento: blíster + unidad del mismo lote descuentan 10 + 1', async () => {
    const { articulo, loteId } = await articuloConLote({ usuarioId: admin.id, vencimiento: '2029-01-31', cantidad: 25 })
    await crearVenta(pedido([{ presentacionId: presentacion(articulo, 10), cantidad: 1, loteId }, { presentacionId: presentacion(articulo, 1), cantidad: 1, loteId }], 11600), await sesion(cajero))
    assert.equal(await saldo(loteId), 14)
})

test('I-VEN-06: precio e IVA del navegador se ignoran; un descuento exige permiso y respeta el tope', async () => {
    const { articulo, loteId } = await articuloConLote({ usuarioId: admin.id, vencimiento: '2029-01-31', cantidad: 25 })
    const unidad = presentacion(articulo, 1)
    // Un precio mandado por el navegador → VALIDACION (el esquema es estricto).
    await assert.rejects(crearVenta(pedido([{ presentacionId: unidad, cantidad: 1, loteId, precio: 1 } as never], 1), await sesion(cajero)), esCodigo('VALIDACION'))
    const r = await crearVenta(pedido([{ presentacionId: unidad, cantidad: 2, loteId }], 2200), await sesion(cajero))
    assert.equal(r.venta.total, 2200)
    await assert.rejects(crearVenta(pedido([{ presentacionId: unidad, cantidad: 1, loteId, descuento: 100 }], 1000), await sesion(cajero)), esCodigo('SIN_PERMISO'))
    await assert.rejects(crearVenta(pedido([{ presentacionId: unidad, cantidad: 1, loteId, descuento: 200 }], 900), await sesion(regente)), esCodigo('VALIDACION'))
    const conDescuento = await crearVenta(pedido([{ presentacionId: unidad, cantidad: 2, loteId, descuento: 100 }], 2000), await sesion(regente))
    const d = await obtenerVenta(conDescuento.venta.id, regente.actor)
    assert.deepEqual([d.total, d.descuentoTotal], [2000, 200])
})

test('I-VEN-11: precio de lista: se cobra el de venta, la línea lleva el de la caja y el descuento predeterminado', async () => {
    const presentaciones = (lista: number | null) => [
        { nombre: 'Caja x 20', factor: 20, precio: 20000, codigoItem: `PL${randomUUID().slice(0, 6)}-CJ`, codigosBarra: [] },
        { nombre: 'Unidad', factor: 1, precio: 1100, precioLista: lista, codigoItem: `PL${randomUUID().slice(0, 6)}-UN`, esBase: true },
    ]
    // Un precio de lista menor que el de venta no se acepta; igual al de venta no es un descuento.
    await assert.rejects(articuloConLote({ usuarioId: admin.id, extra: { presentaciones: presentaciones(1000) } }), esCodigo('VALIDACION'))
    const igual = await articuloConLote({ usuarioId: admin.id, extra: { presentaciones: presentaciones(1100) } })
    assert.equal(igual.articulo.presentaciones.find((p) => p.factor === 1)?.precioLista, null)

    for (const extra of [{}, { ivaTasa: 5 }]) {
        const { articulo, loteId } = await articuloConLote({ usuarioId: admin.id, vencimiento: '2029-01-31', cantidad: 30, extra: { ...extra, presentaciones: presentaciones(1300) } })
        const unidad = articulo.presentaciones.find((p) => p.factor === 1)
        assert.deepEqual([unidad?.precio, unidad?.precioLista], [1100, 1300])
        // El cajero no tiene ventas.descuento: el descuento predeterminado no lo pide. Paga el precio de venta.
        const r = await crearVenta(pedido([{ presentacionId: presentacion(articulo, 1), cantidad: 2, loteId }, { presentacionId: presentacion(articulo, 20), cantidad: 1, loteId }], 22200), await sesion(cajero), { esperarSegundos: 30 })
        const d = await obtenerVenta(r.venta.id, regente.actor)
        assert.deepEqual([d.total, d.descuentoTotal], [22200, 400])
        const linea = d.items.find((i) => i.factor === 1)
        assert.deepEqual([linea?.precioUnitario, linea?.descuento, linea?.descuentoLista, linea?.total], [1300, 200, 200, 2200])
        assert.equal(d.items.find((i) => i.factor === 20)?.descuento, 0)
        const doc = await detalleDocumento(r.venta.documentoId ?? 0)
        assert.equal(doc.estado, 'aprobado')
        assert.deepEqual([doc.total, doc.totalIva], [d.total, d.totalIva])
        const t = await ticketDeVenta(r.venta.id, regente.actor)
        assert.ok(t.renglones.some((x) => x.t === 'texto' && x.texto.includes('Desc. Gs. 200 c/u')))
        assert.ok(t.renglones.some((x) => x.t === 'par' && x.izq === 'Descuento' && x.der === '-Gs. 400'))
    }

    // El manual se suma al predeterminado y su tope (10 %) se mide sobre el precio de venta: 110 sí, 111 no.
    // Los 990 que quedan se cobran 950, como en la factura (I-VEN-13).
    const { articulo, loteId } = await articuloConLote({ usuarioId: admin.id, vencimiento: '2029-01-31', cantidad: 5, extra: { presentaciones: presentaciones(1300) } })
    const unidad = presentacion(articulo, 1)
    await assert.rejects(crearVenta(pedido([{ presentacionId: unidad, cantidad: 1, loteId, descuento: 111 }], 989), await sesion(regente)), esCodigo('VALIDACION'))
    const m = await crearVenta(pedido([{ presentacionId: unidad, cantidad: 1, loteId, descuento: 110 }], 950), await sesion(regente))
    const dm = await obtenerVenta(m.venta.id, regente.actor)
    assert.deepEqual([dm.items[0].precioUnitario, dm.items[0].descuento, dm.items[0].descuentoLista, dm.items[0].total, dm.total, dm.descuentoTotal], [1300, 310, 200, 990, 950, 310])
})

test('I-VEN-12: una venta pagada con varios medios: cada uno llega a la factura aprobada y al ticket, con el vuelto sobre el efectivo', async () => {
    const { articulo, loteId } = await articuloConLote({ usuarioId: admin.id, vencimiento: '2029-01-31', cantidad: 40 })
    const cobro = pagosDelCobro(40000, 'efectivo', '20000', [
        { clave: 'a', medio: 'tarjeta_debito', monto: '15000' },
        { clave: 'b', medio: 'transferencia', monto: '10000' },
    ])
    const r = await crearVenta(pedido([{ presentacionId: presentacion(articulo, 20), cantidad: 2, loteId }], 40000, { pagos: cobro.pagos }), await sesion(cajero), { esperarSegundos: 30 })
    assert.equal(r.documento?.estado, 'aprobado')
    const d = await obtenerVenta(r.venta.id, regente.actor)
    assert.deepEqual(d.pagos.map((p) => [p.tipo, p.monto, p.entregado, p.vuelto]), [
        ['efectivo', 15000, 20000, 5000],
        ['tarjeta_debito', 15000, null, null],
        ['transferencia', 10000, null, null],
    ])
    // En la factura (códigos de SIFEN: 1 efectivo, 4 tarjeta de débito, 5 transferencia) va lo aplicado, no lo entregado.
    const xml = await xmlFirmadoDe(r.venta.documentoId ?? 0) ?? ''
    const enXml = [...xml.matchAll(/<iTiPago>(\d+)<\/iTiPago>[\s\S]*?<dMonTiPag>([\d.]+)<\/dMonTiPag>/g)].map((m) => [Number(m[1]), Number(m[2])])
    assert.deepEqual(enXml, [[1, 15000], [4, 15000], [5, 10000]])
    const t = await ticketDeVenta(r.venta.id, regente.actor)
    const pares = t.renglones.flatMap((x) => (x.t === 'par' ? [`${x.izq.trim()} ${x.der}`] : []))
    for (const renglon of ['Efectivo Gs. 15.000', 'Entregado Gs. 20.000', 'Vuelto Gs. 5.000', 'Tarjeta de débito Gs. 15.000', 'Transferencia Gs. 10.000']) {
        assert.ok(pares.includes(renglon), `${renglon} en ${pares.join(' · ')}`)
    }
})

test('I-VEN-07: si falla la factura se revierte todo: saldo, kardex, libro, autorizaciones y numeración', async () => {
    const { articulo, loteId } = await articuloConLote({ usuarioId: admin.id, vencimiento: '2029-01-31', cantidad: 40, extra: { condicionVenta: 'controlado_psicotropico' } })
    const aut = await crearAutorizacion(
        { usuario: regente.usuario, clave: regente.clave, permiso: 'farmacia.controlados.dispensar', contexto: { articuloIds: [articulo.id] } },
        cajero.actor,
        { ip: `ven-${++ip}` }
    )
    const numero = async () => (await consultar<{ n: number }>('SELECT ultimo_numero AS n FROM sifen.numeraciones WHERE tipo_documento = 1'))[0].n
    const antes = { numero: await numero(), ventas: await contarVentas(), kardex: (await consultar('SELECT id FROM pos.movimientos_stock WHERE lote_id = $1', [loteId])).length }
    await consultar('UPDATE sifen.numeraciones SET activo = false WHERE tipo_documento = 1')
    try {
        const hoy = hoyParaguay()
        await assert.rejects(
            crearVenta(pedido([{ presentacionId: presentacion(articulo, 20), cantidad: 1, loteId, recetaRef: 'r1' }], 20000, { recetas: [{ ...RECETA_CONTROLADA, numero: 'RX-007', fechaEmision: hoy }], autorizaciones: [aut.id] }), await sesion(cajero)),
            esCodigo('CONFIGURACION_INCOMPLETA')
        )
    } finally {
        await consultar('UPDATE sifen.numeraciones SET activo = true WHERE tipo_documento = 1')
    }
    assert.equal(await saldo(loteId), 40)
    assert.equal(await numero(), antes.numero)
    assert.equal(await contarVentas(), antes.ventas)
    assert.equal((await consultar('SELECT id FROM pos.movimientos_stock WHERE lote_id = $1', [loteId])).length, antes.kardex)
    assert.equal((await consultar("SELECT id FROM pos.libro_controlados WHERE articulo_id = $1 AND tipo = 'salida_dispensacion'", [articulo.id])).length, 0)
    const [a] = await consultar<{ usada_en: Date | null }>('SELECT usada_en FROM pos.autorizaciones WHERE id = $1', [aut.id])
    assert.equal(a.usada_en, null)
})

test('I-VEN-08: ventas.emitirFactura = false → venta sin documento y ticket interno', async () => {
    const { articulo, loteId } = await articuloConLote({ usuarioId: admin.id, vencimiento: '2029-01-31', cantidad: 10 })
    await escribirAjuste('ventas.emitirFactura', false, admin.id)
    try {
        const r = await crearVenta(pedido([{ presentacionId: presentacion(articulo, 1), cantidad: 1, loteId }], 1100), await sesion(cajero))
        assert.equal(r.venta.documentoId, null)
        assert.equal(r.documento, null)
        const t = await ticketDeVenta(r.venta.id, regente.actor)
        assert.ok(t.renglones.some((x) => x.t === 'texto' && x.texto.startsWith('SIN VALOR FISCAL')))
        assert.ok(!t.renglones.some((x) => x.t === 'qr'))
        const d = await obtenerVenta(r.venta.id, regente.actor)
        assert.equal(d.acciones.kude.permitido, false)
    } finally {
        await escribirAjuste('ventas.emitirFactura', true, admin.id)
    }
})

test('I-VEN-09: misma idempotencia → una sola venta (yaExistia); mismo id y otro cuerpo → CONFLICTO', async () => {
    const { articulo, loteId } = await articuloConLote({ usuarioId: admin.id, vencimiento: '2029-01-31', cantidad: 10 })
    const p = pedido([{ presentacionId: presentacion(articulo, 1), cantidad: 1, loteId }], 1100)
    const a = await crearVenta(p, await sesion(cajero))
    const b = await crearVenta(p, await sesion(cajero))
    assert.equal(b.yaExistia, true)
    assert.equal(b.venta.id, a.venta.id)
    assert.equal(await saldo(loteId), 9)
    await assert.rejects(
        crearVenta({ ...p, items: [{ presentacionId: presentacion(articulo, 1), cantidad: 2, loteId }], pagos: [{ tipo: 'efectivo', monto: 2200 }] }, await sesion(cajero)),
        (e: unknown) => {
            assert.ok(esCodigo('CONFLICTO')(e))
            // La caja necesita el número: con él avisa cuál es la venta y sabe que lo que se cobre después es otra.
            assert.deepEqual((e as ErrorPos).detalles, [{ ventaId: a.venta.id }])
            assert.match((e as ErrorPos).message, new RegExp(`venta N° ${a.venta.id}\\b`))
            return true
        }
    )
    assert.equal(await saldo(loteId), 9)
})

test('I-VEN-10: por caso de IVA, total y total_iva de la venta = los del documento', async () => {
    const casos: { nombre: string; extra: Record<string, unknown>; descuento?: number }[] = [
        { nombre: '10 %', extra: {} },
        { nombre: '5 %', extra: { ivaTasa: 5 } },
        { nombre: 'exento', extra: { ivaTipo: 3, ivaTasa: 0 } },
        { nombre: 'exonerado', extra: { ivaTipo: 2, ivaTasa: 0 } },
        { nombre: 'gravado en parte', extra: { ivaTipo: 4, ivaTasa: 10, ivaBase: 30 } },
        { nombre: 'gravado en parte al 5 %', extra: { ivaTipo: 4, ivaTasa: 5, ivaBase: 50 } },
        { nombre: 'con descuento', extra: {}, descuento: 100 },
    ]
    for (const caso of casos) {
        const { articulo, loteId } = await articuloConLote({ usuarioId: admin.id, vencimiento: '2029-01-31', cantidad: 50, extra: caso.extra })
        const total = (1100 - (caso.descuento ?? 0)) * 3 + 10500
        const r = await crearVenta(
            pedido([{ presentacionId: presentacion(articulo, 1), cantidad: 3, loteId, descuento: caso.descuento }, { presentacionId: presentacion(articulo, 10), cantidad: 1, loteId }], total),
            await sesion(regente),
            { esperarSegundos: 30 }
        )
        const d = await obtenerVenta(r.venta.id, regente.actor)
        const doc = await detalleDocumento(r.venta.documentoId ?? 0)
        assert.equal(doc.estado, 'aprobado', caso.nombre)
        assert.equal(d.total, doc.total, `${caso.nombre}: total`)
        assert.equal(d.totalIva, doc.totalIva, `${caso.nombre}: IVA`)
        assert.deepEqual(r.advertencias, [], `${caso.nombre}: advertencias`)
    }
})

test('I-VEN-13: lo que se cobra es el total de la factura: baja al múltiplo de 50 Gs. (SEDECO), salvo que el ajuste esté apagado', async () => {
    const unidadA = async (precio: number) => {
        const { articulo, loteId } = await articuloConLote({
            usuarioId: admin.id, vencimiento: '2029-01-31', cantidad: 10,
            extra: { presentaciones: [{ nombre: 'Unidad', factor: 1, precio, codigoItem: `RED${randomUUID().slice(0, 6)}`, esBase: true }] },
        })
        return { loteId, vender: async (total: number) => crearVenta(pedido([{ presentacionId: presentacion(articulo, 1), cantidad: 1, loteId }], total), await sesion(cajero), { esperarSegundos: 30 }) }
    }
    const a = await unidadA(1030)
    // La cuenta la hace el servidor: con el total sin redondear no se cobra.
    await assert.rejects(a.vender(1030), esCodigo('VALIDACION'))
    assert.equal(await saldo(a.loteId), 10)

    const r = await a.vender(1000)
    assert.deepEqual([r.venta.total, r.documento?.estado, r.documento?.total], [1000, 'aprobado', 1000])
    assert.ok(!r.advertencias.some((x) => x.includes('pagos')), r.advertencias.join(' · '))
    const d = await obtenerVenta(r.venta.id, regente.actor)
    assert.deepEqual([d.total, d.redondeo, d.items[0].total, d.pagos[0].monto, d.pagos[0].vuelto], [1000, 30, 1030, 1000, 5000])
    assert.equal(d.totalIva, (await detalleDocumento(r.venta.documentoId ?? 0)).totalIva)
    const pares = (await ticketDeVenta(r.venta.id, regente.actor)).renglones.flatMap((x) => (x.t === 'par' ? [`${x.izq} ${x.der}`] : []))
    for (const renglon of ['Subtotal Gs. 1.030', 'Redondeo -Gs. 30', 'TOTAL Gs. 1.000', 'Efectivo Gs. 1.000']) assert.ok(pares.includes(renglon), `${renglon} en ${pares.join(' · ')}`)

    // Un total de menos de 50 Gs. no se redondea a cero, tampoco en la factura.
    const minima = await (await unidadA(30)).vender(30)
    assert.deepEqual([minima.venta.total, minima.documento?.estado, minima.documento?.total], [30, 'aprobado', 30])

    // Sin factura se cobra igual: el redondeo es de la venta.
    await escribirAjuste('ventas.emitirFactura', false, admin.id)
    try {
        assert.equal((await a.vender(1000)).venta.total, 1000)
    } finally {
        await escribirAjuste('ventas.emitirFactura', true, admin.id)
    }

    await escribirConfig('emision.redondeoSedeco', false, { usuarioId: admin.id, tokenId: null })
    try {
        await assert.rejects(a.vender(1000), esCodigo('VALIDACION'))
        const exacta = await a.vender(1030)
        assert.deepEqual([exacta.venta.total, exacta.documento?.total, (await obtenerVenta(exacta.venta.id, regente.actor)).redondeo], [1030, 1030, 0])
    } finally {
        await escribirConfig('emision.redondeoSedeco', true, { usuarioId: admin.id, tokenId: null })
    }
})

test('ventas: errores de pagos y de esquema', async () => {
    const { articulo, loteId } = await articuloConLote({ usuarioId: admin.id, vencimiento: '2029-01-31', cantidad: 5 })
    await assert.rejects(crearVenta(pedido([{ presentacionId: presentacion(articulo, 1), cantidad: 1, loteId }], 1000), await sesion(cajero)), esCodigo('VALIDACION'))
    await assert.rejects(crearVenta({ idempotencia: 'x', items: [], pagos: [] }, await sesion(cajero)), (e: unknown) => e instanceof ErrorPos && e.codigo === 'VALIDACION' && e.detalles.length >= 2)
})
