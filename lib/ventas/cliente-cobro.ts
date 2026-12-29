// Cliente de la factura en el cobro (SPEC 5.3). Puro: lo usa la pantalla de venta. Acá solo se mira que no falte nada;
// el RUC y su dígito verificador los valida el servidor.
import type { PedidoVentaEntrada } from './esquemas.ts'

/** Lo que el cajero escribió, tal cual. */
export interface DatosCliente {
    tipo: 'ruc' | 'ci'
    documento: string
    nombre: string
}

export interface ClienteCobro {
    /** null sin `error`: no se cargó ningún dato y la factura sale innominada. */
    cliente: NonNullable<PedidoVentaEntrada['cliente']> | null
    error: string | null
}

const MINIMO_NOMBRE = 4 // el de SIFEN (`esquemaClienteMinimo`)

/** El cliente que va en el pedido, o qué le falta: lo que el cajero escribió nunca se descarta en silencio. */
export function clienteDelCobro(datos: DatosCliente): ClienteCobro {
    const documento = datos.documento.replace(/[.\s]/g, '')
    const nombre = datos.nombre.trim()
    const falta = (error: string): ClienteCobro => ({ cliente: null, error })
    if (documento === '' && nombre === '') return { cliente: null, error: null }
    if (documento === '') {
        return falta(`Falta ${datos.tipo === 'ruc' ? 'el RUC' : 'el número de cédula'} del cliente: completalo, o borrá el nombre para que la factura salga sin nombre.`)
    }
    if (nombre === '') {
        return falta(`Falta el nombre o razón social del cliente: completalo, o borrá ${datos.tipo === 'ruc' ? 'el RUC' : 'la cédula'} para que la factura salga sin nombre.`)
    }
    if (nombre.length < MINIMO_NOMBRE) return falta(`El nombre o razón social del cliente tiene que tener al menos ${MINIMO_NOMBRE} caracteres.`)
    return { cliente: datos.tipo === 'ruc' ? { ruc: documento, nombre } : { documento, documentoTipo: 1, nombre }, error: null }
}
