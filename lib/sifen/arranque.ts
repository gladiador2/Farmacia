// NUEVO en farmacia: equivale a iniciarServidor() de BackendApp (src/app.ts) sin el servidor HTTP, que pone Next.js.
// Lo llama instrumentation.ts al arrancar el servidor y lo vuelve a intentar app/api/sifen si falló (por ejemplo, la
// base no respondía o faltaba correr `pnpm sifen:migrar`). Nunca lanza: el POS sigue andando aunque la facturación
// electrónica no esté configurada; el motivo queda en el log y en GET /api/sifen/sistema/salud.
import { leerConfig } from './config/configuracion.ts';
import { env } from './config/env.ts';
import { asegurarDirectorios } from './config/paths.ts';
import { verificarMigraciones } from './db/migraciones.ts';
import { iniciarCola, recuperarEnviando } from './nucleo/cola.ts';
import { iniciarRecuperacionEventos, recuperarEventosPendientes } from './nucleo/eventos.ts';
import { iniciarConsultaLotes } from './nucleo/lotes.ts';
import { verificarParches } from './sifen/parches.ts';
import { describirCompleto } from './utils/describirError.ts';
import { estadoGlobal } from './utils/global.ts';
import { logger } from './utils/logger.ts';

/** Espera mínima entre dos intentos de arranque fallidos. */
const ESPERA_REINTENTO_MS = 30_000;

interface EstadoArranque {
  corrida: Promise<boolean> | null;
  listo: boolean;
  fallo: { en: number; motivo: string } | null;
}

const estado = estadoGlobal('arranque', (): EstadoArranque => ({ corrida: null, listo: false, fallo: null }));

async function arrancar(): Promise<void> {
  await asegurarDirectorios();
  await verificarMigraciones();
  await verificarParches();
  if (env.sifenSimulado) {
    if ((await leerConfig('sifen.ambiente')) === 'prod') throw new Error('SIFEN_SIMULADO no se permite con ambiente prod');
    logger.warn('SIFEN en modo simulado: ningún documento llega a SIFEN');
  }
  await recuperarEventosPendientes();
  await recuperarEnviando();
  iniciarCola();
  iniciarConsultaLotes();
  iniciarRecuperacionEventos(); // FR-2: además del arranque, cada 2 minutos
  logger.info('Facturación electrónica en marcha: cola de envío, consulta de lotes y recuperación de eventos');
}

/**
 * Pone en marcha la cola de envío y los temporizadores una sola vez por proceso. Devuelve si quedaron en marcha.
 * Tras una falla, un nuevo llamado reintenta (como mucho una vez cada 30 segundos).
 */
export function arrancarSifen(): Promise<boolean> {
  if (estado.listo) return Promise.resolve(true);
  if (estado.corrida !== null) return estado.corrida;
  if (estado.fallo !== null && Date.now() - estado.fallo.en < ESPERA_REINTENTO_MS) return Promise.resolve(false);
  const corrida = arrancar().then(
    () => {
      estado.listo = true;
      estado.fallo = null;
      return true;
    },
    (e: unknown) => {
      const motivo = describirCompleto(e);
      estado.fallo = { en: Date.now(), motivo };
      try {
        logger.error(`La facturación electrónica no arrancó (se reintenta con el próximo pedido a /api/sifen): ${motivo}`);
      } catch {
        console.error(`La facturación electrónica no arrancó: ${motivo}`);
      }
      return false;
    },
  );
  estado.corrida = corrida.finally(() => {
    estado.corrida = null;
  });
  return estado.corrida;
}

/** Para la salud del sistema: si la cola está en marcha y, si no, por qué. */
export function estadoArranque(): { listo: boolean; motivo: string | null } {
  return { listo: estado.listo, motivo: estado.fallo?.motivo ?? null };
}
