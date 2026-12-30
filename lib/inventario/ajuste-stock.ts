// El ajuste de stock que arma la pantalla: el motivo dice si las unidades entran o salen y con qué tipo quedan en el kardex.
// Lo que se saca porque se rompió es una baja; lo que falta o sobra al contar, un ajuste (SPEC 6.4: en el libro de
// controlados son renglones distintos).
import type { SentidoMovimiento, TipoMovimiento } from './movimientos.ts'

export type MotivoAjuste = 'conteo' | 'rotura' | 'faltante' | 'sobrante' | 'otra_salida' | 'otra_entrada'

interface OpcionAjuste {
    valor: MotivoAjuste
    texto: string
    /** null: depende de lo que se cuente. */
    sentido: SentidoMovimiento | null
    /** «Otra» no dice nada sola: hay que escribir qué pasó. */
    pideDetalle?: boolean
}

export const MOTIVOS_AJUSTE: readonly OpcionAjuste[] = [
    { valor: 'conteo', texto: 'Conteo de inventario', sentido: null },
    { valor: 'rotura', texto: 'Rotura o daño', sentido: 'salida' },
    { valor: 'faltante', texto: 'Faltante o pérdida', sentido: 'salida' },
    { valor: 'sobrante', texto: 'Sobrante', sentido: 'entrada' },
    { valor: 'otra_salida', texto: 'Otra salida', sentido: 'salida', pideDetalle: true },
    { valor: 'otra_entrada', texto: 'Otro ingreso', sentido: 'entrada', pideDetalle: true },
]

/** Hasta cuánto se escribe en el detalle: con el motivo adelante («Rotura o daño: …») entra en los 200 que acepta el servidor. */
export const LARGO_DETALLE = 170

export const opcionDeAjuste = (motivo: MotivoAjuste): OpcionAjuste => MOTIVOS_AJUSTE.find((o) => o.valor === motivo) as OpcionAjuste

export interface PlanAjuste {
    tipo: Extract<TipoMovimiento, 'ajuste_positivo' | 'ajuste_negativo' | 'baja_retiro'>
    sentido: SentidoMovimiento
    cantidad: number
    /** Con cuántas queda el lote. */
    queda: number
    motivo: string
}

const FALTA_CANTIDAD: Record<SentidoMovimiento | 'conteo', string> = { conteo: 'Escribí cuántas contaste.', entrada: 'Escribí cuántas entran.', salida: 'Escribí cuántas salen.' }

/** El ajuste listo para mandar, o qué falta. Al contar se escribe cuántas hay: la diferencia sale de acá, no de la cabeza. */
export function planearAjuste({ motivo, cantidad: escrita, detalle, saldo }: { motivo: MotivoAjuste; cantidad: string; detalle: string; saldo: number }): PlanAjuste | { falta: string } {
    const opcion = opcionDeAjuste(motivo)
    const texto = escrita.trim()
    if (texto === '') return { falta: FALTA_CANTIDAD[opcion.sentido ?? 'conteo'] }
    if (!/^\d{1,9}$/.test(texto)) return { falta: 'La cantidad es un número entero, sin puntos ni comas.' }
    const n = Number(texto)
    const diferencia = opcion.sentido === null ? n - saldo : opcion.sentido === 'entrada' ? n : -n
    if (opcion.sentido === null && diferencia === 0) return { falta: 'Ya figura con esa cantidad: no hay nada que ajustar.' }
    if (diferencia === 0) return { falta: 'La cantidad tiene que ser mayor que cero.' }
    if (saldo + diferencia < 0) return { falta: saldo === 0 ? 'Está agotado: no puede salir nada.' : 'No pueden salir más de las que tiene.' }
    const aclaracion = detalle.trim()
    if (opcion.pideDetalle && aclaracion === '') return { falta: 'Contá qué pasó en el detalle.' }
    const sentido = diferencia > 0 ? 'entrada' : 'salida'
    return {
        tipo: sentido === 'entrada' ? 'ajuste_positivo' : motivo === 'rotura' ? 'baja_retiro' : 'ajuste_negativo',
        sentido,
        cantidad: Math.abs(diferencia),
        queda: saldo + diferencia,
        motivo: aclaracion ? `${opcion.texto}: ${aclaracion}` : opcion.texto,
    }
}
