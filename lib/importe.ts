// Un importe en guaraníes mientras se escribe: con los puntos de miles se ve enseguida un cero de más o de menos.
import { money } from './format.ts'

/** Lo escrito con los puntos en su lugar. Con `conSigno`, también un menos adelante. */
export function escribirImporte(texto: string, conSigno = false): string {
    const digitos = texto.replace(/\D/g, '')
    const signo = conSigno && texto.trimStart().startsWith('-') ? '-' : ''
    return signo + (digitos === '' ? '' : money(Number(digitos)))
}

/** El número escrito, o null si todavía no hay ninguno. */
export const leerImporte = (texto: string): number | null => (/\d/.test(texto) ? Number(texto.replace(/\./g, '')) : null)

/** Dónde va el cursor para que detrás sigan quedando los mismos dígitos, siempre antes del punto: borrar saca un dígito, no el punto. */
export function cursorDeImporte(texto: string, digitosDetras: number): number {
    let lugar = texto.length
    for (let faltan = digitosDetras; faltan > 0 && lugar > 0; lugar--) if (/\d/.test(texto[lugar - 1])) faltan--
    return texto[lugar - 1] === '.' ? lugar - 1 : lugar
}
