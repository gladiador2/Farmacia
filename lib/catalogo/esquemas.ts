import { z } from 'zod'
import { CODIGO_BARRAS } from './codigo-barras.ts'

export const CONDICIONES_VENTA = ['venta_libre', 'bajo_receta', 'receta_archivada', 'controlado_psicotropico', 'controlado_estupefaciente'] as const
export const CONDICIONES_CONTROLADAS: readonly string[] = ['controlado_psicotropico', 'controlado_estupefaciente']

const textoOpcional = (max: number) =>
    z.string().trim().max(max).nullish().transform((v) => (v === undefined || v === null || v === '' ? null : v))

export const esquemaPresentacion = z.object({
    id: z.number().int().positive().optional(),
    nombre: z.string().trim().min(1).max(60),
    factor: z.number().int().positive(),
    precio: z.number().int().min(0),
    /** Precio de la caja (sugerido por el laboratorio). Si es mayor que `precio`, la venta muestra la diferencia como descuento. */
    precioLista: z.number().int().min(0).nullish().transform((v) => v ?? null),
    codigoItem: z.string().trim().regex(/^[A-Za-z0-9._-]{1,50}$/, 'Código de ítem: letras, números, punto, guion o guion bajo (hasta 50)'),
    unidadMedidaSifen: z.number().int().positive().default(77),
    esBase: z.boolean().default(false),
    vendible: z.boolean().default(true),
    activo: z.boolean().default(true),
    codigosBarra: z.array(z.string().trim().regex(CODIGO_BARRAS, 'Código de barras inválido')).default([]),
})

export const esquemaPrincipio = z.object({
    nombre: z.string().trim().min(2).max(120),
    concentracion: textoOpcional(60),
})

export const esquemaArticulo = z
    .object({
        sku: z.string().trim().regex(/^[A-Za-z0-9._-]{1,40}$/, 'SKU: letras, números, punto, guion o guion bajo (hasta 40)'),
        nombreComercial: z.string().trim().min(1).max(120),
        categoria: z.string().trim().min(1).max(60).default('General'),
        rubro: z.enum(['general', 'farmacia', 'bodega']).default('farmacia'),
        laboratorio: textoOpcional(120),
        unidadBase: z.string().trim().min(1).max(30).default('unidad'),
        controlaLote: z.boolean().default(false),
        condicionVenta: z.enum(CONDICIONES_VENTA).default('venta_libre'),
        listaControl: textoOpcional(40),
        maxUnidadesPorReceta: z.number().int().positive().nullish().transform((v) => v ?? null),
        requiereCadenaFrio: z.boolean().default(false),
        temperaturaMin: z.number().min(-50).max(99).nullish().transform((v) => v ?? null),
        temperaturaMax: z.number().min(-50).max(99).nullish().transform((v) => v ?? null),
        ivaTipo: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).default(1),
        ivaTasa: z.union([z.literal(0), z.literal(5), z.literal(10)]).default(10),
        ivaBase: z.number().int().min(0).max(100).optional(),
        stockMinimo: z.number().int().min(0).default(0),
        color: z.string().trim().min(1).max(20).default('mint'),
        icono: z.string().trim().min(1).max(8).default('◈'),
        activo: z.boolean().default(true),
        principios: z.array(esquemaPrincipio).default([]),
        presentaciones: z.array(esquemaPresentacion).min(1, 'Indique al menos una presentación'),
    })
    .superRefine((a, ctx) => {
        const problema = (path: (string | number)[], message: string) => ctx.addIssue({ code: 'custom', path, message })
        const bases = a.presentaciones.filter((p) => p.esBase && p.activo)
        if (bases.length !== 1) problema(['presentaciones'], 'Debe haber exactamente una presentación base (factor 1)')
        if (bases.some((p) => p.factor !== 1)) problema(['presentaciones'], 'La presentación base tiene factor 1')
        const codigos = a.presentaciones.map((p) => p.codigoItem.toUpperCase())
        if (new Set(codigos).size !== codigos.length) problema(['presentaciones'], 'Código de ítem repetido entre presentaciones')
        const nombres = a.presentaciones.map((p) => p.nombre.toLowerCase())
        if (new Set(nombres).size !== nombres.length) problema(['presentaciones'], 'Nombre de presentación repetido')
        a.presentaciones.forEach((p, i) => {
            if (p.precioLista !== null && p.precioLista < p.precio) {
                problema(['presentaciones', i, 'precioLista'], `${p.nombre}: el precio de lista no puede ser menor que el precio de venta`)
            }
        })
        const barras = a.presentaciones.flatMap((p) => p.codigosBarra)
        if (new Set(barras).size !== barras.length) problema(['presentaciones'], 'Código de barras repetido')
        const principios = a.principios.map((p) => p.nombre.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase())
        if (new Set(principios).size !== principios.length) problema(['principios'], 'Principio activo repetido')
        if (CONDICIONES_CONTROLADAS.includes(a.condicionVenta) && !a.controlaLote) {
            problema(['controlaLote'], 'Un medicamento controlado debe controlar lote')
        }
        if (a.temperaturaMin !== null && a.temperaturaMax !== null && a.temperaturaMin > a.temperaturaMax) {
            problema(['temperaturaMin'], 'La temperatura mínima supera a la máxima')
        }
        if (a.ivaTipo === 2 || a.ivaTipo === 3) {
            if (a.ivaTasa !== 0) problema(['ivaTasa'], 'Exento o exonerado: tasa 0')
        } else {
            if (a.ivaTasa !== 5 && a.ivaTasa !== 10) problema(['ivaTasa'], 'Gravado: tasa 5 o 10')
            if (a.ivaTipo === 4 && (a.ivaBase === undefined || a.ivaBase < 1 || a.ivaBase > 99)) {
                problema(['ivaBase'], 'Gravado parcial: base gravada de 1 a 99 %')
            }
        }
    })
    .transform((a) => ({
        ...a,
        // Un precio de lista igual al de venta no es un descuento.
        presentaciones: a.presentaciones.map((p) => ({ ...p, precioLista: p.precioLista !== null && p.precioLista > p.precio ? p.precioLista : null })),
        esControlado: CONDICIONES_CONTROLADAS.includes(a.condicionVenta),
        ivaBase: a.ivaTipo === 2 || a.ivaTipo === 3 ? 0 : a.ivaTipo === 1 ? 100 : (a.ivaBase as number),
    }))

export type ArticuloEntrada = z.input<typeof esquemaArticulo>
export type ArticuloValidado = z.output<typeof esquemaArticulo>
