// Next.js llama a register() una vez al arrancar el servidor (no durante `next build`).
// Pone en marcha la facturación electrónica: cola de envío a SIFEN, consulta de lotes y recuperación de eventos.
// Ver lib/sifen/LEEME.md. Con SIFEN_DESACTIVADO=true no arranca nada (la API /api/sifen responde igual).
// También arranca el conciliador de ventas (anulaciones pendientes en SIFEN, cada 60 s; SPEC 5.5).
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return
  // Siempre, y antes del primer pedido: la bitácora y el límite de intentos usan la dirección de quien se conectó.
  const { anotarConexiones } = await import('./lib/sifen/seguridad/ip')
  anotarConexiones()
  if (process.env.SIFEN_DESACTIVADO === 'true') return
  const { arrancarSifen } = await import('./lib/sifen/arranque')
  // Sin await: si la base tarda en responder, el POS no espera. arrancarSifen nunca lanza.
  void arrancarSifen()
  const { arrancarConciliador } = await import('./lib/ventas/conciliar')
  arrancarConciliador()
}
