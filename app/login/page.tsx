import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import AparienciaProvider from '@/components/pos-apariencia-provider'
import PosLoginForm from '@/components/pos-login-form'
import { estadoSesionParaPagina } from '@/lib/auth/sesiones'
import { rutaLocal } from '@/lib/api-cliente'
import { aparienciaDeLaFarmacia } from '@/lib/pos/apariencia-servidor'
import { datosDelNegocio } from '@/lib/pos/negocio'

type Parametros = Promise<{ volver?: string; motivo?: string; cambiarClave?: string }>

export default async function LoginPage({ searchParams }: { searchParams: Parametros }) {
  const { volver, motivo, cambiarClave } = await searchParams
  const token = (await cookies()).get('farmacia_sesion')?.value
  const estado = await estadoSesionParaPagina(token)
  const debeCambiar = estado.autenticado && (estado.usuario?.debeCambiarClave ?? false)
  if (estado.autenticado && !debeCambiar) redirect(rutaLocal(volver))
  const [apariencia, negocio] = await Promise.all([aparienciaDeLaFarmacia(), datosDelNegocio()])
  return (
    <AparienciaProvider inicial={apariencia}>
      <PosLoginForm
        volver={rutaLocal(volver)}
        motivo={motivo ?? null}
        cambiarClave={debeCambiar || (cambiarClave === '1' && estado.autenticado)}
        usuario={estado.usuario?.usuario ?? null}
        negocio={negocio.nombre}
      />
    </AparienciaProvider>
  )
}
