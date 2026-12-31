import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import AparienciaProvider from '@/components/pos-apariencia-provider'
import PosWorkspace from '@/components/pos-workspace'
import SesionProvider from '@/components/pos-sesion-provider'
import { estadoSesionParaPagina } from '@/lib/auth/sesiones'
import { cajasPara } from '@/lib/caja/cajas'
import { cajaDeCookie, COOKIE_CAJA } from '@/lib/caja/terminal'
import { COOKIE_MODO, modoDeCookie } from '@/lib/modo-venta'
import { aparienciaDeLaFarmacia } from '@/lib/pos/apariencia-servidor'
import { datosDelNegocio } from '@/lib/pos/negocio'
import { COOKIE_SUCURSAL } from '@/lib/sucursales/terminal'

export default async function Page() {
  const galletas = await cookies()
  const estado = await estadoSesionParaPagina(galletas.get('farmacia_sesion')?.value, galletas.get(COOKIE_SUCURSAL)?.value)
  if (!estado.autenticado || !estado.usuario) redirect('/login')
  if (estado.usuario.debeCambiarClave) redirect('/login?cambiarClave=1')
  const { id: usuarioId, permisos, alcance } = estado.usuario
  const [apariencia, negocio, cajas] = await Promise.all([aparienciaDeLaFarmacia(), datosDelNegocio(), cajasPara({ usuarioId, permisos: new Set(permisos), alcance })])
  return (
    <AparienciaProvider inicial={apariencia}>
      <SesionProvider inicial={estado}>
        <PosWorkspace negocio={negocio} modoVenta={modoDeCookie(galletas.get(COOKIE_MODO)?.value)} cajas={cajas} cajaElegida={cajaDeCookie(galletas.get(COOKIE_CAJA)?.value)} />
      </SesionProvider>
    </AparienciaProvider>
  )
}
