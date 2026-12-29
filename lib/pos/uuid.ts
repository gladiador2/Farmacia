/**
 * UUID v4 para las claves de reintento (venta, ingreso, devolución). No usa `crypto.randomUUID` a propósito: el
 * navegador solo lo da en https o en localhost, y el POS se abre por `http://` desde las otras PC de la farmacia.
 */
export function uuidNuevo(): string {
    const b = crypto.getRandomValues(new Uint8Array(16))
    b[6] = ((b[6] ?? 0) & 0x0f) | 0x40
    b[8] = ((b[8] ?? 0) & 0x3f) | 0x80
    const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
    return [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20)].join('-')
}
