// Condiciones de venta (SPEC 6.1), con el nombre que se muestra: uno solo para el mostrador, el catálogo y el libro.
import type { CondicionVenta } from '../pos-types.ts'

/** De la menos a la más exigente. */
export const CONDICIONES_VENTA = ['venta_libre', 'bajo_receta', 'receta_archivada', 'controlado_psicotropico', 'controlado_estupefaciente'] as const satisfies readonly CondicionVenta[]
export const CONDICIONES_CONTROLADAS: readonly CondicionVenta[] = ['controlado_psicotropico', 'controlado_estupefaciente']

export const TEXTO_CONDICION: Record<CondicionVenta, string> = {
    venta_libre: 'Venta libre',
    bajo_receta: 'Bajo receta',
    receta_archivada: 'Receta archivada',
    controlado_psicotropico: 'Psicotrópico',
    controlado_estupefaciente: 'Estupefaciente',
}
