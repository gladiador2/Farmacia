// Recetas y dispensa (SPEC 6.3). Puro: lo usan la venta (servidor) y el diálogo de receta (navegador).
// Las reglas deben validarse con el regente y la normativa vigente de la DNVS antes de producción (riesgo R1).
import { esDia } from '../pos/fechas.ts'
import type { DetalleError } from '../sifen/domain/contratos.ts'
import type { CondicionVenta } from '../pos-types.ts'
import { diasHasta } from './vencimientos.ts'

export type TipoReceta = 'simple' | 'archivada' | 'oficial'
export type DocumentoTipoPaciente = 1 | 2 | 3 | 4 | 9

export interface RecetaEntrada {
    tipo: TipoReceta
    numero: string
    fechaEmision: string // AAAA-MM-DD
    prescriptor: { nombre: string; registro?: string | null; especialidad?: string | null }
    paciente?: { nombre: string; documentoTipo: DocumentoTipoPaciente; documento: string; domicilio?: string | null } | null
    retenida: boolean
}

export interface ReglaReceta {
    requiere: boolean
    tipos: readonly TipoReceta[]
    documentoPaciente: boolean
    registroPrescriptor: boolean
    retenida: boolean
    libro: boolean
    /** La dispensa exige farmacia.controlados.dispensar (o una autorización con ese permiso). */
    permisoDispensa: boolean
}

const SIN_RECETA: ReglaReceta = { requiere: false, tipos: [], documentoPaciente: false, registroPrescriptor: false, retenida: false, libro: false, permisoDispensa: false }

export const REGLAS_RECETA: Record<CondicionVenta, ReglaReceta> = {
    venta_libre: SIN_RECETA,
    bajo_receta: { ...SIN_RECETA, requiere: true, tipos: ['simple', 'archivada', 'oficial'] },
    receta_archivada: { ...SIN_RECETA, requiere: true, tipos: ['archivada', 'oficial'], documentoPaciente: true, registroPrescriptor: true, retenida: true },
    controlado_psicotropico: { requiere: true, tipos: ['archivada', 'oficial'], documentoPaciente: true, registroPrescriptor: true, retenida: true, libro: true, permisoDispensa: true },
    controlado_estupefaciente: { requiere: true, tipos: ['oficial'], documentoPaciente: true, registroPrescriptor: true, retenida: true, libro: true, permisoDispensa: true },
}

const NOMBRE_TIPO: Record<TipoReceta, string> = { simple: 'simple', archivada: 'archivada', oficial: 'oficial (formulario especial)' }

export interface OpcionesReceta {
    /** Suma de unidades base del artículo en la venta (para el tope max_unidades_por_receta). */
    unidadesBase?: number
    /** Tope del artículo en unidades base; null = sin tope. */
    maxUnidades?: number | null
    /** Prefijo de las rutas de los detalles (`recetas.0`, por ejemplo). */
    ruta?: string
}

const vacio = (s: string | null | undefined) => s === null || s === undefined || s.trim() === ''

/** Errores de la receta para la condición de venta (vacío si está bien). Sin receta y requerida → un solo detalle. */
export function validarReceta(
    condicion: CondicionVenta,
    receta: RecetaEntrada | null | undefined,
    hoy: string,
    validezDias: number,
    opciones: OpcionesReceta = {}
): DetalleError[] {
    const regla = REGLAS_RECETA[condicion]
    const base = opciones.ruta ?? 'receta'
    const errores: DetalleError[] = []
    const falla = (campo: string, mensaje: string) => errores.push({ ruta: campo ? `${base}.${campo}` : base, mensaje })
    if (!regla.requiere) return errores
    if (!receta) {
        falla('', 'Este medicamento se vende con receta')
        return errores
    }
    if (!regla.tipos.includes(receta.tipo)) {
        falla('tipo', `Tipo de receta no aceptado; se acepta: ${regla.tipos.map((t) => NOMBRE_TIPO[t]).join(', ')}`)
    }
    if (vacio(receta.numero)) falla('numero', 'Falta el número de receta')
    if (vacio(receta.prescriptor?.nombre) || receta.prescriptor.nombre.trim().length < 3) falla('prescriptor.nombre', 'Falta el nombre del prescriptor')
    if (esDia(receta.fechaEmision)) {
        const antiguedad = -diasHasta(receta.fechaEmision, hoy)
        if (antiguedad < 0) falla('fechaEmision', 'La fecha de la receta es posterior a hoy')
        else if (antiguedad > validezDias) falla('fechaEmision', `La receta venció: tiene ${antiguedad} días y vale ${validezDias}`)
    } else {
        falla('fechaEmision', 'Fecha de emisión inválida (AAAA-MM-DD)')
    }
    if (regla.registroPrescriptor && vacio(receta.prescriptor?.registro)) falla('prescriptor.registro', 'Falta el registro (matrícula) del prescriptor')
    if (regla.documentoPaciente && (!receta.paciente || vacio(receta.paciente.documento) || vacio(receta.paciente.nombre))) {
        falla('paciente', 'Faltan el nombre y el documento del paciente')
    }
    if (regla.retenida && !receta.retenida) falla('retenida', 'La receta debe quedar retenida en la farmacia')
    const max = opciones.maxUnidades ?? null
    if (max !== null && (opciones.unidadesBase ?? 0) > max) {
        falla('', `Supera el máximo por receta: ${opciones.unidadesBase} unidades y se permiten ${max}`)
    }
    return errores
}
