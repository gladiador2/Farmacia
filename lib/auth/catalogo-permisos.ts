export const PERMISOS = {
    'ventas.crear': 'Cobrar ventas (emite el comprobante)',
    'ventas.ver': 'Ver ventas y reimprimir ticket y KuDE',
    'ventas.anular': 'Anular ventas (cancela la factura electrónica)',
    'ventas.descuento': 'Aplicar descuentos hasta el máximo de los ajustes',
    'ventas.cambiar_lote': 'Vender un lote distinto del sugerido por FEFO',
    'devoluciones.crear': 'Registrar devoluciones con nota de crédito',
    'caja.operar': 'Abrir la caja, cerrarla con su arqueo y anotar ingresos y retiros de efectivo',
    'caja.ver': 'Ver lo que tiene que haber con la caja abierta y los arqueos de todos',
    'articulos.ver': 'Ver catálogo, stock, lotes y alertas',
    'articulos.editar': 'Crear y editar artículos, presentaciones, precios y códigos de barra',
    'stock.recibir': 'Ingresar mercadería (lotes)',
    'stock.ajustar': 'Ajustes de inventario y bajas',
    'lotes.cambiar_estado': 'Poner o quitar cuarentena, bloquear o retirar lotes',
    'farmacia.controlados.dispensar': 'Dispensar medicamentos controlados o autorizar su dispensa',
    'farmacia.controlados.auditar': 'Ver y exportar el libro de controlados y las recetas; verificar su integridad',
    'farmacia.controlados.ajustar': 'Ajustes y bajas de stock de medicamentos controlados',
    'comprobantes.configurar': 'Personalizar el ticket, el logo y el formato del KuDE',
    'facturacion_electronica.ver': 'Ver documentos electrónicos y la configuración (sin secretos)',
    'facturacion_electronica.emitir': 'Emitir documentos a mano por la API SIFEN (fuera de la venta)',
    'facturacion_electronica.anular': 'Cancelar, inutilizar, corregir y reenviar documentos',
    'facturacion_electronica.configurar': 'Emisor, establecimientos, timbrados, numeración, certificado, CSC y ambiente',
    'facturacion_electronica.sistema': 'Ver salud, registros y llamadas a SIFEN',
    'sucursales.ver_todas': 'Ver los datos de todas las sucursales, no solo de las asignadas',
    'sucursales.administrar': 'Crear y editar sucursales y elegir en cuáles trabaja cada usuario',
    'usuarios.administrar': 'Usuarios, roles y permisos',
    'auditoria.ver': 'Ver la bitácora',
    'ajustes.editar': 'Ajustes del POS: alertas, recetas, sesión y facturación en la venta',
} as const

export type Permiso = keyof typeof PERMISOS

export const ROL_ADMINISTRADOR = 'administrador'

export function permisosEfectivos(
    roles: readonly string[],
    deRoles: readonly Permiso[],
    excepciones: readonly { permiso: Permiso; concedido: boolean }[]
): Set<Permiso> {
    if (roles.includes(ROL_ADMINISTRADOR)) {
        return new Set(Object.keys(PERMISOS) as Permiso[])
    }
    const concedidos = new Set<Permiso>([...deRoles])
    for (const ex of excepciones) {
        if (ex.concedido) {
            concedidos.add(ex.permiso)
        } else {
            concedidos.delete(ex.permiso)
        }
    }
    return new Set([...concedidos].filter((p) => p in PERMISOS))
}
