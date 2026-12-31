// Cómo se ve el punto de venta en esta terminal: Táctil (tarjetas) o Clásico (grilla). Va en una cookie, y no en localStorage,
// para que el servidor ya dibuje el que corresponde: son dos pantallas distintas y al cargar se vería primero la otra.
import type { PosMode } from './pos-types.ts'

export const COOKIE_MODO = 'farmacia_modo'
const UN_ANIO_S = 31_536_000

export const modoDeCookie = (valor: string | null | undefined): PosMode => (valor === 'keyboard' ? 'keyboard' : 'touch')

export const cookieDeModo = (modo: PosMode): string => `${COOKIE_MODO}=${modo}; Path=/; Max-Age=${UN_ANIO_S}; SameSite=Lax`
