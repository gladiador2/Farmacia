// En qué sucursal trabaja esta terminal. Va en una cookie, como la caja: el servidor ya manda la pantalla que corresponde. La
// cabecera la pone cada pantalla con la suya: con dos pestañas en dos sucursales, la cookie es la de la última que se eligió.
export const COOKIE_SUCURSAL = 'farmacia_sucursal'
export const CABECERA_SUCURSAL = 'X-Sucursal'
const UN_ANIO_S = 31_536_000

export const sucursalDeTexto = (valor: string | null | undefined): number | null => (valor && /^[1-9]\d{0,8}$/.test(valor) ? Number(valor) : null)

export const cookieDeSucursal = (id: number): string => `${COOKIE_SUCURSAL}=${id}; Path=/; Max-Age=${UN_ANIO_S}; SameSite=Lax`
