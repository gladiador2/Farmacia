// Qué cambió en un artículo al editarlo, para la bitácora: cada dato con el valor anterior y el nuevo.
import type { ArticuloCatalogo, PresentacionCatalogo } from '../pos-types.ts'

export type Cambios = Record<string, { antes: unknown; despues: unknown }>

// Todo lo que se puede editar. Quedan afuera el stock y los lotes (tienen su kardex) y `esControlado`, que sale de la
// condición de venta.
const DATOS = [
    'sku', 'nombreComercial', 'categoria', 'rubro', 'laboratorio', 'unidadBase', 'controlaLote', 'condicionVenta', 'listaControl',
    'maxUnidadesPorReceta', 'requiereCadenaFrio', 'temperaturaMin', 'temperaturaMax', 'ivaTipo', 'ivaTasa', 'ivaBase', 'stockMinimo',
    'color', 'icono', 'activo',
] as const satisfies readonly (keyof ArticuloCatalogo)[]

const DATOS_PRESENTACION = [
    'nombre', 'factor', 'precio', 'precioLista', 'codigoItem', 'unidadMedidaSifen', 'esBase', 'vendible', 'activo', 'codigosBarra',
] as const satisfies readonly (keyof PresentacionCatalogo)[]

function comparar<T, K extends keyof T & string>(cambios: Cambios, prefijo: string, campos: readonly K[], antes: T, despues: T): void {
    for (const campo of campos) {
        if (JSON.stringify(antes[campo]) !== JSON.stringify(despues[campo])) cambios[prefijo + campo] = { antes: antes[campo], despues: despues[campo] }
    }
}

const principios = (a: ArticuloCatalogo) => a.principios.map((p) => (p.concentracion ? `${p.nombre} ${p.concentracion}` : p.nombre))

/**
 * Los datos del artículo van con su nombre (`stockMinimo`); los de una presentación, con el que tenía antes de editarla
 * (`presentación Caja x 20: precio`). Una presentación nueva va entera, con `antes: null`; la que se quita queda en la
 * base inactiva, así que aparece como `activo: true → false`.
 */
export function cambiosDeArticulo(antes: ArticuloCatalogo, despues: ArticuloCatalogo): Cambios {
    const cambios: Cambios = {}
    comparar(cambios, '', DATOS, antes, despues)
    const [de, a] = [principios(antes), principios(despues)]
    if (JSON.stringify(de) !== JSON.stringify(a)) cambios.principios = { antes: de, despues: a }
    const previas = new Map(antes.presentaciones.map((p) => [p.id, p]))
    for (const p of despues.presentaciones) {
        const previa = previas.get(p.id)
        if (previa) comparar(cambios, `presentación ${previa.nombre}: `, DATOS_PRESENTACION, previa, p)
        else cambios[`presentación ${p.nombre}`] = { antes: null, despues: Object.fromEntries(DATOS_PRESENTACION.map((campo) => [campo, p[campo]])) }
    }
    return cambios
}
