// Preparar la venta (SPEC 3 pasos 5–9 y 5.4): bloquea artículos y lotes, valida lotes, FEFO, recetas, autorizaciones,
// precios e IVA con los datos de la base y devuelve el plan. No escribe nada (salvo los bloqueos).
import type { PoolClient } from 'pg'
import { autorizacionPara, cargarAutorizaciones, errorFaltaAutorizacion } from '../auth/autorizaciones.ts'
import { liquidar } from '../comprobantes/impuestos.ts'
import type { Liquidacion } from '../comprobantes/impuestos.ts'
import { esCambioDeLote, motivoNoVendible } from '../farmacia/fefo.ts'
import type { ContextoFefo, EstadoLote, LoteFefo } from '../farmacia/fefo.ts'
import { recetaUsada, textoRecetaUsada } from '../farmacia/recetas-usadas.ts'
import type { AvisoReceta, RecetaUsada } from '../farmacia/recetas-usadas.ts'
import { REGLAS_RECETA, validarReceta } from '../farmacia/recetas.ts'
import type { RecetaEntrada } from '../farmacia/recetas.ts'
import { leerAjustes } from '../pos/ajustes.ts'
import { consultar } from '../pos/db.ts'
import { ErrorPos } from '../pos/errores.ts'
import { hoyParaguay } from '../pos/fechas.ts'
import type { CondicionVenta } from '../pos-types.ts'
import { redondeoActivo } from '../sifen/pos-puente.ts'
import { sucursalDe } from '../sucursales/alcance.ts'
import type { ActorPos } from '../sucursales/alcance.ts'
import type { PagoPedido, PedidoVenta, RecetaPedido } from './esquemas.ts'
import { redondeoDe } from './redondeo.ts'

export interface LineaPlan {
    /** Posición en la venta (1..n), en el orden del pedido. */
    linea: number
    articuloId: number
    presentacionId: number
    loteId: number
    codigoItem: string
    descripcion: string
    presentacionNombre: string
    numeroLote: string
    vencimiento: string | null
    loteGenerico: boolean
    factor: number
    cantidad: number
    cantidadBase: number
    /** Precio de lista (el de la caja) si la presentación lo tiene; si no, el precio de venta. */
    precioUnitario: number
    /** Por unidad: el predeterminado (`descuentoLista`) más el manual. */
    descuento: number
    descuentoLista: number
    total: number
    ivaTipo: number
    ivaTasa: number
    ivaBase: number
    unidadMedidaSifen: number
    condicionVenta: CondicionVenta
    esControlado: boolean
    requiereCadenaFrio: boolean
    principios: string | null
    recetaRef: string | null
    loteSugeridoId: number | null
    motivoCambioLote: string | null
    autorizacionCambioLote: string | null
    autorizacionDispensa: string | null
    /** Quién autorizó la dispensa (para el libro de controlados). */
    autorizadoPor: number | null
}

export interface PagoPlan {
    tipo: PagoPedido['tipo']
    monto: number
    entregado: number | null
    vuelto: number | null
    descripcion: string | null
    tarjeta: Record<string, string> | null
}

export interface PlanVenta {
    lineas: LineaPlan[]
    /** Solo las recetas que usa alguna línea. */
    recetas: RecetaPedido[]
    /** Recetas de controlados que ya se habían usado, con quién lo autorizó (para la bitácora). */
    recetasRepetidas: { receta: string; ventasAnteriores: number[]; enOtrasSucursales?: string[]; autorizo: number }[]
    /** Lo que se cobra: la suma de las líneas con el redondeo de la factura. */
    total: number
    descuentoTotal: number
    liquidacion: Liquidacion
    pagos: PagoPlan[]
    autorizacionesUsadas: string[]
    emitirFactura: boolean
    esperarSifenSegundos: number
}

interface FilaPresentacion {
    id: number
    articulo_id: number
    nombre: string
    factor: number
    precio: number
    precio_lista: number | null
    codigo_item: string
    unidad_medida_sifen: number
    vendible: boolean
    activo: boolean
    articulo_activo: boolean
    nombre_comercial: string
    controla_lote: boolean
    condicion_venta: CondicionVenta
    es_controlado: boolean
    max_unidades_por_receta: number | null
    requiere_cadena_frio: boolean
    iva_tipo: number
    iva_tasa: number
    iva_base: number
    principios: string | null
}

interface FilaLote {
    id: number
    articulo_id: number
    numero: string
    vencimiento: string | null
    saldo: number
    estado: EstadoLote
    recibido_en: Date
    es_generico: boolean
}

const MOTIVO_TEXTO: Record<string, string> = {
    vencido: 'está vencido',
    bloqueo_previo_vencimiento: 'está por vencer (bloqueado para la venta)',
    cuarentena: 'está en cuarentena',
    bloqueado: 'está bloqueado',
    retirado: 'fue retirado',
    generico: 'no se vende: el artículo controla lote',
}

function aRecetaEntrada(r: RecetaPedido): RecetaEntrada {
    return {
        tipo: r.tipo,
        numero: r.numero,
        fechaEmision: r.fechaEmision,
        prescriptor: { nombre: r.prescriptor.nombre, registro: r.prescriptor.registro ?? null, especialidad: r.prescriptor.especialidad ?? null },
        paciente: r.paciente ?? null,
        retenida: r.retenida,
    }
}

/** Pasos 5 a 9 del flujo de cobro. `c` es la transacción de la venta (los bloqueos duran hasta su fin). */
export async function prepararVenta(c: PoolClient, pedido: PedidoVenta, sesion: ActorPos, opciones: { ahora?: Date } = {}): Promise<PlanVenta> {
    const ajustes = await leerAjustes(c)
    const ctx: ContextoFefo = { hoy: hoyParaguay(opciones.ahora), diasBloqueo: Number(ajustes['farmacia.bloqueoVentaDiasAntesVencimiento']) }

    // 5. Presentaciones y artículos; bloqueo de artículos por id.
    const presentacionIds = [...new Set(pedido.items.map((i) => i.presentacionId))]
    const presentaciones = await consultar<FilaPresentacion>(
        `SELECT p.id, p.articulo_id, p.nombre, p.factor, p.precio, p.precio_lista, p.codigo_item, p.unidad_medida_sifen, p.vendible, p.activo,
                a.activo AS articulo_activo, a.nombre_comercial, a.controla_lote, a.condicion_venta, a.es_controlado,
                a.max_unidades_por_receta, a.requiere_cadena_frio, a.iva_tipo, a.iva_tasa, a.iva_base,
                (SELECT string_agg(concat_ws(' ', pa.nombre, ap.concentracion), ' + ' ORDER BY ap.orden)
                   FROM pos.articulo_principios ap JOIN pos.principios_activos pa ON pa.id = ap.principio_id
                  WHERE ap.articulo_id = a.id) AS principios
         FROM pos.presentaciones p JOIN pos.articulos a ON a.id = p.articulo_id
         WHERE p.id = ANY($1::int[])`,
        [presentacionIds],
        c
    )
    const porPresentacion = new Map(presentaciones.map((p) => [p.id, p]))
    for (const [i, item] of pedido.items.entries()) {
        const p = porPresentacion.get(item.presentacionId)
        if (!p) throw new ErrorPos('VALIDACION', `Ítem ${i + 1}: no existe la presentación ${item.presentacionId}`, [{ ruta: `items.${i}.presentacionId`, mensaje: 'No existe' }])
        if (!p.activo || !p.vendible || !p.articulo_activo) {
            throw new ErrorPos('VALIDACION', `Ítem ${i + 1}: ${p.nombre_comercial} (${p.nombre}) no está a la venta`, [{ ruta: `items.${i}.presentacionId`, mensaje: 'No está a la venta' }])
        }
    }
    const articuloIds = [...new Set(presentaciones.map((p) => p.articulo_id))].sort((a, b) => a - b)
    await c.query('SELECT id FROM pos.articulos WHERE id = ANY($1::int[]) ORDER BY id FOR UPDATE', [articuloIds])

    // 6. Lotes de esos artículos en la sucursal (con saldo, o los elegidos), bloqueados por id. Se leen después de bloquear.
    const elegidos = [...new Set(pedido.items.map((i) => i.loteId))]
    const lotes = await consultar<FilaLote>(
        `SELECT id, articulo_id, numero, to_char(vencimiento, 'YYYY-MM-DD') AS vencimiento, saldo, estado, recibido_en, es_generico
         FROM pos.lotes WHERE articulo_id = ANY($1::int[]) AND (saldo > 0 OR id = ANY($2::int[])) AND sucursal_id = $3
         ORDER BY id FOR UPDATE`,
        [articuloIds, elegidos, sucursalDe(sesion.alcance)],
        c
    )
    const porLote = new Map(lotes.map((l) => [l.id, l]))
    const controlaLote = new Map(presentaciones.map((p) => [p.articulo_id, p.controla_lote]))
    // Un artículo que pasó a controlar lote no vende de su lote genérico (igual que lotesDeArticulos).
    const usable = (l: FilaLote) => !(l.es_generico && controlaLote.get(l.articulo_id))
    const fefoDe = new Map<number, LoteFefo[]>(articuloIds.map((id) => [id, []]))
    for (const l of lotes) {
        if (!usable(l)) continue
        fefoDe.get(l.articulo_id)?.push({ id: l.id, numero: l.numero, vencimiento: l.vencimiento, saldo: l.saldo, estado: l.estado, recibidoEn: l.recibido_en.toISOString() })
    }

    const autorizaciones = await cargarAutorizaciones(c, pedido.autorizaciones ?? [], sesion)
    const usadas = new Set<string>()

    // 7. Lote de cada línea: del artículo y de la sucursal, vendible y con saldo (sumando todas las líneas de ese lote).
    const reservado = new Map<number, number>()
    for (const [i, item] of pedido.items.entries()) {
        const p = porPresentacion.get(item.presentacionId) as FilaPresentacion
        const l = porLote.get(item.loteId)
        if (!l || l.articulo_id !== p.articulo_id) {
            throw new ErrorPos('VALIDACION', `Ítem ${i + 1}: el lote no corresponde a ${p.nombre_comercial}`, [{ ruta: `items.${i}.loteId`, mensaje: 'Lote de otro artículo' }])
        }
        const fefo: LoteFefo = { id: l.id, numero: l.numero, vencimiento: l.vencimiento, saldo: l.saldo, estado: l.estado, recibidoEn: l.recibido_en.toISOString() }
        const motivo = usable(l) ? motivoNoVendible(fefo, ctx) : 'generico'
        if (motivo === 'sin_saldo') {
            throw new ErrorPos('STOCK_INSUFICIENTE', `Sin stock en el lote ${l.numero} de ${p.nombre_comercial}`, [{ ruta: `items.${i}`, articuloId: p.articulo_id, loteId: l.id, disponible: 0 }])
        }
        if (motivo !== null) {
            throw new ErrorPos('LOTE_NO_VENDIBLE', `El lote ${l.numero} de ${p.nombre_comercial} ${MOTIVO_TEXTO[motivo]}`, [{ ruta: `items.${i}.loteId`, articuloId: p.articulo_id, loteId: l.id, motivo }])
        }
        reservado.set(l.id, (reservado.get(l.id) ?? 0) + item.cantidad * p.factor)
    }
    for (const [loteId, unidades] of reservado) {
        const l = porLote.get(loteId) as FilaLote
        if (unidades > l.saldo) {
            const p = presentaciones.find((x) => x.articulo_id === l.articulo_id) as FilaPresentacion
            throw new ErrorPos('STOCK_INSUFICIENTE', `Stock insuficiente en el lote ${l.numero} de ${p.nombre_comercial}: hay ${l.saldo} y se piden ${unidades} unidades`, [
                { articuloId: l.articulo_id, loteId, disponible: l.saldo, pedido: unidades },
            ])
        }
    }

    // FEFO: ¿cambio de lote? → permiso o autorización, y motivo.
    const maxDescuento = Number(ajustes['ventas.descuentoMaximoPorcentaje'])
    const lineas: LineaPlan[] = pedido.items.map((item, i) => {
        const p = porPresentacion.get(item.presentacionId) as FilaPresentacion
        const l = porLote.get(item.loteId) as FilaLote
        // Lo que la venta entera ya ocupa en los lotes anteriores cuenta (una línea partida no es un cambio de lote).
        const fefo = esCambioDeLote(l.id, fefoDe.get(p.articulo_id) ?? [], p.factor, reservado, ctx)
        let autorizacionCambioLote: string | null = null
        let motivoCambioLote: string | null = null
        if (fefo.cambio) {
            if (!sesion.permisos.has('ventas.cambiar_lote')) {
                const a = autorizacionPara(autorizaciones, 'ventas.cambiar_lote', { articuloId: p.articulo_id, loteId: l.id })
                if (!a) {
                    throw errorFaltaAutorizacion(
                        autorizaciones,
                        'ventas.cambiar_lote',
                        `Ítem ${i + 1}: el lote ${l.numero} no es el que vence primero; hace falta la autorización de un supervisor`
                    )
                }
                autorizacionCambioLote = a.id
                usadas.add(a.id)
            }
            if (!item.motivoCambioLote) {
                throw new ErrorPos('VALIDACION', `Ítem ${i + 1}: indique el motivo del cambio de lote (5 a 200 caracteres)`, [{ ruta: `items.${i}.motivoCambioLote`, mensaje: 'Obligatorio en un cambio de lote' }])
            }
            motivoCambioLote = item.motivoCambioLote
        }

        // 9. Precio y descuento desde la base. Con precio de lista, la línea lleva el de la caja y la diferencia como
        // descuento predeterminado (no pide permiso ni cuenta para el tope). El manual se suma, con tope sobre el de venta.
        const descuento = item.descuento ?? 0
        const descuentoLista = p.precio_lista !== null && p.precio_lista > p.precio ? p.precio_lista - p.precio : 0
        if (descuento > 0) {
            if (!sesion.permisos.has('ventas.descuento')) throw new ErrorPos('SIN_PERMISO', `Ítem ${i + 1}: no tiene permiso para aplicar descuentos`)
            if (descuento * 100 > p.precio * maxDescuento) {
                throw new ErrorPos('VALIDACION', `Ítem ${i + 1}: el descuento supera el ${maxDescuento} % del precio`, [{ ruta: `items.${i}.descuento`, mensaje: `Máximo ${maxDescuento} %` }])
            }
        }
        return {
            linea: i + 1,
            articuloId: p.articulo_id,
            presentacionId: p.id,
            loteId: l.id,
            codigoItem: p.codigo_item,
            descripcion: p.nombre_comercial,
            presentacionNombre: p.nombre,
            numeroLote: l.numero,
            vencimiento: l.vencimiento,
            loteGenerico: l.es_generico,
            factor: p.factor,
            cantidad: item.cantidad,
            cantidadBase: item.cantidad * p.factor,
            precioUnitario: p.precio + descuentoLista,
            descuento: descuentoLista + descuento,
            descuentoLista,
            total: (p.precio - descuento) * item.cantidad,
            ivaTipo: p.iva_tipo,
            ivaTasa: p.iva_tasa,
            ivaBase: p.iva_base,
            unidadMedidaSifen: p.unidad_medida_sifen,
            condicionVenta: p.condicion_venta,
            esControlado: p.es_controlado,
            requiereCadenaFrio: p.requiere_cadena_frio,
            principios: p.principios,
            recetaRef: item.recetaRef ?? null,
            loteSugeridoId: fefo.cambio ? fefo.loteSugeridoId : l.id,
            motivoCambioLote,
            autorizacionCambioLote,
            autorizacionDispensa: null,
            autorizadoPor: null,
        }
    })

    // 8. Recetas (por artículo: el tope suma todas sus líneas) y dispensa de controlados.
    const recetasPorRef = new Map((pedido.recetas ?? []).map((r) => [r.ref, r]))
    const validez = Number(ajustes['farmacia.recetaValidezDias'])
    const unidadesPorArticulo = new Map<number, number>()
    for (const l of lineas) unidadesPorArticulo.set(l.articuloId, (unidadesPorArticulo.get(l.articuloId) ?? 0) + l.cantidadBase)
    for (const l of lineas) {
        const regla = REGLAS_RECETA[l.condicionVenta]
        if (!regla.requiere) continue
        const receta = l.recetaRef ? recetasPorRef.get(l.recetaRef) : undefined
        if (!receta) {
            throw new ErrorPos('RECETA_REQUERIDA', `Ítem ${l.linea}: ${l.descripcion} se vende con receta`, [{ ruta: `items.${l.linea - 1}.recetaRef`, mensaje: 'Falta la receta' }])
        }
        const p = presentaciones.find((x) => x.articulo_id === l.articuloId) as FilaPresentacion
        const errores = validarReceta(l.condicionVenta, aRecetaEntrada(receta), ctx.hoy, validez, {
            unidadesBase: unidadesPorArticulo.get(l.articuloId),
            maxUnidades: p.max_unidades_por_receta,
            ruta: `recetas.${(pedido.recetas ?? []).indexOf(receta)}`,
        })
        if (errores.length > 0) throw new ErrorPos('RECETA_INVALIDA', `Ítem ${l.linea}: ${errores.map((e) => e.mensaje).join('; ')}`, errores)
    }
    // Una receta que ya se usó no bloquea la venta, pero el regente tiene que saberlo: lo acepta si vende (o quien tenga
    // su permiso), y si vende otro, firma una autorización que la nombra.
    const controladas = lineas.filter((l) => REGLAS_RECETA[l.condicionVenta].permisoDispensa)
    const repetidas = new Map<string, RecetaUsada>()
    for (const ref of new Set(controladas.map((l) => l.recetaRef as string))) {
        const r = await recetaUsada(c, aRecetaEntrada(recetasPorRef.get(ref) as RecetaPedido), sesion.alcance)
        if (r) repetidas.set(ref, r)
    }
    const avisos: AvisoReceta[] = [...repetidas.values()].map((r) => ({ receta: r.receta, usos: r.usos }))
    const textoRepetidas = [...repetidas.values()].map(textoRecetaUsada).join(' ')
    if (sesion.permisos.has('farmacia.controlados.dispensar')) {
        const sinAceptar = avisos.some((a) => !pedido.recetasRepetidas?.includes(a.receta))
        if (sinAceptar) throw new ErrorPos('REQUIERE_CONFIRMACION', textoRepetidas, avisos)
    } else {
        for (const l of controladas) {
            const a = autorizacionPara(autorizaciones, 'farmacia.controlados.dispensar', { articuloId: l.articuloId, recetaRepetida: repetidas.get(l.recetaRef as string)?.receta })
            if (!a && avisos.length > 0) {
                throw new ErrorPos(
                    'REQUIERE_AUTORIZACION',
                    `${textoRepetidas} Para usarla otra vez hace falta la autorización del regente`,
                    avisos.map((x) => ({ permiso: 'farmacia.controlados.dispensar', ...x }))
                )
            }
            if (!a) {
                throw errorFaltaAutorizacion(
                    autorizaciones,
                    'farmacia.controlados.dispensar',
                    `Ítem ${l.linea}: ${l.descripcion} es un medicamento controlado; hace falta la autorización del regente`
                )
            }
            l.autorizacionDispensa = a.id
            l.autorizadoPor = a.autorizadoPor
            usadas.add(a.id)
        }
    }
    const recetasRepetidas = [...repetidas].map(([ref, r]) => ({
        receta: r.receta,
        ventasAnteriores: r.ventas,
        ...(r.enOtras.length > 0 && { enOtrasSucursales: r.enOtras }),
        autorizo: controladas.find((l) => l.recetaRef === ref)?.autorizadoPor ?? sesion.usuarioId,
    }))
    const recetasUsadas = [...new Set(lineas.map((l) => l.recetaRef).filter((r): r is string => r !== null))]
        .map((ref) => recetasPorRef.get(ref))
        .filter((r): r is RecetaPedido => r !== undefined)

    // 9. Liquidación y pagos. Se cobra el total de la factura, que baja al múltiplo de 50 Gs.; el IVA es el de las líneas.
    const suma = lineas.reduce((s, l) => s + l.total, 0)
    const total = suma - redondeoDe(suma, await redondeoActivo(c))
    const descuentoTotal = lineas.reduce((s, l) => s + l.descuento * l.cantidad, 0)
    const liquidacion = liquidar(lineas.map((l) => ({ ivaTipo: l.ivaTipo, ivaTasa: l.ivaTasa, ivaBase: l.ivaBase, cantidad: l.cantidad, precioUnit: l.precioUnitario, total: l.total })))
    const pagado = pedido.pagos.reduce((s, p) => s + p.monto, 0)
    if (pagado !== total) {
        throw new ErrorPos('VALIDACION', `Los pagos (Gs. ${pagado}) no suman el total de la venta (Gs. ${total})`, [{ ruta: 'pagos', mensaje: `Total: ${total}`, total }])
    }
    const pagos: PagoPlan[] = pedido.pagos.map((p) => ({
        tipo: p.tipo,
        monto: p.monto,
        entregado: p.entregado ?? null,
        vuelto: p.entregado === undefined ? null : p.entregado - p.monto,
        descripcion: p.descripcion ?? null,
        tarjeta: p.tarjeta ? (p.tarjeta as Record<string, string>) : null,
    }))

    return {
        lineas,
        recetas: recetasUsadas,
        recetasRepetidas,
        total,
        descuentoTotal,
        liquidacion,
        pagos,
        autorizacionesUsadas: [...usadas],
        emitirFactura: ajustes['ventas.emitirFactura'] === true,
        esperarSifenSegundos: Number(ajustes['ventas.esperarSifenSegundos']),
    }
}
