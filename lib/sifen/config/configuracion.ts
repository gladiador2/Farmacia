// Configuración editable guardada en la base (§12.2). La tabla guarda solo los valores cambiados.
import { z } from 'zod';
import type { Actor } from '../domain/actor.ts';
import { existeUnidadMedida } from '../domain/catalogos.ts';
import { ErrorApi, detallesDeZod } from '../domain/errores.ts';
import { consultar } from '../db/pool.ts';
import type { Ejecutor } from '../db/pool.ts';
import { registrarAuditoria } from '../repositorios/auditoria.ts';
import { estadoGlobal } from '../utils/global.ts';
import { logger } from '../utils/logger.ts';

const esquemas = {
  'sifen.ambiente': z.enum(['test', 'prod']),
  'sifen.modoEnvio': z.enum(['sincrono', 'lote']),
  'emision.establecimientoPorDefecto': z.string().regex(/^\d{3}$/),
  'emision.puntoPorDefecto': z.string().regex(/^\d{3}$/),
  'emision.tipoTransaccion': z.number().int().min(1).max(13),
  'emision.presencia': z.number().int().refine((n) => (n >= 1 && n <= 6) || n === 9, 'Debe ser de 1 a 6 o 9'),
  'emision.unidadMedidaPorDefecto': z
    .number()
    .int()
    .refine(existeUnidadMedida, 'Código de unidad de medida desconocido'),
  'emision.redondeoSedeco': z.boolean(),
  'emision.plazoCreditoPorDefecto': z.string().min(2).max(15),
  'envio.esperaMaximaSegundos': z.number().int().min(0).max(60),
  'lotes.intervaloSegundos': z.number().int().min(30).max(3600),
  'correo.activo': z.boolean(),
  'correo.alAprobarse': z.boolean(),
  'correo.remitente': z.union([z.literal(''), z.email()]),
  'kude.formato': z.enum(['A4', 'Ticket']),
  'seguridad.sesionHoras': z.number().int().min(1).max(24),
  'seguridad.maxIntentosLogin': z.number().int().min(3).max(20),
  'seguridad.bloqueoMinutos': z.number().int().min(1).max(1440),
} as const;

export interface TiposConfig {
  'sifen.ambiente': 'test' | 'prod';
  'sifen.modoEnvio': 'sincrono' | 'lote';
  'emision.establecimientoPorDefecto': string;
  'emision.puntoPorDefecto': string;
  'emision.tipoTransaccion': number;
  'emision.presencia': number;
  'emision.unidadMedidaPorDefecto': number;
  'emision.redondeoSedeco': boolean;
  'emision.plazoCreditoPorDefecto': string;
  'envio.esperaMaximaSegundos': number;
  'lotes.intervaloSegundos': number;
  'correo.activo': boolean;
  'correo.alAprobarse': boolean;
  'correo.remitente': string;
  'kude.formato': 'A4' | 'Ticket';
  'seguridad.sesionHoras': number;
  'seguridad.maxIntentosLogin': number;
  'seguridad.bloqueoMinutos': number;
}

export type ClaveConfig = keyof TiposConfig;

export const VALORES_POR_DEFECTO: Readonly<TiposConfig> = Object.freeze({
  'sifen.ambiente': 'test',
  'sifen.modoEnvio': 'sincrono',
  'emision.establecimientoPorDefecto': '001',
  'emision.puntoPorDefecto': '001',
  'emision.tipoTransaccion': 1,
  'emision.presencia': 1,
  'emision.unidadMedidaPorDefecto': 77,
  'emision.redondeoSedeco': true,
  'emision.plazoCreditoPorDefecto': '30 días',
  'envio.esperaMaximaSegundos': 30,
  'lotes.intervaloSegundos': 60,
  'correo.activo': false,
  'correo.alAprobarse': true,
  'correo.remitente': '',
  'kude.formato': 'A4',
  'seguridad.sesionHoras': 8,
  'seguridad.maxIntentosLogin': 5,
  'seguridad.bloqueoMinutos': 15,
});

const CLAVES = Object.keys(esquemas) as ClaveConfig[];
const DURACION_CACHE_MS = 5000;

// ADAPTADO para farmacia: estado en globalThis (utils/global.ts); Next.js puede cargar este módulo dos veces.
// Así, un cambio hecho desde la interfaz invalida también la caché que usan la cola y los temporizadores.
const estado = estadoGlobal('configuracion', (): { cache: { en: number; valores: TiposConfig } | null } => ({ cache: null }));

export function invalidarCacheConfig(): void {
  estado.cache = null;
}

async function cargar(ejecutor?: Ejecutor): Promise<TiposConfig> {
  const filas = await consultar<{ clave: string; valor: unknown }>(
    'SELECT clave, valor FROM configuracion',
    [],
    ejecutor,
  );
  const guardados = new Map(filas.map((f) => [f.clave, f.valor]));
  const resultado: Record<string, unknown> = { ...VALORES_POR_DEFECTO };
  for (const clave of CLAVES) {
    if (!guardados.has(clave)) continue;
    const analisis = esquemas[clave].safeParse(guardados.get(clave));
    if (analisis.success) resultado[clave] = analisis.data;
    else logger.warn(`Valor inválido en configuracion: ${clave}; se usa el valor por defecto`);
  }
  return resultado as unknown as TiposConfig;
}

export async function leerTodaConfig(ejecutor?: Ejecutor): Promise<TiposConfig> {
  // Con un ejecutor (por ejemplo, una transacción) se lee siempre de la base, sin tocar la caché.
  if (ejecutor !== undefined) return cargar(ejecutor);
  const ahora = Date.now();
  const cache = estado.cache;
  if (cache !== null && ahora - cache.en < DURACION_CACHE_MS) return cache.valores;
  const valores = await cargar();
  estado.cache = { en: ahora, valores };
  return valores;
}

export async function leerConfig<K extends ClaveConfig>(clave: K, ejecutor?: Ejecutor): Promise<TiposConfig[K]> {
  return (await leerTodaConfig(ejecutor))[clave];
}

export async function escribirConfig<K extends ClaveConfig>(
  clave: K,
  valor: TiposConfig[K],
  actor: Actor,
  ejecutor?: Ejecutor,
): Promise<void> {
  const analisis = esquemas[clave].safeParse(valor);
  if (!analisis.success) {
    throw new ErrorApi('VALIDACION', `Valor inválido para ${clave}.`, detallesDeZod(analisis.error));
  }
  const anterior = await leerConfig(clave, ejecutor);
  await consultar(
    `INSERT INTO configuracion (clave, valor, actualizado_por) VALUES ($1, $2::jsonb, $3)
     ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor, actualizado_por = EXCLUDED.actualizado_por`,
    [clave, JSON.stringify(analisis.data), actor.usuarioId],
    ejecutor,
  );
  await registrarAuditoria(
    {
      accion: 'configuracion.cambiar',
      actor,
      entidad: 'configuracion',
      entidadId: clave,
      detalle: { nombre: clave, anterior, nuevo: analisis.data },
    },
    ejecutor,
  );
  invalidarCacheConfig();
}
