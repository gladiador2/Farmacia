// API de facturación electrónica: todas las rutas /api/sifen/* las atiende lib/sifen (copiado de BackendApp, que las
// sirve en /api/v1). Guía: docs/SIFEN.md. La sesión del POS se lee acá y el motor exige el permiso de cada capacidad
// (SPEC 7.1); /api/sifen/salud sigue siendo pública.
import { leerCookie } from '@/lib/auth/cookies'
import { leerSesion } from '@/lib/auth/sesiones'
import { arrancarSifen } from '@/lib/sifen/arranque'
import type { SesionSifen } from '@/lib/sifen/http/express'
import { atenderPedidoSifen } from '@/lib/sifen/rutas/index'

async function sesionDe(peticion: Request): Promise<SesionSifen | null> {
  const token = leerCookie(peticion.headers.get('cookie'))
  if (!token) return null
  try {
    const s = await leerSesion(token, new Date(), { renovar: true })
    return { usuarioId: s.usuarioId, permisos: s.permisos, debeCambiarClave: s.soloCambioClave }
  } catch {
    return null
  }
}

async function atender(peticion: Request): Promise<Response> {
  // Si el arranque falló (base caída, migraciones pendientes), se reintenta; el pedido no lo espera.
  if (process.env.SIFEN_DESACTIVADO !== 'true') void arrancarSifen()
  return atenderPedidoSifen(peticion, await sesionDe(peticion))
}

export const GET = atender
export const POST = atender
export const PUT = atender
export const DELETE = atender
