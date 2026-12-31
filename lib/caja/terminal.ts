// En qué caja trabaja esta terminal. Va en una cookie, como el modo de la venta: el servidor ya manda la pantalla que corresponde.
import type { CajaEstado } from '../pos-types.ts'

export const COOKIE_CAJA = 'farmacia_caja'
const UN_ANIO_S = 31_536_000

export const cajaDeCookie = (valor: string | null | undefined): number | null => (valor && /^[1-9]\d{0,8}$/.test(valor) ? Number(valor) : null)

export const cookieDeCaja = (id: number): string => `${COOKIE_CAJA}=${id}; Path=/; Max-Age=${UN_ANIO_S}; SameSite=Lax`

/** La única activa o, si hay varias, la que eligió la terminal. Null: falta elegir. */
export function cajaDeTrabajo(cajas: readonly CajaEstado[], elegida: number | null): CajaEstado | null {
    const activas = cajas.filter((k) => k.activa)
    return activas.length === 1 ? activas[0] : (activas.find((k) => k.id === elegida) ?? null)
}
