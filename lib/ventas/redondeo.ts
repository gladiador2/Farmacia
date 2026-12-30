// Redondeo del total a favor del cliente (Resolución SEDECO 347/2014): al múltiplo de 50 guaraníes de abajo. Es la cuenta
// que hace xmlgen con la factura (`dRedon`): la venta, el ticket y la devolución la repiten para que lo que se cobra o se
// devuelve sea lo que dice el documento. Puro: lo usan el servidor y la pantalla de venta.

/** Lo que se le resta al total, de 0 a 49. `activo` es el ajuste «Redondeo SEDECO» de la factura electrónica. */
export function redondeoDe(total: number, activo: boolean): number {
    // Un total de menos de 50 Gs. quedaría en cero: se cobra (y se factura) como está.
    return activo && total >= 50 ? total % 50 : 0
}
