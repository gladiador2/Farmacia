// Cómo se escriben los montos, las fechas y las cantidades. En un solo lugar: el mismo dato se ve igual en todas las pantallas.

export const money = (amount: number) => new Intl.NumberFormat('es-PY', { maximumFractionDigits: 0 }).format(amount)

const enParaguay = (hora: Intl.DateTimeFormatOptions = {}) =>
    new Intl.DateTimeFormat('es-PY', { timeZone: 'America/Asuncion', day: '2-digit', month: '2-digit', year: 'numeric', hourCycle: 'h23', ...hora })
const FECHA = enParaguay()
const FECHA_HORA = enParaguay({ hour: '2-digit', minute: '2-digit' })
const FECHA_HORA_SEGUNDOS = enParaguay({ hour: '2-digit', minute: '2-digit', second: '2-digit' })

/** Un día «AAAA-MM-DD» (vencimientos, timbrado): 31/07/2027. */
export const fechaDia = (dia: string): string => dia.split('-').reverse().join('/')

/** El mes de un día «AAAA-MM-DD», como sale en la caja del medicamento y en el ticket: 07/2027. */
export const mesAnio = (dia: string): string => fechaDia(dia).slice(3)

/** El día de un instante (ISO) en Paraguay: 29/12/2026. */
export const fechaDe = (iso: string): string => FECHA.format(new Date(iso))

/** Un instante (ISO) en Paraguay: 29/12/2026 14:30. */
export const fechaHora = (iso: string): string => FECHA_HORA.format(new Date(iso)).replace(',', '')

/** Lo mismo con segundos, para seguir el orden de lo que pasó: 29/12/2026 14:30:05. */
export const fechaHoraSegundos = (iso: string): string => FECHA_HORA_SEGUNDOS.format(new Date(iso)).replace(',', '')

const SIN_TILDE: Record<string, string> = { á: 'a', é: 'e', í: 'i', ó: 'o', ú: 'u' }

function pluralEnMinusculas(p: string): string {
    if (p === 'pen') return 'pens' // la lapicera de insulina
    // Medidas (ml, mg, mcg), abreviaturas con punto y lo que ya termina en «s» quedan igual.
    if (p.length <= 2 || !/[aeiouáéíóú]/.test(p) || !/[a-zñáéíóú]$/.test(p) || /[sx]$/.test(p)) return p
    if (/[aeiouáéíóú]$/.test(p)) return `${p}s`
    if (/[áéíóú]n$/.test(p)) return `${p.slice(0, -2)}${SIN_TILDE[p.slice(-2, -1)]}nes`
    if (p.endsWith('z')) return `${p.slice(0, -1)}ces`
    return /[lnrdj]$/.test(p) ? `${p}es` : `${p}s`
}

/** Plural de un nombre, incluida la unidad base que escribió la farmacia («comprimido», «ml», «frasco ampolla»). */
export function plural(nombre: string): string {
    const [palabra, ...resto] = nombre.split(' ')
    const p = pluralEnMinusculas(palabra.toLocaleLowerCase('es'))
    const igualQueAntes = palabra === palabra.toLocaleUpperCase('es') ? p.toLocaleUpperCase('es') : `${palabra.slice(0, 1)}${p.slice(1)}`
    return [igualQueAntes, ...resto].join(' ')
}

/** La cantidad con su nombre: «1 línea», «2 líneas». */
export const contar = (n: number, uno: string, varios: string = plural(uno)): string => `${money(n)} ${n === 1 ? uno : varios}`
