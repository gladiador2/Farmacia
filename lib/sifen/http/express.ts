// NUEVO en farmacia (no existe en BackendApp).
// El subconjunto de Express que usan las rutas copiadas de BackendApp (lib/sifen/rutas): Router con get, post, put,
// delete y use; req.params, query, body, ip; res.status, type, json, send, setHeader, removeHeader y locals. Así esas
// rutas quedan iguales a las de BackendApp salvo el import. `despachar` recibe la petición de Next.js (Request de la
// API Fetch) y devuelve su Response.
import { ipDePeticion } from '../seguridad/ip.ts';

export type Query = Record<string, string | string[]>;

/** Lo que alcanza quien pide, dicho en establecimientos: el motor no sabe de sucursales. */
export interface AlcanceSifen {
  /** Ve todos, también los que no son de ninguna sucursal. */
  todas: boolean;
  visibles: readonly string[];
  /** El que muestran las listas si no se pide otro; null = todos los que ve. */
  actual: string | null;
  /** El único donde puede cancelar, corregir, inutilizar…; null = ninguno. */
  opera: string | null;
}

/** Sesión del POS que llega al motor (sección 7.3). Se define acá para que lib/sifen no importe de lib/auth. */
export interface SesionSifen {
  usuarioId: number;
  permisos: ReadonlySet<string>;
  debeCambiarClave: boolean;
  /** null = sin límite: hay una sola sucursal. */
  alcance: AlcanceSifen | null;
}

/** Una ruta registrada ('GET /documentos/:id') y los parámetros con los que atiende un pedido. */
export interface RutaResuelta {
  ruta: string;
  params: Record<string, string>;
}

export interface Request {
  method: string;
  /** Ruta dentro de la API, sin el prefijo /api/sifen (p. ej. /documentos/5/kude). */
  path: string;
  /** Ruta completa con la consulta, como la recibió el servidor. */
  originalUrl: string;
  params: Record<string, string>;
  query: Query;
  body: unknown;
  ip: string | undefined;
  headers: Headers;
  /** Sesión del POS (null o ausente: sin sesión). */
  sesion?: SesionSifen | null;
  /** La ruta que lo va a atender, para lo que corre antes que ella (null: ninguna). */
  ruta: RutaResuelta | null;
}

export interface Response {
  locals: Record<string, unknown>;
  statusCode: number;
  status(codigo: number): Response;
  type(tipo: string): Response;
  setHeader(nombre: string, valor: string): Response;
  removeHeader(nombre: string): Response;
  json(datos: unknown): void;
  send(cuerpo: string | Buffer | Uint8Array): void;
}

export type NextFunction = (error?: unknown) => void;
export type RequestHandler = (req: Request, res: Response, next: NextFunction) => unknown;
export type ErrorRequestHandler = (error: unknown, req: Request, res: Response, next: NextFunction) => void;

type Metodo = 'GET' | 'POST' | 'PUT' | 'DELETE';

interface Capa {
  metodo: Metodo | null;
  patron: string[] | null;
  pasos: RequestHandler[];
  subrouter: Router | null;
}

export interface Router {
  get(ruta: string, ...pasos: RequestHandler[]): Router;
  post(ruta: string, ...pasos: RequestHandler[]): Router;
  put(ruta: string, ...pasos: RequestHandler[]): Router;
  delete(ruta: string, ...pasos: RequestHandler[]): Router;
  use(destino: Router | RequestHandler): Router;
  /** Las rutas registradas, en orden. */
  rutas(): string[];
  /** Qué ruta atiende ese pedido: la misma que elige `manejar`. */
  resolver(metodo: string, path: string): RutaResuelta | null;
  /** Corre la petición; `false` si ninguna ruta la atendió. */
  manejar(req: Request, res: RespuestaInterna): Promise<boolean>;
}

function segmentos(ruta: string): string[] {
  return ruta.split('/').filter((s) => s !== '');
}

function coincide(patron: string[], partes: string[]): Record<string, string> | null {
  if (patron.length !== partes.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < patron.length; i++) {
    const p = patron[i] as string;
    const valor = partes[i] as string;
    if (p.startsWith(':')) {
      try {
        params[p.slice(1)] = decodeURIComponent(valor);
      } catch {
        return null;
      }
    } else if (p !== valor) {
      return null;
    }
  }
  return params;
}

const nombreDeRuta = (metodo: Metodo | null, patron: string[]): string => `${metodo ?? ''} /${patron.join('/')}`;

/** Corre los pasos en orden. `true` si alguno terminó la petición; `false` si todos llamaron a next(). */
async function correrPasos(pasos: RequestHandler[], req: Request, res: RespuestaInterna): Promise<boolean> {
  for (const paso of pasos) {
    let siguiente = false;
    let error: unknown;
    await paso(req, res, (e?: unknown) => {
      siguiente = true;
      error = e;
    });
    if (error !== undefined) throw error;
    if (res.terminada || !siguiente) return true;
  }
  return false;
}

export function Router(): Router {
  const capas: Capa[] = [];
  const agregar = (metodo: Metodo, ruta: string, pasos: RequestHandler[]): Router => {
    capas.push({ metodo, patron: segmentos(ruta), pasos, subrouter: null });
    return router;
  };
  const router: Router = {
    get: (ruta, ...pasos) => agregar('GET', ruta, pasos),
    post: (ruta, ...pasos) => agregar('POST', ruta, pasos),
    put: (ruta, ...pasos) => agregar('PUT', ruta, pasos),
    delete: (ruta, ...pasos) => agregar('DELETE', ruta, pasos),
    use(destino) {
      if (typeof destino === 'function') capas.push({ metodo: null, patron: null, pasos: [destino], subrouter: null });
      else capas.push({ metodo: null, patron: null, pasos: [], subrouter: destino });
      return router;
    },
    rutas: () => capas.flatMap((c) => c.subrouter?.rutas() ?? (c.patron === null ? [] : [nombreDeRuta(c.metodo, c.patron)])),
    resolver(metodo, path) {
      const partes = segmentos(path);
      for (const capa of capas) {
        if (capa.subrouter !== null) {
          const r = capa.subrouter.resolver(metodo, path);
          if (r !== null) return r;
        } else if (capa.patron !== null && capa.metodo === metodo) {
          const params = coincide(capa.patron, partes);
          if (params !== null) return { ruta: nombreDeRuta(capa.metodo, capa.patron), params };
        }
      }
      return null;
    },
    async manejar(req, res) {
      const partes = segmentos(req.path);
      for (const capa of capas) {
        if (capa.subrouter !== null) {
          if (await capa.subrouter.manejar(req, res)) return true;
          continue;
        }
        if (capa.metodo !== null && capa.metodo !== req.method) continue;
        if (capa.patron !== null) {
          const params = coincide(capa.patron, partes);
          if (params === null) continue;
          req.params = params;
        }
        if (await correrPasos(capa.pasos, req, res)) return true;
      }
      return false;
    },
  };
  return router;
}

// --- Respuesta ---

export interface RespuestaInterna extends Response {
  terminada: boolean;
  aResponse(): globalThis.Response;
}

function crearRespuesta(): RespuestaInterna {
  const cabeceras = new Headers({ 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' });
  let cuerpo: string | Uint8Array<ArrayBuffer> | null = null;
  const res: RespuestaInterna = {
    locals: {},
    statusCode: 200,
    terminada: false,
    status(codigo) {
      res.statusCode = codigo;
      return res;
    },
    type(tipo) {
      cabeceras.set('Content-Type', tipo);
      return res;
    },
    setHeader(nombre, valor) {
      cabeceras.set(nombre, valor);
      return res;
    },
    removeHeader(nombre) {
      cabeceras.delete(nombre);
      return res;
    },
    json(datos) {
      cabeceras.set('Content-Type', 'application/json; charset=utf-8');
      cuerpo = JSON.stringify(datos);
      res.terminada = true;
    },
    send(valor) {
      if (!cabeceras.has('Content-Type')) {
        cabeceras.set('Content-Type', typeof valor === 'string' ? 'text/plain; charset=utf-8' : 'application/octet-stream');
      }
      cuerpo = typeof valor === 'string' ? valor : new Uint8Array(valor);
      res.terminada = true;
    },
    aResponse() {
      return new globalThis.Response(cuerpo, { status: res.statusCode, headers: cabeceras });
    },
  };
  return res;
}

// --- Petición ---

const LIMITE_CUERPO_BYTES = 2 * 1024 * 1024;
const METODOS: readonly string[] = ['GET', 'POST', 'PUT', 'DELETE'];

/** Error con el `type` que usa body-parser de Express: manejarErrorV1 lo traduce igual que en BackendApp. */
class ErrorCuerpo extends Error {
  readonly type: 'entity.parse.failed' | 'entity.too.large';
  constructor(tipo: 'entity.parse.failed' | 'entity.too.large') {
    super(tipo === 'entity.too.large' ? 'Cuerpo demasiado grande' : 'Cuerpo JSON inválido');
    this.type = tipo;
  }
}

function leerConsulta(url: URL): Query {
  const consulta: Query = {};
  for (const [clave, valor] of url.searchParams) {
    const anterior = consulta[clave];
    if (anterior === undefined) consulta[clave] = valor;
    else consulta[clave] = Array.isArray(anterior) ? [...anterior, valor] : [anterior, valor];
  }
  return consulta;
}

/** Como express.json(): solo con Content-Type JSON; sin cuerpo queda `undefined`. */
async function leerCuerpo(peticion: globalThis.Request): Promise<unknown> {
  const tipo = peticion.headers.get('content-type') ?? '';
  if (!/^application\/([a-z0-9.+-]*\+)?json\b/i.test(tipo)) return undefined;
  const largo = Number(peticion.headers.get('content-length') ?? '0');
  if (largo > LIMITE_CUERPO_BYTES) throw new ErrorCuerpo('entity.too.large');
  const texto = await peticion.text();
  if (Buffer.byteLength(texto, 'utf8') > LIMITE_CUERPO_BYTES) throw new ErrorCuerpo('entity.too.large');
  if (texto.trim() === '') return undefined;
  try {
    return JSON.parse(texto) as unknown;
  } catch {
    throw new ErrorCuerpo('entity.parse.failed');
  }
}

export interface OpcionesDespacho {
  router: Router;
  /** Prefijo de la API dentro del sitio, p. ej. /api/sifen. */
  prefijo: string;
  /** Lo que se corre antes de leer el cuerpo; si devuelve un error, se responde con él. */
  verificar: (peticion: globalThis.Request) => unknown;
  manejarError: ErrorRequestHandler;
  noEncontrado: () => unknown;
  /** Sesión ya validada por la ruta de Next.js. */
  sesion?: SesionSifen | null;
}

/** Atiende una petición de Next.js con el router. */
export async function despachar(peticion: globalThis.Request, o: OpcionesDespacho): Promise<globalThis.Response> {
  const url = new URL(peticion.url);
  const ruta = url.pathname.startsWith(o.prefijo) ? url.pathname.slice(o.prefijo.length) || '/' : url.pathname;
  const req: Request = {
    method: peticion.method.toUpperCase(),
    path: ruta,
    originalUrl: url.pathname + url.search,
    params: {},
    query: leerConsulta(url),
    body: undefined,
    ip: ipDePeticion(peticion),
    headers: peticion.headers,
    sesion: o.sesion ?? null,
    ruta: o.router.resolver(peticion.method.toUpperCase(), ruta),
  };
  const res = crearRespuesta();
  try {
    const problema = o.verificar(peticion);
    if (problema !== null && problema !== undefined) throw problema;
    if (!METODOS.includes(req.method)) throw o.noEncontrado();
    if (req.method !== 'GET') req.body = await leerCuerpo(peticion);
    const atendida = await o.router.manejar(req, res);
    if (!atendida) throw o.noEncontrado();
    if (!res.terminada) throw new Error(`La ruta ${req.method} ${req.path} terminó sin responder`);
  } catch (e) {
    const limpia = crearRespuesta();
    o.manejarError(e, req, limpia, () => {});
    return limpia.aResponse();
  }
  return res.aResponse();
}
