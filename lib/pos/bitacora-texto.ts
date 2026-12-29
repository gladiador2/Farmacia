// Los cambios que guarda la bitácora, en texto para leerlos en la pantalla. Lo usa el navegador: sin acceso a la base.

export interface CambioLegible {
    dato: string
    antes: string
    despues: string
}

type Objeto = Record<string, unknown>

const esObjeto = (v: unknown): v is Objeto => typeof v === 'object' && v !== null && !Array.isArray(v)
const esCambio = (v: unknown): v is { antes: unknown; despues: unknown } =>
    esObjeto(v) && Object.keys(v).length === 2 && 'antes' in v && 'despues' in v

const estaVacio = (v: unknown) => v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0)

function texto(v: unknown): string {
    if (estaVacio(v)) return 'vacío'
    if (typeof v === 'boolean') return v ? 'sí' : 'no'
    if (typeof v === 'number') return v.toLocaleString('es-PY')
    if (Array.isArray(v)) return v.map(texto).join(', ')
    if (esObjeto(v)) return Object.entries(v).filter(([, x]) => !estaVacio(x)).map(([k, x]) => `${k} ${texto(x)}`).join(', ')
    return String(v)
}

/**
 * Los cambios de un detalle con la forma `{ dato: { antes, despues } }`: directo (`ajustes.cambiar`) o dentro de
 * `cambios` (`articulo.editar`, que puede venir vacío si se guardó sin tocar nada). Con otra forma, null.
 */
export function cambiosDeDetalle(detalle: unknown): CambioLegible[] | null {
    if (!esObjeto(detalle)) return null
    const lista = Object.entries(esObjeto(detalle.cambios) ? detalle.cambios : detalle)
    if (!esObjeto(detalle.cambios) && lista.length === 0) return null
    const cambios: CambioLegible[] = []
    for (const [dato, c] of lista) {
        if (!esCambio(c)) return null
        cambios.push({ dato, antes: texto(c.antes), despues: texto(c.despues) })
    }
    return cambios
}
