// Cola de envío en la base (§9.5, D12). Los trabajadores toman documentos con FOR UPDATE SKIP LOCKED.
// Cada trabajador es un bucle; la recuperación de `enviando` corre al arrancar y cada 2 minutos.
import { leerConfig } from '../config/configuracion.ts';
import { env } from '../config/env.ts';
import { conTransaccion, consultar } from '../db/pool.ts';
import { AHORA, cambiarEstado } from '../repositorios/documentos.ts';
import { estadoGlobal } from '../utils/global.ts';
import { logger } from '../utils/logger.ts';
import { documentosEnProceso, procesarEnvio } from './envio.ts';

const ESPERA_OCIOSA_MS = 5000;
const INTERVALO_RECUPERACION_MS = 2 * 60 * 1000;
const MARGEN_RECUPERACION_MS = 60 * 1000;

/** Una corrida de la cola. `detenerCola` la marca y `iniciarCola` crea otra, así un bucle lento no se mezcla con la nueva. */
interface Corrida {
  parando: boolean;
  ocupados: number;
  bucles: Promise<void>[];
  temporizador: NodeJS.Timeout;
  despertadores: Set<() => void>;
}

// ADAPTADO para farmacia: la corrida y la señal viven en globalThis (utils/global.ts). La cola la arranca
// instrumentation.ts y la despiertan las rutas, que en Next.js son otra copia de este módulo.
const estado = estadoGlobal('cola', (): { corrida: Corrida | null; senalPendiente: boolean } => ({
  corrida: null,
  senalPendiente: false,
}));

const mensajeDe = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Despierta a los trabajadores que esperan. Si todos están ocupados, el aviso queda para la próxima espera. */
export function despertarCola(): void {
  const corrida = estado.corrida;
  if (corrida === null) return;
  if (corrida.despertadores.size === 0) {
    estado.senalPendiente = true;
    return;
  }
  for (const despertar of [...corrida.despertadores]) despertar();
}

/** Espera hasta `despertarCola()` o `ESPERA_OCIOSA_MS`, lo que ocurra primero. */
function esperarTrabajo(c: Corrida): Promise<void> {
  if (estado.senalPendiente) {
    estado.senalPendiente = false;
    return Promise.resolve();
  }
  return new Promise<void>((resolver) => {
    const fin = (): void => {
      clearTimeout(timer);
      c.despertadores.delete(fin);
      resolver();
    };
    const timer = setTimeout(fin, ESPERA_OCIOSA_MS);
    timer.unref();
    c.despertadores.add(fin);
  });
}

async function bucle(c: Corrida): Promise<void> {
  while (!c.parando) {
    let id: number | null = null;
    try {
      id = await tomarSiguiente();
    } catch (e) {
      logger.error('La cola no pudo tomar un documento', { error: mensajeDe(e) });
    }
    if (id === null) {
      if (!c.parando) await esperarTrabajo(c);
      continue;
    }
    // Un documento tomado se procesa siempre: no puede quedar en `enviando`.
    c.ocupados++;
    try {
      await procesarEnvio(id);
    } catch (e) {
      logger.error('Falló el envío de un documento', { documentoId: id, error: mensajeDe(e) });
    } finally {
      c.ocupados--;
    }
  }
}

/** Arranca los bucles y el temporizador de recuperación. Si ya está corriendo, no hace nada. */
export function iniciarCola(): void {
  if (estado.corrida !== null && !estado.corrida.parando) return;
  const c: Corrida = {
    parando: false,
    ocupados: 0,
    bucles: [],
    despertadores: new Set(),
    temporizador: setInterval(() => {
      recuperarEnviando().catch((e: unknown) => logger.error('La recuperación de la cola falló', { error: mensajeDe(e) }));
    }, INTERVALO_RECUPERACION_MS),
  };
  c.temporizador.unref();
  for (let i = 0; i < env.sifenTrabajadores; i++) c.bucles.push(bucle(c));
  estado.corrida = c;
  estado.senalPendiente = false;
}

/** Deja de tomar documentos y espera a los que están en curso hasta `msMaximo`. */
export async function detenerCola(msMaximo: number): Promise<void> {
  const c = estado.corrida;
  if (c === null) return;
  c.parando = true;
  clearInterval(c.temporizador);
  for (const despertar of [...c.despertadores]) despertar();
  let timer: NodeJS.Timeout | undefined;
  const limite = new Promise<void>((resolver) => {
    timer = setTimeout(resolver, msMaximo);
  });
  try {
    await Promise.race([Promise.all(c.bucles), limite]);
  } finally {
    clearTimeout(timer);
  }
  if (estado.corrida === c) estado.corrida = null;
}

export function estadoCola(): { trabajadores: number; ocupados: number } {
  const corrida = estado.corrida;
  return corrida === null || corrida.parando
    ? { trabajadores: 0, ocupados: 0 }
    : { trabajadores: corrida.bucles.length, ocupados: corrida.ocupados };
}

/**
 * Los `enviando` sin cambios desde hace más de `SIFEN_TIMEOUT_MS` + 60 s vuelven a `pendiente`, de inmediato. El próximo
 * intento concilia antes de enviar. Los que este proceso tiene en curso no se tocan (M-1): un envío puede hacer varias
 * llamadas a SIFEN seguidas y superar el umbral. Devuelve los ids recuperados.
 */
export async function recuperarEnviando(): Promise<number[]> {
  const segundos = (env.sifenTimeoutMs + MARGEN_RECUPERACION_MS) / 1000;
  const recuperados = await conTransaccion(async (c) => {
    const filas = await consultar<{ id: number }>(
      `SELECT id FROM documentos
       WHERE estado = 'enviando' AND estado_cambiado_en < now() - make_interval(secs => $1)
         AND NOT (id = ANY($2::int[]))
       ORDER BY id
       FOR UPDATE SKIP LOCKED`,
      [segundos, documentosEnProceso()],
      c,
    );
    const ids: number[] = [];
    for (const { id } of filas) {
      const r = await cambiarEstado(c, {
        id,
        desde: ['enviando'],
        hacia: 'pendiente',
        campos: { proximoIntentoEn: AHORA },
        historial: { evento: 'reintento', mensaje: 'recuperado después de un corte' },
        actor: null,
      });
      if (r.cambiado) ids.push(id);
    }
    return ids;
  });
  if (recuperados.length > 0) logger.warn('Documentos recuperados de enviando', { ids: recuperados });
  return recuperados;
}

/**
 * Toma el próximo documento pendiente y vencido del ambiente actual (FR-1), lo pasa a `enviando` y cuenta el intento.
 * Devuelve su id, o `null` si no hay nada. `enviado_en` guarda el primer envío; el historial es `envio` en el primer
 * intento y si no `reintento`.
 */
export async function tomarSiguiente(): Promise<number | null> {
  const ambiente = await leerConfig('sifen.ambiente');
  return conTransaccion(async (c) => {
    const filas = await consultar<{ id: number; intentos: number; enviado_en: Date | null }>(
      `SELECT id, intentos, enviado_en FROM documentos
       WHERE estado = 'pendiente' AND ambiente = $1 AND (proximo_intento_en IS NULL OR proximo_intento_en <= now())
       ORDER BY proximo_intento_en NULLS FIRST, id
       FOR UPDATE SKIP LOCKED
       LIMIT 1`,
      [ambiente],
      c,
    );
    const fila = filas[0];
    if (fila === undefined) return null;
    // F-21: los valores salen de la fila bloqueada; cambiarEstado no admite aritmética SQL.
    const intentos = fila.intentos + 1;
    await cambiarEstado(c, {
      id: fila.id,
      desde: ['pendiente'],
      hacia: 'enviando',
      campos: { intentos, ...(fila.enviado_en === null ? { enviadoEn: AHORA } : {}) },
      historial: { evento: intentos === 1 ? 'envio' : 'reintento' },
      actor: null,
    });
    return fila.id;
  });
}
