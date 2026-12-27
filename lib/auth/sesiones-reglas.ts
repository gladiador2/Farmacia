// Reglas puras de vigencia de una sesión (sección 7.2). Sin base de datos.
export type MotivoRevocacion = 'salida' | 'expirada' | 'inactividad' | 'clave_cambiada' | 'usuario_desactivado' | 'administrador'

export interface DatosVigencia {
    revocadaEn: Date | null
    expiraEn: Date
    ultimaActividadEn: Date
    inactividadMinutos: number
    usuarioActivo: boolean
    versionSesion: number
    versionUsuario: number
}

export type Decision =
    | { vigente: true }
    | { vigente: false; codigo: 'NO_AUTENTICADO' | 'SESION_EXPIRADA'; revocar: MotivoRevocacion | null }

export function vencimientoPorInactividad(ultimaActividadEn: Date, inactividadMinutos: number): Date {
    return new Date(ultimaActividadEn.getTime() + inactividadMinutos * 60_000)
}

export function decidirExpiracion(s: DatosVigencia, ahora: Date): Decision {
    if (s.revocadaEn !== null) return { vigente: false, codigo: 'NO_AUTENTICADO', revocar: null }
    if (ahora.getTime() >= s.expiraEn.getTime()) return { vigente: false, codigo: 'SESION_EXPIRADA', revocar: 'expirada' }
    if (ahora.getTime() >= vencimientoPorInactividad(s.ultimaActividadEn, s.inactividadMinutos).getTime()) {
        return { vigente: false, codigo: 'SESION_EXPIRADA', revocar: 'inactividad' }
    }
    if (!s.usuarioActivo) return { vigente: false, codigo: 'NO_AUTENTICADO', revocar: 'usuario_desactivado' }
    if (s.versionSesion !== s.versionUsuario) return { vigente: false, codigo: 'NO_AUTENTICADO', revocar: 'clave_cambiada' }
    return { vigente: true }
}

/** Renovar la actividad solo si pasaron más de 60 s (evita una escritura por pedido). */
export function debeRenovar(ultimaActividadEn: Date, ahora: Date): boolean {
    return ahora.getTime() - ultimaActividadEn.getTime() > 60_000
}
