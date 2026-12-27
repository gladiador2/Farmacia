// Apariencia predeterminada de la farmacia, leída de los ajustes de la base (lado servidor).
// Se usa en el layout y en las páginas para pintar ya con el tema correcto, sin parpadeo.
import { APARIENCIA_POR_DEFECTO, aparienciaDeAjustes, type Apariencia } from '../apariencia.ts'
import { leerAjustes } from './ajustes.ts'

/** Si la base no responde, la interfaz igual tiene que abrir: queda la apariencia por defecto. */
export async function aparienciaDeLaFarmacia(): Promise<Apariencia> {
    try {
        return aparienciaDeAjustes(await leerAjustes())
    } catch {
        return APARIENCIA_POR_DEFECTO
    }
}
