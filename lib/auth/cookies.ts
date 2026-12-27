export const COOKIE_SESION = 'farmacia_sesion'

export function crearCookieSesion(token: string, expiraEn: Date, ahora: Date, https: boolean): string {
    const maxAge = Math.max(0, Math.floor((expiraEn.getTime() - ahora.getTime()) / 1000))
    return `${COOKIE_SESION}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${https ? '; Secure' : ''}`
}

export function borrarCookieSesion(https: boolean): string {
    return `${COOKIE_SESION}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${https ? '; Secure' : ''}`
}

/** Lee una cookie de la cabecera Cookie (entre varias). */
export function leerCookie(cabecera: string | null | undefined, nombre: string = COOKIE_SESION): string | null {
    if (!cabecera) return null
    for (const parte of cabecera.split(';')) {
        const i = parte.indexOf('=')
        if (i < 0) continue
        if (parte.slice(0, i).trim() === nombre) {
            const valor = parte.slice(i + 1).trim()
            return valor === '' ? null : valor
        }
    }
    return null
}
