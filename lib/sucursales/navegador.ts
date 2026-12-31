// La sucursal de esta pestaña, para la cabecera de cada pedido. Con dos pestañas en dos sucursales la cookie es la de la última que
// se eligió: lo que vale es lo que dice cada pantalla. Solo la fija el navegador (components/pos-sesion-provider.tsx).
import { CABECERA_SUCURSAL } from './terminal.ts'

let actual: number | null = null

export function fijarSucursal(id: number | null): void {
    actual = id
}

export const cabeceraSucursal = (): Record<string, string> => (actual === null ? {} : { [CABECERA_SUCURSAL]: String(actual) })
