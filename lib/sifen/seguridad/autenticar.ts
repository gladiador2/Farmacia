// REEMPLAZO para farmacia de BackendApp src/seguridad/autenticar.ts.
// El actor es el usuario de la sesión del POS (req.sesion, la pone app/api/sifen/[...ruta]/route.ts); sin sesión,
// el sistema. Farmacia no usa tokens de integración (token_id siempre NULL).
import type { Actor } from '../domain/actor.ts';
import { ErrorApi } from '../domain/errores.ts';
import type { Request, RequestHandler } from '../http/express.ts';

export function actorDe(req: Request): Actor {
  return { usuarioId: req.sesion?.usuarioId ?? null, tokenId: null };
}

/** Todo lo que llega a /api/sifen sale de la interfaz del POS. */
export function origenDe(_req: Request): 'integracion' | 'interfaz' {
  return 'interfaz';
}

export const autenticarOpcional: RequestHandler = (_req, _res, next) => {
  next();
};

const HOSTS_LOCALES = ['localhost', '127.0.0.1', '[::1]'];

/** Hosts aceptados: los locales más los de SIFEN_HOSTS_PERMITIDOS (separados por comas, sin puerto). */
function hostsPermitidos(): string[] {
  const extra = (process.env['SIFEN_HOSTS_PERMITIDOS'] ?? '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter((h) => h !== '');
  return [...HOSTS_LOCALES, ...extra];
}

function sinPermiso(mensaje: string): ErrorApi {
  return new ErrorApi('SIN_PERMISO', mensaje);
}

/**
 * Mientras no haya usuarios, la API SIFEN solo acepta pedidos de esta misma PC o de los hosts de
 * SIFEN_HOSTS_PERMITIDOS, y rechaza los que un navegador hace desde otra página (CSRF) o con un nombre de dominio que
 * apunta a esta PC (DNS rebinding). No reemplaza la autenticación: el servidor no debe quedar expuesto a la red.
 */
export function verificarPeticion(peticion: globalThis.Request): ErrorApi | null {
  const host = (peticion.headers.get('host') ?? '').toLowerCase();
  const nombre = host.startsWith('[') ? host.slice(0, host.indexOf(']') + 1) : (host.split(':')[0] ?? '');
  if (!hostsPermitidos().includes(nombre)) {
    return sinPermiso(`La API de facturación solo acepta pedidos locales (host «${nombre}» no permitido; ver SIFEN_HOSTS_PERMITIDOS).`);
  }
  const sitio = peticion.headers.get('sec-fetch-site');
  if (sitio === 'cross-site' || sitio === 'same-site') {
    return sinPermiso('La API de facturación no acepta pedidos de otros sitios.');
  }
  const origen = peticion.headers.get('origin');
  if (origen !== null) {
    let hostDeOrigen: string | null = null;
    try {
      hostDeOrigen = new URL(origen).host.toLowerCase();
    } catch {
      hostDeOrigen = null;
    }
    if (hostDeOrigen !== host) return sinPermiso('La API de facturación no acepta pedidos de otros sitios.');
  }
  return null;
}
