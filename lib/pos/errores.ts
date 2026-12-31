export type CodigoErrorPos =
    | 'VALIDACION'
    | 'REQUIERE_CONFIRMACION'
    | 'REQUIERE_AUTORIZACION'
    | 'AUTORIZACION_INVALIDA'
    | 'NO_AUTENTICADO'
    | 'SESION_EXPIRADA'
    | 'CREDENCIALES_INVALIDAS'
    | 'CAMBIO_CLAVE_REQUERIDO'
    | 'SIN_PERMISO'
    | 'ORIGEN_NO_PERMITIDO'
    | 'USUARIO_BLOQUEADO'
    | 'DEMASIADAS_SOLICITUDES'
    | 'CONFLICTO'
    | 'STOCK_INSUFICIENTE'
    | 'CAJA_CERRADA'
    | 'REQUIERE_SUCURSAL'
    | 'LOTE_NO_VENDIBLE'
    | 'ESTADO_NO_PERMITE'
    | 'RECETA_REQUERIDA'
    | 'RECETA_INVALIDA'
    | 'NO_ENCONTRADO'
    | 'INTERNO'

export const ESTADO_HTTP: Record<CodigoErrorPos, number> = {
    VALIDACION: 400,
    REQUIERE_CONFIRMACION: 409,
    REQUIERE_AUTORIZACION: 403,
    AUTORIZACION_INVALIDA: 403,
    NO_AUTENTICADO: 401,
    SESION_EXPIRADA: 401,
    CREDENCIALES_INVALIDAS: 401,
    CAMBIO_CLAVE_REQUERIDO: 403,
    SIN_PERMISO: 403,
    ORIGEN_NO_PERMITIDO: 403,
    USUARIO_BLOQUEADO: 429,
    DEMASIADAS_SOLICITUDES: 429,
    CONFLICTO: 409,
    STOCK_INSUFICIENTE: 409,
    CAJA_CERRADA: 409,
    REQUIERE_SUCURSAL: 409,
    LOTE_NO_VENDIBLE: 409,
    ESTADO_NO_PERMITE: 409,
    RECETA_REQUERIDA: 422,
    RECETA_INVALIDA: 422,
    NO_ENCONTRADO: 404,
    INTERNO: 500,
}

export class ErrorPos extends Error {
    readonly codigo: string
    readonly detalles: unknown[]

    constructor(codigo: string, mensaje: string, detalles: unknown[] = []) {
        super(mensaje)
        this.name = 'ErrorPos'
        this.codigo = codigo
        this.detalles = detalles
    }
}

type ErrorPg = { code?: string; constraint?: string; message: string }

function esErrorPg(e: unknown): e is ErrorPg {
    return e instanceof Error && 'code' in e
}

/** Datos del pedido que PostgreSQL no acepta. Última red: la base no dice qué campo es, así que conviene validarlo antes. */
const DATO_INVALIDO: Record<string, string> = {
    '22003': 'Hay un número demasiado grande',
    '22007': 'Hay una fecha mal escrita',
    '22008': 'Hay una fecha que no existe',
    '22021': 'Hay un texto con caracteres que no se pueden guardar',
    '22P02': 'Hay un dato con un formato que no corresponde',
}

export function traducirErrorPg(e: unknown): ErrorPos {
    if (!esErrorPg(e)) return new ErrorPos('INTERNO', 'Error inesperado')
    if (e.code && DATO_INVALIDO[e.code]) return new ErrorPos('VALIDACION', DATO_INVALIDO[e.code])
    if (e.code === '23514') {
        if (e.constraint === 'lotes_saldo_no_negativo') return new ErrorPos('STOCK_INSUFICIENTE', 'Stock insuficiente')
        if (e.constraint === 'libro_dispensacion_con_receta' || e.constraint === 'venta_items_receta') {
            return new ErrorPos('RECETA_REQUERIDA', 'Falta la receta')
        }
    }
    if (e.code === '23514') {
        // Sin restricción: lo lanzó un trigger del POS (mensaje en español).
        if (!e.constraint) return new ErrorPos('ESTADO_NO_PERMITE', e.message)
        return new ErrorPos('VALIDACION', `Dato inválido (${e.constraint})`)
    }
    if (e.code === '23505') return new ErrorPos('CONFLICTO', e.constraint ? `Ya existe un registro con ese dato (${e.constraint})` : 'Registro duplicado')
    if (e.code === '55P03' || e.code === '40P01') return new ErrorPos('CONFLICTO', 'Conflicto de bloqueo: otra caja está vendiendo el producto')
    if (e.code === 'P0002') return new ErrorPos('NO_ENCONTRADO', 'No existe el registro')
    return new ErrorPos('INTERNO', 'Error de PostgreSQL no traducido')
}
