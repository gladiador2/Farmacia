// Crear la venta (SPEC 3 pasos 3–15 y 5.4): una sola transacción para venta, stock, libro, autorizaciones y factura.
import type { PoolClient } from 'pg'
import { consumirAutorizaciones } from '../auth/autorizaciones.ts'
import { anotarVenta, exigirCajaAbierta } from '../caja/movimientos.ts'
import type { CajaAbierta } from '../caja/movimientos.ts'
import { archivarLogoActual, plantillaVigente } from '../comprobantes/plantillas.ts'
import { registrarMovimiento } from '../inventario/movimientos.ts'
import { registrarBitacora } from '../pos/bitacora.ts'
import { consultar, enTransaccion } from '../pos/db.ts'
import { ErrorPos, traducirErrorPg } from '../pos/errores.ts'
import { bloquearClave, hashDePedido } from '../pos/idempotencia.ts'
import type { ResultadoVenta } from '../pos-types.ts'
import { leerConfig } from '../sifen/config/configuracion.ts'
import { ErrorApi } from '../sifen/domain/errores.ts'
import { despuesDeConfirmar, emitirFacturaEnTransaccion, snapshotEmisor } from '../sifen/pos-puente.ts'
import { enCual, sucursalDe } from '../sucursales/alcance.ts'
import type { ActorPos } from '../sucursales/alcance.ts'
import { emisionDe } from '../sucursales/sucursales.ts'
import { documentoVenta, resumenVenta } from './consultas.ts'
import { ventaADocumentoMinimo } from './documento-sifen.ts'
import { validarPedido } from './esquemas.ts'
import type { PedidoVenta, RecetaPedido } from './esquemas.ts'
import { prepararVenta } from './preparar-venta.ts'
import type { LineaPlan, PlanVenta } from './preparar-venta.ts'

/** sha256 del JSON canónico del pedido sin la idempotencia (para reconocer un reintento del mismo cobro). */
export function hashPedido(p: PedidoVenta): string {
    const { idempotencia: _idempotencia, ...resto } = p
    return hashDePedido(resto)
}

type Escrita = { ventaId: number; documentoId: number | null; yaExistia: boolean; advertencias: string[]; esperar: number }

async function insertarRecetas(c: PoolClient, recetas: readonly RecetaPedido[], usuarioId: number): Promise<Map<string, { id: number; receta: RecetaPedido }>> {
    const ids = new Map<string, { id: number; receta: RecetaPedido }>()
    for (const r of recetas) {
        const [fila] = await consultar<{ id: number }>(
            `INSERT INTO pos.recetas (tipo, numero, fecha_emision, prescriptor_nombre, prescriptor_registro, prescriptor_especialidad,
                 paciente_nombre, paciente_documento_tipo, paciente_documento, paciente_domicilio, retenida, registrada_por)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
            [
                r.tipo, r.numero, r.fechaEmision, r.prescriptor.nombre, r.prescriptor.registro ?? null, r.prescriptor.especialidad ?? null,
                r.paciente?.nombre ?? null, r.paciente?.documentoTipo ?? null, r.paciente?.documento ?? null, r.paciente?.domicilio ?? null,
                r.retenida, usuarioId,
            ],
            c
        )
        ids.set(r.ref, { id: fila.id, receta: r })
    }
    return ids
}

async function insertarItem(c: PoolClient, ventaId: number, l: LineaPlan, movimientoId: number, recetaId: number | null): Promise<void> {
    await consultar(
        `INSERT INTO pos.venta_items (venta_id, linea, articulo_id, presentacion_id, lote_id, movimiento_id, codigo_item, descripcion,
             presentacion_nombre, numero_lote, vencimiento, factor, cantidad, cantidad_base, precio_unitario, descuento, total,
             iva_tipo, iva_tasa, iva_base, condicion_venta, es_controlado, requiere_cadena_frio, principios, receta_id,
             lote_sugerido_id, motivo_cambio_lote, autorizacion_cambio_lote, autorizacion_dispensa, descuento_lista)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25,
             $26, $27, $28, $29, $30)`,
        [
            ventaId, l.linea, l.articuloId, l.presentacionId, l.loteId, movimientoId, l.codigoItem, l.descripcion,
            l.presentacionNombre, l.numeroLote, l.vencimiento, l.factor, l.cantidad, l.cantidadBase, l.precioUnitario, l.descuento, l.total,
            l.ivaTipo, l.ivaTasa, l.ivaBase, l.condicionVenta, l.esControlado, l.requiereCadenaFrio, l.principios, recetaId,
            l.loteSugeridoId, l.motivoCambioLote, l.autorizacionCambioLote, l.autorizacionDispensa, l.descuentoLista,
        ],
        c
    )
}

async function escribirVenta(
    c: PoolClient,
    pedido: PedidoVenta,
    hash: string,
    plan: PlanVenta,
    caja: CajaAbierta,
    { usuarioId, sucursalId }: { usuarioId: number; sucursalId: number }
): Promise<{ ventaId: number; documentoId: number | null; advertencias: string[] }> {
    // 10. Recetas y venta (con plantilla vigente, logo archivado y copia del emisor con el establecimiento de la sucursal).
    const recetas = await insertarRecetas(c, plan.recetas, usuarioId)
    const plantilla = await plantillaVigente(c)
    const logo = await archivarLogoActual(c)
    const kudeFormato = await leerConfig('kude.formato', c)
    const emision = await emisionDe(c, sucursalId)
    const emisor = await snapshotEmisor(c, emision)
    const l = plan.liquidacion
    const [venta] = await consultar<{ id: number }>(
        `INSERT INTO pos.ventas (idempotencia, hash_pedido, usuario_id, cliente, total, descuento_total, gravada10, iva10, gravada5, iva5,
             exenta, total_iva, plantilla_ticket_id, logo_sha256, kude_formato, snapshot_emisor, sucursal_id)
         VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16::jsonb, $17) RETURNING id`,
        [
            pedido.idempotencia, hash, usuarioId, pedido.cliente ? JSON.stringify(pedido.cliente) : null, plan.total, plan.descuentoTotal,
            l.gravada10, l.iva10, l.gravada5, l.iva5, l.exenta, l.iva, plantilla.id, logo, kudeFormato, JSON.stringify(emisor), sucursalId,
        ],
        c
    )
    const ventaId = venta.id
    const referencia = `V-${ventaId}`
    // sucursal: por id, la que se acaba de crear
    await consultar('UPDATE pos.ventas SET referencia_sifen = $2 WHERE id = $1', [ventaId, referencia], c)

    // 11. Stock (ordenado por artículo y lote: mismo orden de bloqueo en todas las cajas) e ítems.
    const ordenadas = [...plan.lineas].sort((a, b) => a.articuloId - b.articuloId || a.loteId - b.loteId || a.linea - b.linea)
    for (const linea of ordenadas) {
        const receta = linea.recetaRef ? recetas.get(linea.recetaRef) : undefined
        const r = receta?.receta
        const movimientoId = await registrarMovimiento(c, 'venta', linea.loteId, -linea.cantidadBase, usuarioId, {
            ventaId,
            libro: linea.esControlado
                ? {
                      recetaId: receta?.id ?? null,
                      recetaNumero: r?.numero ?? null,
                      prescriptorNombre: r?.prescriptor.nombre ?? null,
                      prescriptorRegistro: r?.prescriptor.registro ?? null,
                      pacienteNombre: r?.paciente?.nombre ?? null,
                      pacienteDocumento: r?.paciente?.documento ?? null,
                      autorizadoPor: linea.autorizadoPor,
                  }
                : undefined,
        })
        await insertarItem(c, ventaId, linea, movimientoId, receta?.id ?? null)
    }
    for (const p of plan.pagos) {
        await consultar(
            'INSERT INTO pos.venta_pagos (venta_id, tipo, monto, entregado, vuelto, descripcion, tarjeta) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)',
            [ventaId, p.tipo, p.monto, p.entregado, p.vuelto, p.descripcion, p.tarjeta ? JSON.stringify(p.tarjeta) : null],
            c
        )
    }
    await anotarVenta(c, caja, ventaId, plan.pagos, usuarioId)

    // 12. Autorizaciones: una sola venta por autorización.
    await consumirAutorizaciones(c, plan.autorizacionesUsadas, ventaId)

    // 13. Factura electrónica dentro de la misma transacción (si falla, se revierte todo, también la numeración).
    let documentoId: number | null = null
    let advertencias: string[] = []
    if (plan.emitirFactura) {
        const minimo = ventaADocumentoMinimo({ referencia, emision, cliente: pedido.cliente ?? null, items: plan.lineas, pagos: plan.pagos })
        const emitido = await emitirFacturaEnTransaccion(c, minimo, { usuarioId, tokenId: null })
        documentoId = emitido.documentoId
        advertencias = emitido.advertencias
        // sucursal: por id, la que se acaba de crear
        await consultar('UPDATE pos.ventas SET documento_id = $2 WHERE id = $1', [ventaId, documentoId], c)
    }
    await registrarBitacora(c, {
        accion: 'venta.crear',
        exito: true,
        sucursalId,
        usuarioId,
        entidad: 'venta',
        entidadId: String(ventaId),
        detalle: { total: plan.total, items: plan.lineas.length, documentoId, autorizaciones: plan.autorizacionesUsadas.length },
    })
    for (const { autorizo, ...detalle } of plan.recetasRepetidas) {
        await registrarBitacora(c, { accion: 'receta.repetida', exito: true, sucursalId, usuarioId: autorizo, entidad: 'venta', entidadId: String(ventaId), detalle })
    }
    return { ventaId, documentoId, advertencias }
}

/** POST /api/ventas. Devuelve el resultado y si la venta ya existía (reintento con la misma idempotencia). */
export async function crearVenta(datos: unknown, sesion: ActorPos, opciones: { esperarSegundos?: number; ahora?: Date } = {}): Promise<ResultadoVenta> {
    const pedido = validarPedido(datos)
    const hash = hashPedido(pedido)
    const sucursalId = sucursalDe(sesion.alcance)
    let escrita: Escrita
    try {
        escrita = await enTransaccion(async (c) => {
            // 4. Idempotencia: un solo cobro por intento, aunque lleguen dos pedidos a la vez. La clave es una sola en toda la
            // empresa: un cobro sin respuesta no se repite por haberse cambiado de sucursal.
            await bloquearClave(c, pedido.idempotencia)
            const [existente] = await consultar<{ id: number; hash_pedido: string; documento_id: number | null; sucursal_id: number }>(
                'SELECT id, hash_pedido, documento_id, sucursal_id FROM pos.ventas WHERE idempotencia = $1',
                [pedido.idempotencia],
                c
            )
            if (existente) {
                if (existente.sucursal_id !== sucursalId) {
                    throw new ErrorPos('CONFLICTO', `El cobro ya quedó registrado ${enCual(sesion.alcance, existente.sucursal_id)}: es la venta N° ${existente.id}. Acá no se cobró nada.`, [{ ventaId: existente.id }])
                }
                if (existente.hash_pedido !== hash) {
                    throw new ErrorPos('CONFLICTO', `El cobro anterior ya quedó registrado: es la venta N° ${existente.id}, de antes de los últimos cambios. Revisala en «Ventas».`, [{ ventaId: existente.id }])
                }
                return { ventaId: existente.id, documentoId: existente.documento_id, yaExistia: true, advertencias: [], esperar: 0 }
            }
            const caja = await exigirCajaAbierta(c, pedido.cajaId, sucursalId)
            const plan = await prepararVenta(c, pedido, sesion, { ahora: opciones.ahora })
            const r = await escribirVenta(c, pedido, hash, plan, caja, { usuarioId: sesion.usuarioId, sucursalId })
            return { ...r, yaExistia: false, esperar: opciones.esperarSegundos ?? plan.esperarSifenSegundos }
        })
    } catch (e) {
        if (e instanceof ErrorPos || e instanceof ErrorApi) throw e
        throw traducirErrorPg(e)
    }

    // 15. Después del COMMIT: despertar la cola y esperar (acotado) el veredicto. Un error acá no deshace la venta.
    const advertencias = [...escrita.advertencias]
    let documento: ResultadoVenta['documento'] = null
    if (escrita.documentoId !== null) {
        try {
            if (!escrita.yaExistia) await despuesDeConfirmar(escrita.documentoId, Math.max(0, Math.min(30, escrita.esperar)))
            documento = await documentoVenta(escrita.documentoId)
        } catch (e) {
            advertencias.push(`La venta quedó registrada, pero no se pudo consultar la factura: ${e instanceof Error ? e.message : String(e)}`)
        }
    }
    return { venta: await resumenVenta(escrita.ventaId), yaExistia: escrita.yaExistia, documento, advertencias }
}
