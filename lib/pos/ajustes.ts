import { z } from 'zod'
import { APARIENCIA_POR_DEFECTO, BORDES, CONTRASTES, DENSIDADES, ESCALAS, MODOS, TEMAS, TIPOGRAFIAS } from '../apariencia.ts'
import { consultar, enTransaccion, pool } from './db.ts'
import type { Ejecutor } from './db.ts'
import { ErrorPos } from './errores.ts'

/** z.enum() a partir de las opciones de lib/apariencia.ts (una sola lista de valores válidos). */
function unaDe(valores: readonly string[]): z.ZodType {
    return z.string().refine((v) => valores.includes(v), `Debe ser uno de: ${valores.join(', ')}`)
}

const esquemaBooleano = z.boolean()
const esquemaEnterosPositivos = z.number().int().min(1)
const esquemaEnterosNoNegativas = z.number().int().min(0)
const esquemaAlertas = z.tuple([esquemaEnterosPositivos, esquemaEnterosPositivos, esquemaEnterosPositivos]).refine((v) => v[0] > v[1] && v[1] > v[2], 'Las tres entradas deben ser decrecientes')

const esquemas: Record<string, z.ZodType> = {
    'ventas.emitirFactura': esquemaBooleano,
    'ventas.descuentoMaximoPorcentaje': esquemaEnterosNoNegativas.refine((v) => v >= 0 && v <= 100, 'Debe estar entre 0 y 100'),
    'ventas.esperarSifenSegundos': z.number().int().min(0).max(30),
    'farmacia.alertasVencimientoDias': esquemaAlertas,
    'farmacia.bloqueoVentaDiasAntesVencimiento': z.number().int().min(0).max(365),
    'farmacia.recetaValidezDias': z.number().int().min(1).max(365),
    'farmacia.autorizacionMinutos': z.number().int().min(1).max(30),
    'sesion.inactividadMinutos': z.number().int().min(1).max(480),
    'comprobantes.impresionFactura': z.enum(['kude_pdf', 'ticket']),
    // Apariencia predeterminada de la farmacia: con la que arranca una terminal que todavía no eligió la suya.
    'apariencia.tema': unaDe(TEMAS),
    'apariencia.modo': unaDe(MODOS),
    'apariencia.densidad': unaDe(DENSIDADES),
    'apariencia.escala': unaDe(ESCALAS),
    'apariencia.bordes': unaDe(BORDES),
    'apariencia.tipografia': unaDe(TIPOGRAFIAS),
    'apariencia.contraste': unaDe(CONTRASTES),
}

const valoresPorDefecto: Record<string, unknown> = {
    'ventas.emitirFactura': true,
    'ventas.descuentoMaximoPorcentaje': 10,
    'ventas.esperarSifenSegundos': 5,
    'farmacia.alertasVencimientoDias': [90, 60, 30],
    'farmacia.bloqueoVentaDiasAntesVencimiento': 0,
    'farmacia.recetaValidezDias': 30,
    'farmacia.autorizacionMinutos': 5,
    'sesion.inactividadMinutos': 30,
    'comprobantes.impresionFactura': 'kude_pdf',
    'apariencia.tema': APARIENCIA_POR_DEFECTO.tema,
    'apariencia.modo': APARIENCIA_POR_DEFECTO.modo,
    'apariencia.densidad': APARIENCIA_POR_DEFECTO.densidad,
    'apariencia.escala': APARIENCIA_POR_DEFECTO.escala,
    'apariencia.bordes': APARIENCIA_POR_DEFECTO.bordes,
    'apariencia.tipografia': APARIENCIA_POR_DEFECTO.tipografia,
    'apariencia.contraste': APARIENCIA_POR_DEFECTO.contraste,
}

export async function leerAjustes(ejecutor: Ejecutor = pool): Promise<Record<string, unknown>> {
    const filas = await consultar('select clave, valor from pos.ajustes', [], ejecutor)
    const ajustes: Record<string, unknown> = {}
    for (const fila of filas) {
        ajustes[fila.clave] = fila.valor
    }
    for (const clave of Object.keys(valoresPorDefecto)) {
        if (!(clave in ajustes)) {
            ajustes[clave] = valoresPorDefecto[clave]
        }
    }
    return ajustes
}

/** Valida un ajuste contra su esquema y devuelve el valor normalizado. */
export function validarAjuste(clave: string, valor: unknown): unknown {
    const esquema = esquemas[clave]
    if (esquema === undefined) {
        throw new ErrorPos('VALIDACION', `Clave de ajuste desconocida: ${clave}`)
    }
    const resultado = esquema.safeParse(valor)
    if (!resultado.success) {
        throw new ErrorPos('VALIDACION', `Valor inválido para la clave ${clave}`)
    }
    return resultado.data
}

async function guardarFila(clave: string, valor: unknown, usuarioId: number, ejecutor: Ejecutor): Promise<void> {
    await consultar(
        'insert into pos.ajustes (clave, valor, actualizado_por) values ($1, $2::jsonb, $3) on conflict (clave) do update set valor = excluded.valor, actualizado_por = excluded.actualizado_por',
        [clave, JSON.stringify(valor), usuarioId],
        ejecutor
    )
}

export async function escribirAjuste(clave: string, valor: unknown, usuarioId: number): Promise<void> {
    await guardarFila(clave, validarAjuste(clave, valor), usuarioId, pool)
}

/** Valida todos los cambios antes de escribir y los guarda juntos: si uno es inválido, no se guarda ninguno. */
export async function escribirAjustes(cambios: Record<string, unknown>, usuarioId: number): Promise<void> {
    const validos = Object.entries(cambios).map(([clave, valor]) => [clave, validarAjuste(clave, valor)] as const)
    if (validos.length === 0) return
    await enTransaccion(async (c) => {
        for (const [clave, valor] of validos) await guardarFila(clave, valor, usuarioId, c)
    })
}
