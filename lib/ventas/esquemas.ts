// Pedido de venta (SPEC 9, POST /api/ventas). El navegador propone; el servidor recalcula precios, IVA y lotes.
import { z } from 'zod'
import { esquemaClienteMinimo } from '../sifen/domain/esquemas.ts'
import { ErrorPos } from '../pos/errores.ts'

export const TIPOS_PAGO_VENTA = ['efectivo', 'tarjeta_debito', 'tarjeta_credito', 'transferencia', 'billetera', 'pago_electronico', 'otro'] as const
export type TipoPagoVenta = (typeof TIPOS_PAGO_VENTA)[number]

const id = z.number().int().positive()
const monto = z.number().int().positive().max(1_000_000_000)
const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha AAAA-MM-DD')
const ref = z.string().trim().min(1).max(40)

export const esquemaItemPedido = z
    .object({
        presentacionId: id,
        cantidad: z.number().int().min(1).max(10_000),
        loteId: id,
        descuento: z.number().int().min(0).optional(),
        motivoCambioLote: z.string().trim().min(5, 'Motivo del cambio de lote: de 5 a 200 caracteres').max(200).optional(),
        recetaRef: ref.optional(),
    })
    .strict()

export const esquemaRecetaPedido = z
    .object({
        ref,
        tipo: z.enum(['simple', 'archivada', 'oficial']),
        numero: z.string().trim().min(1).max(40),
        fechaEmision: dia,
        prescriptor: z
            .object({
                nombre: z.string().trim().min(3).max(120),
                registro: z.string().trim().min(1).max(40).optional(),
                especialidad: z.string().trim().min(1).max(80).optional(),
            })
            .strict(),
        paciente: z
            .object({
                nombre: z.string().trim().min(1).max(120),
                documentoTipo: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(9)]),
                documento: z.string().trim().min(1).max(20),
                domicilio: z.string().trim().min(1).max(200).optional(),
            })
            .strict()
            .optional(),
        retenida: z.boolean(),
    })
    .strict()

const esquemaTarjeta = z
    .object({
        marca: z.enum(['visa', 'mastercard', 'amex', 'maestro', 'panal', 'cabal', 'otra']).optional(),
        procesamiento: z.enum(['pos', 'electronico', 'otro']).optional(),
        codigoAutorizacion: z.string().trim().regex(/^[1-9]\d{5,9}$/, 'Código de autorización: de 6 a 10 dígitos').optional(),
        ultimosDigitos: z.string().trim().regex(/^\d{4}$/, 'Últimos 4 dígitos').optional(),
    })
    .strict()

export const esquemaPagoPedido = z
    .object({
        tipo: z.enum(TIPOS_PAGO_VENTA),
        monto,
        entregado: z.number().int().positive().max(1_000_000_000).optional(),
        descripcion: z.string().trim().min(4).max(30).optional(),
        tarjeta: esquemaTarjeta.optional(),
    })
    .strict()
    .superRefine((p, ctx) => {
        if (p.entregado !== undefined && p.tipo !== 'efectivo') ctx.addIssue({ code: 'custom', path: ['entregado'], message: 'Entregado solo va con efectivo' })
        if (p.entregado !== undefined && p.entregado < p.monto) ctx.addIssue({ code: 'custom', path: ['entregado'], message: 'Lo entregado no cubre el monto' })
        if (p.tipo === 'otro' && p.descripcion === undefined) ctx.addIssue({ code: 'custom', path: ['descripcion'], message: 'Describa el pago «otro» (4 a 30 caracteres)' })
        if (p.tarjeta !== undefined && p.tipo !== 'tarjeta_debito' && p.tipo !== 'tarjeta_credito') {
            ctx.addIssue({ code: 'custom', path: ['tarjeta'], message: 'Los datos de tarjeta solo van con pagos con tarjeta' })
        }
    })

export const esquemaPedidoVenta = z
    .object({
        idempotencia: z.uuid('idempotencia debe ser un UUID'),
        cliente: esquemaClienteMinimo.optional(),
        items: z.array(esquemaItemPedido).min(1, 'La venta no tiene ítems').max(200),
        recetas: z.array(esquemaRecetaPedido).max(50).optional(),
        autorizaciones: z.array(z.uuid()).max(20).optional(),
        pagos: z.array(esquemaPagoPedido).min(1, 'Indique al menos un pago').max(10),
    })
    .strict()
    .superRefine((p, ctx) => {
        const refs = new Set<string>()
        for (const [i, r] of (p.recetas ?? []).entries()) {
            if (refs.has(r.ref)) ctx.addIssue({ code: 'custom', path: ['recetas', i, 'ref'], message: 'Referencia de receta repetida' })
            refs.add(r.ref)
        }
        for (const [i, it] of p.items.entries()) {
            if (it.recetaRef !== undefined && !refs.has(it.recetaRef)) {
                ctx.addIssue({ code: 'custom', path: ['items', i, 'recetaRef'], message: 'La receta indicada no está en el pedido' })
            }
        }
    })

export type PedidoVenta = z.output<typeof esquemaPedidoVenta>
export type PedidoVentaEntrada = z.input<typeof esquemaPedidoVenta>
export type ItemPedido = PedidoVenta['items'][number]
export type RecetaPedido = NonNullable<PedidoVenta['recetas']>[number]
export type PagoPedido = PedidoVenta['pagos'][number]

export function validarPedido(datos: unknown): PedidoVenta {
    const r = esquemaPedidoVenta.safeParse(datos)
    if (!r.success) {
        throw new ErrorPos(
            'VALIDACION',
            r.error.issues.map((i) => i.message).join('; '),
            r.error.issues.map((i) => ({ ruta: i.path.join('.') || '(raíz)', mensaje: i.message }))
        )
    }
    return r.data
}

/** JSON canónico (claves ordenadas) del pedido sin la idempotencia: base de hash_pedido. */
export function jsonCanonico(valor: unknown): string {
    if (Array.isArray(valor)) return `[${valor.map(jsonCanonico).join(',')}]`
    if (valor !== null && typeof valor === 'object') {
        const obj = valor as Record<string, unknown>
        return `{${Object.keys(obj)
            .filter((k) => obj[k] !== undefined)
            .sort()
            .map((k) => `${JSON.stringify(k)}:${jsonCanonico(obj[k])}`)
            .join(',')}}`
    }
    return JSON.stringify(valor)
}
