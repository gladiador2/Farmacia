// Las cuentas de la pantalla «Facturación»: qué días abarca cada período y qué dice lo que agrupó la base.
import type { EstadoDocumento } from '../sifen/domain/contratos.ts'
import type { FiltrosResumen, RenglonResumen } from '../sifen/repositorios/resumen.ts'

export type Rango = Pick<FiltrosResumen, 'desde' | 'hasta' | 'por'>

export const PERIODOS = [
    { valor: 'hoy', texto: 'Hoy' },
    { valor: 'ultimos_7', texto: 'Últimos 7 días' },
    { valor: 'ultimos_30', texto: 'Últimos 30 días' },
    { valor: 'este_mes', texto: 'Este mes' },
    { valor: 'mes_pasado', texto: 'Mes pasado' },
    { valor: 'este_anio', texto: 'Este año' },
] as const
export type Periodo = (typeof PERIODOS)[number]['valor']

/** El día que cae `n` días después (o antes) de un «AAAA-MM-DD». */
function sumarDias(dia: string, n: number): string {
    const d = new Date(`${dia}T00:00:00Z`)
    d.setUTCDate(d.getUTCDate() + n)
    return d.toISOString().slice(0, 10)
}

const primeroDelMes = (dia: string): string => `${dia.slice(0, 7)}-01`

/** Los días de un período, contando desde `hoy`. El año va por mes: un gráfico con 365 barras no se lee. */
export function rangoDe(periodo: Periodo, hoy: string): Rango {
    switch (periodo) {
        case 'hoy': return { desde: hoy, hasta: hoy, por: 'dia' }
        case 'ultimos_7': return { desde: sumarDias(hoy, -6), hasta: hoy, por: 'dia' }
        case 'ultimos_30': return { desde: sumarDias(hoy, -29), hasta: hoy, por: 'dia' }
        case 'este_mes': return { desde: primeroDelMes(hoy), hasta: hoy, por: 'dia' }
        case 'mes_pasado': {
            const ultimo = sumarDias(primeroDelMes(hoy), -1)
            return { desde: primeroDelMes(ultimo), hasta: ultimo, por: 'dia' }
        }
        case 'este_anio': return { desde: `${hoy.slice(0, 4)}-01-01`, hasta: hoy, por: 'mes' }
    }
}

export type Grupo = 'approved' | 'contingency' | 'rejected' | 'annulled'

/** Mapa de PLAN 8.3: el estado del motor en cuatro grupos para la interfaz. */
export function grupoDe(estado: EstadoDocumento): Grupo {
    if (estado === 'aprobado' || estado === 'aprobado_observacion') return 'approved'
    if (estado === 'pendiente' || estado === 'enviando' || estado === 'en_lote') return 'contingency'
    if (estado === 'cancelado' || estado === 'inutilizado') return 'annulled'
    return 'rejected'
}

/** Las facturas aprobadas de un día o de un mes: una barra del gráfico. */
export interface PuntoFacturacion {
    periodo: string
    cantidad: number
    total: number
}

export interface ResumenFacturacion {
    emitidos: number
    cantidadFacturas: number
    cantidadNotas: number
    /** Montos aprobados por SIFEN; `facturado` es la diferencia. */
    facturas: number
    notasCredito: number
    facturado: number
    porGrupo: Record<Grupo, number>
    serie: PuntoFacturacion[]
}

const NOTA_CREDITO = 5

export function resumirFacturacion(renglones: RenglonResumen[], rango: Rango): ResumenFacturacion {
    const porGrupo: Record<Grupo, number> = { approved: 0, contingency: 0, rejected: 0, annulled: 0 }
    // Todos los días del período, también los que no tuvieron ventas.
    const serie = new Map<string, PuntoFacturacion>()
    for (let dia = rango.desde; dia <= rango.hasta; dia = sumarDias(dia, 1)) {
        const periodo = rango.por === 'dia' ? dia : dia.slice(0, 7)
        if (!serie.has(periodo)) serie.set(periodo, { periodo, cantidad: 0, total: 0 })
    }
    const r = { cantidadFacturas: 0, cantidadNotas: 0, facturas: 0, notasCredito: 0 }
    for (const { periodo, tipoDocumento, estado, cantidad, total } of renglones) {
        const grupo = grupoDe(estado)
        const esNota = tipoDocumento === NOTA_CREDITO
        porGrupo[grupo] += cantidad
        r[esNota ? 'cantidadNotas' : 'cantidadFacturas'] += cantidad
        if (grupo !== 'approved') continue
        r[esNota ? 'notasCredito' : 'facturas'] += total
        const punto = serie.get(periodo)
        if (esNota || !punto) continue
        punto.cantidad += cantidad
        punto.total += total
    }
    return { ...r, emitidos: r.cantidadFacturas + r.cantidadNotas, facturado: r.facturas - r.notasCredito, porGrupo, serie: [...serie.values()] }
}

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']

/** Debajo de una barra: «05/03», o «mar» si la barra es un mes. */
export function etiquetaPeriodo(periodo: string): string {
    const [, mes, dia] = periodo.split('-')
    return dia ? `${dia}/${mes}` : MESES[Number(mes) - 1].slice(0, 3)
}

/** El nombre entero: «05/03/2026» o «marzo de 2026». */
export function nombrePeriodo(periodo: string): string {
    const [anio, mes, dia] = periodo.split('-')
    return dia ? `${dia}/${mes}/${anio}` : `${MESES[Number(mes) - 1]} de ${anio}`
}

const MAXIMO_ETIQUETAS = 8

/** Si la barra `i` de `n` lleva su fecha abajo: una cada tantas para que no se pisen, contando desde la última. */
export const llevaEtiqueta = (i: number, n: number): boolean => (n - 1 - i) % Math.ceil(n / MAXIMO_ETIQUETAS) === 0
