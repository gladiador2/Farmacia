export function hoyParaguay(ahora?: Date): string {
    const fecha = ahora ?? new Date()
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Asuncion' }).format(fecha)
}
