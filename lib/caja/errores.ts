// Errores de las cajas: los datos del pedido y las esperas entre operaciones de la misma caja.
import type { z } from 'zod'
import { ErrorPos, traducirErrorPg } from '../pos/errores.ts'

export function validar<T>(esquema: z.ZodType<T>, datos: unknown): T {
    const r = esquema.safeParse(datos)
    if (r.success) return r.data
    throw new ErrorPos('VALIDACION', r.error.issues.map((i) => i.message).join('; '), r.error.issues.map((i) => ({ ruta: i.path.join('.'), mensaje: i.message })))
}

export function lanzar(e: unknown): never {
    if (e instanceof ErrorPos) throw e
    // Abrir, cerrar y retirar esperan que termine lo que se está cobrando en la caja.
    if ((e as { code?: string }).code === '55P03') throw new ErrorPos('CONFLICTO', 'Hay una operación en curso en esta caja: esperá unos segundos y volvé a intentar')
    throw traducirErrorPg(e)
}
