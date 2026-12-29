// NUEVO en farmacia (no existe en BackendApp).
// De qué dirección viene cada pedido: la guarda la bitácora y con ella se limitan los intentos de ingreso.
//
// X-Forwarded-For es una lista. Cada proxy agrega al final la dirección de quien se conectó a él; lo que está antes lo
// pudo escribir el navegador, así que la primera no identifica a nadie. `anotarConexiones` hace lo mismo que un proxy:
// agrega al final la dirección de quien se conectó a este servidor, que sale de la conexión y no de lo que diga el pedido.
import diagnosticsChannel from 'node:diagnostics_channel';
import type { IncomingMessage } from 'node:http';
import type { Socket } from 'node:net';
import { estadoGlobal } from '../utils/global.ts';

const LARGO_MAXIMO = 64;

/** Cuántos proxies hay delante del servidor (SIFEN_PROXIES_CONFIABLES); null si no se definió. */
function proxiesConfiables(): number | null {
  const n = Number(process.env['SIFEN_PROXIES_CONFIABLES']);
  return Number.isInteger(n) && n > 0 ? n : null;
}

const esDeEstaPc = (ip: string): boolean => ip === '::1' || ip.startsWith('127.');

/**
 * La dirección del cliente. Sin SIFEN_PROXIES_CONFIABLES es la última que no sea de esta misma PC: quien se conectó
 * directamente o, si hay un proxy en la PC del servidor, la que agregó ese proxy. Con proxies en otras máquinas hay
 * que decir cuántos son, porque desde acá no se distinguen de un cliente de la red.
 */
export function ipDePeticion(peticion: Request): string | undefined {
  const cadena = (peticion.headers.get('x-forwarded-for') ?? '')
    .split(',')
    .map((x) => x.trim().replace(/^::ffff:(?=\d+\.)/i, ''))
    .filter((x) => x !== '');
  const proxies = proxiesConfiables();
  const ip = proxies === null
    ? (cadena.findLast((x) => !esDeEstaPc(x)) ?? cadena.at(-1))
    : cadena[Math.max(0, cadena.length - 1 - proxies)];
  return ip?.slice(0, LARGO_MAXIMO);
}

/**
 * Desde que se llama (instrumentation.ts, al arrancar), cada pedido que recibe el proceso lleva al final de
 * X-Forwarded-For la dirección de quien se conectó. Next.js no la da en las rutas: solo completa el encabezado si falta.
 */
export function anotarConexiones(): void {
  const estado = estadoGlobal('conexiones', () => ({ anotando: false }));
  if (estado.anotando) return;
  estado.anotando = true;
  diagnosticsChannel.subscribe('http.server.request.start', (mensaje) => {
    const { request, socket } = mensaje as { request?: IncomingMessage; socket?: Socket };
    // Un error acá tumbaría el servidor en cada pedido: Node no garantiza la forma de este aviso entre versiones.
    if (!request?.headers || !socket?.remoteAddress) return;
    const previas = request.headers['x-forwarded-for'];
    request.headers['x-forwarded-for'] = [previas, socket.remoteAddress].flat().filter(Boolean).join(', ');
  });
}
