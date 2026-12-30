import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import AparienciaProvider from '@/components/pos-apariencia-provider'
import PosWorkspace from '@/components/pos-workspace'
import SesionProvider from '@/components/pos-sesion-provider'
import { estadoSesionParaPagina } from '@/lib/auth/sesiones'
import { aparienciaDeLaFarmacia } from '@/lib/pos/apariencia-servidor'
import { datosDelNegocio } from '@/lib/pos/negocio'

export default async function Page() {
  const token = (await cookies()).get('farmacia_sesion')?.value
  const estado = await estadoSesionParaPagina(token)
  if (!estado.autenticado || !estado.usuario) redirect('/login')
  if (estado.usuario.debeCambiarClave) redirect('/login?cambiarClave=1')
  const [apariencia, negocio] = await Promise.all([aparienciaDeLaFarmacia(), datosDelNegocio()])
  return (
    <AparienciaProvider inicial={apariencia}>
      <SesionProvider inicial={estado}><PosWorkspace negocio={negocio} /></SesionProvider>
    </AparienciaProvider>
  )
}
