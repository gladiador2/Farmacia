// Semáforo de SIFEN: el estado de los servicios que publica la DNIT en https://semaforo-sifen.dnit.gov.py/semaforo/.
// La página pública lee https://semaforo-sifen.dnit.gov.py/semafororest/estado, que no habilita CORS: por eso la
// consulta la hace el servidor. Es una lectura pública sin credenciales, no toca documentos ni datos del emisor, y
// funciona igual con SIFEN_SIMULADO.
import { z } from 'zod';
import type { Ambiente, EstadoSemaforo, SemaforoSifen, ServicioSemaforo } from '../domain/contratos.ts';
import { ErrorApi } from '../domain/errores.ts';
import { logger } from '../utils/logger.ts';

export const URL_SEMAFORO_PAGINA = 'https://semaforo-sifen.dnit.gov.py/semaforo/';
export const URL_SEMAFORO_API = 'https://semaforo-sifen.dnit.gov.py/semafororest/estado';

/** La DNIT refresca su página cada 60 s; con 30 s de caché varias pantallas abiertas no multiplican los pedidos. */
export const CACHE_SEMAFORO_MS = 30_000;
export const TIEMPO_MAXIMO_SEMAFORO_MS = 10_000;

const MENSAJE_NO_DISPONIBLE = 'No se pudo consultar el semáforo de SIFEN en el sitio de la DNIT. Probá de nuevo en unos minutos.';

// La respuesta es de un tercero: se aceptan claves de más y se exige solo lo que se usa.
const esquemaRespuesta = z.object({
  data: z.array(z.object({
    nombreServicio: z.string(),
    estado: z.string().nullish(),
    esLote: z.string().nullish(),
    tiempoPromedio: z.number().nullish(),
  })),
  mensaje: z.string().nullish(),
});

const ESTADOS: Record<string, EstadoSemaforo> = { VERDE: 'verde', AMARILLO: 'amarillo', ROJO: 'rojo' };

/** «Sincrónico - Producción» → { servicio: «Sincrónico», ambiente: 'prod' }. */
export function separarAmbiente(nombre: string): { servicio: string; ambiente: Ambiente | null } {
  const m = /^(.*?)\s*-\s*(Producci[oó]n|Test)\s*$/i.exec(nombre.trim());
  if (m === null) return { servicio: nombre.trim(), ambiente: null };
  return { servicio: (m[1] ?? '').trim(), ambiente: /^test$/i.test(m[2] ?? '') ? 'test' : 'prod' };
}

/** Convierte la respuesta cruda de la DNIT al contrato. Lanza SIFEN_NO_DISPONIBLE si no tiene la forma esperada. */
export function normalizarSemaforo(crudo: unknown, consultadoEn: Date): SemaforoSifen {
  const r = esquemaRespuesta.safeParse(crudo);
  if (!r.success) throw new ErrorApi('SIFEN_NO_DISPONIBLE', 'El semáforo de SIFEN respondió con un formato inesperado.');
  const servicios: ServicioSemaforo[] = r.data.data.map((s) => {
    const { servicio, ambiente } = separarAmbiente(s.nombreServicio);
    const tiempo = s.tiempoPromedio;
    return {
      nombre: s.nombreServicio.trim(),
      servicio,
      ambiente,
      estado: ESTADOS[(s.estado ?? '').trim().toUpperCase()] ?? 'desconocido',
      esLote: (s.esLote ?? '').trim().toUpperCase() === 'S',
      tiempoPromedioMs: typeof tiempo === 'number' && Number.isFinite(tiempo) && tiempo >= 0 ? tiempo : null,
    };
  });
  const actualizado = r.data.mensaje?.trim();
  return {
    servicios,
    actualizadoSifen: actualizado ? actualizado : null,
    consultadoEn: consultadoEn.toISOString(),
    fuente: URL_SEMAFORO_PAGINA,
  };
}

export interface OpcionesSemaforo {
  url?: string;
  pedir?: typeof fetch;
  ahora?: () => Date;
  cacheMs?: number;
  tiempoMaximoMs?: number;
}

/** Crea la consulta con su propia caché. Un pedido en curso se comparte: no se hacen dos a la vez. */
export function crearConsultaSemaforo(o: OpcionesSemaforo = {}): () => Promise<SemaforoSifen> {
  const url = o.url ?? URL_SEMAFORO_API;
  const pedir = o.pedir ?? fetch;
  const ahora = o.ahora ?? (() => new Date());
  const cacheMs = o.cacheMs ?? CACHE_SEMAFORO_MS;
  const tiempoMaximoMs = o.tiempoMaximoMs ?? TIEMPO_MAXIMO_SEMAFORO_MS;
  let guardado: { valor: SemaforoSifen; en: number } | null = null;
  let enCurso: Promise<SemaforoSifen> | null = null;

  async function consultar(): Promise<SemaforoSifen> {
    let crudo: unknown;
    try {
      const respuesta = await pedir(url, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(tiempoMaximoMs),
      });
      if (!respuesta.ok) throw new Error(`HTTP ${respuesta.status}`);
      crudo = await respuesta.json();
    } catch (e) {
      const causa = e instanceof Error ? e.cause : undefined;
      logger.warn('Semáforo SIFEN: no se pudo consultar', {
        url, error: e instanceof Error ? e.message : String(e), causa: causa instanceof Error ? causa.message : causa,
      });
      throw new ErrorApi('SIFEN_NO_DISPONIBLE', MENSAJE_NO_DISPONIBLE);
    }
    const valor = normalizarSemaforo(crudo, ahora());
    guardado = { valor, en: ahora().getTime() };
    return valor;
  }

  return async () => {
    if (guardado !== null && ahora().getTime() - guardado.en < cacheMs) return guardado.valor;
    enCurso ??= consultar().finally(() => { enCurso = null; });
    return enCurso;
  };
}

/** La consulta que usa la API. */
export const consultarSemaforo = crearConsultaSemaforo();
