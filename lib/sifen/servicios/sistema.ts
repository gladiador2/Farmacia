// Salud del sistema, logs y llamadas a SIFEN (§10.9).
// ADAPTADO para farmacia: la sesión y los permisos son los del POS (no se pueden desactivar), el servidor es el de Next.js y se
// cuentan solo los documentos de los establecimientos que ve quien pregunta (seguridad/establecimientos.ts).
import fs from 'node:fs';
import path from 'node:path';
import { VALORES_POR_DEFECTO, leerConfig } from '../config/configuracion.ts';
import { env } from '../config/env.ts';
import { DIR_LOGS, RAIZ_PROYECTO } from '../config/paths.ts';
import { correoConfigurado } from '../correo/resend.ts';
import { consultar } from '../db/pool.ts';
import { verificarMigraciones } from '../db/migraciones.ts';
import type { LlamadaSifen, Listado, SaludSistema } from '../domain/contratos.ts';
import { aIsoUtc } from '../domain/fechas.ts';
import { estadoCola } from '../nucleo/cola.ts';
import { obtenerCertificadoActivo } from '../repositorios/certificados.ts';
import { listarLlamadas } from '../repositorios/llamadasSifen.ts';
import { VERSION } from '../rutas/salud.ts';
import { estadoParches } from '../sifen/parches.ts';
import { certificadoVigente, diasRestantes } from './certificados.ts';

const DIAS_AVISO_CERTIFICADO = 30;

function versionesDeLibrerias(): Record<string, string> {
  const r: Record<string, string> = {};
  const dir = path.join(RAIZ_PROYECTO, 'node_modules');
  let nombres: string[] = [];
  try {
    nombres = fs.readdirSync(dir).filter((n) => n.startsWith('facturacionelectronicapy-')).sort();
  } catch {
    return r;
  }
  for (const n of nombres) {
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(dir, n, 'package.json'), 'utf8')) as { version?: unknown };
      if (typeof pkg.version === 'string') r[n] = pkg.version;
    } catch {
      // paquete sin package.json legible: se omite
    }
  }
  return r;
}

interface Conteos { pendientes: number; enError: number; trabados: number; lotes: number }

/** `establecimientos`: null = todos. */
async function contar(ambiente: string, establecimientos: readonly string[] | null): Promise<Conteos> {
  const [d] = await consultar<{ pendientes: string; en_error: string; trabados: string }>(
    `SELECT count(*) FILTER (WHERE estado = 'pendiente')::text AS pendientes,
            count(*) FILTER (WHERE estado = 'error')::text AS en_error,
            count(*) FILTER (WHERE (estado = 'enviando' AND estado_cambiado_en < now() - interval '10 minutes')
                                OR (estado = 'en_lote' AND estado_cambiado_en < now() - interval '24 hours'))::text AS trabados
       FROM documentos WHERE ambiente = $1 AND ($2::text[] IS NULL OR establecimiento = ANY($2))`,
    [ambiente, establecimientos],
  );
  const [l] = await consultar<{ n: string }>(
    `SELECT count(*)::text AS n FROM lotes l WHERE l.estado = 'en_proceso' AND l.ambiente = $1
       AND ($2::text[] IS NULL OR EXISTS (SELECT 1 FROM documentos d WHERE d.lote_id = l.id AND d.establecimiento = ANY($2)))`,
    [ambiente, establecimientos],
  );
  return {
    pendientes: Number(d?.pendientes ?? 0),
    enError: Number(d?.en_error ?? 0),
    trabados: Number(d?.trabados ?? 0),
    lotes: Number(l?.n ?? 0),
  };
}

export async function saludSistema(establecimientos: readonly string[] | null): Promise<SaludSistema> {
  const ahora = new Date();
  // Con la base caída la configuración no se puede leer: se usan los valores por defecto y la salud responde 'error'.
  let ambiente = VALORES_POR_DEFECTO['sifen.ambiente'];
  let correoActivo = VALORES_POR_DEFECTO['correo.activo'];
  try {
    ambiente = await leerConfig('sifen.ambiente');
    correoActivo = await leerConfig('correo.activo');
  } catch {
    // se mantienen los valores por defecto
  }

  let baseOk = true;
  let latenciaMs: number | null = null;
  let conteos: Conteos = { pendientes: 0, enError: 0, trabados: 0, lotes: 0 };
  let certificado: { configurado: boolean; diasRestantes: number | null; vencido: boolean } = { configurado: false, diasRestantes: null, vencido: false };
  try {
    const t0 = process.hrtime.bigint();
    await consultar('SELECT 1');
    latenciaMs = Math.round(Number(process.hrtime.bigint() - t0) / 1e6);
    conteos = await contar(ambiente, establecimientos);
    const c = await obtenerCertificadoActivo();
    if (c !== null) {
      certificado = { configurado: true, diasRestantes: diasRestantes(c.validoHasta, ahora), vencido: !certificadoVigente(c, ahora) };
    }
  } catch {
    baseOk = false;
    latenciaMs = null;
  }
  let migracionesAlDia = true;
  try {
    await verificarMigraciones();
  } catch {
    migracionesAlDia = false;
  }

  const cola = estadoCola();
  const parches = estadoParches();
  const simulado = env.sifenSimulado;
  const proveedorConfigurado = correoConfigurado();

  const advertencias: string[] = [];
  if (certificado.configurado && certificado.diasRestantes !== null) {
    if (certificado.vencido) advertencias.push('El certificado está vencido');
    else if (certificado.diasRestantes < DIAS_AVISO_CERTIFICADO) advertencias.push(`El certificado vence en ${certificado.diasRestantes} días`);
  }
  if (conteos.trabados > 0) advertencias.push(`Hay ${conteos.trabados} documentos trabados`);
  if (conteos.enError > 0) advertencias.push(`Hay ${conteos.enError} documentos en error`);
  if (!parches.ok) advertencias.push(`Faltan cambios obligatorios en las librerías SIFEN: ${parches.faltantes.join(', ')}`);
  if (ambiente === 'test' && !simulado) advertencias.push('Ambiente de pruebas conectado a SIFEN test (no simulado)');
  if (correoActivo && !proveedorConfigurado) advertencias.push('El correo automático está activo pero falta RESEND_API_KEY');

  const estado: SaludSistema['estado'] = !baseOk || !migracionesAlDia || !parches.ok ? 'error' : advertencias.length > 0 ? 'advertencia' : 'ok';
  return {
    estado,
    version: VERSION,
    baseDatos: { ok: baseOk, latenciaMs, migracionesAlDia },
    cola: { trabajadores: cola.trabajadores, ocupados: cola.ocupados, pendientes: conteos.pendientes, enError: conteos.enError, trabados: conteos.trabados },
    lotesEnProceso: conteos.lotes,
    certificado: { configurado: certificado.configurado, diasRestantes: certificado.diasRestantes },
    ambiente,
    simulado,
    autenticacionDesactivada: false, // ADAPTADO para farmacia: siempre hay sesión y permisos (seguridad/autenticar.ts).
    escuchaEn: 'servidor Next.js de farmacia (/api/sifen)',
    parches: { ok: parches.ok, faltantes: parches.faltantes },
    correo: { activo: correoActivo, proveedorConfigurado },
    versiones: { node: process.version, librerias: versionesDeLibrerias() },
    advertencias,
  };
}

/** Las últimas `lineas` líneas de `DIR_LOGS/<archivo>.log`; '' si el archivo no existe. Los archivos pesan 10 MB como máximo. */
export async function leerLogs(archivo: 'app' | 'error', lineas: number): Promise<string> {
  let texto: string;
  try {
    texto = await fs.promises.readFile(path.join(DIR_LOGS, `${archivo}.log`), 'utf8');
  } catch (e) {
    if ((e as { code?: unknown }).code === 'ENOENT') return '';
    throw e;
  }
  const todas = texto.split(/\r?\n/);
  if (todas[todas.length - 1] === '') todas.pop();
  return todas.slice(-lineas).join('\n');
}

export async function listarLlamadasApi(f: {
  documentoId?: number | undefined;
  operacion?: string | undefined;
  pagina: number;
  porPagina: number;
}): Promise<Listado<LlamadaSifen>> {
  const { filas, total } = await listarLlamadas(f);
  return {
    items: filas.map((r) => ({
      id: r.id, operacion: r.operacion, ambiente: r.ambiente, simulado: r.simulado, documentoId: r.documento_id,
      resultado: r.resultado, codigoRespuesta: r.codigo_respuesta, mensaje: r.mensaje, error: r.error,
      duracionMs: r.duracion_ms, creadoEn: aIsoUtc(r.creado_en),
    })),
    total,
    pagina: f.pagina,
    porPagina: f.porPagina,
  };
}
