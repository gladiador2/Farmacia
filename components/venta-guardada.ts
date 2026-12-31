// La venta en curso de esta pestaña (ver lib/ventas/carrito-guardado.ts). Sin almacenamiento (modo privado, bloqueado por
// la empresa) el punto de venta funciona igual: solo que recargar la página pierde la venta.
import { escribirCarrito, leerCarrito } from '@/lib/ventas/carrito-guardado'
import type { CarritoGuardado, VentaEnCurso } from '@/lib/ventas/carrito-guardado'

const CLAVE = 'farmacia.venta'
let terminada = false

export function leerVenta(usuarioId: number): CarritoGuardado | null {
  try {
    return leerCarrito(sessionStorage.getItem(CLAVE), usuarioId)
  } catch {
    return null
  }
}

export function guardarVenta(usuarioId: number, sucursalId: number, venta: VentaEnCurso): void {
  if (terminada) return
  try {
    sessionStorage.setItem(CLAVE, escribirCarrito(usuarioId, sucursalId, venta))
  } catch {}
}

/** Al terminar la sesión la venta no queda; la clave de un cobro sin respuesta sí (SPEC 7.4). La página sigue viva hasta que
 *  carga la de ingreso: lo que la venta quiera guardar en ese rato ya no cuenta. */
export function vaciarVenta(usuarioId: number): void {
  const guardada = leerVenta(usuarioId)
  if (guardada) guardarVenta(usuarioId, guardada.sucursalId, { idempotencia: guardada.idempotencia, lineas: [], autorizaciones: [] })
  terminada = true
}
