import type { ErrorApi } from '../sifen/domain/errores.ts'

export interface RespuestaOk<T> {
    ok: true
    data: T
}

export interface RespuestaError {
    ok: false
    error: {
        codigo: string
        mensaje: string
        detalles?: unknown[]
    }
}

export type Respuesta<T> = RespuestaOk<T> | RespuestaError

export function ok<T>(datos: T): RespuestaOk<T> {
    return { ok: true, data: datos }
}

export function error(codigo: string, mensaje: string, detalles?: unknown[]): RespuestaError {
    return { ok: false, error: { codigo, mensaje, detalles } }
}

export function errorDesdeApi(api: ErrorApi): RespuestaError {
    return { ok: false, error: { codigo: api.codigo, mensaje: api.message, detalles: api.detalles } }
}
