// Cliente de la API del POS para el navegador (SPEC 7.4). Envoltorio { ok, data } | { ok, error }.
// Con 401 avisa a la interfaz con el evento `farmacia:sesion-terminada` (salvo cuando el 401 es una clave mal escrita:
// login, cambio de clave o autorización de supervisor) y guarda la hora de expiración por inactividad que manda el servidor.
// Con REQUIERE_SUCURSAL avisa con `farmacia:requiere-sucursal`, y se abre el diálogo para elegirla.
import type { SucursalRef } from './sucursales/alcance.ts'
import { cabeceraSucursal } from './sucursales/navegador.ts'

export const EVENTO_SESION_TERMINADA = 'farmacia:sesion-terminada'
export const EVENTO_INACTIVIDAD = 'farmacia:inactividad-expira'
export const EVENTO_REQUIERE_SUCURSAL = 'farmacia:requiere-sucursal'
export const CABECERA_INACTIVIDAD = 'X-Sesion-Inactividad-Expira'

export class ErrorApiPos extends Error {
    readonly codigo: string
    readonly status: number
    readonly detalles: unknown[]

    constructor(codigo: string, mensaje: string, status: number, detalles: unknown[] = []) {
        super(mensaje)
        this.name = 'ErrorApiPos'
        this.codigo = codigo
        this.status = status
        this.detalles = detalles
    }
}

/**
 * La API contestó con su error: se sabe qué pasó con el pedido. Si no (se cortó la conexión, contestó un intermediario
 * con 502 o 504, llegó media respuesta), puede que el servidor lo haya hecho igual: se reintenta con la misma clave.
 */
export function respondio(e: unknown): e is ErrorApiPos {
    return e instanceof ErrorApiPos && e.codigo !== SIN_RESPUESTA
}

const SIN_RESPUESTA = 'SIN_RESPUESTA'

type Envoltorio<T> = { ok: true; data: T } | { ok: false; error: { codigo: string; mensaje: string; detalles?: unknown[] } }

// Rutas donde un 401 puede ser CREDENCIALES_INVALIDAS: una clave mal escrita (la propia en el login o al cambiarla,
// la del supervisor en una autorización) no termina la sesión. Ahí solo cuentan los códigos de sesión (llamarApi).
const RUTAS_CON_CLAVE = ['/api/auth/login', '/api/auth/cambiar-clave', '/api/autorizaciones']
const CODIGOS_SESION = new Set(['NO_AUTENTICADO', 'SESION_EXPIRADA'])

function pideClave(ruta: string): boolean {
    return RUTAS_CON_CLAVE.some((r) => ruta === r || ruta.startsWith(`${r}?`) || ruta.startsWith(`${r}/`))
}

function avisarSesionTerminada(codigo: string): void {
    window.dispatchEvent(new CustomEvent(EVENTO_SESION_TERMINADA, { detail: codigo }))
}

/** Por qué hay que elegir la sucursal, y cuáles se pueden elegir. */
export interface PedidoSucursal {
    mensaje: string
    sucursales: SucursalRef[]
}

/** Llamar después de cada respuesta de la API (también la usa lib/sifen-api.ts). */
export function revisarRespuesta(respuesta: Response, ruta: string): void {
    if (typeof window === 'undefined') return
    const expira = respuesta.headers.get(CABECERA_INACTIVIDAD)
    if (expira) window.dispatchEvent(new CustomEvent(EVENTO_INACTIVIDAD, { detail: expira }))
    if (respuesta.status === 401 && !pideClave(ruta)) avisarSesionTerminada('NO_AUTENTICADO')
}

export async function llamarApi<T>(metodo: 'GET' | 'POST' | 'PUT' | 'DELETE', ruta: string, cuerpo?: unknown): Promise<T> {
    const init: RequestInit = { method: metodo, headers: cabeceraSucursal(), credentials: 'same-origin' }
    if (cuerpo !== undefined) {
        init.headers = { ...cabeceraSucursal(), 'Content-Type': 'application/json' }
        init.body = JSON.stringify(cuerpo)
    }
    const respuesta = await fetch(ruta, init)
    revisarRespuesta(respuesta, ruta)
    let json: Envoltorio<T>
    try {
        json = (await respuesta.json()) as Envoltorio<T>
    } catch {
        throw new ErrorApiPos(SIN_RESPUESTA, `Respuesta inesperada del servidor (HTTP ${respuesta.status})`, respuesta.status)
    }
    if (!json.ok) {
        const { codigo, mensaje, detalles = [] } = json.error
        if (respuesta.status === 401 && pideClave(ruta) && CODIGOS_SESION.has(codigo) && typeof window !== 'undefined') avisarSesionTerminada(codigo)
        if (codigo === 'REQUIERE_SUCURSAL' && typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent<PedidoSucursal>(EVENTO_REQUIERE_SUCURSAL, { detail: { mensaje, sucursales: detalles as SucursalRef[] } }))
        }
        throw new ErrorApiPos(codigo, mensaje, respuesta.status, detalles)
    }
    return json.data
}

/** Ruta local segura para volver después del login (evita redirecciones a otros sitios). */
export function rutaLocal(volver: string | null | undefined): string {
    if (!volver || !volver.startsWith('/') || volver.startsWith('//') || volver.startsWith('/\\') || volver.startsWith('/login')) return '/'
    return volver
}
